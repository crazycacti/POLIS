import { fetchArtworkBytes } from "@/lib/artwork-url-allow";
import { TMDB_CATALOG_PRESETS, TMDB_EXTRA_CATALOG_PRESETS } from "@/lib/catalog-presets";
import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";
import { catalogDefinitionKey } from "@/lib/polis-catalogs-json";
import { readPolisDiskJson, writePolisDiskJson } from "@/lib/polis-disk-cache";
import { polisSingleflight } from "@/lib/polis-singleflight";
import { parseCatalogArt, type CatalogArt } from "@/lib/preview-catalog-art-list";
import { mapWithConcurrency } from "@/lib/stremio-catalog-fetch";
import { tmdbApiGet } from "@/lib/tmdb-api-get";
import type { TmdbCredential } from "@/lib/tmdb-auth";
import { TMDB_TRENDING_TTL_SEC, tmdbTrendingUrl } from "@/lib/tmdb-trending-rank";
import { fetchUpstream } from "@/lib/upstream-fetch";

const CATALOG_ART_TTL_MS = 24 * 60 * 60 * 1000;
const CATALOG_ART_LANGUAGE = "en-US";
const CATALOG_ART_CONCURRENCY = 4;
const CATALOG_ART_MAX_BYTES = 64 * 1024;
const POSTER_BASE = "https://image.tmdb.org/t/p/w92";
const POSTER_PATH = /^\/[\w-]+\.jpg$/;
const CACHE_NAMESPACE = "preview-catalog-art";
const CACHE_SCOPE = "g";
const CATALOGS = [...TMDB_CATALOG_PRESETS, ...TMDB_EXTRA_CATALOG_PRESETS];

function listUrl(def: PolisCatalogDefinition): URL {
  if (def.provider.list === "trending") return tmdbTrendingUrl(def.type, CATALOG_ART_LANGUAGE);
  const url = new URL(`https://api.themoviedb.org/3/${def.type === "movie" ? "movie" : "tv"}/${def.provider.list}`);
  url.searchParams.set("language", CATALOG_ART_LANGUAGE);
  url.searchParams.set("page", "1");
  return url;
}

type ListedTitle = { title: string; posterPath: string };

function listedTitles(def: PolisCatalogDefinition, payload: unknown): ListedTitle[] {
  const results = (payload as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((row) => {
    const { id, poster_path: posterPath } = (row ?? {}) as { id?: unknown; poster_path?: unknown };
    if (typeof id !== "number" || typeof posterPath !== "string" || !POSTER_PATH.test(posterPath)) return [];
    return [{ title: `${def.type}:${id}`, posterPath }];
  });
}

export function onePosterPerTitle(lists: ListedTitle[][]): (string | null)[] {
  const used = new Set<string>();
  return lists.map((titles) => {
    const pick = titles.find((candidate) => !used.has(candidate.title));
    if (pick) used.add(pick.title);
    return pick?.posterPath ?? null;
  });
}

async function buildCatalogArt(credential: TmdbCredential): Promise<CatalogArt> {
  const lists = await mapWithConcurrency(CATALOGS, CATALOG_ART_CONCURRENCY, async (def) =>
    listedTitles(
      def,
      await tmdbApiGet(
        listUrl(def),
        credential,
        def.provider.list === "trending" ? { ttlSec: TMDB_TRENDING_TTL_SEC } : {},
      ),
    ),
  );
  const posters = onePosterPerTitle(lists);
  const images = await mapWithConcurrency(posters, CATALOG_ART_CONCURRENCY, async (path) => {
    if (!path) return null;
    const bytes = await fetchArtworkBytes(
      `${POSTER_BASE}${path}`,
      (target, init) => fetchUpstream(target, init),
      CATALOG_ART_MAX_BYTES,
    ).catch(() => null);
    return bytes ? `data:image/jpeg;base64,${bytes.toString("base64")}` : null;
  });
  const art: CatalogArt = {};
  CATALOGS.forEach((def, index) => {
    const image = images[index];
    if (image) art[catalogDefinitionKey(def)] = image;
  });
  return art;
}

export async function readCachedCatalogArt(): Promise<CatalogArt | null> {
  return parseCatalogArt(
    await readPolisDiskJson<unknown>(CACHE_NAMESPACE, CACHE_SCOPE, CATALOG_ART_LANGUAGE, CATALOG_ART_TTL_MS),
  );
}

export function fetchCatalogArt(credential: TmdbCredential): Promise<CatalogArt> {
  return polisSingleflight(CACHE_NAMESPACE, async () => {
    const cached = await readCachedCatalogArt();
    if (cached) return cached;
    const art = await buildCatalogArt(credential);
    if (Object.keys(art).length === CATALOGS.length) {
      await writePolisDiskJson(CACHE_NAMESPACE, CACHE_SCOPE, CATALOG_ART_LANGUAGE, art).catch((error: unknown) => {
        console.warn("[polis] catalog art cache write failed", error);
      });
    }
    return art;
  });
}
