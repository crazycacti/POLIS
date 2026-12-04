import { describe, expect, test } from "bun:test";
import sharp from "sharp";

import { episodeLabels } from "@/lib/episode-overlay";
import { sampleEpisodeFacts } from "@/lib/episode-preview";
import { POSTER_OVERLAY_DEFAULTS } from "@/lib/poster-query";
import { EPISODE_STILL_HEIGHT, EPISODE_STILL_WIDTH, renderEpisodeStill } from "@/lib/render-episode-still";

async function flatStill(): Promise<Buffer> {
  return sharp({ create: { width: 1280, height: 720, channels: 3, background: { r: 40, g: 60, b: 90 } } })
    .png()
    .toBuffer();
}

async function meanDifference(a: Buffer, b: Buffer): Promise<number> {
  const [left, right] = await Promise.all([
    sharp(a).raw().toBuffer(),
    sharp(b).raw().toBuffer(),
  ]);
  let total = 0;
  for (let i = 0; i < left.length; i += 1) total += Math.abs((left[i] ?? 0) - (right[i] ?? 0));
  return total / left.length;
}

describe("renderEpisodeStill", () => {
  for (const style of ["corner", "band", "match"] as const) {
    test(`${style} draws on a 480 by 270 JPEG`, async () => {
      const still = await flatStill();
      const labels = episodeLabels({ style, parts: ["number", "score", "new", "milestone"], facts: sampleEpisodeFacts() });
      const plain = await renderEpisodeStill({ still, style: "off", labels, look: POSTER_OVERLAY_DEFAULTS });
      const drawn = await renderEpisodeStill({ still, style, labels, look: POSTER_OVERLAY_DEFAULTS });
      const meta = await sharp(drawn).metadata();
      expect(meta.format).toBe("jpeg");
      expect(meta.width).toBe(EPISODE_STILL_WIDTH);
      expect(meta.height).toBe(EPISODE_STILL_HEIGHT);
      expect(await meanDifference(plain, drawn)).toBeGreaterThan(1);
    });
  }

  test("corner tags put the New or milestone tag in the bottom left, clear of the top row", async () => {
    const still = await flatStill();
    const none = { number: null, score: null, tag: null, title: null, runtime: null };
    const tagged = { ...none, number: "S12 E24", score: 9.9, tag: "Midseason finale" as const };
    const withoutTag = { ...tagged, tag: null };
    const a = await renderEpisodeStill({ still, style: "corner", labels: tagged, look: POSTER_OVERLAY_DEFAULTS });
    const b = await renderEpisodeStill({ still, style: "corner", labels: withoutTag, look: POSTER_OVERLAY_DEFAULTS });
    const bottomLeft = { left: 0, top: Math.round(EPISODE_STILL_HEIGHT * 0.6), width: EPISODE_STILL_WIDTH / 2, height: Math.round(EPISODE_STILL_HEIGHT * 0.4) };
    const [x, y] = await Promise.all([a, b].map((img) => sharp(img).extract(bottomLeft).png().toBuffer()));
    expect(await meanDifference(x as Buffer, y as Buffer)).toBeGreaterThan(1);
  });

  test("no labels leaves the still plain", async () => {
    const still = await flatStill();
    const labels = { number: null, score: null, tag: null, title: null, runtime: null };
    const plain = await renderEpisodeStill({ still, style: "off", labels, look: POSTER_OVERLAY_DEFAULTS });
    const corner = await renderEpisodeStill({ still, style: "corner", labels, look: POSTER_OVERLAY_DEFAULTS });
    expect(await meanDifference(plain, corner)).toBeLessThan(0.5);
  });
});
