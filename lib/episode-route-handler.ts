import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { imageResponse } from "@/lib/cached-file-response";
import { proxyClientKey } from "@/lib/client-request-context";
import { artworkRendersPerClient } from "@/lib/client-render-budget";
import { episodeLabels, isNewEpisode, parseEpisodeParts, type EpisodeLabels } from "@/lib/episode-overlay";
import { episodeThumbnailUrl } from "@/lib/episode-thumbnail";
import { polisCacheScope } from "@/lib/polis-cache-path";
import { getPolisConfig } from "@/lib/polis-config-store";
import { polisArtworkDiskTtlMs, readPolisDiskBytes, storePolisDiskBytesInBackground } from "@/lib/polis-disk-cache";
import { withPolisRenderLimit } from "@/lib/polis-render-limit";
import { POLIS_RENDERER_REVISION } from "@/lib/polis-renderer";
import { polisSingleflight } from "@/lib/polis-singleflight";
import { parsePosterOverlayQuery, type PosterOverlayQuery } from "@/lib/poster-query";
import { fetchEpisodeStillBytes, renderEpisodeStill } from "@/lib/render-episode-still";
import { stremioCorsHeaders } from "@/lib/stremio-cors";
import { resolvePolisIntegratorAuth } from "@/lib/stremio-integrator-auth";
import { resolveTmdbAuth } from "@/lib/tmdb-auth";
import { fetchEpisodeStillFacts, type EpisodeStillFacts } from "@/lib/tmdb-episode-facts";

const EPISODE_NAMESPACE = "episode";
const IMDB_ID = /^tt\d{1,10}$/;
const EPISODE_NUMBER = /^\d{1,4}$/;
const RECENT_DISK_TTL_MS = 6 * 60 * 60 * 1000;
const AIRED_MAX_AGE_SEC = 24 * 60 * 60;
const RECENT_MAX_AGE_SEC = 60 * 60;
const FALLBACK_MAX_AGE_SEC = 10 * 60;

export type EpisodeRequestTarget = { imdbId: string; season: number; episode: number };

export function parseEpisodeTarget(imdbId: string, season: string, file: string): EpisodeRequestTarget | null {
  const episodeRaw = file.replace(/\.jpe?g$/i, "");
  if (!IMDB_ID.test(imdbId) || !EPISODE_NUMBER.test(season) || !EPISODE_NUMBER.test(episodeRaw)) return null;
  return { imdbId, season: Number(season), episode: Number(episodeRaw) };
}

function redirectToStill(target: EpisodeRequestTarget, stillPath: string | null): NextResponse {
  const url = episodeThumbnailUrl({ ...target, stillPath });
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "Cache-Control": `public, max-age=${FALLBACK_MAX_AGE_SEC}`, ...stremioCorsHeaders() },
  });
}

export function episodeCacheKey(params: {
  target: EpisodeRequestTarget;
  language: string;
  overlay: Pick<PosterOverlayQuery, "episodeStyle" | "pillAlpha" | "ratingColor">;
  labels: EpisodeLabels;
  stillPath: string | null;
}): string {
  const { target, overlay } = params;
  return [
    String(POLIS_RENDERER_REVISION),
    EPISODE_NAMESPACE,
    params.language,
    target.imdbId,
    String(target.season),
    String(target.episode),
    overlay.episodeStyle,
    String(overlay.pillAlpha),
    overlay.ratingColor,
    params.stillPath ?? "metahub",
    JSON.stringify(params.labels),
  ].join("\0");
}

async function renderOrRead(params: {
  cacheKey: string;
  scope: string;
  ttlMs: number;
  target: EpisodeRequestTarget;
  facts: EpisodeStillFacts;
  overlay: PosterOverlayQuery;
  labels: EpisodeLabels;
}): Promise<Buffer | null> {
  const { cacheKey, scope, ttlMs } = params;
  return polisSingleflight(`${EPISODE_NAMESPACE}:${scope}:${cacheKey}`, async () => {
    const raced = await readPolisDiskBytes(EPISODE_NAMESPACE, scope, cacheKey, ".jpg", ttlMs);
    if (raced) return raced;
    const still = await fetchEpisodeStillBytes({ ...params.target, stillPath: params.facts.stillPath });
    if (!still) return null;
    const jpeg = await renderEpisodeStill({
      still: still.bytes,
      style: params.overlay.episodeStyle,
      labels: params.labels,
      look: params.overlay,
      cpuStage: withPolisRenderLimit,
    });
    void storePolisDiskBytesInBackground(EPISODE_NAMESPACE, scope, cacheKey, ".jpg", jpeg);
    return jpeg;
  });
}

export async function handleEpisodeRequest(
  request: NextRequest,
  configId: string,
  target: EpisodeRequestTarget,
): Promise<NextResponse> {
  const config = getPolisConfig(configId);
  if (!config) return new NextResponse("Not found", { status: 404 });

  const overlay = parsePosterOverlayQuery(new URLSearchParams(config.posterQuery));
  const integrator = resolvePolisIntegratorAuth(request, config);
  const auth = integrator.tmdb ?? resolveTmdbAuth(request);
  if (overlay.episodeStyle === "off" || !auth) return redirectToStill(target, null);

  const language = process.env.TMDB_LANGUAGE?.trim() || "en-US";
  const facts = await fetchEpisodeStillFacts({ ...target, credential: auth.credential, language }).catch(() => null);
  if (!facts) return redirectToStill(target, null);
  const airedMs = facts.airDate ? Date.parse(facts.airDate) : Number.NaN;
  const aired = Number.isFinite(airedMs) && airedMs <= Date.now();
  if (!facts.stillPath && !aired) return redirectToStill(target, null);

  const labels = episodeLabels({
    style: overlay.episodeStyle,
    parts: parseEpisodeParts(overlay.episodeParts),
    facts,
  });
  const recent = !aired || isNewEpisode(facts.airDate);
  const ttlMs = recent ? RECENT_DISK_TTL_MS : polisArtworkDiskTtlMs();
  const maxAge = recent ? RECENT_MAX_AGE_SEC : AIRED_MAX_AGE_SEC;
  const headers = {
    "Content-Type": "image/jpeg",
    "Cache-Control": `public, max-age=${maxAge}`,
    ...stremioCorsHeaders(),
  };

  const scope = polisCacheScope(configId);
  const cacheKey = episodeCacheKey({ target, language, overlay, labels, stillPath: facts.stillPath });
  const cached = await readPolisDiskBytes(EPISODE_NAMESPACE, scope, cacheKey, ".jpg", ttlMs);
  if (cached) return imageResponse(request, { bytes: cached }, headers);

  const clientKey = proxyClientKey(request);
  if (!artworkRendersPerClient.take(clientKey)) return redirectToStill(target, facts.stillPath);

  const jpeg = await renderOrRead({ cacheKey, scope, ttlMs, target, facts, overlay, labels }).catch((error: unknown) => {
    console.warn(`[polis] episode still render failed for ${target.imdbId}: ${error instanceof Error ? error.message : "unknown error"}`);
    return null;
  });
  if (!jpeg) return redirectToStill(target, facts.stillPath);
  return imageResponse(request, { bytes: jpeg }, headers);
}
