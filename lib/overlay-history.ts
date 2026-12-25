import type { PosterOverlayQuery } from "@/lib/poster-query";
import { serializePosterQuery } from "@/lib/poster-query";

export const OVERLAY_HISTORY_LIMIT = 50;

export function sameOverlay(a: PosterOverlayQuery, b: PosterOverlayQuery): boolean {
  return serializePosterQuery(a) === serializePosterQuery(b);
}

export function pushOverlayHistory(
  history: readonly PosterOverlayQuery[],
  previous: PosterOverlayQuery,
): PosterOverlayQuery[] {
  return [...history, previous].slice(-OVERLAY_HISTORY_LIMIT);
}
