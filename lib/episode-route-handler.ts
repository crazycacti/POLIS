import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { imageResponse } from "@/lib/cached-file-response";
import { proxyClientKey } from "@/lib/client-request-context";
import { artworkRendersPerClient, imageProxyFetchesPerClient } from "@/lib/client-render-budget";
import { episodeLabels, isNewEpisode, parseEpisodeParts, type EpisodeLabels } from "@/lib/episode-overlay";
import { episodeThumbnailUrl } from "@/lib/episode-thumbnail";
import { sniffImageType } from "@/lib/image-sniff";
import { polisCacheScope } from "@/lib/polis-cache-path";
import { getPolisConfig } from "@/lib/polis-config-store";
import { polisArtworkDiskTtlMs, readPolisDiskBytes, storePolisDiskBytesInBackground } from "@/lib/polis-disk-cache";
import { withPolisRenderLimit } from "@/lib/polis-render-limit";
import { POLIS_RENDERER_REVISION } from "@/lib/polis-renderer";
import { polisSingleflight } from "@/lib/polis-singleflight";
import { parsePosterOverlayQuery, type PosterOverlayQuery } from "@/lib/poster-query";
import { type EpisodeStillFetch, fetchEpisodeStillBytes, renderEpisodeStill } from "@/lib/render-episode-still";
import { stremioCorsHeaders } from "@/lib/stremio-cors";
import { resolvePolisIntegratorAuth } from "@/lib/stremio-integrator-auth";
import { resolveTmdbAuth } from "@/lib/tmdb-auth";
import { fetchEpisodeStillFacts, type EpisodeStillFacts } from "@/lib/tmdb-episode-facts";

const EPISODE_NAMESPACE = "episode";
const PLAIN_STILL_NAMESPACE = "episode-still";
const PLAIN_STILL_SCOPE = "g";
const IMDB_ID = /^tt\d{1,10}$/;
const EPISODE_NUMBER = /^\d{1,4}$/;
const RECENT_DISK_TTL_MS = 6 * 60 * 60 * 1000;
const AIRED_MAX_AGE_SEC = 24 * 60 * 60;
const RECENT_MAX_AGE_SEC = 60 * 60;
const FALLBACK_MAX_AGE_SEC = 10 * 60;
const FAILURE_MAX_AGE_SEC = 60;
const WARN_INTERVAL_MS = 10 * 60 * 1000;

const warnedAt = new Map<string, number>();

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

type UnservedStill = Exclude<EpisodeStillFetch, { kind: "image" }>;
type RenderOutcome = { kind: "jpeg"; jpeg: Buffer } | { kind: "still"; bytes: Buffer } | UnservedStill;

