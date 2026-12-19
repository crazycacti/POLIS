import sharp from "sharp";

import { fetchArtworkBytes } from "@/lib/artwork-url-allow";
import { episodeThumbnailUrl } from "@/lib/episode-thumbnail";
import { sniffImageType } from "@/lib/image-sniff";
import type { EpisodeLabels, EpisodeStyle } from "@/lib/episode-overlay";
import { type CpuStage, runWithoutRenderLimit } from "@/lib/polis-render-limit";
import { ensurePolisSharpConfigured } from "@/lib/polis-sharp-config";
import { INTERMEDIATE_PNG } from "@/lib/poster-encode";
import type { PosterOverlayQuery } from "@/lib/poster-query";
import { measureSoftText, softCapHeight, softTextPath, fitSoftText } from "@/lib/poster-soft-font";
import {
  capsuleAt,
  capsuleSvg,
  pillOpacity,
  ratingCapsuleAt,
  ratingCapsuleSvg,
  ratingRingSvg,
  ringColor,
  starPath,
  topTabAt,
  type Capsule,
} from "@/lib/render-poster-soft";
import { fetchUpstream } from "@/lib/upstream-fetch";

export const EPISODE_STILL_WIDTH = 480;
export const EPISODE_STILL_HEIGHT = 270;

const PAD_X_SHARE = 0.08;
const PAD_Y_SHARE = 0.07;
const LABEL_FS_SHARE = 0.12;
const ROW_GAP_SHARE = 0.3;
const WATCHED_BADGE_RESERVE = 0.22;
const BAND_HEIGHT_SHARE = 0.58;
const BAND_TITLE_FS_SHARE = 0.11;
const BAND_SUB_FS_SHARE = 0.085;
const BAND_SUB_GAP_SHARE = 0.9;
const BAND_LINE_GAP_SHARE = 0.55;
const BAND_BOTTOM_LIFT = 1.4;
const BAND_STOPS: [number, number][] = [
  [0, 0.88],
  [0.55, 0.6],
  [1, 0],
];
const RING_DIAMETER_SHARE = 0.3;
const RING_STROKE_SHARE = 0.09;
const RING_SCORE_FS_SHARE = 0.3;
const MATCH_BOTTOM_LIFT = 1.5;
const CORNER_BOTTOM_LIFT = 1.5;
const TAB_MAX_WIDTH_SHARE = 0.6;
const STAR_SHARE = 0.78;
const TEXT_PRIMARY = "#ffffff";
const TEXT_SECONDARY = "#e4e4e7";
const JPEG_QUALITY = 80;

export type EpisodeLook = Pick<PosterOverlayQuery, "pillAlpha" | "ratingColor">;

export const EPISODE_STILL_MAX_BYTES = 2 * 1024 * 1024;

export type EpisodeStillFetch =
  | { kind: "image"; bytes: Buffer }
  | { kind: "refused" }
  | { kind: "unreachable"; reason: string };

export async function fetchEpisodeStillBytes(
  params: { imdbId: string; season: number; episode: number; stillPath: string | null },
  fetchFn: typeof fetchUpstream = fetchUpstream,
): Promise<EpisodeStillFetch> {
  let bytes: Buffer | null;
  try {
    bytes = await fetchArtworkBytes(
      episodeThumbnailUrl(params),
      (target, init) => fetchFn(target, init),
      EPISODE_STILL_MAX_BYTES,
    );
  } catch (error) {
    return { kind: "unreachable", reason: error instanceof Error ? error.message : "unknown error" };
  }
  return bytes && sniffImageType(bytes) ? { kind: "image", bytes } : { kind: "refused" };
}

function bandShade(w: number, top: number, height: number): string {
  const stops = BAND_STOPS.map(
    ([offset, alpha]) => `<stop offset="${offset}" stop-color="#000" stop-opacity="${alpha}"/>`,
  ).join("");
  return `<defs><linearGradient id="band" x1="0" y1="1" x2="0" y2="0">${stops}</linearGradient></defs><rect x="0" y="${top}" width="${w}" height="${height}" fill="url(#band)"/>`;
}

