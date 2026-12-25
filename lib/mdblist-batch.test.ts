import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

import { fetchMdblistMediaInfo } from "@/lib/mdblist-client";
import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";
import { posterArtworkCacheKey } from "@/lib/poster-artwork-cache";
import { handleStremioCatalogRequest } from "@/lib/stremio-handlers";
import { createPolisConfig } from "@/lib/polis-config-store";
import { parsePosterOverlayQuery } from "@/lib/poster-query";
import { UPSTREAM_PROVIDER_POLICIES } from "@/lib/upstream-guard";
import { clearCatalogResumePoints, fetchPolisCatalogMetas } from "@/lib/stremio-catalog-fetch";

const NO_IMDB_ID = 7;
const UNKNOWN_TO_MDBLIST = 9;
const FIRST_PAGE_TITLES = 100;
const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
const imdbFor = (tmdbId: number) => `tt${1000000 + tmdbId}`;
let root = "";
let batches: unknown[][] = [];
let singles: string[] = [];
let externalIds = 0;
let batchStatus = 200;
let batchDelayMs = 0;
let strangers: { tmdb: number; imdb: string }[] = [];
let externalIdsDown = false;

const pacedTmdbWindows = UPSTREAM_PROVIDER_POLICIES.tmdb.windows;
beforeAll(() => {
  UPSTREAM_PROVIDER_POLICIES.tmdb.windows = [{ limit: 100_000, windowMs: 1_000 }];
});
afterAll(() => {
  UPSTREAM_PROVIDER_POLICIES.tmdb.windows = pacedTmdbWindows;
});

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "polis-batch-"));
  process.env.POLIS_CACHE_DIR = root;
  delete process.env.POLIS_CACHE_DISABLE;
  clearCatalogResumePoints();
  batches = [];
  singles = [];
  externalIds = 0;
  batchStatus = 200;
  batchDelayMs = 0;
  strangers = [];
  externalIdsDown = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "api.mdblist.com" && url.pathname.endsWith("/items")) {
      return Response.json({ movies: Array.from({ length: 30 }, (_, i) => ({ imdb_id: imdbFor(i + 1), title: "T", mediatype: "movie" })) });
    }
    if (url.hostname === "api.mdblist.com" && init?.method === "POST") {
      const { ids } = JSON.parse(String(init.body)) as { ids: (number | string)[] };
      batches.push(ids);
      if (batchDelayMs) await new Promise((resolve) => setTimeout(resolve, batchDelayMs));
      if (batchStatus !== 200) return new Response("{}", { status: batchStatus });
      return Response.json(
        ids
          .map((id) => (typeof id === "number" ? id : Number(id.slice(2)) - 1000000))
          .filter((id) => id !== NO_IMDB_ID && id !== UNKNOWN_TO_MDBLIST)
          .map((tmdb) => ({ tmdb, imdb: imdbFor(tmdb) }))
          .concat(strangers)
          .map((titleIds) => ({
            ids: titleIds,
            ratings: [
              { source: "imdb", value: 7.1, score: 71 },
              { source: "letterboxd", value: 9, score: 90 },
            ],
            keywords: [{ name: "certified-fresh" }],
          })),
      );
    }
    if (url.hostname === "api.mdblist.com") {
      singles.push(url.pathname);
      return Response.json({ ratings: [{ source: "imdb", value: 5 }] });
    }
    const external = /\/movie\/(\d+)\/external_ids$/.exec(url.pathname);
    if (external) {
      externalIds += 1;
      if (externalIdsDown) throw new TypeError("network down");
      const id = Number(external[1]);
      return Response.json({ imdb_id: id === NO_IMDB_ID ? null : imdbFor(id) });
    }
    const page = Number(url.searchParams.get("page"));
    return Response.json({
      total_pages: 40,
      results: Array.from({ length: 20 }, (_, i) => ({ id: (page - 1) * 20 + i + 1, title: "T" })),
    });
  }) as typeof fetch;
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

const popular: PolisCatalogDefinition = { id: "tmdb-popular", type: "movie", name: "Popular", provider: { kind: "tmdb", list: "popular" } };
const list: PolisCatalogDefinition = { id: "mdb-list", type: "movie", name: "List", provider: { kind: "mdblist", list: "list", listId: "12" } };

function catalog(def: PolisCatalogDefinition, apiKey: string) {
  return fetchPolisCatalogMetas({
    type: "movie",
    catalogId: def.id,
    credential: { kind: "api_key", key: "tmdb-batch" },
    mdblistApiKey: apiKey,
    language: "en-US",
    publicBase: "http://localhost:3050",
    extra: new URLSearchParams(),
    catalogDefinitions: [def],
    ratingsKey: { apiKey },
  });
}

function withoutTitles(base: typeof fetch, keep: number): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await base(input, init);
    if (init?.method !== "POST") return response;
    return Response.json(((await response.json()) as unknown[]).slice(0, keep));
  }) as typeof fetch;
}

const rating = (tmdbId: number, apiKey: string) =>
  fetchMdblistMediaInfo({ imdbId: imdbFor(tmdbId), stremioType: "movie", apiKey });

