import { polisCacheRoot } from "@/lib/polis-cache-path";
import { polisDiskCacheEnabled } from "@/lib/polis-disk-cache";
import type { TmdbCredential } from "@/lib/tmdb-auth";
import { tmdbApiGetResult } from "@/lib/tmdb-api-get";
import type { TmdbFindHit } from "@/lib/tmdb-resolve";

export const TMDB_TRENDING_TTL_SEC = 3 * 60 * 60;
export const MAX_TREND_RANK = 10;
const TRENDING_MEMORY_MAX = 64;
const TRENDING_STALE_MS = 6 * 60 * 60 * 1000;
const TRENDING_RETRY_MS = 60 * 1000;
const TRENDING_REFRESH_WAIT_MS = 400;

type TrendingRows = { id?: number }[];

const trendingMemory = new Map<string, { rows: TrendingRows; expiresAt: number }>();
const trendingRetryAt = new Map<string, number>();

function rememberTrending(key: string, rows: TrendingRows, expiresAt: number): void {
  trendingMemory.delete(key);
  trendingMemory.set(key, { rows, expiresAt });
  if (trendingMemory.size > TRENDING_MEMORY_MAX) {
    const oldest = trendingMemory.keys().next().value;
    if (oldest !== undefined) {
      trendingMemory.delete(oldest);
      trendingRetryAt.delete(oldest);
    }
  }
}

function withinRefreshWait(refresh: Promise<TrendingRows>, stale: TrendingRows): Promise<TrendingRows> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(stale), TRENDING_REFRESH_WAIT_MS);
    void refresh.then((rows) => {
      clearTimeout(timer);
      resolve(rows);
    });
  });
}

async function trendingTopRows(
  stremioType: "movie" | "series",
  credential: TmdbCredential,
  language: string,
): Promise<TrendingRows> {
  const url = tmdbTrendingUrl(stremioType, language);
  const memoryKey = `${polisCacheRoot()}\0${url.pathname}${url.search}`;
  const remembered = trendingMemory.get(memoryKey);
  const now = Date.now();
  if (remembered && remembered.expiresAt > now) return remembered.rows;
  const load = async () => {
    const result = await tmdbApiGetResult(url, credential, { ttlSec: TMDB_TRENDING_TTL_SEC });
    const raw = result.value as { results?: TrendingRows } | null;
    const rows = (raw?.results ?? []).slice(0, MAX_TREND_RANK);
    if (polisDiskCacheEnabled() && result.storedAt != null) {
      rememberTrending(memoryKey, rows, result.storedAt + TMDB_TRENDING_TTL_SEC * 1000);
    }
    return rows;
  };
  if (!remembered || now - remembered.expiresAt > TRENDING_STALE_MS) return load();
  if ((trendingRetryAt.get(memoryKey) ?? 0) > now) return remembered.rows;
  trendingRetryAt.set(memoryKey, now + TRENDING_RETRY_MS);
  return withinRefreshWait(
    load().catch((error: unknown) => {
      console.warn("[polis] trending refresh failed", error instanceof Error ? error.message : "unknown error");
      return remembered.rows;
    }),
    remembered.rows,
  );
}

export function tmdbTrendingUrl(stremioType: "movie" | "series", language: string, page = 1): URL {
  const url = new URL(
    `https://api.themoviedb.org/3/trending/${stremioType === "movie" ? "movie" : "tv"}/day`,
  );
  url.searchParams.set("language", language);
  url.searchParams.set("page", String(page));
  return url;
}

export function trendingRankIn(rows: { id?: number }[], tmdbId: number): number | null {
  const index = rows.slice(0, MAX_TREND_RANK).findIndex((row) => row.id === tmdbId);
  return index >= 0 ? index + 1 : null;
}

export async function fetchTmdbTrendingRank(
  hit: TmdbFindHit,
  credential: TmdbCredential,
  language: string,
): Promise<number | null> {
  return trendingRankIn(await trendingTopRows(hit.stremioType, credential, language), hit.tmdbId);
}