async function renderOrRead(params: {
  cacheKey: string;
  scope: string;
  ttlMs: number;
  target: EpisodeRequestTarget;
  facts: EpisodeStillFacts;
  overlay: PosterOverlayQuery;
  labels: EpisodeLabels;
}): Promise<RenderOutcome> {
  const { cacheKey, scope, ttlMs } = params;
  return polisSingleflight(`${EPISODE_NAMESPACE}:${scope}:${cacheKey}`, async (): Promise<RenderOutcome> => {
    const raced = await readPolisDiskBytes(EPISODE_NAMESPACE, scope, cacheKey, ".jpg", ttlMs);
    if (raced) return { kind: "jpeg", jpeg: raced };
    const still = await fetchEpisodeStillBytes({ ...params.target, stillPath: params.facts.stillPath });
    if (still.kind !== "image") return still;
    try {
      const jpeg = await renderEpisodeStill({
        still: still.bytes,
        style: params.overlay.episodeStyle,
        labels: params.labels,
        look: params.overlay,
        cpuStage: withPolisRenderLimit,
      });
      void storePolisDiskBytesInBackground(EPISODE_NAMESPACE, scope, cacheKey, ".jpg", jpeg);
      return { kind: "jpeg", jpeg };
    } catch (error) {
      console.warn(`[polis] episode still render failed for ${params.target.imdbId}: ${errorMessage(error)}`);
      storePlainStill(params.target, params.facts.stillPath, still.bytes);
      return { kind: "still", bytes: still.bytes };
    }
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

function plainStillKey(target: EpisodeRequestTarget, stillPath: string | null): string {
  return [target.imdbId, String(target.season), String(target.episode), stillPath ?? "metahub"].join("\0");
}

function plainStillTtlMs(stillPath: string | null): number {
  return stillPath ? polisArtworkDiskTtlMs() : RECENT_DISK_TTL_MS;
}

function storePlainStill(target: EpisodeRequestTarget, stillPath: string | null, bytes: Buffer): void {
  void storePolisDiskBytesInBackground(PLAIN_STILL_NAMESPACE, PLAIN_STILL_SCOPE, plainStillKey(target, stillPath), "", bytes);
}

async function readPlainStill(target: EpisodeRequestTarget, stillPath: string | null): Promise<Buffer | null> {
  const bytes = await readPolisDiskBytes(
    PLAIN_STILL_NAMESPACE,
    PLAIN_STILL_SCOPE,
    plainStillKey(target, stillPath),
    "",
    plainStillTtlMs(stillPath),
  );
  return bytes && sniffImageType(bytes) ? bytes : null;
}

function stillResponse(request: NextRequest, bytes: Buffer, maxAgeSec: number): Promise<NextResponse> {
  return imageResponse(request, { bytes }, {
    "Content-Type": sniffImageType(bytes) ?? "image/jpeg",
    "Cache-Control": `public, max-age=${maxAgeSec}`,
    ...stremioCorsHeaders(),
  });
}

function failureResponse(): NextResponse {
  return new NextResponse(null, {
    status: 502,
    headers: { "Cache-Control": `public, max-age=${FAILURE_MAX_AGE_SEC}`, ...stremioCorsHeaders() },
  });
}

function unservedStillResponse(target: EpisodeRequestTarget, stillPath: string | null, still: UnservedStill): NextResponse {
  if (still.kind === "refused") return failureResponse();
  warnThrottled("unreachable", `[polis] episode still host unreachable for ${target.imdbId}: ${still.reason}`);
  return redirectToStill(target, stillPath);
}

function warnThrottled(kind: string, message: string): void {
  const now = Date.now();
  if (now - (warnedAt.get(kind) ?? Number.NEGATIVE_INFINITY) < WARN_INTERVAL_MS) return;
  warnedAt.set(kind, now);
  console.warn(message);
}

function limitedResponse(clientKey: string): NextResponse {
  return new NextResponse(null, {
    status: 429,
    headers: {
      "Cache-Control": "no-store",
      "Retry-After": String(imageProxyFetchesPerClient.retryAfterSec(clientKey)),
      ...stremioCorsHeaders(),
    },
  });
}

async function servePlainStill(
  request: NextRequest,
  target: EpisodeRequestTarget,
  stillPath: string | null,
  maxAgeSec: number,
): Promise<NextResponse> {
  const cached = await readPlainStill(target, stillPath);
  if (cached) return stillResponse(request, cached, maxAgeSec);

  const clientKey = proxyClientKey(request);
  if (!imageProxyFetchesPerClient.take(clientKey)) return limitedResponse(clientKey);

  const still = await polisSingleflight(`${PLAIN_STILL_NAMESPACE}:${plainStillKey(target, stillPath)}`, () =>
    fetchEpisodeStillBytes({ ...target, stillPath }),
  );
  if (still.kind !== "image") return unservedStillResponse(target, stillPath, still);
  storePlainStill(target, stillPath, still.bytes);
  return stillResponse(request, still.bytes, maxAgeSec);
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
  if (overlay.episodeStyle === "off" || !auth) return servePlainStill(request, target, null, RECENT_MAX_AGE_SEC);

  const language = process.env.TMDB_LANGUAGE?.trim() || "en-US";
  const facts = await fetchEpisodeStillFacts({ ...target, credential: auth.credential, language }).catch(
    (error: unknown) => {
      warnThrottled("facts", `[polis] episode facts failed for ${target.imdbId}: ${errorMessage(error)}`);
      return null;
    },
  );
  if (!facts) return servePlainStill(request, target, null, RECENT_MAX_AGE_SEC);
  const airedMs = facts.airDate ? Date.parse(facts.airDate) : Number.NaN;
  const aired = Number.isFinite(airedMs) && airedMs <= Date.now();
  if (!facts.stillPath && !aired) return servePlainStill(request, target, null, RECENT_MAX_AGE_SEC);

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
  if (!artworkRendersPerClient.take(clientKey)) {
    return servePlainStill(request, target, facts.stillPath, FALLBACK_MAX_AGE_SEC);
  }

  const outcome = await renderOrRead({ cacheKey, scope, ttlMs, target, facts, overlay, labels }).catch(
    (error: unknown) => {
      console.warn(`[polis] episode still failed for ${target.imdbId}: ${errorMessage(error)}`);
      return null;
    },
  );
  if (!outcome) return failureResponse();
  if (outcome.kind === "jpeg") return imageResponse(request, { bytes: outcome.jpeg }, headers);
  if (outcome.kind === "still") return stillResponse(request, outcome.bytes, FALLBACK_MAX_AGE_SEC);
  return unservedStillResponse(target, facts.stillPath, outcome);
}
