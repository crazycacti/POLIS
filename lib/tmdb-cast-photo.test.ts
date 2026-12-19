import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { CAST_LISTING_WINDOW_MS, castPhotoFilesInMeta, rememberListedCastPhotos } from "@/lib/listed-cast-photos";
import { handleCastPhotoRequest } from "@/lib/tmdb-cast-photo";
import type { fetchUpstream } from "@/lib/upstream-fetch";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
let root = "";
const savedEnv = { ...process.env };
let clientCounter = 0;

function request(): Request {
  clientCounter += 1;
  return new Request("https://polis.test/cast/tmdb/a.jpg", {
    headers: { "x-forwarded-for": `198.51.100.${clientCounter % 250}` },
  });
}

function fakeFetch(respond: (url: URL) => Response) {
  const calls: { url: string; redirect: RequestRedirect | undefined }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), redirect: init?.redirect });
    return respond(url);
  }) as typeof fetchUpstream;
  return { fn, calls };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "polis-cast-"));
  process.env.POLIS_CACHE_DIR = root;
  delete process.env.POLIS_CACHE_DISABLE;
  rememberListedCastPhotos(["abcDEF123.jpg", "budget1.jpg", "budget2.jpg", "budget3.jpg", "notimage.jpg", "redirected.jpg"]);
});

afterEach(async () => {
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

describe("cast photo route", () => {
  test("fetches the fixed TMDB size once and serves later requests from disk", async () => {
    const upstream = fakeFetch(() => new Response(JPEG, { status: 200 }));
    const first = await handleCastPhotoRequest(request(), "abcDEF123.jpg", upstream.fn);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(new Uint8Array(JPEG));
    expect(upstream.calls).toEqual([{ url: "https://image.tmdb.org/t/p/w185/abcDEF123.jpg", redirect: "manual" }]);

    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await handleCastPhotoRequest(request(), "abcDEF123.jpg", upstream.fn);
    expect(second.status).toBe(200);
    expect(upstream.calls).toHaveLength(1);
  });

  test("refuses file names that are not plain TMDB image names without calling upstream", async () => {
    const upstream = fakeFetch(() => new Response(JPEG));
    for (const file of ["../secret.jpg", "a.svg", "a.jpg?x=1", "%2e%2e.jpg", "a b.jpg", `${"a".repeat(65)}.jpg`]) {
      const response = await handleCastPhotoRequest(request(), file, upstream.fn);
      expect(response.status).toBe(404);
    }
    expect(upstream.calls).toHaveLength(0);
  });

  test("does not follow an upstream redirect to another host", async () => {
    const upstream = fakeFetch(
      (url) =>
        url.hostname === "image.tmdb.org"
          ? new Response(null, { status: 302, headers: { location: "https://elsewhere.example/a.jpg" } })
          : new Response(JPEG),
    );
    const response = await handleCastPhotoRequest(request(), "redirected.jpg", upstream.fn);
    expect(response.status).toBe(502);
    expect(upstream.calls.map((call) => new URL(call.url).hostname)).toEqual(["image.tmdb.org"]);
  });

  test("rejects an upstream body that is not an image", async () => {
    const upstream = fakeFetch(() => new Response("<html>error</html>", { status: 200 }));
    const response = await handleCastPhotoRequest(request(), "notimage.jpg", upstream.fn);
    expect(response.status).toBe(502);
  });

  test("answers 429 once a client spends its uncached budget", async () => {
    process.env.POLIS_POSTER_RENDERS_PER_CLIENT_PER_MIN = "2";
    const upstream = fakeFetch(() => new Response(JPEG));
    const sameClient = () =>
      new Request("https://polis.test/cast/tmdb/x.jpg", { headers: { "x-forwarded-for": "198.51.100.250" } });
    expect((await handleCastPhotoRequest(sameClient(), "budget1.jpg", upstream.fn)).status).toBe(200);
    expect((await handleCastPhotoRequest(sameClient(), "budget2.jpg", upstream.fn)).status).toBe(200);
    const limited = await handleCastPhotoRequest(sameClient(), "budget3.jpg", upstream.fn);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  test("refuses a valid file name POLIS never listed in a meta response, without calling upstream", async () => {
    const upstream = fakeFetch(() => new Response(JPEG));
    const response = await handleCastPhotoRequest(request(), "neverListed1.jpg", upstream.fn);
    expect(response.status).toBe(404);
    expect(upstream.calls).toHaveLength(0);
  });

  test("refuses a photo whose last listing is older than the listing window", async () => {
    const upstream = fakeFetch(() => new Response(JPEG));
    rememberListedCastPhotos(["listedLongAgo.jpg"], Date.now() - CAST_LISTING_WINDOW_MS - 60_000);
    const response = await handleCastPhotoRequest(request(), "listedLongAgo.jpg", upstream.fn);
    expect(response.status).toBe(404);
    expect(upstream.calls).toHaveLength(0);
  });

  test("a photo listed again inside the window is served", async () => {
    const upstream = fakeFetch(() => new Response(JPEG));
    rememberListedCastPhotos(["listedTwice.jpg"], Date.now() - CAST_LISTING_WINDOW_MS - 60_000);
    rememberListedCastPhotos(["listedTwice.jpg"]);
    const response = await handleCastPhotoRequest(request(), "listedTwice.jpg", upstream.fn);
    expect(response.status).toBe(200);
  });
});

describe("cast photos listed in a meta response", () => {
  test("takes only POLIS cast photo paths with plain file names", () => {
    const meta = {
      app_extras: {
        cast: [
          { name: "A", photo: "https://polis.test/cast/tmdb/lead.jpg" },
          { name: "B", photo: "https://polis.test/cast/tmdb/lead.jpg" },
          { name: "C", photo: "https://image.tmdb.org/t/p/w185/direct.jpg" },
          { name: "D", photo: "https://polis.test/cast/tmdb/..%2Fsecret.jpg" },
          { name: "E", photo: "https://polis.test/cast/tmdb/a/b.jpg" },
          { name: "F", photo: "not a url" },
          { name: "G", photo: 42 },
          { name: "H" },
          null,
        ],
      },
    };
    expect(castPhotoFilesInMeta(meta)).toEqual(["lead.jpg"]);
    expect(castPhotoFilesInMeta({})).toEqual([]);
    expect(castPhotoFilesInMeta({ app_extras: { cast: "x" } })).toEqual([]);
  });
});
