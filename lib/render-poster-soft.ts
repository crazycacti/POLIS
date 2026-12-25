import sharp, { type OverlayOptions, type Sharp } from "sharp";

import { ensurePolisSharpConfigured } from "@/lib/polis-sharp-config";
import type { PosterPillBadge } from "@/lib/poster-badges";
import { encodePosterImage, INTERMEDIATE_PNG } from "@/lib/poster-encode";
import { normalizeGenreLabel } from "@/lib/poster-footer-pill";
import { regionBadgeBackground } from "@/lib/poster-overlay-colors";
import { preparePosterLogoRaster, type PrefetchedPosterLogo } from "@/lib/poster-logo-on-poster";
import { normalizeQualityMarkIds, type QualityMarkId } from "@/lib/poster-quality-marks";
import type { PosterOverlayQuery, ShadeLevel } from "@/lib/poster-query";
import { loadRatingLogo } from "@/lib/rating-logos";
import {
  fitSoftText,
  measureSoftText,
  softCapHeight,
  softTextPath,
} from "@/lib/poster-soft-font";
import { LOGO_GAP_SHARE, labelTextPx, logoMaxBox, scoreTextPx, textSizeFactor } from "@/lib/poster-type-scale";
import { ratingDisplayColor } from "@/lib/rating-colors";
import type { RatingBadge, RatingBadgeStyle, RatingSource } from "@/lib/ratings";
import { escapeXml } from "@/lib/xml-escape";
import type { CustomBadge } from "@/lib/custom-badges";
import { buildCustomBadgeBoxes, cornerWidthLimit, placeCustomBadges } from "@/lib/render-custom-badges";

const POSTER_WIDTH = 500;
const POSTER_HEIGHT = 750;
const PAD_X = 0.08;
const PAD_BOTTOM = 0.055;
const PAD_TOP = 0.05;
export const RING_DIAMETER = 0.17;
const RING_STROKE_SHARE = 0.055;
const RING_SCORE_SHARE = 0.43;
const FOOTER_GAP = 0.04;
export const TOP_ITEM_GAP = 0.5;
const TOP_ROW_MIN_SCALE = 0.75;
export const POSTER_TOP_ROW_MIN_SCALE = 0.65;
const TOP_ROW_SCALE_STEP = 0.05;
const LONE_LABEL_MIN_SCALE = 0.55;
const TAB_ROUNDING_SLACK = 2;

const MARK_TEXT: Record<QualityMarkId, string> = {
  "4k": "4K",
  "1080p": "1080p",
  "720p": "720p",
  dolby: "DOLBY",
  hdr: "HDR",
};
const MARK_ORDER: QualityMarkId[] = ["4k", "1080p", "720p", "dolby", "hdr"];
const BLUR_STEPS: { band: number; sigma: number }[] = [
  { band: 0.34, sigma: 0.008 },
  { band: 0.24, sigma: 0.02 },
];
const BLUR_SOLID_SHARE = 0.45;
const SCRIM_BAND = 0.38;
const SHADE_SAMPLE_BAND = 0.3;
const SHADE_MAX_LUMINANCE = 0.007;
const SHADE_SATURATION = 1.7;
const SHADE_SAMPLE_WIDTH = 32;
const SHADE_GRAY_WEIGHT = 8;
const FROST_SIGMA = 0.032;
const FROST_SATURATION = 1.35;

const LOGO_SHADOW_SIGMA = 0.012;
export const LOGO_SHADOW_OFFSET = 0.004;
const LOGO_SHADOW_ALPHA = 0.55;
const LOGO_MIN_CONTRAST = 3;
const LIGHT_LOGO_LUMINANCE = 0.4;
const LOGO_BACKDROP_PERCENTILE = 0.75;
export const LOGO_MIN_LEGIBLE_SHARE = 0.6;
export const MAX_LOGO_ALTERNATES = 2;
const LOGO_SCRIM_MAX_ALPHA = 0.6;
const LOGO_SCRIM_PAD = 0.06;
const LOGO_SCRIM_SIGMA = 0.03;

const RING_DISC = "rgba(0,0,0,0.55)";
export const CAPSULE_HEIGHT = 1.85;
export const CAPSULE_PAD_X = 0.62;
const SHADE_STRENGTH: Record<ShadeLevel, number> = { auto: 1, off: 0, light: 0.5, strong: 1.4 };
const MAX_SCRIM_ALPHA = 0.95;
const TAB_HEIGHT = 1.95;
const TAB_RADIUS = 0.34;
const TAB_PAD_X = CAPSULE_PAD_X * 1.3;
const CAPSULE_MAX_LUMINANCE = 0.12;
const CAPSULE_DARKEN = 0.45;
const CAPSULE_BRIGHT_PERCENTILE = 0.95;
const GENRE_MIN_SCALE = 0.8;
const TEXT_PRIMARY = "#ffffff";
export const RATING_BADGE_SCALE = 0.66;
const RATING_BADGE_GAP = 0.02;
const RATING_BADGE_ROW_SHARE_WITH_GENRE = 0.72;
const RATING_BADGE_STACK_MAX_SHARE = 0.6;
const TOP_SCRIM_BAND = 0.26;
const CUSTOM_BADGE_REACH = 0.5;
const CUSTOM_BADGE_SOLO_SHARE = 0.85;
const TOP_SCRIM_STRENGTH = 0.55;
const TOP_SCRIM_STOPS: [number, number][] = [[0, 0], [0.5, 0.22], [1, 0.5]];
const RATING_LOGO_HEIGHT = 0.95;

export type BadgeBox = {
  width: number;
  height: number;
  draw: (left: number, centerY: number) => Promise<{ parts: string[]; glyphs: OverlayOptions[] }>;
};

