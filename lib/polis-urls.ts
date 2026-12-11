import { mergePosterQueryForAiometadataPattern } from "@/lib/integrator-auth";
import type { PosterOverlayQuery } from "@/lib/poster-query";
import { serializePosterQuery } from "@/lib/poster-query";
import { castPhotoFileFromProfilePath } from "@/lib/tmdb-cast-photo-path";

export function normalizePublicBase(base: string): string {
  return base.trim().replace(/\/$/, "");
}

const EPISODE_QUERY_KEYS = ["ep", "ep_parts"] as const;

function posterOnlyQuery(query: string): string {
  const params = new URLSearchParams(query);
  if (!EPISODE_QUERY_KEYS.some((key) => params.has(key))) return query;
  for (const key of EPISODE_QUERY_KEYS) params.delete(key);
  return params.toString();
}

export function posterArtUrl(params: {
  publicBase: string;
  imdbId: string;
  query: PosterOverlayQuery | string;
  configId?: string | null;
}): string {
  const b = normalizePublicBase(params.publicBase);
  const qs = posterOnlyQuery(
    typeof params.query === "string" ? params.query.trim() : serializePosterQuery(params.query),
  );
  const path = params.configId
    ? `/${params.configId}/poster/imdb/poster-default/${params.imdbId}.jpg`
    : `/poster/imdb/poster-default/${params.imdbId}.jpg`;
  return qs ? `${b}${path}?${qs}` : `${b}${path}`;
}

const SHAPE_PARAM = "shape";
const LANDSCAPE_SHAPE = "landscape";

function queryWithoutShape(query: string): string {
  const params = new URLSearchParams(query);
  params.delete(SHAPE_PARAM);
  return params.toString();
}

export function landscapePosterArtUrl(params: {
  publicBase: string;
  imdbId: string;
  query: string;
  configId?: string | null;
}): string {
  const base = queryWithoutShape(params.query);
  const query = base ? `${base}&${SHAPE_PARAM}=${LANDSCAPE_SHAPE}` : `${SHAPE_PARAM}=${LANDSCAPE_SHAPE}`;
  return posterArtUrl({ ...params, query });
}

export function backdropArtUrl(
  publicBase: string,
  imdbId: string,
  configId?: string | null,
): string {
  const b = normalizePublicBase(publicBase);
  const path = configId
    ? `/${configId}/backdrop/imdb/default/${imdbId}.jpg`
    : `/backdrop/imdb/default/${imdbId}.jpg`;
  return `${b}${path}`;
}

export function episodeArtUrl(params: {
  publicBase: string;
  configId: string;
  imdbId: string;
  season: number;
  episode: number;
  version: string;
}): string {
  const b = normalizePublicBase(params.publicBase);
  return `${b}/${params.configId}/episode/imdb/${params.imdbId}/${params.season}/${params.episode}.jpg?v=${params.version}`;
}

export function castPhotoArtUrl(publicBase: string, profilePath: string): string | null {
  const file = castPhotoFileFromProfilePath(profilePath);
  return file ? `${normalizePublicBase(publicBase)}/cast/tmdb/${file}` : null;
}

export function logoArtUrl(publicBase: string, imdbId: string, configId?: string | null): string {
  const b = normalizePublicBase(publicBase);
  const path = configId
    ? `/${configId}/logo/imdb/default/${imdbId}.png`
    : `/logo/imdb/default/${imdbId}.png`;
  return `${b}${path}`;
}

export type AiometadataPatternSet = {
  posterPattern: string;
  landscapePattern: string;
};

export function examplePosterUrl(publicBase: string, imdbId = "tt0111161"): string {
  const b = normalizePublicBase(publicBase);
  return `${b}/poster/imdb/poster-default/${imdbId}.jpg`;
}

export function aiometadataArtPatterns(
  publicBase: string,
  posterQueryString: string,
): AiometadataPatternSet {
  const b = normalizePublicBase(publicBase);
  const merged = mergePosterQueryForAiometadataPattern(posterOnlyQuery(queryWithoutShape(posterQueryString.trim())));
  const path = `${b}/poster/imdb/poster-default/{imdb_id}.jpg?${merged}`;
  return {
    posterPattern: `${path}&${SHAPE_PARAM}={shape}`,
    landscapePattern: `${path}&${SHAPE_PARAM}=${LANDSCAPE_SHAPE}`,
  };
}