describe("MDBList batches", () => {
  test("one request gives a TMDB catalog its ids and its ratings", async () => {
    const metas = await catalog(popular, "batch-ok");
    expect(metas).toHaveLength(FIRST_PAGE_TITLES);
    expect(metas[0]?.id).toBe(imdbFor(1));
    expect(metas.map((meta) => meta.id)).toContain(imdbFor(UNKNOWN_TO_MDBLIST));
    expect(metas.map((meta) => meta.id)).not.toContain(imdbFor(NO_IMDB_ID));
    expect(batches).toHaveLength(1);
    expect(externalIds).toBe(2);
    const { info } = await rating(1, "batch-ok");
    expect(info).toMatchObject({ ratings: { imdb: 7.1, letterboxd: 9 }, keywordNames: ["certified-fresh"] });
    expect(singles).toEqual([]);
  });

  test("a rebuilt catalog asks for nothing it already knows", async () => {
    const first = await catalog(popular, "batch-again");
    expect(await catalog(popular, "batch-again")).toEqual(first);
    expect(batches).toHaveLength(1);
    expect(externalIds).toBe(2);
  });

  test("a failed batch falls back to single lookups", async () => {
    batchStatus = 503;
    const metas = await catalog(popular, "batch-down");
    expect(metas).toHaveLength(FIRST_PAGE_TITLES);
    expect(externalIds).toBeGreaterThanOrEqual(FIRST_PAGE_TITLES);
    expect((await rating(1, "batch-down")).info?.ratings).toEqual({ imdb: 5 });
  });

  test("a slow batch holds up one catalog briefly and the next not at all", async () => {
    batchDelayMs = 4_000;
    const start = performance.now();
    expect(await catalog(list, "batch-slow")).toHaveLength(30);
    expect(performance.now() - start).toBeLessThan(3_500);
    await catalog(popular, "batch-slow");
    expect(batches).toHaveLength(1);
  }, 10_000);

  test("titles MDBList does not know stop asking for another batch", async () => {
    globalThis.fetch = withoutTitles(globalThis.fetch, 15);
    await catalog(list, "batch-gaps");
    await catalog(list, "batch-gaps");
    expect(batches).toHaveLength(1);
  });

  test("a record nobody asked for is ignored", async () => {
    strangers = [{ tmdb: 999_999, imdb: "tt9999999" }];
    await catalog(popular, "batch-stranger");
    const lookup = await fetchMdblistMediaInfo({ imdbId: "tt9999999", stremioType: "movie", apiKey: "batch-stranger" });
    expect(lookup.info?.ratings).toEqual({ imdb: 5 });
  });

  test("id lookups stop for a moment once TMDB keeps failing", async () => {
    batchStatus = 503;
    externalIdsDown = true;
    expect(await catalog(popular, "batch-stall")).toEqual([]);
    expect(externalIds).toBeLessThan(FIRST_PAGE_TITLES / 2);
  });

  test("a list catalog loads its ratings in one request", async () => {
    const metas = await catalog(list, "batch-list");
    expect(metas).toHaveLength(30);
    expect(batches).toEqual([metas.map((meta) => meta.id)]);
    expect((await rating(2, "batch-list")).info?.ratings).toEqual({ imdb: 7.1, letterboxd: 9 });
    expect(singles).toEqual([]);
  });

  test.each([
    ["rating=1&rating_src=tmdb&trend=0&quality=0&age=0", 0],
    ["rating=1&rating_src=imdb&trend=0&quality=0&age=0", 1],
  ])("a profile look of %s sends %i batches", async (query, expected) => {
    process.env.POLIS_SESSION_SECRET = "test-session-secret-0123456789abcdef";
    const { id } = createPolisConfig({
      overlay: parsePosterOverlayQuery(new URLSearchParams(query)),
      integrator: { tmdbSecret: "0123456789abcdef0123456789abcdef", mdblistApiKey: `look-key-${expected}-12345` },
      catalogs: [popular],
      passwordHash: "scrypt:a:b",
    });
    const request = new NextRequest(`http://polis.test/${id}/catalog/movie/tmdb-popular.json?skip=100`);
    const response = await handleStremioCatalogRequest(request, id, "movie", "tmdb-popular");
    expect(((await response.json()) as { metas: unknown[] }).metas).toHaveLength(FIRST_PAGE_TITLES);
    expect(batches).toHaveLength(expected);
  });
});

test("landscape art drawn from the portrait follows the portrait settings", () => {
  const base = { imdbId: "tt1", language: "en-US", configId: "c", artworkMovie: "tmdb", artworkFallback: "tmdb", logoOnPoster: true, posterShape: "landscape" } as const;
  const key = posterArtworkCacheKey({ ...base, artwork: "tmdb" } as Parameters<typeof posterArtworkCacheKey>[0]);
  expect(posterArtworkCacheKey({ ...base, artwork: "fanart" } as Parameters<typeof posterArtworkCacheKey>[0])).not.toBe(key);
  expect(posterArtworkCacheKey({ ...base, artwork: "tmdb", logoOnPoster: false } as Parameters<typeof posterArtworkCacheKey>[0])).not.toBe(key);
});
