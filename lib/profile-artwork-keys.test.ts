import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";

import { POST } from "@/app/api/config/route";
import { GET } from "@/app/api/config/[configId]/route";
import { ensureConfigColumns, getPolisDb } from "@/lib/db";
import { resolveFanartAuth } from "@/lib/fanart-auth";
import { configureSessionCookieHeader, createConfigureSessionToken } from "@/lib/polis-config-auth";
import {
  createPolisConfig,
  getConfigPasswordHash,
  getPolisConfig,
  rotatePolisConfigId,
  updatePolisConfig,
} from "@/lib/polis-config-store";
import { readPolisDiskBytes, writePolisDiskBytes } from "@/lib/polis-disk-cache";
import { getPosterBaseBufferCached } from "@/lib/poster-artwork-cache";
import { handlePosterDefaultRequest } from "@/lib/poster-route-handler";
import { parsePosterOverlayQuery } from "@/lib/poster-query";
import { isSealedSecret } from "@/lib/stored-secret";
import type { ResolvedTitle } from "@/lib/tmdb-resolve";
import { resolveTvdbAuth } from "@/lib/tvdb-auth";

const FANART = "fanart-profile-key-1234";
const TVDB = "tvdb-profile-key-5678";
const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
const overlay = parsePosterOverlayQuery(new URLSearchParams());
const resolved: ResolvedTitle = {
  imdbId: "tt0880124",
  stremioType: "movie",
  title: "Kept",
  overview: "",
  releaseYear: "2020",
  releaseInfo: "2020",
  releasedIso: null,
  lastAirDateIso: null,
  status: null,
  runtimeMinutes: null,
  posterPath: "/kept.jpg",
  backdropPath: null,
  voteAverage: null,
  voteCount: null,
  genreNames: [],
  cast: [],
  castMembers: [],
  directors: [],
  country: null,
  tmdbNumericId: 880124,
  tvdbId: null,
  logoPath: null,
  certification: null,
  videos: null,
};
let root = "";

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "polis-artwork-keys-"));
  process.env.POLIS_CACHE_DIR = root;
  process.env.POLIS_SESSION_SECRET = "test-session-secret-0123456789abcdef";
  delete process.env.FANART_API_KEY;
  delete process.env.TVDB_API_KEY;
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 40));
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
  await rm(root, { recursive: true, force: true });
});

const createProfile = () =>
  createPolisConfig({
    overlay,
    integrator: { tmdbSecret: "0123456789abcdef0123456789abcdef", fanartApiKey: FANART, tvdbApiKey: TVDB },
    passwordHash: "scrypt:a:b",
  });

const storedColumns = (id: string) =>
  getPolisDb()
    .query<{ f: string | null; t: string | null }, [string]>(
      "SELECT fanart_integrator_key AS f, tvdb_integrator_key AS t FROM user_configs WHERE id = ?",
    )
    .get(id)!;

function save(configId: string, integrator: Record<string, unknown>) {
  const token = createConfigureSessionToken(configId, getConfigPasswordHash(configId));
  return POST(
    new Request("http://polis.test/api/config", {
      method: "POST",
      headers: {
        cookie: configureSessionCookieHeader(token).split(";")[0]!,
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ configId, integrator }),
    }),
  );
}

