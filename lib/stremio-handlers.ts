import { posterQueryWithBadgeVersion } from "@/lib/custom-badges-fingerprint";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { castPhotoFilesInMeta, rememberListedCastPhotos } from "@/lib/listed-cast-photos";
import { overlayUsesMdblist } from "@/lib/overlay-requirements";
import { getPolisConfig, type StoredPolisConfig } from "@/lib/polis-config-store";
import { prewarmCatalogPosters } from "@/lib/poster-prewarm";
import { defaultPosterQueryString, parsePosterOverlayQuery, type PosterOverlayQuery } from "@/lib/poster-query";
import { polisPublicBaseFromRequest } from "@/lib/public-base";
import { buildStremioMetaRecord } from "@/lib/stremio-meta-build";
import { fetchPolisCatalogMetas } from "@/lib/stremio-catalog-fetch";
import { parseCatalogSkip, parseStremioCatalogExtra } from "@/lib/stremio-catalog-extra";
import {
  getOrBuildStremioCatalog,
  getOrBuildStremioMeta,
  stremioCatalogCacheKey,
  stremioCredentialFingerprint,
  stremioMetaCacheKey,
} from "@/lib/stremio-response-cache";
import {
  artworkAuthParamsForPolis,
  resolvePolisIntegratorAuth,
  serverKeyProfileFor,
} from "@/lib/stremio-integrator-auth";
import { buildPolisManifest, type PolisManifestKind } from "@/lib/stremio-manifest";
import { stremioCorsHeaders } from "@/lib/stremio-cors";
import { isImdbId, normalizeMetaPathId } from "@/lib/stremio-imdb-id";
import { resolveTitleFromImdb } from "@/lib/tmdb-resolve";
import { redactUpstreamSecrets } from "@/lib/upstream-guard";

const UPSTREAM_FAILURE_CACHE_SEC = 30;
const COMPLETE_RESPONSE_CACHE_SEC = 300;
// Concurrent requests share one build result, so completeness travels with the object, not a per-request flag.
const incompleteResults = new WeakSet<object>();

function responseCacheSeconds(value: object): number {
  return incompleteResults.has(value) ? UPSTREAM_FAILURE_CACHE_SEC : COMPLETE_RESPONSE_CACHE_SEC;
}

function upstreamErrorLabel(error: unknown): string {
  return redactUpstreamSecrets(error instanceof Error ? error.message : String(error));
}

function jsonResponse(body: unknown, cacheSeconds: number, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      ...stremioCorsHeaders(),
      "Cache-Control": `public, max-age=${cacheSeconds}`,
    },
  });
}

export function stremioOptionsResponse() {
  return new NextResponse(null, { status: 204, headers: stremioCorsHeaders() });
}

export async function handleStremioManifestRequest(
  request: Request,
  configId: string | null,
  kind: PolisManifestKind,
) {
  const base = polisPublicBaseFromRequest(request);

  if (configId) {
    const config = getPolisConfig(configId);
    if (!config) {
      return jsonResponse({ error: "Unknown POLIS config id" }, 60, 404);
    }
    const manifestKind: PolisManifestKind =
      config.catalogs.length > 0 ? "full" : kind === "full" ? "full" : config.manifestKind;
    return jsonResponse(
      buildPolisManifest(base, manifestKind, {
        configId: config.id,
        catalogs: config.catalogs,
        label: config.label,
      }),
      300,
    );
  }

  return jsonResponse(buildPolisManifest(base, kind), 300);
}

export async function handleStremioMetaRequest(
  request: NextRequest,
  configId: string | null,
  rawType: string,
  rawId: string,
) {
  return handleStremioMetaRequestInner(request, configId, rawType, rawId);
}

