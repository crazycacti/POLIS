import { polisEnvPositiveInt } from "@/lib/polis-env-int";
import { collectMdblistRatings, type RatingScores } from "@/lib/ratings";
import { fetchUpstream } from "@/lib/upstream-fetch";
import { isImdbId } from "@/lib/stremio-imdb-id";
import { upstreamCredentialFingerprint, upstreamGuard } from "@/lib/upstream-guard";
import {
  cachedUpstreamJson,
  hasFreshUpstreamJson,
  storeUpstreamJson,
  upstreamNextRevalidateSeconds,
} from "@/lib/upstream-json-cache";

export type MdblistMediaInfo = {
  ratings: RatingScores;
  releaseDate: string | null;
  status: string | null;
  keywordNames: string[];
  certification: string | null;
  filenames: string[];
};

function slugKeyword(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

function keywordNamesFromPayload(payload: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) {
      out.add(slugKeyword(value));
    }
  };

  for (const key of ["keywords", "keyword", "tags"]) {
    const raw = payload[key];
    if (!Array.isArray(raw)) continue;
    for (const entry of raw) {
      if (typeof entry === "string") {
        add(entry);
        continue;
      }
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      add(row.name);
      add(row.keyword);
      add(row.slug);
      add(row.value);
    }
  }

  return [...out];
}

function filenamesFromPayload(payload: Record<string, unknown>): string[] {
  const names: string[] = [];
  const pushName = (value: unknown) => {
    if (typeof value === "string" && value.trim()) {
      names.push(value.trim());
    }
  };

  const releases = payload.releases;
  if (Array.isArray(releases)) {
    for (const release of releases) {
      if (!release || typeof release !== "object") continue;
      const row = release as Record<string, unknown>;
      pushName(row.filename);
      pushName(row.file_name);
      pushName(row.name);
      const files = row.files;
      if (Array.isArray(files)) {
        for (const file of files) {
          if (typeof file === "string") pushName(file);
          else if (file && typeof file === "object") {
            pushName((file as { filename?: unknown }).filename);
            pushName((file as { name?: unknown }).name);
          }
        }
      }
    }
  }

  const files = payload.files;
  if (Array.isArray(files)) {
    for (const file of files) {
      if (typeof file === "string") pushName(file);
      else if (file && typeof file === "object") {
        pushName((file as { filename?: unknown }).filename);
        pushName((file as { name?: unknown }).name);
      }
    }
  }

  return names;
}

function certificationFromPayload(payload: Record<string, unknown>): string | null {
  const cert = payload.certification ?? payload.age_rating ?? payload.content_rating;
  if (typeof cert === "string" && cert.trim()) return cert.trim();
  if (cert && typeof cert === "object") {
    const label = (cert as { certification?: unknown; rating?: unknown }).certification
      ?? (cert as { rating?: unknown }).rating;
    if (typeof label === "string" && label.trim()) return label.trim();
  }
  return null;
}

function unwrapMdblistRecord(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const nested = record.data ?? record.media ?? record.movie ?? record.show;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return record;
}

