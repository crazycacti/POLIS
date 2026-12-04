import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { clearCatalogResumePoints, fetchPolisCatalogMetas } from "@/lib/stremio-catalog-fetch";
import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";
import { UPSTREAM_PROVIDER_POLICIES } from "@/lib/upstream-guard";

const liveMdblistKey = process.env.POLIS_LIVE_TESTS === "1" ? process.env.MDBLIST_API_KEY?.trim() : undefined;

describe.skipIf(!liveMdblistKey)("fetchMdblistCatalogMetas against live MDBList", () => {
  it("returns metas for a public list", async () => {
    const apiKey = liveMdblistKey ?? "";

    // Hard-coded list ids get deleted upstream; pick a current public movie list instead.
    const topUrl = new URL("https://api.mdblist.com/lists/top");
    topUrl.searchParams.set("apikey", apiKey);
    const top = (await (await fetch(topUrl)).json()) as { id?: number; mediatype?: string; items?: number }[];
    const list = top.find((row) => row.mediatype === "movie" && (row.items ?? 0) > 0);
    expect(list?.id).toBeDefined();

    const def: PolisCatalogDefinition = {
      id: `mdblist-list-${list!.id}-movie`,
      type: "movie",
      name: "Top list",
      provider: { kind: "mdblist", list: "list", listId: String(list!.id) },
    };

    const metas = await fetchPolisCatalogMetas({
      type: "movie",
      catalogId: def.id,
      credential: null,
      mdblistApiKey: apiKey,
      language: "en-US",
      publicBase: "http://localhost:3050/test",
      extra: new URLSearchParams(),
      catalogDefinitions: [def],
    });

    expect(metas.length).toBeGreaterThan(0);
    expect(metas[0]?.id.startsWith("tt")).toBe(true);
  });
});

describe("mapWithConcurrency", () => {
  it("keeps order and never runs more than the limit at once", async () => {
    const { mapWithConcurrency } = await import("@/lib/stremio-catalog-fetch");
    let active = 0;
    let peak = 0;
    const out = await mapWithConcurrency([5, 1, 4, 2, 3], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, n));
      active -= 1;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });
});