export async function buildBadgeBoxes(params: {
  base: Buffer;
  badges: RatingBadge[];
  style: RatingBadgeStyle;
  fs: number;
  alpha: number;
  maxWidth: number;
}): Promise<BadgeBox[]> {
  const { base, fs, alpha } = params;
  const height = Math.round(fs * CAPSULE_HEIGHT);
  const boxes: BadgeBox[] = [];
  for (const badge of params.badges) {
    const logo = params.style === "logo" ? await loadRatingLogo(badge.source, fs * RATING_LOGO_HEIGHT) : null;
    if (logo) {
      const items: TopItem[] = [
        { kind: "glyph", buf: logo.buf, width: logo.width, height: logo.height },
        { kind: "text", text: badge.value, width: measureSoftText(badge.value, fs, 600) },
      ];
      const width = itemsCapsuleWidth(items, 1, fs);
      boxes.push({
        width,
        height,
        draw: (left, centerY) =>
          marksCapsuleSvg(base, { rect: { left, top: Math.round(centerY - height / 2), width, height }, items, fs }, alpha),
      });
      continue;
    }
    const capsule = capsuleAt(badge.text, fs, 0, 0, params.maxWidth);
    if (!capsule) continue;
    boxes.push({
      width: capsule.rect.width,
      height: capsule.rect.height,
      draw: async (left, centerY) => {
        const placed = { ...capsule, rect: { ...capsule.rect, left, top: Math.round(centerY - capsule.rect.height / 2) } };
        return { parts: await capsuleSvg(base, placed, alpha), glyphs: [] };
      },
    });
  }
  return boxes;
}

export type Rect = { left: number; top: number; width: number; height: number };

export function ringColor(
  overlay: Pick<PosterOverlayQuery, "ratingColor">,
  valueTen: number,
  source: RatingSource | null,
): string {
  if (overlay.ratingColor !== "auto") return overlay.ratingColor;
  return ratingDisplayColor(source ?? "average", valueTen);
}

function scoreLabel(valueTen: number): string {
  return valueTen >= 10 ? "10" : valueTen.toFixed(1);
}

export function ratingRingSvg(params: {
  cx: number;
  cy: number;
  diameter: number;
  valueTen: number;
  color: string;
}): string[] {
  const { cx, cy, diameter, valueTen } = params;
  const stroke = Math.max(2, diameter * RING_STROKE_SHARE);
  const r = (diameter - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(1, valueTen / 10)) * circumference;
  const parts = [
    `<circle cx="${cx}" cy="${cy}" r="${(diameter / 2).toFixed(2)}" fill="${RING_DISC}"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="${escapeXml(params.color)}" stroke-width="${stroke.toFixed(2)}" stroke-linecap="round" stroke-dasharray="${filled.toFixed(2)} ${circumference.toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`,
  ];
  const label = scoreLabel(valueTen);
  const fs = diameter * RING_SCORE_SHARE;
  const x = cx - measureSoftText(label, fs, 700) / 2;
  const placed = softTextPath(label, x, cy + softCapHeight(fs, 700) / 2, fs, 700);
  if (placed) parts.push(`<path d="${placed.d}" fill="${TEXT_PRIMARY}"/>`);
  return parts;
}

export function shadeStrength(shade: ShadeLevel): number {
  return SHADE_STRENGTH[shade];
}

export function scrimAlpha(alpha: number): number {
  return Math.min(MAX_SCRIM_ALPHA, Math.max(0, alpha));
}

export function pillOpacity(overlay: Pick<PosterOverlayQuery, "pillAlpha">): number {
  return overlay.pillAlpha / 100;
}

function gradientSvg(w: number, h: number, stops: [number, number][], color = "#000"): Buffer {
  const stopTags = stops
    .map(([offset, alpha]) => `<stop offset="${offset}" stop-color="${color}" stop-opacity="${scrimAlpha(alpha)}"/>`)
    .join("");
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="1" x2="0" y2="0">${stopTags}</linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`,
  );
}

type Pixels = { data: Buffer; info: { width: number; height: number; channels: 1 | 2 | 3 | 4 } };

function readPixels(image: Sharp): Promise<Pixels> {
  return image.raw().toBuffer({ resolveWithObject: true });
}

function openPixels({ data, info }: Pixels): Sharp {
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
}

function pixelLayer({ data, info }: Pixels, at: { top: number; left: number }): OverlayOptions {
  return { input: data, raw: { width: info.width, height: info.height, channels: info.channels }, ...at };
}

async function bottomBlurLayers(base: Pixels, w: number, h: number): Promise<OverlayOptions[]> {
  return Promise.all(
    BLUR_STEPS.map(async ({ band, sigma }) => {
      const height = Math.round(h * band);
      const top = h - height;
      const mask = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${height}"><defs><linearGradient id="g" x1="0" y1="1" x2="0" y2="0"><stop offset="${BLUR_SOLID_SHARE}" stop-color="#000"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${height}" fill="url(#g)"/></svg>`,
      );
      const blurred = await readPixels(
        openPixels(base)
          .extract({ left: 0, top, width: w, height })
          .blur(w * sigma)
          .ensureAlpha()
          .composite([{ input: mask, blend: "dest-in" }]),
      );
      return pixelLayer(blurred, { top, left: 0 });
    }),
  );
}

function meanColor(data: Buffer, channels: number, grayWeight: number | null = null): { r: number; g: number; b: number } {
  const sum = { r: 0, g: 0, b: 0 };
  let total = 0;
  for (let i = 0; i + 2 < data.length; i += channels) {
    const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
    const weight = grayWeight == null ? 1 : Math.max(r, g, b) - Math.min(r, g, b) + grayWeight;
    sum.r += r * weight;
    sum.g += g * weight;
    sum.b += b * weight;
    total += weight;
  }
  return { r: sum.r / total, g: sum.g / total, b: sum.b / total };
}

function brightLuminance(data: Buffer, channels: number): number {
  const lums = new Float64Array(Math.floor(data.length / channels));
  for (let i = 0; i < lums.length; i++) {
    lums[i] = pixelLuminance(data[i * channels]!, data[i * channels + 1]!, data[i * channels + 2]!);
  }
  lums.sort();
  return lums[Math.min(lums.length - 1, Math.floor(lums.length * CAPSULE_BRIGHT_PERCENTILE))] ?? 0;
}

