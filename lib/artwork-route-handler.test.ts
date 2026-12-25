import { afterEach, describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";

import { handleBackdropRequest, handleLogoRequest } from "@/lib/artwork-route-handler";

const savedLimit = process.env.POLIS_POSTER_RENDERS_PER_CLIENT_PER_MIN;

afterEach(() => {
  if (savedLimit === undefined) delete process.env.POLIS_POSTER_RENDERS_PER_CLIENT_PER_MIN;
  else process.env.POLIS_POSTER_RENDERS_PER_CLIENT_PER_MIN = savedLimit;
});

describe("artwork routes", () => {
  it("limit how many new backdrops one client can start a minute", async () => {
    process.env.POLIS_POSTER_RENDERS_PER_CLIENT_PER_MIN = "1";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL): Promise<Response> =>
      Response.json({ movie_results: [], tv_results: [] })) as typeof fetch;
    try {
      const request = (imdbId: string) =>
        new NextRequest(`http://localhost:3050/backdrop/imdb/default/${imdbId}.jpg?api_key=artwork-limit-test-key`, {
          headers: { "x-forwarded-for": "203.0.113.77" },
        });
      const first = await handleBackdropRequest(request("tt5550001"), "tt5550001", null);
      expect(first.status).toBe(404);
      const second = await handleBackdropRequest(request("tt5550002"), "tt5550002", null);
      expect(second.status).toBe(429);
      expect(second.headers.get("retry-after")).not.toBeNull();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  for (const [name, handle] of [["backdrop", handleBackdropRequest], ["logo", handleLogoRequest]] as const) {
    it(`answers 502 for a ${name} whose image host is down, not a missing file`, async () => {
      const realFetch = globalThis.fetch;
      const realWarn = console.warn;
      console.warn = () => {};
      const imdbId = `tt55501${name.length}`;
      globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.hostname === "image.tmdb.org") return new Response("down", { status: 503 });
        if (url.pathname.startsWith("/3/find/")) return Response.json({ movie_results: [{ id: 5550100 + name.length }], tv_results: [] });
        return Response.json({
          title: "Host down",
          backdrop_path: "/down-backdrop.jpg",
          images: { logos: [{ file_path: "/down-logo.png", iso_639_1: "en" }] },
        });
      }) as typeof fetch;
      try {
        const response = await handle(
          new NextRequest(`http://localhost:3050/${name}/imdb/default/${imdbId}.jpg?api_key=artwork-outage-test-key`, {
            headers: { "x-forwarded-for": "203.0.113.78" },
          }),
          imdbId,
          null,
        );
        expect(response.status).toBe(502);
        expect(response.headers.get("cache-control")).toBe("public, max-age=60");
        expect(response.headers.get("access-control-allow-origin")).toBe("*");
      } finally {
        globalThis.fetch = realFetch;
        console.warn = realWarn;
      }
    });
  }
});
