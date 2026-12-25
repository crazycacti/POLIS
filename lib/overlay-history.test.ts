import { expect, test } from "bun:test";

import { OVERLAY_HISTORY_LIMIT, pushOverlayHistory, sameOverlay } from "@/lib/overlay-history";
import { parsePosterOverlayQuery, type PosterOverlayQuery } from "@/lib/poster-query";

const base = parsePosterOverlayQuery(new URLSearchParams());

test("overlays with the same settings are equal", () => {
  expect(sameOverlay(base, { ...base })).toBe(true);
  expect(sameOverlay(base, { ...base, rating: !base.rating })).toBe(false);
});

test("history keeps only the newest entries", () => {
  let history: PosterOverlayQuery[] = [];
  for (let size = 0; size <= OVERLAY_HISTORY_LIMIT; size += 1) {
    history = pushOverlayHistory(history, { ...base, padX: size });
  }
  expect(history).toHaveLength(OVERLAY_HISTORY_LIMIT);
  expect(history[0]?.padX).toBe(1);
});
