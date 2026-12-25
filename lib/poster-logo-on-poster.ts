import { ensurePolisSharpConfigured } from "@/lib/polis-sharp-config";
import {
  footerPillNominalBoxHeight,
  type FooterPillMetrics,
} from "@/lib/poster-footer-pill";
import type { GridCell, LogoSize } from "@/lib/poster-query";
import { LOGO_GAP_SHARE, logoMaxBox } from "@/lib/poster-type-scale";
import { INTERMEDIATE_PNG } from "@/lib/poster-encode";
import { fetchLogoBytes, logoPixels } from "@/lib/render-logo-default";
import sharp from "sharp";

export function posterLogoAboveFooterGap(canvasW: number): number {
  return Math.round(canvasW * LOGO_GAP_SHARE);
}

export function posterLogoMaxWidth(canvasWidth: number, logoSize: LogoSize = "medium"): number {
  return logoMaxBox(canvasWidth, canvasWidth, logoSize).maxW;
}

export type PosterLogoPlacement = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function posterFooterBandTop(
  canvasH: number,
  padBottom: number,
  footerMaxBoxH: number,
): number {
  return canvasH - padBottom - footerMaxBoxH;
}

export function resolvePosterLogoFooterBandTop(params: {
  canvasH: number;
  footerPadBottom: number;
  genreEnabled: boolean;
  ratingEnabled: boolean;
  genreMetrics: FooterPillMetrics | null;
  ratingMetrics: FooterPillMetrics | null;
  genreFooterFs: number;
  ratingFooterFs: number;
}): number | null {
  if (!params.genreEnabled && !params.ratingEnabled) return null;

  let footerMaxBoxH = Math.max(
    params.genreMetrics?.boxH ?? 0,
    params.ratingMetrics?.boxH ?? 0,
  );

  if (footerMaxBoxH <= 0) {
    const nominalHeights: number[] = [];
    if (params.genreEnabled) {
      nominalHeights.push(footerPillNominalBoxHeight(params.genreFooterFs));
    }
    if (params.ratingEnabled) {
      nominalHeights.push(footerPillNominalBoxHeight(params.ratingFooterFs));
    }
    footerMaxBoxH = Math.max(...nominalHeights, 0);
  }

  if (footerMaxBoxH <= 0) return null;
  return posterFooterBandTop(params.canvasH, params.footerPadBottom, footerMaxBoxH);
}

export function computePosterLogoPlacement(params: {
  canvasW: number;
  canvasH: number;
  logoW: number;
  logoH: number;
  footerBandTop: number | null;
  padBottom: number;
  padX: number;
  gap: number;
  gridCell: GridCell;
  logoSize?: LogoSize;
}): PosterLogoPlacement {
  const { maxW, maxH } = logoMaxBox(params.canvasW, params.canvasH, params.logoSize ?? "medium");
  const scale = Math.min(1, maxW / params.logoW, maxH / params.logoH);
  const width = Math.max(1, Math.round(params.logoW * scale));
  const height = Math.max(1, Math.round(params.logoH * scale));

  let left: number;
  let top: number;
  if (params.footerBandTop != null) {
    left = Math.round((params.canvasW - width) / 2);
    top = Math.max(0, params.footerBandTop - params.gap - height);
  } else {
    const row = Math.floor(params.gridCell / 3);
    const col = params.gridCell % 3;
    if (col === 0) left = params.padX;
    else if (col === 2) left = Math.max(0, params.canvasW - params.padX - width);
    else left = Math.round((params.canvasW - width) / 2);

    if (row === 0) top = params.padBottom;
    else if (row === 1) top = Math.max(0, Math.round((params.canvasH - height) / 2));
    else top = Math.max(0, params.canvasH - params.padBottom - height);
  }

  return { left, top, width, height };
}

async function trimLogoTransparentPadding(buf: Buffer): Promise<Buffer> {
  try {
    const trimmed = await sharp(buf).trim().png(INTERMEDIATE_PNG).toBuffer({ resolveWithObject: true });
    if (trimmed.info.width > 0 && trimmed.info.height > 0) return trimmed.data;
  } catch {}
  return buf;
}

export type PrefetchedPosterLogo = { path: string; bytes: Promise<Buffer | null> };

export function prefetchPosterLogo(logoPath: string): PrefetchedPosterLogo {
  const bytes = fetchLogoBytes(logoPath, "w500");
  // Marks the rejection handled when the art never needs a logo; awaiting bytes still throws.
  bytes.catch(() => undefined);
  return { path: logoPath, bytes };
}

export async function preparePosterLogoRaster(
  logoPath: string,
  maxWidth: number,
  prefetched?: PrefetchedPosterLogo | null,
): Promise<{ buffer: Buffer; width: number; height: number } | null> {
  ensurePolisSharpConfigured();
  const bytes = await (prefetched?.path === logoPath ? prefetched.bytes : fetchLogoBytes(logoPath, "w500"));
  if (!bytes) return null;

  const trimmed = await trimLogoTransparentPadding(await logoPixels(bytes));
  const meta = await sharp(trimmed).metadata();
  const logoW = meta.width ?? 1;
  const logoH = meta.height ?? 1;

  if (logoW <= maxWidth) {
    return { buffer: trimmed, width: logoW, height: logoH };
  }

  const buffer = await sharp(trimmed)
    .resize({
      width: maxWidth,
      fit: "inside",
      withoutEnlargement: true,
    })
    .png(INTERMEDIATE_PNG)
    .toBuffer();
  const outMeta = await sharp(buffer).metadata();
  return {
    buffer,
    width: outMeta.width ?? maxWidth,
    height: outMeta.height ?? 1,
  };
}

export async function applyTitleLogoToPosterBuffer(params: {
  baseBuf: Buffer;
  logoPath: string;
  canvasW: number;
  canvasH: number;
  footerBandTop: number | null;
  padBottom: number;
  padX: number;
  gap: number;
  gridCell: GridCell;
  logoSize?: LogoSize;
  prefetchedLogo?: PrefetchedPosterLogo | null;
}): Promise<Buffer> {
  const maxW = posterLogoMaxWidth(params.canvasW, params.logoSize);
  const raster = await preparePosterLogoRaster(params.logoPath, maxW, params.prefetchedLogo);
  if (!raster) return params.baseBuf;

  const placement = computePosterLogoPlacement({
    canvasW: params.canvasW,
    canvasH: params.canvasH,
    logoW: raster.width,
    logoH: raster.height,
    footerBandTop: params.footerBandTop,
    padBottom: params.padBottom,
    padX: params.padX,
    gap: params.gap,
    gridCell: params.gridCell,
    logoSize: params.logoSize,
  });

  const scaled =
    raster.width === placement.width && raster.height === placement.height
      ? raster.buffer
      : await sharp(raster.buffer)
          .resize({
            width: placement.width,
            height: placement.height,
            fit: "fill",
          })
          .png(INTERMEDIATE_PNG)
          .toBuffer();

  return sharp(params.baseBuf)
    .composite([{ input: scaled, left: placement.left, top: placement.top }])
    .toBuffer();
}