async function artShadeColor(base: Pixels, w: number, h: number): Promise<string> {
  const height = Math.round(h * SHADE_SAMPLE_BAND);
  const { data, info } = await readPixels(
    openPixels(base)
      .extract({ left: 0, top: h - height, width: w, height })
      .resize({ width: SHADE_SAMPLE_WIDTH })
      .removeAlpha(),
  );
  const mean = meanColor(data, info.channels, SHADE_GRAY_WEIGHT);
  const gray = (mean.r + mean.g + mean.b) / 3;
  const [r, g, b] = [mean.r, mean.g, mean.b].map((c) =>
    Math.min(255, Math.max(0, gray + (c - gray) * SHADE_SATURATION)),
  ) as [number, number, number];
  const lum = pixelLuminance(r, g, b);
  const k = lum > SHADE_MAX_LUMINANCE ? (SHADE_MAX_LUMINANCE / lum) ** (1 / 2.4) : 1;
  return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
}

async function frostedPatch(base: Pixels, capsule: { rect: Rect; tab?: boolean }, alpha: number): Promise<OverlayOptions> {
  const { rect } = capsule;
  const blurred = await readPixels(
    openPixels(base)
      .extract(rect)
      .blur(POSTER_WIDTH * FROST_SIGMA)
      .modulate({ saturation: FROST_SATURATION })
      .removeAlpha(),
  );
  const mean = meanColor(blurred.data, blurred.info.channels);
  const bright = brightLuminance(blurred.data, blurred.info.channels);
  const darken = Math.min(
    capsuleDarkenFactor(pixelLuminance(mean.r, mean.g, mean.b)),
    bright > CAPSULE_MAX_LUMINANCE ? (CAPSULE_MAX_LUMINANCE / bright) ** (1 / 2.4) : 1,
  );
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${rect.width}" height="${rect.height}"><path d="${capsulePath({ ...rect, left: 0, top: 0 }, capsule.tab ?? false)}" fill="#000" fill-opacity="${alpha}"/></svg>`,
  );
  const patch = await readPixels(
    openPixels(blurred)
      .linear(darken, 0)
      .ensureAlpha()
      .composite([{ input: mask, blend: "dest-in" }]),
  );
  return pixelLayer(patch, { top: rect.top, left: rect.left });
}

export async function logoShadow(logo: Buffer, w: number): Promise<{ input: Buffer; pad: number }> {
  const pad = Math.ceil(w * LOGO_SHADOW_SIGMA * 3);
  const alpha = await sharp(logo)
    .ensureAlpha()
    .extractChannel("alpha")
    .linear(LOGO_SHADOW_ALPHA, 0)
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .blur(Math.max(1, w * LOGO_SHADOW_SIGMA))
    .toBuffer();
  const meta = await sharp(alpha).metadata();
  const input = await sharp({
    create: { width: meta.width ?? 1, height: meta.height ?? 1, channels: 3, background: "#000000" },
  })
    .joinChannel(alpha)
    .png(INTERMEDIATE_PNG)
    .toBuffer();
  return { input, pad };
}

function srgbChannelToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function pixelLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbChannelToLinear(r) + 0.7152 * srgbChannelToLinear(g) + 0.0722 * srgbChannelToLinear(b);
}

type LogoSample = {
  logoLum: Float64Array;
  weight: Float64Array;
  backdropLum: Float64Array;
  meanLogoLum: number;
  backdropHigh: number;
};