export function parseMdblistMediaInfo(payload: unknown): MdblistMediaInfo | null {
  const record = unwrapMdblistRecord(payload);
  if (!record) return null;

  const releaseDate =
    (typeof record.release_date === "string" && record.release_date) ||
    (typeof record.released === "string" && record.released) ||
    (typeof record.first_air_date === "string" && record.first_air_date) ||
    null;

  const status = typeof record.status === "string" ? record.status : null;

  return {
    ratings: collectMdblistRatings(record),
    releaseDate,
    status,
    keywordNames: keywordNamesFromPayload(record),
    certification: certificationFromPayload(record),
    filenames: filenamesFromPayload(record),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MDBLIST_TTL_SEC = 24 * 60 * 60;
const MDBLIST_MISSING_TTL_MS = DAY_MS;
const MDBLIST_LEGACY_TIMEOUT_MS = 15_000;
const MDBLIST_MEDIA_CACHE_VERSION = "media-v3";
const MDBLIST_LEGACY_CACHE_VERSION = "legacy-v2";

function mdblistTtlMs(): number {
  return (polisEnvPositiveInt("POLIS_CACHE_MDBLIST_TTL_SEC") ?? DEFAULT_MDBLIST_TTL_SEC) * 1000;
}

export type MdblistLookup = { info: MdblistMediaInfo | null; degraded: boolean; retryAt?: number };

type MdblistModernEntry = { info: MdblistMediaInfo | null };

type MdblistLookupParams = {
  imdbId: string;
  stremioType: "movie" | "series";
  apiKey: string;
  serverKeyProfile?: string | null;
};

type StremioType = MdblistLookupParams["stremioType"];

function mdblistMediaType(stremioType: StremioType): "movie" | "show" {
  return stremioType === "movie" ? "movie" : "show";
}

function mdblistCacheKey(version: string, stremioType: StremioType, imdbId: string): string {
  return [version, mdblistMediaType(stremioType), imdbId].join("\0");
}

function mdblistCacheOptions(params: MdblistLookupParams, version: string, ttlMs: number) {
  const mediaType = mdblistMediaType(params.stremioType);
  return {
    provider: "mdblist" as const,
    cacheKey: mdblistCacheKey(version, params.stremioType, params.imdbId),
    ttlMs,
    negativeTtlMs: MDBLIST_MISSING_TTL_MS,
    label: `${mediaType} ${params.imdbId}`,
    credentialFingerprint: upstreamCredentialFingerprint(params.apiKey),
    serverKeyProfile: params.serverKeyProfile ?? null,
  };
}

function fetchMdblistLegacyInfo(params: MdblistLookupParams, ttlMs: number) {
  const url = new URL("https://mdblist.com/api/");
  url.searchParams.set("apikey", params.apiKey);
  url.searchParams.set("i", params.imdbId);
  url.searchParams.set("m", params.stremioType === "movie" ? "movie" : "show");
  return cachedUpstreamJson<MdblistMediaInfo>({
    ...mdblistCacheOptions(params, MDBLIST_LEGACY_CACHE_VERSION, ttlMs),
    request: () =>
      fetchUpstream(url, {
        headers: { Accept: "application/json" },
        revalidateSeconds: upstreamNextRevalidateSeconds(ttlMs),
        timeoutMs: MDBLIST_LEGACY_TIMEOUT_MS,
      }),
    parse: parseMdblistMediaInfo,
  });
}

export async function fetchMdblistMediaInfo(params: MdblistLookupParams): Promise<MdblistLookup> {
  const mediaType = params.stremioType === "movie" ? "movie" : "show";
  const url = new URL(
    `https://api.mdblist.com/imdb/${mediaType}/${encodeURIComponent(params.imdbId)}`,
  );
  url.searchParams.set("apikey", params.apiKey);
  url.searchParams.set("append_to_response", "keyword");
  const ttlMs = mdblistTtlMs();

  const modern = await cachedUpstreamJson<MdblistModernEntry>({
    ...mdblistCacheOptions(params, MDBLIST_MEDIA_CACHE_VERSION, ttlMs),
    request: () =>
      fetchUpstream(url, {
        headers: { Accept: "application/json" },
        revalidateSeconds: upstreamNextRevalidateSeconds(ttlMs),
      }),
    parse: (payload) => ({ info: parseMdblistMediaInfo(payload) }),
  });
  if (modern.outcome === "unavailable") return { info: null, degraded: true, retryAt: modern.retryAt };
  if (modern.value?.info) return { info: modern.value.info, degraded: false };

  const legacy = await fetchMdblistLegacyInfo(params, ttlMs);
  return { info: legacy.value, degraded: legacy.outcome === "unavailable", retryAt: legacy.retryAt };
}

export const MDBLIST_BATCH_MAX = 200;
const MDBLIST_BATCH_TIMEOUT_MS = 5_000;

export type MdblistBatchKey = { apiKey: string; serverKeyProfile?: string | null };
export type MdblistTitleIds = { imdbId: string; tmdbId: number | null };

export function hasFreshMdblistMediaInfo(stremioType: StremioType, imdbId: string): Promise<boolean> {
  return hasFreshUpstreamJson(
    "mdblist",
    mdblistCacheKey(MDBLIST_MEDIA_CACHE_VERSION, stremioType, imdbId),
    mdblistTtlMs(),
  );
}

// MDBList batches give Letterboxd values out of 10 and single lookups out of 5; `score` agrees in both.
function withSingleLookupScale(record: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(record.ratings)) return record;
  return {
    ...record,
    ratings: record.ratings.map((row: unknown) =>
      row && typeof row === "object" && "source" in row && row.source === "letterboxd" ? { ...row, value: null } : row,
    ),
  };
}

export async function fetchMdblistTitlesInBatch(
  params: MdblistBatchKey & { stremioType: StremioType } & ({ tmdbIds: number[] } | { imdbIds: string[] }),
): Promise<MdblistTitleIds[] | null> {
  const [provider, allIds] = "tmdbIds" in params ? ["tmdb", params.tmdbIds] : ["imdb", params.imdbIds];
  const ids: (string | number)[] = allIds.slice(0, MDBLIST_BATCH_MAX);
  if (ids.length === 0) return [];
  const requested = new Set(ids);
  const url = new URL(`https://api.mdblist.com/${provider}/${mdblistMediaType(params.stremioType)}`);
  url.searchParams.set("apikey", params.apiKey);

  const result = await upstreamGuard.request(
    {
      provider: "mdblist",
      credentialFingerprint: upstreamCredentialFingerprint(params.apiKey),
      serverKeyProfile: params.serverKeyProfile ?? null,
    },
    () =>
      fetchUpstream(url, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ ids, append_to_response: ["keyword"] }),
        cache: "no-store",
        timeoutMs: MDBLIST_BATCH_TIMEOUT_MS,
      }),
    async (response) => {
      if (response.ok) return (await response.json()) as unknown;
      await response.body?.cancel();
      return null;
    },
  );
  if (!result.ok || !Array.isArray(result.value)) return null;

  const titles: MdblistTitleIds[] = [];
  for (const record of result.value as unknown[]) {
    if (!record || typeof record !== "object" || !("ids" in record)) continue;
    const titleIds = record.ids as { imdb?: unknown; tmdb?: unknown } | null;
    const imdbId = titleIds?.imdb;
    if (typeof imdbId !== "string" || !isImdbId(imdbId)) continue;
    const tmdbId = typeof titleIds?.tmdb === "number" ? titleIds.tmdb : null;
    if (!requested.has(provider === "imdb" ? imdbId : (tmdbId ?? ""))) continue;
    const info = parseMdblistMediaInfo(withSingleLookupScale(record as Record<string, unknown>));
    if (info) {
      await storeUpstreamJson("mdblist", mdblistCacheKey(MDBLIST_MEDIA_CACHE_VERSION, params.stremioType, imdbId), { info });
    }
    titles.push({ imdbId, tmdbId });
  }
  return titles;
}

export async function rememberMdblistLacksTitles(stremioType: StremioType, imdbIds: string[]): Promise<void> {
  await Promise.all(
    imdbIds.map((imdbId) =>
      storeUpstreamJson("mdblist", mdblistCacheKey(MDBLIST_MEDIA_CACHE_VERSION, stremioType, imdbId), { info: null }),
    ),
  );
}
