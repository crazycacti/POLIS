import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { POST } from "@/app/api/preview/catalog-art/route";
import { onePosterPerTitle } from "@/lib/preview-catalog-art";
import { parseCatalogArt } from "@/lib/preview-catalog-art-list";

const CALLER_KEY = "0123456789abcdef".repeat(2);
const CATALOG_COUNT = 10;
const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
let root = "";
let requests: URL[] = [];
let imageStatus = 200;

function ask(body: unknown, client: string): Promise<Response> {
  return POST(
    new Request("http://localhost/api/preview/catalog-art", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": client },
      body: JSON.stringify(body),
    }),
  );
}

async function artOf(res: Response): Promise<Record<string, string>> {
  return ((await res.json()) as { art: Record<string, string> }).art;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "polis-catalog-art-"));
  process.env.POLIS_CACHE_DIR = root;
  delete process.env.TMDB_API_KEY;
  delete process.env.TMDB_ACCESS_TOKEN;
  requests = [];
  imageStatus = 200;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url);
    if (url.hostname === "image.tmdb.org") return new Response(url.pathname, { status: imageStatus });
    return Response.json({
      results: [
        { id: 99, poster_path: null },
        ...Array.from({ length: 20 }, (_, index) => ({ id: index, poster_path: `/p${index}${url.pathname.includes("tv") ? "t" : "m"}.jpg` })),
      ],
    });
  }) as typeof fetch;
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

describe("POST /api/preview/catalog-art", () => {
  test("gives every tmdb catalog its own poster and serves the next caller from cache without a key", async () => {
    const art = await artOf(await ask({ tmdbKey: CALLER_KEY }, "10.2.0.1"));
    expect(Object.keys(art)).toHaveLength(CATALOG_COUNT);
    expect(new Set(Object.values(art)).size).toBe(CATALOG_COUNT);
    expect(parseCatalogArt(art)).toEqual(art);
    const cold = requests.length;
    expect(await artOf(await ask({}, "10.2.0.2"))).toEqual(art);
    expect(requests).toHaveLength(cold);
  });

  test("never sends the key to the image host", async () => {
    process.env.POLIS_CACHE_DIR = path.join(root, "fresh");
    await ask({ tmdbKey: CALLER_KEY }, "10.2.0.3");
    const images = requests.filter((url) => url.hostname === "image.tmdb.org");
    expect(images).toHaveLength(CATALOG_COUNT);
    expect(images.some((url) => url.href.includes(CALLER_KEY))).toBe(false);
  });

  test("calls nobody without a key", async () => {
    expect(await artOf(await ask({}, "10.2.0.4"))).toEqual({});
    expect(requests).toHaveLength(0);
  });

  test("does not cache a failed image as an answer", async () => {
    imageStatus = 500;
    expect(await artOf(await ask({ tmdbKey: CALLER_KEY }, "10.2.0.5"))).toEqual({});
    imageStatus = 200;
    expect(Object.keys(await artOf(await ask({ tmdbKey: CALLER_KEY }, "10.2.0.5")))).toHaveLength(CATALOG_COUNT);
  });

  test("limits requests per client", async () => {
    process.env.POLIS_CATALOG_ART_PER_CLIENT_PER_MIN = "1";
    expect((await ask({}, "10.2.0.6")).status).toBe(200);
    expect((await ask({}, "10.2.0.6")).status).toBe(429);
  });
});

test("a title already shown is skipped even when another list gives it a different poster", () => {
  const film = { title: "movie:1", posterPath: "/a.jpg" };
  const sameFilm = { title: "movie:1", posterPath: "/other.jpg" };
  const next = { title: "movie:2", posterPath: "/b.jpg" };
  expect(onePosterPerTitle([[film], [sameFilm, next], [sameFilm]])).toEqual(["/a.jpg", "/b.jpg", null]);
});

test("parseCatalogArt keeps only jpeg data images", () => {
  expect(parseCatalogArt({ a: "https://example.com/x.jpg", b: "data:text/html;base64,AAAA" })).toBeNull();
  expect(parseCatalogArt(null)).toBeNull();
});