export async function sampleLogo(logo: Buffer, base: Buffer | Sharp, rect: Rect): Promise<LogoSample> {
  const [logoRaw, backRaw] = await Promise.all([
    sharp(logo).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    (Buffer.isBuffer(base) ? sharp(base) : base).extract(rect).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);
  const count = rect.width * rect.height;
  const logoLum = new Float64Array(count);
  const weight = new Float64Array(count);
  const backdropLum = new Float64Array(count);
  const bc = backRaw.info.channels;
  let sum = 0;
  let total = 0;
  for (let p = 0; p < count; p++) {
    const i = p * 4;
    const j = p * bc;
    backdropLum[p] = pixelLuminance(backRaw.data[j]!, backRaw.data[j + 1]!, backRaw.data[j + 2]!);
    const a = logoRaw.data[i + 3]! / 255;
    if (a === 0) continue;
    logoLum[p] = pixelLuminance(logoRaw.data[i]!, logoRaw.data[i + 1]!, logoRaw.data[i + 2]!);
    weight[p] = a;
    sum += logoLum[p]! * a;
    total += a;
  }
  const sorted = Float64Array.from(backdropLum).sort();
  const backdropHigh = sorted[Math.min(count - 1, Math.floor(count * LOGO_BACKDROP_PERCENTILE))] ?? 0;
  return { logoLum, weight, backdropLum, meanLogoLum: total > 0 ? sum / total : 0, backdropHigh };
}

function contrastRatio(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function logoLegibleShare(
  sample: Pick<LogoSample, "logoLum" | "weight" | "backdropLum">,
  scrimAlpha: number,
): number {
  let legible = 0;
  let total = 0;
  for (let p = 0; p < sample.weight.length; p++) {
    const a = sample.weight[p]!;
    if (a === 0) continue;
    total += a;
    if (contrastRatio(sample.logoLum[p]!, sample.backdropLum[p]! * (1 - scrimAlpha)) >= LOGO_MIN_CONTRAST) {
      legible += a;
    }
  }
  return total > 0 ? legible / total : 0;
}

export function logoScrimAlpha(logoLum: number, backdropLum: number): number {
  if (logoLum < LIGHT_LOGO_LUMINANCE) return 0;
  const maxBackdrop = (logoLum + 0.05) / LOGO_MIN_CONTRAST - 0.05;
  if (backdropLum <= maxBackdrop) return 0;
  return Math.min(LOGO_SCRIM_MAX_ALPHA, 1 - Math.max(0, maxBackdrop) / backdropLum);
}

export function logoScrim(
  rect: Rect,
  w: number,
  h: number,
  alpha: number,
  scaleRef = w,
  color = "#000",
): { input: Buffer; top: number; left: number } {
  const blur = scaleRef * LOGO_SCRIM_SIGMA;
  const inset = Math.round(scaleRef * LOGO_SCRIM_PAD / 2);
  const pad = inset + Math.ceil(blur * 3);
  const left = Math.max(0, rect.left - pad);
  const top = Math.max(0, rect.top - pad);
  const width = Math.min(w, rect.left + rect.width + pad) - left;
  const height = Math.min(h, rect.top + rect.height + pad) - top;
  const rx = rect.left - left - inset;
  const ry = rect.top - top - inset;
  return {
    input: Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${blur.toFixed(2)}"/></filter><rect x="${rx}" y="${ry}" width="${rect.width + inset * 2}" height="${rect.height + inset * 2}" rx="${inset}" fill="${color}" fill-opacity="${alpha.toFixed(3)}" filter="url(#b)"/></svg>`,
    ),
    top,
    left,
  };
}

function capsuleDarkenFactor(lum: number): number {
  const target = Math.min(CAPSULE_MAX_LUMINANCE, lum * CAPSULE_DARKEN);
  return lum > 0 ? (target / lum) ** (1 / 2.4) : 1;
}

async function capsuleFill(base: Buffer, rect: Rect, alpha: number): Promise<string> {
  if (alpha === 0) return "none";
  const { r, g, b } = await regionBadgeBackground(base, rect);
  const k = capsuleDarkenFactor(pixelLuminance(r, g, b));
  return `rgba(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)},${alpha})`;
}

export type Capsule = { text: string; rect: Rect; fs: number; tab: boolean };

export function fitBadgeRow<T extends { width: number }>(badges: T[], gap: number, maxWidth: number): T[] {
  const kept = [...badges];
  const width = () => kept.reduce((sum, c) => sum + c.width, 0) + gap * Math.max(0, kept.length - 1);
  while (kept.length > 1 && width() > maxWidth) kept.pop();
  return kept;
}

export function capsuleAt(text: string, fs: number, left: number, centerY: number, maxW: number): Capsule | null {
  const padX = Math.round(fs * CAPSULE_PAD_X);
  const fitted = fitSoftText(text, fs, 600, maxW - padX * 2);
  if (!fitted) return null;
  const height = Math.round(fs * CAPSULE_HEIGHT);
  const width = Math.round(measureSoftText(fitted, fs, 600) + padX * 2);
  return { text: fitted, fs, tab: false, rect: { left, top: Math.round(centerY - height / 2), width, height } };
}

function fitCapsuleAt(text: string, fs: number, left: number, centerY: number, maxW: number): Capsule | null {
  const smallest = Math.round(fs * GENRE_MIN_SCALE);
  for (let size = fs; size > smallest; size--) {
    const capsule = capsuleAt(text, size, left, centerY, maxW);
    if (capsule?.text === text) return capsule;
  }
  return capsuleAt(text, smallest, left, centerY, maxW);
}

export function topTabAt(text: string, fs: number, w: number, maxW: number): Capsule | null {
  const padX = Math.round(fs * TAB_PAD_X);
  const fitted = fitSoftText(text, fs, 600, maxW - padX * 2);
  if (!fitted) return null;
  const height = Math.round(fs * TAB_HEIGHT);
  const width = Math.round(measureSoftText(fitted, fs, 600) + padX * 2);
  return { text: fitted, fs, tab: true, rect: { left: Math.round((w - width) / 2), top: 0, width, height } };
}

function capsulePath({ left: x, top: y, width: cw, height: ch }: Rect, tab: boolean): string {
  if (tab) {
    const r = Math.round(ch * TAB_RADIUS);
    return `M${x} ${y}H${x + cw}V${y + ch - r}Q${x + cw} ${y + ch} ${x + cw - r} ${y + ch}H${x + r}Q${x} ${y + ch} ${x} ${y + ch - r}Z`;
  }
  const r = ch / 2;
  return `M${x + r} ${y}H${x + cw - r}A${r} ${r} 0 0 1 ${x + cw - r} ${y + ch}H${x + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}

export async function capsuleSvg(base: Buffer, capsule: Capsule, alpha: number): Promise<string[]> {
  const { rect, fs, text } = capsule;
  const fill = await capsuleFill(base, rect, alpha);
  const { left: x, top: y, width: cw, height: ch } = rect;
  const parts = [`<path d="${capsulePath(rect, capsule.tab)}" fill="${fill}"/>`];
  const baseline = y + ch / 2 + softCapHeight(fs, 600) / 2;
  const textX = x + (cw - measureSoftText(text, fs, 600)) / 2;
  const placed = softTextPath(text, textX, baseline, fs, 600);
  if (placed) parts.push(`<path d="${placed.d}" fill="${TEXT_PRIMARY}"/>`);
  return parts;
}

const STAR_SHARE = 0.78;
const STAR_GAP_SHARE = 0.32;
const STAR_INNER_RATIO = 0.48;
const STAR_POINTS = 5;

export function starPath(cx: number, cy: number, outer: number): string {
  const inner = outer * STAR_INNER_RATIO;
  const points: string[] = [];
  for (let i = 0; i < STAR_POINTS * 2; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / STAR_POINTS;
    points.push(`${(cx + r * Math.cos(angle)).toFixed(2)} ${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return `M${points.join("L")}Z`;
}

type RatingCapsule = { rect: Rect; text: string; fs: number; star: boolean; textW: number; padX: number };

export function ratingCapsuleAt(params: {
  valueTen: number;
  fs: number;
  right: number;
  centerY: number;
  star: boolean;
}): RatingCapsule {
  const { fs } = params;
  const text = scoreLabel(params.valueTen);
  const padX = Math.round(fs * CAPSULE_PAD_X);
  const textW = measureSoftText(text, fs, 600);
  const starW = params.star ? Math.round(fs * STAR_SHARE + fs * STAR_GAP_SHARE) : 0;
  const width = Math.round(padX * 2 + starW + textW);
  const height = Math.round(fs * CAPSULE_HEIGHT);
  return {
    rect: { left: params.right - width, top: Math.round(params.centerY - height / 2), width, height },
    text,
    fs,
    star: params.star,
    textW,
    padX,
  };
}

export async function ratingCapsuleSvg(
  base: Buffer,
  capsule: RatingCapsule,
  color: string,
  alpha: number,
): Promise<string[]> {
  const { rect, fs, text } = capsule;
  const fill = await capsuleFill(base, rect, alpha);
  const { left: x, top: y, width: cw, height: ch } = rect;
  const parts = [`<rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="${(ch / 2).toFixed(2)}" fill="${fill}"/>`];
  let textX = x + capsule.padX;
  if (capsule.star) {
    const outer = (fs * STAR_SHARE) / 2;
    parts.push(`<path d="${starPath(textX + outer, y + ch / 2, outer)}" fill="${color}"/>`);
    textX += Math.round(fs * STAR_SHARE + fs * STAR_GAP_SHARE);
  }
  const baseline = y + ch / 2 + softCapHeight(fs, 600) / 2;
  const placed = softTextPath(text, textX, baseline, fs, 600);
  if (placed) parts.push(`<path d="${placed.d}" fill="${capsule.star ? TEXT_PRIMARY : color}"/>`);
  return parts;
}

export type TopItem =
  | { kind: "text"; text: string; width: number }
  | { kind: "glyph"; buf: Buffer; width: number; height: number };

export async function buildTopItems(
  markIds: QualityMarkId[],
  ageLabel: string | null,
  fs: number,
): Promise<TopItem[]> {
  const items: TopItem[] = [];
  for (const id of MARK_ORDER) {
    if (!markIds.includes(id)) continue;
    const text = MARK_TEXT[id];
    items.push({ kind: "text", text, width: measureSoftText(text, fs, 600) });
  }
  if (ageLabel) items.push({ kind: "text", text: ageLabel, width: measureSoftText(ageLabel, fs, 600) });
  return items;
}

export function itemsCapsuleWidth(items: TopItem[], scale: number, fs: number): number {
  if (items.length === 0) return 0;
  const content = items.reduce((sum, item) => sum + item.width * scale, 0);
  const gaps = fs * scale * TOP_ITEM_GAP * (items.length - 1);
  return Math.round(content + gaps + fs * scale * CAPSULE_PAD_X * 2);
}

export function fitTopRow(params: {
  label: string | null;
  items: TopItem[];
  fs: number;
  itemsFs?: number;
  minScale?: number;
  w: number;
  padX: number;
}): { label: string | null; items: TopItem[]; fs: number; itemsFs: number; itemsWidth: number } {
  const itemsFs = params.itemsFs ?? params.fs;
  const minScale = params.minScale ?? TOP_ROW_MIN_SCALE;
  const available = params.w - params.padX * 2;
  const separation = Math.round(params.w * FOOTER_GAP);
  const labelWidth = (fs: number, pad: number) =>
    params.label ? measureSoftText(params.label, fs, 600) + fs * pad * 2 : 0;
  const rowWidth = (items: TopItem[], scale: number) => {
    const fs = params.fs * scale;
    const right = itemsCapsuleWidth(items, scale, itemsFs);
    if (!params.label) return right;
    return right > 0 ? labelWidth(fs, CAPSULE_PAD_X) + separation + right : labelWidth(fs, TAB_PAD_X);
  };

  let items = params.items;
  for (;;) {
    for (let scale = 1; scale >= minScale - 1e-9; scale -= TOP_ROW_SCALE_STEP) {
      if (rowWidth(items, scale) <= available - (items.length === 0 ? TAB_ROUNDING_SLACK : 0)) {
        return {
          label: params.label,
          items: items.map((item) => scaleTopItem(item, scale)),
          fs: items.length === 0 ? Math.floor(params.fs * scale) : Math.round(params.fs * scale),
          itemsFs: Math.round(itemsFs * scale),
          itemsWidth: itemsCapsuleWidth(items, scale, itemsFs),
        };
      }
    }
    if (items.length === 0) {
      const tabWidth = Math.max(1, labelWidth(params.fs, TAB_PAD_X));
      const labelScale = Math.min(minScale, Math.max(LONE_LABEL_MIN_SCALE, (available - TAB_ROUNDING_SLACK) / tabWidth));
      return {
        label: params.label,
        items: [],
        fs: Math.floor(params.fs * labelScale),
        itemsFs: Math.round(itemsFs * minScale),
        itemsWidth: 0,
      };
    }
    items = items.slice(0, -1);
  }
}

function scaleTopItem(item: TopItem, scale: number): TopItem {
  return item.kind === "text"
    ? { ...item, width: item.width * scale }
    : { ...item, width: item.width * scale, height: item.height * scale };
}

export async function marksCapsuleSvg(
  base: Buffer,
  capsule: { rect: Rect; items: TopItem[]; fs: number },
  alpha: number,
): Promise<{ parts: string[]; glyphs: OverlayOptions[] }> {
  const { rect, items, fs } = capsule;
  const fill = await capsuleFill(base, rect, alpha);
  const parts = [
    `<rect x="${rect.left}" y="${rect.top}" width="${rect.width}" height="${rect.height}" rx="${(rect.height / 2).toFixed(2)}" fill="${fill}"/>`,
  ];
  const glyphs: OverlayOptions[] = [];
  const centerY = rect.top + rect.height / 2;
  let x = rect.left + fs * CAPSULE_PAD_X;
  for (const item of items) {
    if (item.kind === "text") {
      const placed = softTextPath(item.text, x, centerY + softCapHeight(fs, 600) / 2, fs, 600);
      if (placed) parts.push(`<path d="${placed.d}" fill="${TEXT_PRIMARY}"/>`);
    } else {
      const width = Math.max(1, Math.round(item.width));
      const height = Math.max(1, Math.round(item.height));
      glyphs.push({
        input: await sharp(item.buf).resize({ width, height, fit: "fill" }).png(INTERMEDIATE_PNG).toBuffer(),
        left: Math.round(x),
        top: Math.round(centerY - height / 2),
      });
    }
    x += item.width + fs * TOP_ITEM_GAP;
  }
  return { parts, glyphs };
}

function logoRect(params: {
  w: number;
  h: number;
  logoW: number;
  logoH: number;
  gridCell: number;
  padX: number;
  padTop: number;
  bottomLimit: number;
  middleMinTop: number;
  middleMaxBottom: number;
}): Rect {
  const row = Math.floor(params.gridCell / 3);
  const col = params.gridCell % 3;
  let left: number;
  if (col === 0) left = params.padX;
  else if (col === 2) left = params.w - params.padX - params.logoW;
  else left = Math.round((params.w - params.logoW) / 2);

  let top: number;
  if (row === 0) top = params.padTop;
  else if (row === 1) {
    const centered = Math.round((params.h - params.logoH) / 2);
    top = Math.max(params.middleMinTop, Math.min(centered, params.middleMaxBottom - params.logoH));
  }
  else top = params.bottomLimit - params.logoH;

  return {
    left: Math.max(0, left),
    top: Math.max(0, top),
    width: params.logoW,
    height: params.logoH,
  };
}

export async function renderSoftPoster(params: {
  imageBuffer: Buffer;
  artTextless: boolean;
  overlay: PosterOverlayQuery;
  genreNames: string[];
  ratingValueTen: number | null;
  ratingColorSource: RatingSource | null;
  ratingBadges?: RatingBadge[];
  customBadges?: CustomBadge[];
  trendBadges: PosterPillBadge[];
  qualityMarkIds: QualityMarkId[];
  ageBadge: PosterPillBadge | null;
  logoPath: string | null;
  logoAlternates?: string[];
  prefetchedLogo?: PrefetchedPosterLogo | null;
  prefetchedAlternates?: PrefetchedPosterLogo[];
  onLogoFailed?: () => void;
}): Promise<Buffer | null> {
  ensurePolisSharpConfigured();
  const { overlay } = params;

  const inputMeta = await sharp(params.imageBuffer).metadata();
  const poster = sharp(params.imageBuffer);
  if (inputMeta.width !== POSTER_WIDTH || inputMeta.height !== POSTER_HEIGHT) {
    poster.resize(POSTER_WIDTH, POSTER_HEIGHT, { fit: "cover", position: "attention" });
  }
  const base = await readPixels(poster.flatten({ background: "#000" }).toColourspace("srgb"));
  const baseBuf = await openPixels(base).png(INTERMEDIATE_PNG).toBuffer();
  const w = POSTER_WIDTH;
  const h = POSTER_HEIGHT;

  const padX = Math.round(w * PAD_X);
  const padBottom = Math.round(w * PAD_BOTTOM);
  const padTop = Math.round(w * PAD_TOP);

  const ringScale = textSizeFactor(overlay, "ratingFontSize");

  const valueTen = overlay.rating ? params.ratingValueTen : null;
  const badgeTexts = overlay.rating ? (params.ratingBadges ?? []) : [];
  const showBadges = badgeTexts.length > 0;
  const badgesOnTop = showBadges && overlay.ratingBadgePosition === "top";
  const showRing = !showBadges && valueTen != null && Number.isFinite(valueTen);
  const ringD = Math.round(w * RING_DIAMETER * ringScale);
  const scoreFs = scoreTextPx(w, overlay);
  const genreFs = labelTextPx(w, overlay, "genreFontSize");
  const trendFs = labelTextPx(w, overlay, "trendFontSize");

  const textRating = overlay.look === "classic";
  const ratingH = textRating ? Math.round(scoreFs * CAPSULE_HEIGHT) : ringD;
  const genreRaw = overlay.genre ? normalizeGenreLabel(params.genreNames, overlay.genreMode) : null;
  const badgeFs = Math.round(scoreFs * RATING_BADGE_SCALE);
  const badgeH = Math.round(badgeFs * CAPSULE_HEIGHT);
  const footerH = Math.max(
    showRing ? ratingH : showBadges && !badgesOnTop ? badgeH : 0,
    genreRaw ? Math.round(genreFs * CAPSULE_HEIGHT) : 0,
  );
  const hasFooter = footerH > 0;
  const footerCenterY = h - padBottom - footerH / 2;

  const trendText = overlay.trendTags ? (params.trendBadges[0]?.text ?? null) : null;
  const ageLabel = overlay.ageRating ? (params.ageBadge?.text ?? null) : null;

  const drawLogo = overlay.logoOnPoster && params.logoPath != null;
  const prefetchedFor = (path: string) =>
    [params.prefetchedLogo, ...(params.prefetchedAlternates ?? [])].find((logo) => logo?.path === path) ?? null;
  const layers: OverlayOptions[] = [];
  const shade = shadeStrength(overlay.shade);
  const [shadeColor, blurLayers] = await Promise.all([
    shade > 0 && (hasFooter || drawLogo) ? artShadeColor(base, w, h) : "#000",
    drawLogo && params.artTextless && shade > 0 ? bottomBlurLayers(base, w, h) : [],
  ]);
  layers.push(...blurLayers);
  if ((hasFooter || drawLogo) && shade > 0) {
    const strength = (drawLogo ? 1 : 0.55) * shade;
    const scrimH = Math.round(h * SCRIM_BAND);
    layers.push({
      input: gradientSvg(w, scrimH, [[0, 0.88 * strength], [0.3, 0.62 * strength], [0.6, 0.24 * strength], [1, 0]], shadeColor),
      top: h - scrimH,
      left: 0,
    });
  }

  const markIds = overlay.qualityTags ? normalizeQualityMarkIds(params.qualityMarkIds) : [];
  const markFs = labelTextPx(w, overlay, "qualityMarkSize");
  const topItems = await buildTopItems(markIds, ageLabel, markFs);
  const topRow = fitTopRow({
    label: trendText,
    items: topItems,
    fs: trendFs,
    itemsFs: markFs,
    minScale: POSTER_TOP_ROW_MIN_SCALE,
    w,
    padX,
  });
  const topRowHeight = Math.max(
    topRow.label ? topRow.fs * CAPSULE_HEIGHT : 0,
    topRow.items.length > 0 ? topRow.itemsFs * CAPSULE_HEIGHT : 0,
  );
  const topRowCenterY = padTop + Math.round(topRowHeight / 2);
  const trendCapsule = !topRow.label
    ? null
    : topRow.items.length === 0
      ? topTabAt(topRow.label, topRow.fs, w, w - padX * 2)
      : capsuleAt(topRow.label, topRow.fs, padX, topRowCenterY, w - padX * 2);
  const marksCapsule =
    topRow.items.length > 0
      ? {
          rect: {
            left: w - padX - topRow.itemsWidth,
            top: topRowCenterY - Math.round((topRow.itemsFs * CAPSULE_HEIGHT) / 2),
            width: topRow.itemsWidth,
            height: Math.round(topRow.itemsFs * CAPSULE_HEIGHT),
          },
          items: topRow.items,
          fs: topRow.itemsFs,
        }
      : null;
  const topRowBottom = Math.max(
    trendCapsule ? trendCapsule.rect.top + trendCapsule.rect.height : 0,
    marksCapsule ? marksCapsule.rect.top + marksCapsule.rect.height : 0,
  );

  const stackParts: string[] = [];
  const stackGlyphs: OverlayOptions[] = [];
  let stackBottom = 0;
  let stackWidest = 0;
  if (badgesOnTop) {
    const gap = Math.round(w * RATING_BADGE_GAP);
    const boxes = await buildBadgeBoxes({
      base: baseBuf,
      badges: badgeTexts,
      style: overlay.ratingBadgeStyle,
      fs: badgeFs,
      alpha: pillOpacity(overlay),
      maxWidth: Math.round((w - padX * 2) * RATING_BADGE_STACK_MAX_SHARE),
    });
    let top = topRowBottom > 0 ? topRowBottom + gap : padTop;
    for (const box of boxes) {
      const drawn = await box.draw(w - padX - box.width, top + box.height / 2);
      stackParts.push(...drawn.parts);
      stackGlyphs.push(...drawn.glyphs);
      stackBottom = top + box.height;
      stackWidest = Math.max(stackWidest, box.width);
      top = stackBottom + gap;
    }
    if (shade > 0 && stackBottom > 0) {
      const strength = TOP_SCRIM_STRENGTH * shade;
      layers.push({
        input: gradientSvg(
          w,
          Math.round(h * TOP_SCRIM_BAND),
          TOP_SCRIM_STOPS.map(([offset, alpha]) => [offset, alpha * strength]),
        ),
        top: 0,
        left: 0,
      });
    }
  }
  const customParts: string[] = [];
  let customTopBottom = 0;
  let customBottomTop = Number.POSITIVE_INFINITY;
  if (params.customBadges && params.customBadges.length > 0) {
    const gap = Math.round(w * RATING_BADGE_GAP);
    const boxes = buildCustomBadgeBoxes({
      badges: params.customBadges,
      fs: trendFs,
      alpha: pillOpacity(overlay),
      maxWidth: (corner) => {
        const shared = cornerWidthLimit({
          badges: params.customBadges ?? [],
          fs: trendFs,
          innerWidth: w - padX * 2,
          gap,
          soloShare: CUSTOM_BADGE_SOLO_SHARE,
        })(corner);
        return corner === "top-left" && stackWidest > 0
          ? Math.min(shared, w - padX * 2 - stackWidest - gap)
          : shared;
      },
    });
    const reach = Math.round(h * CUSTOM_BADGE_REACH);
    const below = (bottom: number) => (bottom > 0 ? bottom + gap : padTop);
    const bottomEdge = hasFooter ? Math.round(footerCenterY - footerH / 2) - gap : h - padBottom;
    const placed = placeCustomBadges(boxes, {
      "top-left": { top: below(topRowBottom), bottom: reach, left: padX, right: w - padX, gap },
      "top-right": { top: below(Math.max(topRowBottom, stackBottom)), bottom: reach, left: padX, right: w - padX, gap },
      "bottom-left": { top: reach, bottom: bottomEdge, left: padX, right: w - padX, gap },
      "bottom-right": { top: reach, bottom: bottomEdge, left: padX, right: w - padX, gap },
    });
    if (placed.svg) customParts.push(placed.svg);
    customTopBottom = placed.topBottom;
    customBottomTop = placed.bottomTop;
  }
  const topBandBottom = Math.max(topRowBottom, stackBottom, customTopBottom);

  const topCapsules = overlay.pillAlpha > 0 ? [trendCapsule, marksCapsule].filter((c) => c != null) : [];
  const [shaded, frostedPatches] = await Promise.all([
    drawLogo && layers.length > 0
      ? readPixels(openPixels(base).composite(layers.splice(0)))
      : base,
    Promise.all(topCapsules.map((c) => frostedPatch(base, c, pillOpacity(overlay)))),
  ]);

  if (drawLogo && params.logoPath) {
    const { maxW: maxLogoW, maxH: maxLogoH } = logoMaxBox(w, h, overlay.logoSize);
    const footerLimit = hasFooter
      ? Math.round(footerCenterY - footerH / 2 - w * LOGO_GAP_SHARE)
      : h - padBottom;
    const bottomLimit = Number.isFinite(customBottomTop)
      ? Math.min(footerLimit, Math.round(customBottomTop - w * LOGO_GAP_SHARE))
      : footerLimit;
    const logoPadTop = topBandBottom > 0 ? topBandBottom + Math.round(w * LOGO_GAP_SHARE) : padTop;

    const placeLogo = async (path: string) => {
      const raster = await preparePosterLogoRaster(path, maxLogoW, prefetchedFor(path));
      if (!raster) return null;
      const scale = Math.min(1, maxLogoW / raster.width, maxLogoH / raster.height);
      const logoW = Math.max(1, Math.min(w, Math.round(raster.width * scale)));
      const logoH = Math.max(1, Math.min(h, Math.round(raster.height * scale)));
      const placed = logoRect({
        w,
        h,
        logoW,
        logoH,
        gridCell: overlay.gridCell,
        padX,
        padTop: logoPadTop,
        bottomLimit,
        middleMinTop: stackBottom > 0 || customTopBottom > 0 ? logoPadTop : 0,
        middleMaxBottom: Number.isFinite(customBottomTop) ? bottomLimit : h,
      });
      const rect = {
        ...placed,
        left: Math.min(placed.left, w - logoW),
        top: Math.min(placed.top, h - logoH),
      };
      const logo =
        logoW === raster.width && logoH === raster.height
          ? raster.buffer
          : await sharp(raster.buffer).resize({ width: logoW, height: logoH, fit: "fill" }).png(INTERMEDIATE_PNG).toBuffer();
      const [sample, shadow] = await Promise.all([sampleLogo(logo, openPixels(shaded), rect), logoShadow(logo, w)]);
      const scrimAlpha = logoScrimAlpha(sample.meanLogoLum, sample.backdropHigh);
      return { logo, rect, shadow, scrimAlpha, share: logoLegibleShare(sample, scrimAlpha) };
    };

    let chosen: Awaited<ReturnType<typeof placeLogo>> = null;
    for (const path of [params.logoPath, ...(params.logoAlternates ?? [])]) {
      const candidate = await placeLogo(path).catch((error: unknown) => {
        console.warn(`[polis] title logo skipped: ${error instanceof Error ? error.message : String(error)}`);
        params.onLogoFailed?.();
        return null;
      });
      if (!candidate) continue;
      if (!chosen || candidate.share > chosen.share) chosen = candidate;
      if (candidate.share >= LOGO_MIN_LEGIBLE_SHARE) break;
    }

    if (chosen) {
      const { logo, rect, shadow, scrimAlpha } = chosen;
      if (scrimAlpha > 0) layers.push(logoScrim(rect, w, h, scrimAlpha, w, shadeColor));
      layers.push(
        {
          input: shadow.input,
          top: rect.top - shadow.pad + Math.round(w * LOGO_SHADOW_OFFSET),
          left: rect.left - shadow.pad,
        },
        { input: logo, top: rect.top, left: rect.left },
      );
    }
  }

  layers.push(...frostedPatches);

  const svgParts: string[] = [];
  let genreRight = w - padX;
  const ratingColorValue = valueTen != null ? ringColor(overlay, valueTen, params.ratingColorSource) : TEXT_PRIMARY;
  const badgeGlyphs: OverlayOptions[] = [...stackGlyphs];
  svgParts.push(...stackParts, ...customParts);
  if (showBadges && !badgesOnTop) {
    const gap = Math.round(w * RATING_BADGE_GAP);
    const rowMax = Math.round((w - padX * 2) * (genreRaw ? RATING_BADGE_ROW_SHARE_WITH_GENRE : 1));
    const boxes = fitBadgeRow(
      await buildBadgeBoxes({
        base: baseBuf,
        badges: badgeTexts,
        style: overlay.ratingBadgeStyle,
        fs: badgeFs,
        alpha: pillOpacity(overlay),
        maxWidth: rowMax,
      }),
      gap,
      rowMax,
    );
    let right = w - padX;
    for (const box of [...boxes].reverse()) {
      const left = right - box.width;
      const drawn = await box.draw(left, footerCenterY);
      svgParts.push(...drawn.parts);
      badgeGlyphs.push(...drawn.glyphs);
      right = left - gap;
    }
    if (boxes.length > 0) genreRight = right + gap - Math.round(w * FOOTER_GAP);
  } else if (showRing && valueTen != null && textRating) {
    const capsule = ratingCapsuleAt({
      valueTen,
      fs: scoreFs,
      right: w - padX,
      centerY: footerCenterY,
      star: overlay.ratingStyle === "min",
    });
    svgParts.push(...(await ratingCapsuleSvg(baseBuf, capsule, ratingColorValue, pillOpacity(overlay))));
    genreRight = capsule.rect.left - Math.round(w * FOOTER_GAP);
  } else if (showRing && valueTen != null) {
    const cx = w - padX - ringD / 2;
    svgParts.push(
      ...ratingRingSvg({
        cx,
        cy: footerCenterY,
        diameter: ringD,
        valueTen,
        color: ratingColorValue,
      }),
    );
    genreRight = cx - ringD / 2 - Math.round(w * FOOTER_GAP);
  }

  const glyphLayers: OverlayOptions[] = [];
  if (marksCapsule) {
    const drawn = await marksCapsuleSvg(baseBuf, marksCapsule, 0);
    svgParts.push(...drawn.parts);
    glyphLayers.push(...drawn.glyphs);
  }

  const genreCapsule = genreRaw ? fitCapsuleAt(genreRaw, genreFs, padX, footerCenterY, genreRight - padX) : null;
  if (genreCapsule) svgParts.push(...(await capsuleSvg(baseBuf, genreCapsule, pillOpacity(overlay))));
  if (trendCapsule) svgParts.push(...(await capsuleSvg(baseBuf, trendCapsule, 0)));

  if (svgParts.length > 0) {
    layers.push({
      input: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${svgParts.join("")}</svg>`,
      ),
      top: 0,
      left: 0,
    });
  }

  layers.push(...glyphLayers, ...badgeGlyphs);
  return encodePosterImage(layers.length > 0 ? openPixels(shaded).composite(layers) : openPixels(shaded));
}