async function handleStremioMetaRequestInner(
  request: NextRequest,
  configId: string | null,
  rawType: string,
  rawId: string,
) {
  const id = normalizeMetaPathId(rawId);

  if (!isImdbId(id) || (rawType !== "movie" && rawType !== "series")) {
    return jsonResponse({ meta: {} }, 60);
  }

  const config = configId ? getPolisConfig(configId) : null;
  if (configId && !config) {
    return jsonResponse({ meta: {} }, 60, 404);
  }

  const integrator = resolvePolisIntegratorAuth(request, config);
  if (!integrator.tmdb) {
    return jsonResponse({ meta: {} }, 60);
  }

  const language = process.env.TMDB_LANGUAGE?.trim() || "en-US";
  const stremioType = rawType === "movie" ? "movie" : "series";
  const publicBase = polisPublicBaseFromRequest(request);
  const useConfigScopedArt = Boolean(config?.id);
  const artworkAuth = useConfigScopedArt ? undefined : artworkAuthParamsForPolis(integrator);
  const posterQuery = config ? posterQueryWithBadgeVersion(config.posterQuery, config.customBadges) : undefined;

  const metaCacheKey = stremioMetaCacheKey({
    configId: config?.id ?? null,
    stremioType: rawType,
    imdbId: id,
    language,
    publicBase,
    posterQueryString: posterQuery,
    credentialFingerprint: stremioCredentialFingerprint(
      integrator.tmdb.credential,
      integrator.mdblistApiKey,
    ),
  });

  let meta: Record<string, unknown>;
  let partial = false;
  try {
    meta = await getOrBuildStremioMeta(
      metaCacheKey,
      config?.id ?? null,
      async () => {
        const resolved = await resolveTitleFromImdb({
          imdbId: id,
          stremioType,
          credential: integrator.tmdb!.credential,
          language,
        });
        if (!resolved) return {};
        partial = resolved.partial === true;
        const record = buildStremioMetaRecord(resolved, publicBase, artworkAuth, posterQuery, config?.id);
        if (partial) incompleteResults.add(record);
        return record;
      },
      () => !partial,
    );
  } catch (error) {
    console.warn(`[polis] meta ${rawType} ${id} failed: ${upstreamErrorLabel(error)}`);
    return jsonResponse({ meta: {} }, UPSTREAM_FAILURE_CACHE_SEC, 502);
  }

  rememberListedCastPhotos(castPhotoFilesInMeta(meta));
  return jsonResponse({ meta }, responseCacheSeconds(meta));
}

export async function handleStremioCatalogRequest(
  request: NextRequest,
  configId: string | null,
  rawType: string,
  rawId: string,
  extraPathSegments?: string[],
) {
  return handleStremioCatalogRequestInner(request, configId, rawType, rawId, extraPathSegments);
}

function overlayForCatalog(config: StoredPolisConfig | null): PosterOverlayQuery {
  return parsePosterOverlayQuery(new URLSearchParams(config?.posterQuery ?? defaultPosterQueryString()));
}

async function handleStremioCatalogRequestInner(
  request: NextRequest,
  configId: string | null,
  rawType: string,
  rawId: string,
  extraPathSegments?: string[],
) {
  const catalogId = normalizeMetaPathId(rawId);

  if (rawType !== "movie" && rawType !== "series") {
    return jsonResponse({ metas: [] }, 60);
  }

  const config = configId ? getPolisConfig(configId) : null;
  if (configId && !config) {
    return jsonResponse({ metas: [] }, 60, 404);
  }

  const integrator = resolvePolisIntegratorAuth(request, config);
  const extra = parseStremioCatalogExtra(extraPathSegments, request.nextUrl.searchParams);
  const skip = parseCatalogSkip(extra);
  const language = process.env.TMDB_LANGUAGE?.trim() || "en-US";
  const publicBase = polisPublicBaseFromRequest(request);

  const catalogCacheKey = stremioCatalogCacheKey({
    configId: config?.id ?? null,
    stremioType: rawType,
    catalogId,
    skip,
    language,
    publicBase,
    posterQueryString: config ? posterQueryWithBadgeVersion(config.posterQuery, config.customBadges) : undefined,
    catalogs: config?.catalogs,
    credentialFingerprint: stremioCredentialFingerprint(
      integrator.tmdb?.credential,
      integrator.mdblistApiKey,
    ),
  });
  let metas: Awaited<ReturnType<typeof fetchPolisCatalogMetas>>;
  let partial = false;
  try {
    metas = await getOrBuildStremioCatalog(
      catalogCacheKey,
      config?.id ?? null,
      async () => {
        const built = await fetchPolisCatalogMetas({
          type: rawType,
          catalogId,
          credential: integrator.tmdb?.credential ?? null,
          mdblistApiKey: integrator.mdblistAccountApiKey,
          language,
          publicBase,
          extra,
          posterQueryString: config ? posterQueryWithBadgeVersion(config.posterQuery, config.customBadges) : undefined,
          catalogDefinitions: config?.catalogs,
          configId: config?.id,
          ratingsKey: integrator.mdblistApiKey && overlayUsesMdblist(overlayForCatalog(config))
            ? {
                apiKey: integrator.mdblistApiKey,
                serverKeyProfile: serverKeyProfileFor(integrator.mdblistKeySource, config?.id ?? null),
              }
            : null,
          onIncomplete: () => {
            partial = true;
          },
        });
        if (skip === 0) prewarmCatalogPosters(built, publicBase);
        if (partial) incompleteResults.add(built);
        return built;
      },
      () => !partial,
    );
  } catch (error) {
    console.warn(`[polis] catalog ${rawType} ${catalogId} failed: ${upstreamErrorLabel(error)}`);
    return jsonResponse({ metas: [] }, UPSTREAM_FAILURE_CACHE_SEC, 502);
  }

  return jsonResponse({ metas }, responseCacheSeconds(metas));
}
