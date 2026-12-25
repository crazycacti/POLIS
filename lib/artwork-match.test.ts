import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { pickAnimeMatchByYear } from "@/lib/anime-artwork-match";
import { resolvePosterImageCandidates } from "@/lib/artwork-poster";
import { pickFanartPoster } from "@/lib/fanart-client";
import { fetchJikanPosterUrl } from "@/lib/jikan-client";
import type { PosterArtworkFallback, PosterArtworkMovieSource } from "@/lib/poster-query";
import { rankLogoPaths, resolveTitleForArtwork } from "@/lib/tmdb-resolve";

const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
const credential = { kind: "api_key", key: "artwork-match-key" } as const;
const ANIMATION = { id: 16, name: "Animación" };
const DRAMA = { id: 18, name: "Drama" };
const PAST_OTHER_TESTS_PAUSES_MS = 60 * 60 * 1000;
const ANIME_HOSTS = new Set(["graphql.anilist.co", "kitsu.app", "api.jikan.moe"]);
let root = "";
let requests: URL[] = [];
let respond: (url: URL) => Response;

beforeEach(async () => {
  setSystemTime(new Date(Date.now() + PAST_OTHER_TESTS_PAUSES_MS));
  root = await mkdtemp(path.join(tmpdir(), "polis-match-"));
  process.env.POLIS_CACHE_DIR = root;
  requests = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url);
    return respond(url);
  }) as typeof fetch;
});

