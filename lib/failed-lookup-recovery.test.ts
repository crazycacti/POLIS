import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";

import { getPosterBaseBufferCached } from "@/lib/poster-artwork-cache";
import { renderPosterForImdb } from "@/lib/poster-pipeline";
import { parsePosterOverlayQuery } from "@/lib/poster-query";
import { handleBackdropRequest, handleLogoRequest } from "@/lib/artwork-route-handler";
import { handlePosterDefaultRequest } from "@/lib/poster-route-handler";
import { handleStremioMetaRequest } from "@/lib/stremio-handlers";
import { cachedUpstreamJson } from "@/lib/upstream-json-cache";
import { fetchJikanPosterUrl } from "@/lib/jikan-client";
import type { ResolvedTitle } from "@/lib/tmdb-resolve";

const SETTLE_MS = 40;
const FAILURE_MEMORY_ELAPSED_MS = 10 * 60 * 1000;
const CHOSEN = "assets.fanart.tv";
const FALLBACK = "image.tmdb.org";

const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
let root = "";
let serial = 990_500;
let warn: ReturnType<typeof spyOn>;
let requests: URL[] = [];
let respond: (url: URL) => Response | Promise<Response>;

const settle = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
const jpeg = (color: string) =>
  sharp({ create: { width: 50, height: 75, channels: 3, background: color } }).jpeg().toBuffer();
const image = (bytes: Buffer) => new Response(new Uint8Array(bytes), { headers: { "content-type": "image/jpeg" } });
const requestsTo = (host: string) => requests.filter((url) => url.hostname === host).length;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "polis-recovery-"));
  process.env.POLIS_CACHE_DIR = root;
  delete process.env.POLIS_CACHE_DISABLE;
  serial += 1;
  requests = [];
  warn = spyOn(console, "warn").mockImplementation(() => undefined);
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url);
    return respond(url);
  }) as typeof fetch;
});

