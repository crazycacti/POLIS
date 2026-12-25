import { mapWithConcurrency, tmdbImdbIdForItem } from "@/lib/stremio-catalog-fetch";
import type { PreviewSearchTitle } from "@/lib/preview-title-list";
import { trendingPreviewCandidates } from "@/lib/preview-titles";
import { tmdbApiGetOrThrow } from "@/lib/tmdb-api-get";
import type { TmdbCredential } from "@/lib/tmdb-auth";

export const TITLE_SEARCH_MIN_CHARS = 2;
export const TITLE_SEARCH_MAX_CHARS = 80;
export const TITLE_SEARCH_LIMIT = 5;

const TITLE_SEARCH_LANGUAGE = "en-US";
const TITLE_SEARCH_TTL_SEC = 24 * 60 * 60;
const TITLE_SEARCH_CONCURRENCY = 5;

export function cleanTitleSearch(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const query = raw.replace(/\s+/g, " ").trim();
  return query.length >= TITLE_SEARCH_MIN_CHARS && query.length <= TITLE_SEARCH_MAX_CHARS ? query : null;
}

export async function searchPreviewTitles(
  query: string,
  credential: TmdbCredential,
): Promise<PreviewSearchTitle[]> {
  const url = new URL("https://api.themoviedb.org/3/search/multi");
  url.searchParams.set("query", query.toLowerCase());
  url.searchParams.set("include_adult", "false");
  url.searchParams.set("language", TITLE_SEARCH_LANGUAGE);
  const payload = await tmdbApiGetOrThrow(url, credential, { ttlSec: TITLE_SEARCH_TTL_SEC });
  const candidates = trendingPreviewCandidates(payload).slice(0, TITLE_SEARCH_LIMIT);
  const resolved = await mapWithConcurrency(candidates, TITLE_SEARCH_CONCURRENCY, async (row) => {
    const imdbId = await tmdbImdbIdForItem({
      tmdbId: row.tmdbId,
      stremioType: row.type,
      credential,
    }).catch(() => null);
    return imdbId ? { imdbId, title: row.title, type: row.type, year: row.year } : null;
  });
  const seen = new Set<string>();
  return resolved.filter((row): row is PreviewSearchTitle => {
    if (!row || seen.has(row.imdbId)) return false;
    seen.add(row.imdbId);
    return true;
  });
}