afterEach(async () => {
  setSystemTime();
  await new Promise((resolve) => setTimeout(resolve, 20));
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

const animeRequests = () => requests.filter((url) => ANIME_HOSTS.has(url.hostname)).length;

async function moviePoster(params: {
  tmdbId: number;
  genre: { id: number; name: string } | null;
  source: PosterArtworkMovieSource;
  fallback?: PosterArtworkFallback;
  animeYear?: number;
}) {
  respond = (url) => {
    if (url.hostname === "graphql.anilist.co") {
      const media = [{ id: 1, startDate: { year: params.animeYear ?? 2023 }, coverImage: { large: "https://s4.anilist.co/a.jpg" } }];
      return Response.json({ data: { Page: { media } } });
    }
    if (ANIME_HOSTS.has(url.hostname)) return Response.json({ data: [] });
    return Response.json({
      title: `Title ${params.tmdbId}`,
      release_date: "2023-08-31",
      genres: params.genre ? [params.genre] : [],
      images: { posters: [{ file_path: "/live.jpg", iso_639_1: "en" }] },
    });
  };
  const resolved = await resolveTitleForArtwork("tt0000077", credential, "en-US", {
    stremioType: "movie",
    tmdbId: params.tmdbId,
  });
  if (!resolved) throw new Error("fixture title did not resolve");
  const { candidates } = await resolvePosterImageCandidates({
    resolved,
    imdbId: resolved.imdbId,
    credential,
    language: "en-US",
    artworkSource: params.source,
    artworkMovie: params.source,
    artworkFallback: params.fallback ?? "tmdb",
    fanartApiKey: null,
    tvdbCredentials: null,
    tvdbId: null,
  });
  return candidates.map((candidate) => candidate.url);
}

describe("anime art sources", () => {
  for (const source of ["anilist", "kitsu", "mal"] as const) {
    test(`${source} is not asked about a live-action title`, async () => {
      expect(await moviePoster({ tmdbId: 7701, genre: DRAMA, source })).toEqual(["https://image.tmdb.org/t/p/w780/live.jpg"]);
      expect(animeRequests()).toBe(0);
    });
  }

  test("an animated title is recognized in any TMDB language and gets its anime poster", async () => {
    const urls = await moviePoster({ tmdbId: 7702, genre: ANIMATION, source: "anilist" });
    expect(urls[0]).toBe("https://s4.anilist.co/a.jpg");
  });

  test("a title TMDB has not tagged yet still gets its anime poster", async () => {
    const urls = await moviePoster({ tmdbId: 7705, genre: null, source: "anilist" });
    expect(urls[0]).toBe("https://s4.anilist.co/a.jpg");
  });

  test("a match from another year is not used", async () => {
    const urls = await moviePoster({ tmdbId: 7703, genre: ANIMATION, source: "anilist", animeYear: 1999 });
    expect(urls).toEqual(["https://image.tmdb.org/t/p/w780/live.jpg"]);
  });

  test("a title still gets a TMDB poster when neither chosen source covers it", async () => {
    const urls = await moviePoster({ tmdbId: 7704, genre: DRAMA, source: "anilist", fallback: "tvdb" });
    expect(urls).toEqual(["https://image.tmdb.org/t/p/w780/live.jpg"]);
  });

  test("year matching allows one year of drift and takes the first hit only when the year is unknown", () => {
    const rows = [{ year: 1999 }, { year: 2021 }, { year: null }];
    expect(pickAnimeMatchByYear(rows, "2020")).toEqual({ year: 2021 });
    expect(pickAnimeMatchByYear(rows, "2010")).toBeNull();
    expect(pickAnimeMatchByYear(rows, undefined)).toEqual({ year: 1999 });
  });

  test("a MyAnimeList film is matched by its air date, since its season year is empty", async () => {
    respond = () =>
      Response.json({
        data: [
          { mal_id: 1, year: null, aired: { from: "1988-07-16T00:00:00+00:00" }, images: { jpg: { image_url: "https://cdn.myanimelist.net/1988.jpg" } } },
          { mal_id: 2, year: null, aired: { from: "2016-08-26T00:00:00+00:00" }, images: { jpg: { image_url: "https://cdn.myanimelist.net/2016.jpg" } } },
        ],
      });
    expect((await fetchJikanPosterUrl({ title: "Film Match", releaseYear: "2016" })).url).toBe("https://cdn.myanimelist.net/2016.jpg");
  });
});

describe("artwork language", () => {
  const logos = [
    { file_path: "/en.png", iso_639_1: "en", vote_count: 90 },
    { file_path: "/ja.png", iso_639_1: "ja", vote_count: 40 },
    { file_path: "/none.png", iso_639_1: null, vote_count: 0 },
    { file_path: "/de.png", iso_639_1: "de", vote_count: 0 },
  ];

  test("a title logo in the chosen language comes first", () => {
    expect(rankLogoPaths(logos, "de-DE")).toEqual(["/de.png", "/en.png", "/ja.png", "/none.png"]);
  });

  test("the order for English servers is unchanged", () => {
    expect(rankLogoPaths(logos, "en-US")).toEqual(["/en.png", "/ja.png", "/none.png", "/de.png"]);
  });

  test("artwork lookups pass the chosen language to the logo ranking", async () => {
    respond = () => Response.json({ title: "Sprache", images: { logos } });
    const resolved = await resolveTitleForArtwork("tt0000078", credential, "de-DE", { stremioType: "movie", tmdbId: 7805 });
    expect(resolved?.logoPath).toBe("/de.png");
    expect(resolved?.logoPaths?.[0]).toBe("/de.png");
  });

  const posters = [
    { url: "https://assets.fanart.tv/ru.jpg", lang: "ru" },
    { url: "https://assets.fanart.tv/en.jpg", lang: "en" },
    { url: "https://assets.fanart.tv/de.jpg", lang: "de" },
  ];

  test("fanart without textless art uses the chosen language, then English", () => {
    expect(pickFanartPoster(posters, "de-DE", true)?.url).toBe("https://assets.fanart.tv/de.jpg");
    expect(pickFanartPoster(posters, "fr-FR", true)?.url).toBe("https://assets.fanart.tv/en.jpg");
    expect(pickFanartPoster(posters, "fr-FR", false)?.url).toBe("https://assets.fanart.tv/en.jpg");
  });
});
