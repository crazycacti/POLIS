import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import sharp from "sharp";

import { BoundedTtlCache } from "@/lib/bounded-ttl-cache";
import { imageResponse } from "@/lib/cached-file-response";
import { proxyClientKey } from "@/lib/client-request-context";
import { artworkRendersPerClient } from "@/lib/client-render-budget";
import { episodeLabels, parseEpisodeParts, type EpisodeFacts } from "@/lib/episode-overlay";
import { withPolisRenderLimit } from "@/lib/polis-render-limit";
import { POLIS_RENDERER_REVISION } from "@/lib/polis-renderer";
import { polisSingleflight } from "@/lib/polis-singleflight";
import { parsePosterOverlayQuery } from "@/lib/poster-query";
import { EPISODE_STILL_HEIGHT, EPISODE_STILL_WIDTH, renderEpisodeStill } from "@/lib/render-episode-still";

const PREVIEW_SINGLEFLIGHT_PREFIX = "episode-preview";
const PREVIEW_MEMORY_ENTRIES = 48;
const PREVIEW_DAYS_SINCE_AIR = 2;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const PREVIEW_MAX_AGE_SEC = 24 * 60 * 60;
const PREVIEW_MEMORY_TTL_MS = PREVIEW_MAX_AGE_SEC * 1000;

const previewRenders = new BoundedTtlCache<Buffer>(PREVIEW_MEMORY_ENTRIES, PREVIEW_MEMORY_TTL_MS);

const SAMPLE_STILL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${EPISODE_STILL_WIDTH}" height="${EPISODE_STILL_HEIGHT}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e3a5f"/><stop offset="0.45" stop-color="#334155"/><stop offset="1" stop-color="#78350f"/></linearGradient><radialGradient id="r" cx="0.7" cy="0.35" r="0.5"><stop offset="0" stop-color="#fbbf24" stop-opacity="0.35"/><stop offset="1" stop-color="#fbbf24" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><rect width="100%" height="100%" fill="url(#r)"/></svg>`;

export function sampleEpisodeFacts(now = Date.now()): EpisodeFacts {
  const aired = new Date(now - PREVIEW_DAYS_SINCE_AIR * MS_PER_DAY).toISOString().slice(0, 10);
  return {
    season: 2,
    episode: 5,
    title: "Episode title",
    airDate: aired,
    runtimeMin: 52,
    voteAverage: 8.4,
    voteCount: 120,
    episodeType: "finale",
  };
}

export async function handleEpisodePreviewRequest(request: NextRequest): Promise<NextResponse> {
  const overlay = parsePosterOverlayQuery(request.nextUrl.searchParams);
  const labels = episodeLabels({
    style: overlay.episodeStyle,
    parts: parseEpisodeParts(overlay.episodeParts),
    facts: sampleEpisodeFacts(),
  });
  const cacheKey = [
    String(POLIS_RENDERER_REVISION),
    overlay.episodeStyle,
    String(overlay.pillAlpha),
    overlay.ratingColor,
    JSON.stringify(labels),
  ].join("\0");
  const headers = {
    "Content-Type": "image/jpeg",
    "Cache-Control": `public, max-age=${PREVIEW_MAX_AGE_SEC}`,
  };

  const cached = previewRenders.get(cacheKey);
  if (cached) return imageResponse(request, { bytes: cached }, headers);

  const clientKey = proxyClientKey(request);
  if (!artworkRendersPerClient.take(clientKey)) {
    return new NextResponse("Too many requests", {
      status: 429,
      headers: { "Cache-Control": "no-store", "Retry-After": String(artworkRendersPerClient.retryAfterSec(clientKey)) },
    });
  }

  const jpeg = await polisSingleflight(`${PREVIEW_SINGLEFLIGHT_PREFIX}:${cacheKey}`, async () => {
    const still = await sharp(Buffer.from(SAMPLE_STILL_SVG)).png().toBuffer();
    const rendered = await renderEpisodeStill({
      still,
      style: overlay.episodeStyle,
      labels,
      look: overlay,
      cpuStage: withPolisRenderLimit,
    });
    previewRenders.set(cacheKey, rendered);
    return rendered;
  });
  return imageResponse(request, { bytes: jpeg }, headers);
}