afterEach(async () => {
  await settle();
  setSystemTime();
  warn.mockRestore();
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

function movie(extra: Partial<ResolvedTitle> = {}): ResolvedTitle {
  return {
    imdbId: `tt0${serial}`,
    stremioType: "movie",
    title: "Recovery",
    overview: "",
    releaseYear: "2020",
    releaseInfo: "2020",
    releasedIso: null,
    lastAirDateIso: null,
    status: null,
    runtimeMinutes: null,
    posterPath: `/tmdb-${serial}.jpg`,
    backdropPath: `/backdrop-${serial}.jpg`,
    voteAverage: null,
    voteCount: null,
    genreNames: [],
    cast: [],
    castMembers: [],
    directors: [],
    country: null,
    tmdbNumericId: serial,
    tvdbId: null,
    logoPath: null,
    certification: null,
    videos: null,
    posterImages: [{ file_path: `/tmdb-${serial}.jpg`, iso_639_1: "en" }],
    backdropImages: [{ file_path: `/backdrop-${serial}.jpg`, iso_639_1: null }],
    ...extra,
  };
}

function posterBase(language = "en-US", posterShape: "poster" | "landscape" = "poster") {
  const resolved = movie();
  return getPosterBaseBufferCached({
    imdbId: resolved.imdbId,
    overlay: { artwork: "fanart", artworkMovie: "fanart", artworkFallback: "tmdb", logoOnPoster: false, posterShape },
    resolved,
    credential: { kind: "api_key", key: "recovery-key" },
    language,
    fanartApiKey: "recovery-fanart-key",
    tvdbCredentials: null,
    configId: null,
  });
}

async function serveArt(chosen: () => Response | Promise<Response>) {
  const fallback = await jpeg("#345");
  respond = (url) => {
    if (url.hostname === "webservice.fanart.tv") {
      return Response.json({ movieposter: [{ url: `https://${CHOSEN}/${serial}.jpg`, lang: "en" }] });
    }
    return url.hostname === CHOSEN ? chosen() : image(fallback);
  };
}

const outages: [string, () => Response | Promise<Response>][] = [
  ["a 503", () => new Response("down", { status: 503 })],
  ["a 429", () => new Response("slow down", { status: 429 })],
  ["a dropped connection", () => Promise.reject(new TypeError("network down"))],
  ["an HTML page with status 200", () => new Response("<html>maintenance</html>")],
];

describe("chosen poster art after a failed download", () => {
  for (const [name, outage] of outages) {
    test(`${name} serves the fallback now and the chosen art once the host is back`, async () => {
      const chosenArt = await jpeg("#a33");
      let up = false;
      await serveArt(() => (up ? image(chosenArt) : outage()));

      expect((await posterBase())?.degraded).toBe(true);
      await settle();
      up = true;
      setSystemTime(new Date(Date.now() + FAILURE_MEMORY_ELAPSED_MS));

      const before = requestsTo(CHOSEN);
      expect((await posterBase())?.degraded).toBeFalsy();
      expect(requestsTo(CHOSEN)).toBe(before + 1);
    });
  }

  test("art the host does not have is settled, so the fallback is kept", async () => {
    await serveArt(() => new Response("gone", { status: 404 }));
    expect((await posterBase())?.degraded).toBeFalsy();
    await settle();
    await posterBase();
    expect(requestsTo(CHOSEN)).toBe(1);
    expect(requestsTo(FALLBACK)).toBe(1);
  });

  test("an outage costs one download per image, however many posters want it", async () => {
    await serveArt(() => new Response("down", { status: 503 }));
    for (const language of ["en-US", "de-DE", "fr-FR", "es-ES"]) await posterBase(language);
    expect(requestsTo(CHOSEN)).toBe(1);
  });

  test("an outage costs one download of the stand-in, however many looks draw it", async () => {
    await serveArt(() => new Response("down", { status: 503 }));
    for (let look = 0; look < 4; look += 1) expect((await posterBase())?.degraded).toBe(true);
    expect(requestsTo(FALLBACK)).toBe(1);
  });
});

describe("landscape art after a failed download", () => {
  test("the blurred portrait stand-in is not kept once the backdrop loads", async () => {
    const wide = await jpeg("#a33");
    let up = false;
    respond = (url) => {
      if (url.hostname === "webservice.fanart.tv") return Response.json({ movieposter: [] });
      return url.pathname.includes("/backdrop-") && !up ? new Response("down", { status: 503 }) : image(wide);
    };

    expect((await posterBase("en-US", "landscape"))?.degraded).toBe(true);
    await settle();
    up = true;
    setSystemTime(new Date(Date.now() + FAILURE_MEMORY_ELAPSED_MS));
    expect(await posterBase("en-US", "landscape")).toMatchObject({ textless: true });
  });
});

describe("title logo after a failed download", () => {
  test("a 503 for the logo marks the poster for a retry", async () => {
    const art = await jpeg("#345");
    respond = (url) => {
      if (url.pathname.startsWith("/3/find/")) return Response.json({ movie_results: [{ id: serial }], tv_results: [] });
      if (url.pathname === `/3/movie/${serial}`) {
        return Response.json({
          id: serial,
          title: "Logo",
          images: {
            posters: [{ file_path: `/art-${serial}.jpg`, iso_639_1: null }],
            logos: [{ file_path: `/logo-${serial}.png`, iso_639_1: "en" }],
          },
        });
      }
      return url.pathname.includes("/logo-") ? new Response("down", { status: 503 }) : image(art);
    };
    let degraded = 0;
    const poster = await renderPosterForImdb({
      imdbId: `tt0${serial}`,
      overlay: parsePosterOverlayQuery(new URLSearchParams()),
      credential: { kind: "api_key", key: "recovery-key" },
      language: "en-US",
      mdblistApiKey: null,
      fanartApiKey: null,
      tvdbCredentials: null,
      onDegraded: () => {
        degraded += 1;
      },
    });
    expect(poster).not.toBeNull();
    expect(degraded).toBeGreaterThan(0);
  });
});

describe("series episodes after a failed season request", () => {
  const seasonRequests = () => requests.filter((url) => url.searchParams.get("append_to_response")?.startsWith("season/")).length;

  function meta() {
    const imdbId = `tt0${serial}`;
    return handleStremioMetaRequest(
      new NextRequest(`http://localhost:3050/meta/series/${imdbId}.json?api_key=recovery-key`),
      null,
      "series",
      `${imdbId}.json`,
    );
  }

  const episodeCount = async (response: Response) =>
    ((await response.json()) as { meta: { videos?: unknown[] } }).meta.videos?.length ?? 0;

  function serveSeries(isDown: (what: "seasons" | "logos") => boolean) {
    respond = (url) => {
      if (url.pathname.startsWith("/3/find/")) return Response.json({ movie_results: [], tv_results: [{ id: serial }] });
      if (url.pathname.endsWith("/images")) {
        return isDown("logos") ? new Response("down", { status: 503 }) : Response.json({ logos: [{ file_path: "/l.png" }] });
      }
      if (url.pathname.endsWith("/external_ids")) return Response.json({ tvdb_id: 1 });
      if (url.searchParams.get("append_to_response")?.startsWith("season/")) {
        if (isDown("seasons")) return new Response("down", { status: 503 });
        return Response.json({ "season/1": { episodes: [{ episode_number: 1, season_number: 1, name: "Pilot" }] } });
      }
      return Response.json({ id: serial, name: "Series", first_air_date: "2020-01-01", number_of_seasons: 1 });
    };
  }

  test("a 503 is not stored, and the episodes return once TMDB recovers", async () => {
    let up = false;
    serveSeries((what) => what === "seasons" && !up);

    const during = await meta();
    expect(during.headers.get("cache-control")).toBe("public, max-age=30");
    expect(await episodeCount(during)).toBe(0);
    await settle();

    up = true;
    setSystemTime(new Date(Date.now() + FAILURE_MEMORY_ELAPSED_MS));
    expect(await episodeCount(await meta())).toBe(1);
  });

  test("an outage costs one season request, however many players ask", async () => {
    serveSeries((what) => what === "seasons");
    for (let i = 0; i < 4; i += 1) await meta();
    expect(seasonRequests()).toBe(1);
  });

  test("a 503 on the logo lookup keeps the answer short lived", async () => {
    serveSeries((what) => what === "logos");
    expect((await meta()).headers.get("cache-control")).toBe("public, max-age=30");
  });
});

describe("an outage of the TMDB API itself", () => {
  const request = (kind: string) =>
    new NextRequest(`http://localhost:3050/${kind}/tt0${serial}.jpg?api_key=recovery-key`, {
      headers: { "x-forwarded-for": "203.0.113.90" },
    });
  const routes = [
    ["poster", () => handlePosterDefaultRequest(request("poster"), `tt0${serial}`, null)],
    ["logo", () => handleLogoRequest(request("logo"), `tt0${serial}`, null)],
    ["backdrop", () => handleBackdropRequest(request("backdrop"), `tt0${serial}`, null)],
    [
      "meta",
      () =>
        handleStremioMetaRequest(
          new NextRequest(`http://localhost:3050/meta/movie/tt0${serial}.json?api_key=recovery-key`),
          null,
          "movie",
          `tt0${serial}.json`,
        ),
    ],
  ] as const;

  for (const [name, ask] of routes) {
    test(`answers 502 for a ${name}, not a missing title`, async () => {
      respond = () => new Response("down", { status: 503 });
      expect((await ask()).status).toBe(502);
    });
  }

  test("a poster whose image hosts are all down answers 502", async () => {
    respond = (url) => {
      if (url.pathname.startsWith("/3/find/")) return Response.json({ movie_results: [{ id: serial }], tv_results: [] });
      if (url.hostname === "api.themoviedb.org") return Response.json({ id: serial, title: "Dark", poster_path: "/dark.jpg" });
      return new Response("down", { status: 503 });
    };
    expect((await handlePosterDefaultRequest(request("poster"), `tt0${serial}`, null)).status).toBe(502);
  });
});

describe("failure memory", () => {
  test("an expired not-found answer is not trusted while the provider is down", async () => {
    let status = 404;
    const lookup = () =>
      cachedUpstreamJson({
        provider: "fanart",
        cacheKey: `expired-${serial}`,
        ttlMs: 1000,
        negativeTtlMs: 1000,
        label: "expired",
        request: async () => new Response("", { status }),
        parse: (payload) => payload,
      });
    expect((await lookup()).outcome).toBe("missing");
    status = 503;
    setSystemTime(new Date(Date.now() + 5000));
    expect((await lookup()).outcome).toBe("unavailable");
  });

  test("one title MyAnimeList rejects does not pause the others", async () => {
    respond = (url) =>
      url.searchParams.get("q")?.startsWith("Rejected")
        ? new Response("bad", { status: 400 })
        : Response.json({ data: [{ mal_id: 1, year: 2020, images: { jpg: { large_image_url: "https://cdn.myanimelist.net/a.jpg" } } }] });
    await fetchJikanPosterUrl({ title: `Rejected ${serial}`, releaseYear: "2020" });
    const other = await fetchJikanPosterUrl({ title: `Accepted ${serial}`, releaseYear: "2020" });
    expect(other).toMatchObject({ url: "https://cdn.myanimelist.net/a.jpg" });
  });
});
