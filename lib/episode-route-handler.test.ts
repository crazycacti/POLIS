import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";

import { handleEpisodeRequest } from "@/lib/episode-route-handler";
import { createPolisConfig } from "@/lib/polis-config-store";
import { parsePosterOverlayQuery } from "@/lib/poster-query";

type Route = (url: URL) => Response | Promise<Response>;

let root = "";
let realFetch: typeof fetch;
const savedEnv = { ...process.env };
let stillJpeg: Buffer;
let imdbCounter = 7_100_000;
let clientCounter = 0;
const fetched: string[] = [];

function nextImdbId(): string {
  imdbCounter += 1;
  return `tt${imdbCounter}`;
}

function mockFetch(route: Route): void {
  globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    fetched.push(url.toString());
    return route(url);
  }) as typeof fetch;
}

function tmdbSeries(tmdbId: number, stillPath: string | null, airDate = "2020-01-01"): Route {
  return (url) => {
    if (url.pathname.startsWith("/3/find/")) return Response.json({ movie_results: [], tv_results: [{ id: tmdbId }] });
    if (url.pathname === `/3/tv/${tmdbId}/season/1`) {
      return Response.json({
        episodes: [{ episode_number: 2, name: "Two", air_date: airDate, vote_average: 8.1, vote_count: 90, still_path: stillPath }],
      });
    }
    return new Response("not found", { status: 404 });
  };
}

function profile(withKey: boolean): string {
  return createPolisConfig({
    overlay: parsePosterOverlayQuery(new URLSearchParams("ep=corner")),
    integrator: withKey ? { tmdbSecret: "0123456789abcdef0123456789abcdef" } : undefined,
    passwordHash: "scrypt:a:b",
  }).id;
}

function request(client?: string): NextRequest {
  clientCounter += 1;
  return new NextRequest("https://polis.test/x/episode/imdb/tt1/1/2.jpg", {
    headers: { "x-forwarded-for": client ?? `192.0.2.${clientCounter % 250}` },
  });
}

beforeAll(async () => {
  stillJpeg = await sharp({ create: { width: 780, height: 439, channels: 3, background: "#336699" } }).jpeg().toBuffer();
});

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "polis-episode-"));
  process.env.POLIS_CACHE_DIR = root;
  delete process.env.POLIS_CACHE_DISABLE;
  delete process.env.TMDB_API_KEY;
  realFetch = globalThis.fetch;
  fetched.length = 0;
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