describe("tmdb catalog pages", () => {
  const MISSING_IMDB_ID = 5;
  const REPEATED_ROW = 30;
  const REPEATED_ID = 3;
  const TMDB_PAGES = 40;
  const listPagesRequested: number[] = [];
  const def: PolisCatalogDefinition = {
    id: "tmdb-trending",
    type: "movie",
    name: "Trending",
    provider: { kind: "tmdb", list: "trending" },
  };

  const pacedTmdbWindows = UPSTREAM_PROVIDER_POLICIES.tmdb.windows;
  beforeAll(() => {
    UPSTREAM_PROVIDER_POLICIES.tmdb.windows = [{ limit: 100_000, windowMs: 1_000 }];
  });
  afterAll(() => {
    UPSTREAM_PROVIDER_POLICIES.tmdb.windows = pacedTmdbWindows;
  });

  beforeEach(() => {
    clearCatalogResumePoints();
    listPagesRequested.length = 0;
  });

  function titleAt(position: number): string {
    if (position <= 4) return `tt${1000000 + position}`;
    if (position <= 28) return `tt${1000000 + position + 1}`;
    return `tt${1000000 + position + 2}`;
  }

  async function page(
    skip: number,
    options: { failingExternalId?: number; posterQueryString?: string; onIncomplete?: () => void } = {},
  ) {
    const { failingExternalId, posterQueryString, onIncomplete } = options;
    const realFetch = globalThis.fetch;
    const savedCacheFlag = process.env.POLIS_CACHE_DISABLE;
    process.env.POLIS_CACHE_DISABLE = "1";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const external = /\/movie\/(\d+)\/external_ids$/.exec(url.pathname);
      if (external) {
        const id = Number(external[1]);
        if (id === failingExternalId) throw new TypeError("network down");
        return Response.json({ imdb_id: id === MISSING_IMDB_ID ? null : `tt${1000000 + id}` });
      }
      const tmdbPage = Number(url.searchParams.get("page"));
      listPagesRequested.push(tmdbPage);
      const results = Array.from({ length: 20 }, (_, i) => {
        const row = (tmdbPage - 1) * 20 + i + 1;
        return { id: row === REPEATED_ROW ? REPEATED_ID : row, title: "T" };
      });
      return Response.json({ results, total_pages: TMDB_PAGES });
    }) as typeof fetch;
    try {
      return await fetchPolisCatalogMetas({
        type: "movie",
        catalogId: def.id,
        credential: { kind: "api_key", key: "test" },
        mdblistApiKey: null,
        language: "en-US",
        publicBase: "http://localhost:3050",
        extra: new URLSearchParams(skip ? { skip: String(skip) } : {}),
        catalogDefinitions: [def],
        posterQueryString,
        onIncomplete,
      });
    } finally {
      globalThis.fetch = realFetch;
      if (savedCacheFlag == null) delete process.env.POLIS_CACHE_DISABLE;
      else process.env.POLIS_CACHE_DISABLE = savedCacheFlag;
    }
  }

  it("marks every preview landscape when the poster query asks for it", async () => {
    const metas = await page(0, { posterQueryString: "rating=1&shape=landscape" });
    expect(metas.length).toBeGreaterThan(0);
    expect(metas.every((m) => m.posterShape === "landscape")).toBe(true);
    expect(metas[0]?.poster).toContain("shape=landscape");
  });

  it("keeps previews portrait by default", async () => {
    const metas = await page(0);
    expect(metas.every((m) => m.posterShape === "poster")).toBe(true);
  });

  it("returns a full page of 100 titles and skips ones without an imdb id", async () => {
    const metas = await page(0);
    expect(metas).toHaveLength(100);
    expect(metas.map((m) => m.id)).not.toContain(`tt${1000000 + MISSING_IMDB_ID}`);
    expect(metas[0]?.id).toBe("tt1000001");
    expect(metas.at(-1)?.id).toBe(titleAt(100));
    expect(metas[0]?.poster).toContain("trend_rank=1");
  });

  it("continues after the last title sent, without repeating one", async () => {
    const first = await page(0);
    const second = await page(100);
    expect(second[0]?.id).toBe(titleAt(101));
    expect(second.filter((m) => first.some((f) => f.id === m.id))).toEqual([]);
    expect(second.at(-1)?.id).toBe(titleAt(200));
    expect((await page(7))[0]?.id).toBe(titleAt(8));
  });

  it("resumes the next page where the last one stopped instead of walking from the first TMDB page", async () => {
    await page(0);
    listPagesRequested.length = 0;
    await page(100);
    expect(listPagesRequested[0]).toBe(6);
  });

  it("scrolls past the exact skip limit to the end of the list with no repeated or skipped titles", async () => {
    const TITLES_IN_LIST = TMDB_PAGES * 20 - 2;
    const sent: string[] = [];
    const pageSizes: number[] = [];
    for (let skip = 0; pageSizes.at(-1) !== 0 && skip <= TITLES_IN_LIST; skip = sent.length) {
      const metas = await page(skip);
      pageSizes.push(metas.length);
      sent.push(...metas.map((m) => m.id));
    }
    expect(pageSizes).toEqual([100, 100, 100, 100, 100, 100, 100, 98, 0]);
    expect(sent).toEqual(Array.from({ length: TITLES_IN_LIST }, (_, i) => titleAt(i + 1)));
  });

  it("walks from the start for a skip within the exact limit when no page led there", async () => {
    expect((await page(220))[0]?.id).toBe(titleAt(221));
  });

  it("does not save a resume point from a page with a failed title lookup", async () => {
    const realWarn = console.warn;
    console.warn = () => {};
    try {
      await page(0, { failingExternalId: 2 });
    } finally {
      console.warn = realWarn;
    }
    listPagesRequested.length = 0;
    const second = await page(100);
    expect(listPagesRequested[0]).toBe(1);
    expect(second[0]?.id).toBe(titleAt(101));
  });

  it("falls back to the raw row past the exact skip limit when no page led there", async () => {
    expect((await page(620))[0]?.id).toBe("tt1000621");
  });

  it("reports a page as incomplete when a title lookup fails, so it is not cached", async () => {
    const realWarn = console.warn;
    console.warn = () => {};
    let incomplete = false;
    try {
      await page(0, { failingExternalId: 2, onIncomplete: () => (incomplete = true) });
    } finally {
      console.warn = realWarn;
    }
    expect(incomplete).toBe(true);
  });

  it("reports a full page as complete", async () => {
    let incomplete = false;
    await page(0, { onIncomplete: () => (incomplete = true) });
    expect(incomplete).toBe(false);
  });

  it("drops a row whose external id request throws and keeps the rest of the page", async () => {
    const FAILING_ID = 2;
    const realWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const metas = await page(0, { failingExternalId: FAILING_ID });
      expect(metas).toHaveLength(100);
      expect(metas.map((m) => m.id)).not.toContain(`tt${1000000 + FAILING_ID}`);
      expect(warnings.filter((w) => w.includes("tmdb catalog rows failed"))).toHaveLength(1);
      expect(warnings.join("\n")).not.toContain("api_key=test");
    } finally {
      console.warn = realWarn;
    }
  });
});

describe("mdblist catalog failures", () => {
  it("returns no titles and logs the failure without the api key when the request throws", async () => {
    const apiKey = "secret-test-key";
    const def: PolisCatalogDefinition = {
      id: "mdblist-watchlist-movie",
      type: "movie",
      name: "Watchlist",
      provider: { kind: "mdblist", list: "watchlist" },
    };
    const realFetch = globalThis.fetch;
    const realWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
      throw new TypeError(`failed to reach ${input instanceof Request ? input.url : String(input)}`);
    }) as typeof fetch;
    try {
      const metas = await fetchPolisCatalogMetas({
        type: "movie",
        catalogId: def.id,
        credential: null,
        mdblistApiKey: apiKey,
        language: "en-US",
        publicBase: "http://localhost:3050",
        extra: new URLSearchParams(),
        catalogDefinitions: [def],
      });
      expect(metas).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(def.id);
      expect(warnings[0]).not.toContain(apiKey);
    } finally {
      globalThis.fetch = realFetch;
      console.warn = realWarn;
    }
  });
});

