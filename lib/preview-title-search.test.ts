import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { POST } from "@/app/api/preview/search/route";
import { parsePreviewSearchTitles } from "@/lib/preview-title-list";
import { cleanTitleSearch, TITLE_SEARCH_LIMIT, TITLE_SEARCH_MAX_CHARS } from "@/lib/preview-title-search";

const CALLER_KEY = "0123456789abcdef".repeat(2);
const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
let root = "";
let requests: URL[] = [];
let searchStatus = 200;

const ROWS = [
  { id: 1, media_type: "tv", name: "The Bear", first_air_date: "2022-06-23" },
  { id: 2, media_type: "person", name: "Bear Grylls" },
  { id: 3, media_type: "movie", title: "No Imdb", release_date: "" },
  ...Array.from({ length: 10 }, (_, index) => ({ id: 10 + index, media_type: "movie", title: `Bear ${index}` })),
];

function search(body: unknown, client: string): Promise<Response> {
  return POST(
    new Request("http://localhost/api/preview/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": client },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "polis-title-search-"));
  process.env.POLIS_CACHE_DIR = root;
  delete process.env.TMDB_API_KEY;
  delete process.env.TMDB_ACCESS_TOKEN;
  requests = [];
  searchStatus = 200;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url);
    if (url.pathname === "/3/search/multi") {
      return searchStatus === 200 ? Response.json({ results: ROWS }) : new Response(null, { status: searchStatus });
    }
    const id = Number(url.pathname.match(/\/(\d+)\/external_ids$/)?.[1]);
    return Response.json({ imdb_id: id === 3 ? null : `tt${2000000 + id}` });
  }) as typeof fetch;
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

describe("cleanTitleSearch", () => {
  test("trims and joins spaces", () => {
    expect(cleanTitleSearch("  the   bear ")).toBe("the bear");
  });

  test("refuses short, long and non-text values", () => {
    expect(cleanTitleSearch("a")).toBeNull();
    expect(cleanTitleSearch("x".repeat(TITLE_SEARCH_MAX_CHARS + 1))).toBeNull();
    expect(cleanTitleSearch({ q: "bear" })).toBeNull();
  });
});

describe("POST /api/preview/search", () => {
  test("returns movies and series that have an imdb id, with the year", async () => {
    const res = await search({ query: "bear one", tmdbKey: CALLER_KEY }, "10.1.0.1");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const titles = parsePreviewSearchTitles(((await res.json()) as { titles: unknown }).titles);
    expect(titles?.[0]).toEqual({ imdbId: "tt2000001", title: "The Bear", type: "series", year: "2022" });
    expect(titles?.some((title) => title.title === "Bear Grylls" || title.title === "No Imdb")).toBe(false);
    expect(titles!.length).toBeLessThanOrEqual(TITLE_SEARCH_LIMIT);
  });

  test("asks for a key when neither the caller nor the server has one", async () => {
    const res = await search({ query: "bear two" }, "10.1.0.2");
    expect(res.status).toBe(401);
    expect(requests).toHaveLength(0);
  });

  test("answers 502 when tmdb fails", async () => {
    searchStatus = 500;
    const res = await search({ query: "bear three", tmdbKey: CALLER_KEY }, "10.1.0.3");
    expect(res.status).toBe(502);
  });

  test("limits searches per client", async () => {
    process.env.POLIS_TITLE_SEARCHES_PER_CLIENT_PER_MIN = "1";
    expect((await search({ query: "bear four", tmdbKey: CALLER_KEY }, "10.1.0.4")).status).toBe(200);
    const blocked = await search({ query: "bear four", tmdbKey: CALLER_KEY }, "10.1.0.4");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});