describe("episode thumbnail route", () => {
  test("renders the still with its overlay through POLIS", async () => {
    const imdbId = nextImdbId();
    const tmdb = tmdbSeries(91001, "/still91001.jpg");
    mockFetch((url) => (url.hostname === "image.tmdb.org" ? new Response(new Uint8Array(stillJpeg)) : tmdb(url)));
    const response = await handleEpisodeRequest(request(), profile(true), { imdbId, season: 1, episode: 2 });
    expect(response.status).toBe(200);
    const meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([480, 270]);
  });

  test("serves the MetaHub still itself when the profile has no TMDB key", async () => {
    const imdbId = nextImdbId();
    mockFetch((url) => (url.hostname === "episodes.metahub.space" ? new Response(new Uint8Array(stillJpeg)) : new Response(null, { status: 404 })));
    const response = await handleEpisodeRequest(request(), profile(false), { imdbId, season: 1, episode: 2 });
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(stillJpeg));
    expect(fetched).toEqual([`https://episodes.metahub.space/${imdbId}/1/2/w780.jpg`]);
  });

  test("serves the plain still when drawing the overlay fails", async () => {
    const imdbId = nextImdbId();
    const brokenJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64, 1)]);
    const tmdb = tmdbSeries(91002, "/still91002.jpg");
    mockFetch((url) => (url.hostname === "image.tmdb.org" ? new Response(new Uint8Array(brokenJpeg)) : tmdb(url)));
    const warn = console.warn;
    console.warn = () => {};
    try {
      const response = await handleEpisodeRequest(request(), profile(true), { imdbId, season: 1, episode: 2 });
      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(brokenJpeg));
    } finally {
      console.warn = warn;
    }
  });

  test("sends the player to TMDB only when POLIS cannot reach the still host", async () => {
    const imdbId = nextImdbId();
    const tmdb = tmdbSeries(91003, "/still91003.jpg");
    mockFetch((url) => {
      if (url.hostname === "image.tmdb.org") throw new TypeError("fetch failed");
      return tmdb(url);
    });
    const warn = console.warn;
    console.warn = () => {};
    try {
      const response = await handleEpisodeRequest(request(), profile(true), { imdbId, season: 1, episode: 2 });
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("https://image.tmdb.org/t/p/w780/still91003.jpg");
    } finally {
      console.warn = warn;
    }
  });

  for (const [label, still] of [
    ["an error status", () => new Response("down", { status: 503 })],
    ["a 404", () => new Response("missing", { status: 404 })],
    ["bytes that are not an image", () => new Response("<html>not an image</html>")],
    ["a still over 2 MB", () => new Response(new Uint8Array(2 * 1024 * 1024 + 1))],
  ] as const) {
    test(`answers 502 without a redirect when the still host answers with ${label}`, async () => {
      const imdbId = nextImdbId();
      const tmdb = tmdbSeries(91010 + label.length, `/still${label.length}.jpg`);
      mockFetch((url) => (url.hostname === "image.tmdb.org" ? still() : tmdb(url)));
      const response = await handleEpisodeRequest(request(), profile(true), { imdbId, season: 1, episode: 2 });
      expect(response.status).toBe(502);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
    });
  }

  test("answers 502 without a redirect when MetaHub has no still for a keyless profile", async () => {
    const imdbId = nextImdbId();
    mockFetch(() => new Response(null, { status: 404 }));
    const response = await handleEpisodeRequest(request(), profile(false), { imdbId, season: 1, episode: 2 });
    expect(response.status).toBe(502);
    expect(response.headers.get("location")).toBeNull();
  });

  test("logs a failed TMDB episode lookup and still serves the MetaHub still", async () => {
    const imdbId = nextImdbId();
    mockFetch((url) => {
      if (url.hostname === "episodes.metahub.space") return new Response(new Uint8Array(stillJpeg));
      throw new TypeError("fetch failed");
    });
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.join(" "));
    try {
      const response = await handleEpisodeRequest(request(), profile(true), { imdbId, season: 1, episode: 2 });
      expect(response.status).toBe(200);
      expect(warnings.some((line) => line.includes("episode facts failed") && line.includes(imdbId))).toBe(true);
    } finally {
      console.warn = warn;
    }
  });

  test("past the render budget it serves the plain still briefly, then 429 past the proxy budget, never a redirect", async () => {
    process.env.POLIS_POSTER_RENDERS_PER_CLIENT_PER_MIN = "1";
    const client = "192.0.2.250";
    const tmdb = tmdbSeries(91004, "/still91004.jpg");
    mockFetch((url) => (url.hostname === "image.tmdb.org" ? new Response(new Uint8Array(stillJpeg)) : tmdb(url)));

    const rendered = await handleEpisodeRequest(request(client), profile(true), { imdbId: nextImdbId(), season: 1, episode: 2 });
    expect(rendered.status).toBe(200);

    const plain = await handleEpisodeRequest(request(client), profile(true), { imdbId: nextImdbId(), season: 1, episode: 2 });
    expect(plain.status).toBe(200);
    expect(plain.headers.get("cache-control")).toBe("public, max-age=600");
    expect(new Uint8Array(await plain.arrayBuffer())).toEqual(new Uint8Array(stillJpeg));

    const limited = await handleEpisodeRequest(request(client), profile(true), { imdbId: nextImdbId(), season: 1, episode: 2 });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("location")).toBeNull();
  });

  test("a failed overlay serves the plain still with a short cache and reuses it past the budget", async () => {
    process.env.POLIS_POSTER_RENDERS_PER_CLIENT_PER_MIN = "1";
    const client = "192.0.2.251";
    const brokenJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64, 2)]);
    const tmdb = tmdbSeries(91005, "/still91005.jpg");
    mockFetch((url) => (url.hostname === "image.tmdb.org" ? new Response(new Uint8Array(brokenJpeg)) : tmdb(url)));
    const warn = console.warn;
    console.warn = () => {};
    try {
      const imdbId = nextImdbId();
      const first = await handleEpisodeRequest(request(client), profile(true), { imdbId, season: 1, episode: 2 });
      expect(first.status).toBe(200);
      expect(first.headers.get("cache-control")).toBe("public, max-age=600");
      await new Promise((resolve) => setTimeout(resolve, 50));
      fetched.length = 0;

      const reused = await handleEpisodeRequest(request(client), profile(true), { imdbId, season: 1, episode: 2 });
      expect(reused.status).toBe(200);
      expect(new Uint8Array(await reused.arrayBuffer())).toEqual(new Uint8Array(brokenJpeg));
      expect(fetched.some((url) => url.includes("image.tmdb.org"))).toBe(false);
    } finally {
      console.warn = warn;
    }
  });
});