describe("Fanart and TheTVDB keys in a profile", () => {
  test("are encrypted in the database and survive an id rotation", () => {
    const { id } = createProfile();
    expect(isSealedSecret(storedColumns(id).f)).toBe(true);
    expect(isSealedSecret(storedColumns(id).t)).toBe(true);
    const rotated = rotatePolisConfigId(id)!;
    expect(getPolisConfig(rotated.id)).toMatchObject({ fanartIntegratorKey: FANART, tvdbIntegratorKey: TVDB });
  });

  test("keep their stored bytes when a save leaves them out, and clear on null", async () => {
    const { id } = createProfile();
    const before = storedColumns(id);
    updatePolisConfig(id, { overlay });
    expect(storedColumns(id)).toEqual(before);

    expect((await save(id, { fanartApiKey: null })).status).toBe(200);
    expect(getPolisConfig(id)).toMatchObject({ fanartIntegratorKey: null, tvdbIntegratorKey: TVDB });
  });

  test("a save clears cached art only when a key changes", async () => {
    const { id } = createProfile();
    const cachedArt = () => readPolisDiskBytes("poster-base", `c/${id}`, "art", ".jpg");
    const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
    await writePolisDiskBytes("poster-base", `c/${id}`, "art", ".jpg", Buffer.from("art"));

    updatePolisConfig(id, { overlay, label: "Renamed", integrator: { fanartApiKey: FANART } });
    await settle();
    expect(await cachedArt()).not.toBeNull();

    updatePolisConfig(id, { overlay, integrator: { fanartApiKey: "fanart-other-key-9999" } });
    await settle();
    expect(await cachedArt()).toBeNull();
  });

  test("are never returned, only whether they are saved", async () => {
    const { id } = createProfile();
    const token = createConfigureSessionToken(id, getConfigPasswordHash(id));
    const loaded = await GET(
      new Request(`http://polis.test/api/config/${id}`, {
        headers: { cookie: configureSessionCookieHeader(token).split(";")[0]! },
      }),
      { params: Promise.resolve({ configId: id }) },
    );
    for (const response of [loaded, await save(id, { fanartApiKey: FANART })]) {
      const text = await response.text();
      expect(JSON.parse(text)).toMatchObject({ hasFanartIntegrator: true, hasTvdbIntegrator: true });
      expect(text).not.toContain(FANART);
      expect(text).not.toContain(TVDB);
    }
  });

  test("a TheTVDB PIN is refused, in either separator", async () => {
    const { id } = createProfile();
    for (const withPin of [`${TVDB}:1234`, `${TVDB}|1234`, ` ${TVDB} : 1234 `, `|${TVDB}|1234`, `:${TVDB}:1234`]) {
      expect((await save(id, { tvdbApiKey: withPin })).status).toBe(400);
    }
    expect(getPolisConfig(id)?.tvdbIntegratorKey).toBe(TVDB);
  });

  test("a sealed value copied from another row is refused", async () => {
    const { id } = createProfile();
    expect((await save(id, { fanartApiKey: "enc:v1:copied" })).status).toBe(400);
  });

  test("the address wins over the profile, and the profile over the server", () => {
    process.env.FANART_API_KEY = "fanart-server-key";
    process.env.TVDB_API_KEY = "tvdb-server-key";
    const plain = new NextRequest("http://polis.test/p.jpg");
    const keyed = new NextRequest("http://polis.test/p.jpg?fanart_api_key=fanart-url-key&tvdb_api_key=tvdb-url-key");
    expect(resolveFanartAuth(keyed, FANART)?.apiKey).toBe("fanart-url-key");
    expect(resolveFanartAuth(plain, FANART)?.apiKey).toBe(FANART);
    expect(resolveFanartAuth(plain, null)?.apiKey).toBe("fanart-server-key");
    expect(resolveTvdbAuth(keyed, TVDB)?.credentials.apiKey).toBe("tvdb-url-key");
    expect(resolveTvdbAuth(plain, TVDB)?.credentials.apiKey).toBe(TVDB);
    expect(resolveTvdbAuth(plain, null)?.credentials.apiKey).toBe("tvdb-server-key");
  });

  test("an installed poster asks Fanart.tv with the profile's key", async () => {
    const { id } = createProfile();
    const fanartKeys: (string | null)[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "webservice.fanart.tv") {
        fanartKeys.push(url.searchParams.get("api_key"));
        return Response.json({ movieposter: [] });
      }
      if (url.pathname.startsWith("/3/find/")) return Response.json({ movie_results: [{ id: 880123 }], tv_results: [] });
      if (url.hostname === "api.themoviedb.org") return Response.json({ id: 880123, title: "Keyed" });
      return new Response("", { status: 404 });
    }) as typeof fetch;
    await handlePosterDefaultRequest(
      new NextRequest(`http://polis.test/${id}/poster/imdb/poster-default/tt0880123.jpg?artwork=fanart`),
      "tt0880123",
      id,
    );
    expect(fanartKeys).toEqual([FANART]);
  });

  test("saving a key drops base art remembered from before it", async () => {
    process.env.POLIS_CACHE_MEMORY_POSTER_ARTWORK = "20";
    const { id } = createPolisConfig({ overlay, passwordHash: "scrypt:a:b" });
    const jpeg = await sharp({ create: { width: 500, height: 750, channels: 3, background: "#345" } }).jpeg().toBuffer();
    let downloads = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname !== "image.tmdb.org") return Response.json({ posters: [] });
      downloads += 1;
      return new Response(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;
    const credential = { kind: "api_key", key: "test" } as const;
    const load = () =>
      getPosterBaseBufferCached({
        imdbId: "tt0880124",
        language: "en-US",
        configId: id,
        overlay,
        resolved,
        credential,
        fanartApiKey: null,
        tvdbCredentials: null,
      });
    await load();
    await load();
    expect(downloads).toBe(1);
    updatePolisConfig(id, { overlay, integrator: { fanartApiKey: FANART } });
    await rm(root, { recursive: true, force: true });
    await load();
    expect(downloads).toBe(2);
  });

  test("a database from before these keys gains the columns and keeps its rows", () => {
    const old = new Database(":memory:");
    old.run("CREATE TABLE user_configs (id TEXT PRIMARY KEY NOT NULL, tmdb_integrator_secret TEXT)");
    old.run("INSERT INTO user_configs VALUES ('old-profile', 'sealed-value')");
    ensureConfigColumns(old);
    ensureConfigColumns(old);
    expect(
      old.query("SELECT tmdb_integrator_secret AS t, fanart_integrator_key AS f, tvdb_integrator_key AS v FROM user_configs").get(),
    ).toEqual({ t: "sealed-value", f: null, v: null });
  });
});