function textPart(text: string, x: number, baseline: number, fs: number, weight: 600 | 700, fill: string): string | null {
  const placed = softTextPath(text, x, baseline, fs, weight);
  return placed ? `<path d="${placed.d}" fill="${fill}"/>` : null;
}

async function cornerParts(base: Buffer, labels: EpisodeLabels, look: EpisodeLook, w: number, h: number): Promise<string[]> {
  const fs = Math.round(h * LABEL_FS_SHARE);
  const padX = Math.round(w * PAD_X_SHARE);
  const padY = Math.round(h * PAD_Y_SHARE);
  const gap = Math.round(fs * ROW_GAP_SHARE);
  const alpha = pillOpacity(look);
  const rowRight = w - padX - Math.round(w * WATCHED_BADGE_RESERVE);
  const parts: string[] = [];
  let left = padX;
  let centerY = 0;

  if (labels.score != null) {
    const probe = ratingCapsuleAt({ valueTen: labels.score, fs, right: 0, centerY: 0, star: true });
    centerY = padY + probe.rect.height / 2;
    const capsule = ratingCapsuleAt({ valueTen: labels.score, fs, right: left + probe.rect.width, centerY, star: true });
    if (capsule.rect.left + capsule.rect.width <= rowRight) {
      parts.push(...(await ratingCapsuleSvg(base, capsule, ringColor(look, labels.score, "tmdb"), alpha)));
      left += capsule.rect.width + gap;
    }
  }
  if (labels.number) {
    const probe = capsuleAt(labels.number, fs, 0, 0, rowRight - left);
    if (probe) {
      if (!centerY) centerY = padY + probe.rect.height / 2;
      const placed: Capsule = { ...probe, rect: { ...probe.rect, left, top: Math.round(centerY - probe.rect.height / 2) } };
      parts.push(...(await capsuleSvg(base, placed, alpha)));
    }
  }
  if (labels.tag) {
    const probe = capsuleAt(labels.tag, fs, padX, 0, w - padX * 2);
    if (probe) {
      const bottom = Math.round(h - padY * CORNER_BOTTOM_LIFT);
      const placed: Capsule = { ...probe, rect: { ...probe.rect, top: bottom - probe.rect.height } };
      parts.push(...(await capsuleSvg(base, placed, alpha)));
    }
  }
  return parts;
}

async function bandParts(base: Buffer, labels: EpisodeLabels, look: EpisodeLook, w: number, h: number): Promise<string[]> {
  const padX = Math.round(w * PAD_X_SHARE);
  const padY = Math.round(h * PAD_Y_SHARE);
  const titleFs = Math.round(h * BAND_TITLE_FS_SHARE);
  const subFs = Math.round(h * BAND_SUB_FS_SHARE);
  const maxWidth = w - padX * 2;
  const parts: string[] = [];

  const subBaseline = Math.round(h - padY * BAND_BOTTOM_LIFT);
  const subItems: { text: string; star: boolean }[] = [];
  if (labels.number) subItems.push({ text: labels.number, star: false });
  if (labels.runtime) subItems.push({ text: labels.runtime, star: false });
  if (labels.score != null) subItems.push({ text: labels.score >= 10 ? "10" : labels.score.toFixed(1), star: true });
  const hasSub = subItems.length > 0;
  const titleBaseline = hasSub
    ? Math.round(subBaseline - softCapHeight(subFs, 600) - titleFs * BAND_LINE_GAP_SHARE)
    : subBaseline;

  if (labels.title || hasSub) {
    const top = Math.round(h * (1 - BAND_HEIGHT_SHARE));
    parts.push(bandShade(w, top, h - top));
  }
  if (labels.title) {
    const fitted = fitSoftText(labels.title, titleFs, 700, maxWidth);
    const title = fitted ? textPart(fitted, padX, titleBaseline, titleFs, 700, TEXT_PRIMARY) : null;
    if (title) parts.push(title);
  }

  let x = padX;
  const gap = Math.round(subFs * BAND_SUB_GAP_SHARE);
  for (const item of subItems) {
    const starW = item.star ? Math.round(subFs * STAR_SHARE) + Math.round(subFs * ROW_GAP_SHARE) : 0;
    const width = starW + measureSoftText(item.text, subFs, 600);
    if (x + width > padX + maxWidth) break;
    if (item.star && labels.score != null) {
      const outer = (subFs * STAR_SHARE) / 2;
      const cy = subBaseline - softCapHeight(subFs, 600) / 2;
      parts.push(`<path d="${starPath(x + outer, cy, outer)}" fill="${ringColor(look, labels.score, "tmdb")}"/>`);
    }
    const text = textPart(item.text, x + starW, subBaseline, subFs, 600, TEXT_SECONDARY);
    if (text) parts.push(text);
    x += width + gap;
  }

  if (labels.tag) {
    const fs = Math.round(h * LABEL_FS_SHARE);
    const probe = capsuleAt(labels.tag, fs, padX, 0, maxWidth);
    if (probe) {
      const placed: Capsule = { ...probe, rect: { ...probe.rect, top: padY } };
      parts.push(...(await capsuleSvg(base, placed, pillOpacity(look))));
    }
  }
  return parts;
}

