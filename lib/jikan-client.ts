import {
  ANIME_ARTWORK_FAILURE_TTL_MS,
  ANIME_ARTWORK_MISSING_TTL_MS,
  ANIME_ARTWORK_TTL_MS,
  animeSearchCacheKey,
  pickAnimeMatchByYear,
  type AnimeSearchContext,
} from "@/lib/anime-artwork-match";
import type { ArtworkUrlLookup } from "@/lib/artwork-candidate";
import { fetchUpstream } from "@/lib/upstream-fetch";
import { cachedUpstreamJson, upstreamNextRevalidateSeconds } from "@/lib/upstream-json-cache";

type JikanAnimeImages = {
  jpg?: { large_image_url?: string | null; image_url?: string | null } | null;
  webp?: { large_image_url?: string | null; image_url?: string | null } | null;
};

type JikanAnimeRow = {
  mal_id?: number;
  title?: string;
  year?: number | null;
  aired?: { from?: string | null } | null;
  images?: JikanAnimeImages | null;
};

type JikanSearchResponse = {
  data?: JikanAnimeRow[] | null;
};

type JikanAnimeResponse = {
  data?: JikanAnimeRow | null;
};

type JikanMatch = { year: number | null; url: string; malId: number | undefined };

const JIKAN_TIMEOUT_MS = 10_000;
const JIKAN_OUTAGE = { key: "outage", ttlMs: 15 * 60 * 1000 };

function jikanPosterFromImages(images: JikanAnimeImages | null | undefined): string | null {
  if (!images) return null;
  return (
    images.jpg?.large_image_url ??
    images.jpg?.image_url ??
    images.webp?.large_image_url ??
    images.webp?.image_url ??
    null
  );
}

function jikanYear(row: JikanAnimeRow): number | null {
  if (typeof row.year === "number") return row.year;
  const aired = Number(row.aired?.from?.slice(0, 4) || NaN);
  return Number.isFinite(aired) ? aired : null;
}

function jikanGet(url: URL | string): Promise<Response> {
  return fetchUpstream(url, {
    headers: { Accept: "application/json" },
    revalidateSeconds: upstreamNextRevalidateSeconds(ANIME_ARTWORK_TTL_MS),
    timeoutMs: JIKAN_TIMEOUT_MS,
  });
}

export async function fetchJikanPosterByMalId(malId: number): Promise<ArtworkUrlLookup> {
  const result = await cachedUpstreamJson<{ url: string | null }>({
    provider: "jikan",
    cacheKey: ["anime", malId].join("\0"),
    ttlMs: ANIME_ARTWORK_TTL_MS,
    negativeTtlMs: ANIME_ARTWORK_MISSING_TTL_MS,
    failureTtlMs: ANIME_ARTWORK_FAILURE_TTL_MS,
    outage: JIKAN_OUTAGE,
    label: `anime ${malId}`,
    request: () => jikanGet(`https://api.jikan.moe/v4/anime/${malId}`),
    parse: (payload) => {
      if (!payload || typeof payload !== "object") return null;
      const url = jikanPosterFromImages((payload as JikanAnimeResponse).data?.images);
      return { url: typeof url === "string" && url ? url : null };
    },
  });
  return { url: result.value?.url ?? null, degraded: result.outcome === "unavailable" };
}

function parseJikanRows(payload: unknown): JikanMatch[] | null {
  if (!payload || typeof payload !== "object") return null;
  const data = (payload as JikanSearchResponse).data;
  if (!Array.isArray(data)) return null;
  return data.flatMap((row): JikanMatch[] => {
    const url = jikanPosterFromImages(row?.images);
    if (typeof url !== "string" || !url) return [];
    return [{ year: jikanYear(row), url, malId: row.mal_id }];
  });
}

export async function fetchJikanPosterUrl(ctx: AnimeSearchContext): Promise<ArtworkUrlLookup> {
  const url = new URL("https://api.jikan.moe/v4/anime");
  url.searchParams.set("q", ctx.title);
  url.searchParams.set("limit", "8");

  const result = await cachedUpstreamJson<JikanMatch[]>({
    provider: "jikan",
    cacheKey: animeSearchCacheKey("search-aired", ctx.title),
    ttlMs: ANIME_ARTWORK_TTL_MS,
    negativeTtlMs: ANIME_ARTWORK_MISSING_TTL_MS,
    failureTtlMs: ANIME_ARTWORK_FAILURE_TTL_MS,
    outage: JIKAN_OUTAGE,
    label: "anime search",
    request: () => jikanGet(url),
    parse: parseJikanRows,
  });

  const degraded = result.outcome === "unavailable";
  const picked = pickAnimeMatchByYear(result.value ?? [], ctx.releaseYear);
  if (picked?.url) return { url: picked.url, degraded };
  if (picked?.malId != null) return fetchJikanPosterByMalId(picked.malId);
  return { url: null, degraded };
}