describe("mdblist catalog rate limits", () => {
  it("stops calling MDBList for that key after a 429", async () => {
    const def: PolisCatalogDefinition = {
      id: "mdblist-watchlist-movie",
      type: "movie",
      name: "Watchlist",
      provider: { kind: "mdblist", list: "watchlist" },
    };
    const realFetch = globalThis.fetch;
    const realWarn = console.warn;
    let calls = 0;
    console.warn = () => {};
    globalThis.fetch = (async (_input: RequestInfo | URL): Promise<Response> => {
      calls += 1;
      return new Response("{}", { status: 429, headers: { "retry-after": "600" } });
    }) as typeof fetch;
    try {
      const request = () =>
        fetchPolisCatalogMetas({
          type: "movie",
          catalogId: def.id,
          credential: null,
          mdblistApiKey: "catalog-429-key",
          language: "en-US",
          publicBase: "http://localhost:3050",
          extra: new URLSearchParams(),
          catalogDefinitions: [def],
        });
      expect(await request()).toEqual([]);
      expect(await request()).toEqual([]);
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
      console.warn = realWarn;
    }
  });
});

describe("mdblist list rows", () => {
  it("keeps only rows of the catalog's type from a flat list", async () => {
    const def: PolisCatalogDefinition = {
      id: "mdblist-list-424242-movie",
      type: "movie",
      name: "Mixed list",
      provider: { kind: "mdblist", list: "list", listId: "424242" },
    };
    const realFetch = globalThis.fetch;
    const requested: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
      requested.push(input instanceof Request ? input.url : String(input));
      return Response.json([
        { title: "A Movie", mediatype: "movie", imdb_id: "tt0000101" },
        { title: "A Show", mediatype: "show", imdb_id: "tt0000102" },
        { title: "Untyped", imdb_id: "tt0000103" },
      ]);
    }) as typeof fetch;
    try {
      const metas = await fetchPolisCatalogMetas({
        type: "movie",
        catalogId: def.id,
        credential: null,
        mdblistApiKey: "mixed-list-key",
        language: "en-US",
        publicBase: "http://localhost:3050",
        extra: new URLSearchParams(),
        catalogDefinitions: [def],
      });
      expect(metas.map((m) => m.id)).toEqual(["tt0000101", "tt0000103"]);
      expect(new URL(requested[0]!).pathname).toBe("/lists/424242/items");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("mdblist list paging", () => {
  const def: PolisCatalogDefinition = {
    id: "mdblist-list-777-movie",
    type: "movie",
    name: "Paged list",
    provider: { kind: "mdblist", list: "list", listId: "777" },
  };

  beforeEach(() => clearCatalogResumePoints());

  async function listPage(skip: number, apiKey: string, requested: URL[]) {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requested.push(url);
      const cursor = url.searchParams.get("cursor");
      if (cursor === "page-2") {
        return Response.json({
          movies: [{ title: "C", imdb_id: "tt0000203" }],
          shows: [],
          pagination: { has_more: false },
        });
      }
      return Response.json({
        movies: [
          { title: "A", imdb_id: "tt0000201" },
          { title: "B", imdb_id: "tt0000202" },
        ],
        shows: [{ title: "Show", imdb_id: "tt0000299" }],
        pagination: { has_more: true, next_cursor: "page-2" },
      });
    }) as typeof fetch;
    try {
      return await fetchPolisCatalogMetas({
        type: "movie",
        catalogId: def.id,
        credential: null,
        mdblistApiKey: apiKey,
        language: "en-US",
        publicBase: "http://localhost:3050",
        extra: new URLSearchParams(skip ? { skip: String(skip) } : {}),
        catalogDefinitions: [def],
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  it("follows MDBList's next cursor for the next page and stops after the last page", async () => {
    const requested: URL[] = [];
    const first = await listPage(0, "cursor-key-a", requested);
    const second = await listPage(first.length, "cursor-key-a", requested);
    const third = await listPage(first.length + second.length, "cursor-key-a", requested);
    expect(first.map((m) => m.id)).toEqual(["tt0000201", "tt0000202"]);
    expect(second.map((m) => m.id)).toEqual(["tt0000203"]);
    expect(third).toEqual([]);
    expect(requested).toHaveLength(2);
    expect(requested[1]?.searchParams.get("cursor")).toBe("page-2");
    expect(requested[1]?.searchParams.has("offset")).toBe(false);
  });

  it("does not reuse another key's cursor and falls back to an offset", async () => {
    const requested: URL[] = [];
    await listPage(0, "cursor-key-b", requested);
    await listPage(2, "cursor-key-c", requested);
    expect(requested[1]?.searchParams.get("offset")).toBe("2");
    expect(requested[1]?.searchParams.has("cursor")).toBe(false);
  });
});
