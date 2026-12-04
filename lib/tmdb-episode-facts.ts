import type { EpisodeFacts } from "@/lib/episode-overlay";
import type { TmdbCredential } from "@/lib/tmdb-auth";
import { tmdbApiGet } from "@/lib/tmdb-api-get";
import { findTmdbTitle } from "@/lib/tmdb-resolve";

export type EpisodeStillFacts = EpisodeFacts & { stillPath: string | null };

type SeasonEpisodeJson = {
  episode_number?: unknown;
  name?: unknown;
  air_date?: unknown;
  runtime?: unknown;
  vote_average?: unknown;
  vote_count?: unknown;
  episode_type?: unknown;
  still_path?: unknown;
};

const TMDB_STILL_PATH = /^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png)$/;

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function safeTmdbStillPath(value: unknown): string | null {
  const path = nonEmptyString(value);
  return path && TMDB_STILL_PATH.test(path) ? path : null;
}

export function episodeFactsFromSeason(
  payload: unknown,
  season: number,
  episode: number,
): EpisodeStillFacts | null {
  const episodes = (payload as { episodes?: unknown } | null)?.episodes;
  if (!Array.isArray(episodes)) return null;
  const match = episodes.find(
    (entry): entry is SeasonEpisodeJson =>
      typeof entry === "object" && entry !== null && (entry as SeasonEpisodeJson).episode_number === episode,
  );
  if (!match) return null;
  return {
    season,
    episode,
    title: nonEmptyString(match.name),
    airDate: nonEmptyString(match.air_date),
    runtimeMin: finiteNumber(match.runtime),
    voteAverage: finiteNumber(match.vote_average),
    voteCount: finiteNumber(match.vote_count),
    episodeType: nonEmptyString(match.episode_type),
    stillPath: safeTmdbStillPath(match.still_path),
  };
}

export async function fetchEpisodeStillFacts(params: {
  imdbId: string;
  season: number;
  episode: number;
  credential: TmdbCredential;
  language: string;
}): Promise<EpisodeStillFacts | null> {
  const hit = await findTmdbTitle(params.imdbId, params.credential, params.language);
  if (!hit || hit.stremioType !== "series") return null;
  const url = new URL(`https://api.themoviedb.org/3/tv/${hit.tmdbId}/season/${params.season}`);
  url.searchParams.set("language", params.language);
  const payload = await tmdbApiGet(url, params.credential);
  return episodeFactsFromSeason(payload, params.season, params.episode);
}