async function matchParts(base: Buffer, labels: EpisodeLabels, look: EpisodeLook, w: number, h: number): Promise<string[]> {
  const fs = Math.round(h * LABEL_FS_SHARE);
  const padX = Math.round(w * PAD_X_SHARE);
  const padY = Math.round(h * PAD_Y_SHARE);
  const alpha = pillOpacity(look);
  const parts: string[] = [];

  if (labels.tag) {
    const tab = topTabAt(labels.tag, fs, w, Math.round(w * TAB_MAX_WIDTH_SHARE));
    if (tab) parts.push(...(await capsuleSvg(base, tab, alpha)));
  }

  const bottom = Math.round(h - padY * MATCH_BOTTOM_LIFT);
  if (labels.score != null) {
    const diameter = Math.round(h * RING_DIAMETER_SHARE);
    parts.push(
      ...ratingRingSvg({
        cx: w - padX - diameter / 2,
        cy: bottom - diameter / 2,
        diameter,
        stroke: diameter * RING_STROKE_SHARE,
        valueTen: labels.score,
        color: ringColor(look, labels.score, "tmdb"),
        scoreFs: Math.round(diameter * RING_SCORE_FS_SHARE),
      }),
    );
  }

  if (labels.number) {
    const probe = capsuleAt(labels.number, fs, padX, 0, w / 2);
    if (probe) {
      const placed: Capsule = { ...probe, rect: { ...probe.rect, top: bottom - probe.rect.height } };
      parts.push(...(await capsuleSvg(base, placed, alpha)));
    }
  }
  return parts;
}

export async function renderEpisodeStill(params: {
  still: Buffer;
  style: EpisodeStyle;
  labels: EpisodeLabels;
  look: EpisodeLook;
  cpuStage?: CpuStage;
}): Promise<Buffer> {
  ensurePolisSharpConfigured();
  const cpuStage = params.cpuStage ?? runWithoutRenderLimit;
  const w = EPISODE_STILL_WIDTH;
  const h = EPISODE_STILL_HEIGHT;
  return cpuStage(async () => {
    const base = await sharp(params.still)
      .resize(w, h, { fit: "cover", position: "centre" })
      .removeAlpha()
      .png(INTERMEDIATE_PNG)
      .toBuffer();
    const parts =
      params.style === "corner"
        ? await cornerParts(base, params.labels, params.look, w, h)
        : params.style === "band"
          ? await bandParts(base, params.labels, params.look, w, h)
          : params.style === "match"
            ? await matchParts(base, params.labels, params.look, w, h)
            : [];
    const image = sharp(base);
    if (parts.length > 0) {
      const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join("")}</svg>`);
      image.composite([{ input: svg, top: 0, left: 0 }]);
    }
    return image.jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer();
  });
}
