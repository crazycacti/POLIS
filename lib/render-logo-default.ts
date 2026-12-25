import { downloadArtworkOrThrow } from "@/lib/artwork-download";
import { ensurePolisSharpConfigured } from "@/lib/polis-sharp-config";
import { readPolisDiskBytes, writePolisDiskBytes } from "@/lib/polis-disk-cache";
import { type CpuStage, runWithoutRenderLimit } from "@/lib/polis-render-limit";
import { INTERMEDIATE_PNG } from "@/lib/poster-encode";
import { polisSingleflight } from "@/lib/polis-singleflight";
import { upstreamNextRevalidateSeconds } from "@/lib/upstream-json-cache";
import sharp, { type PngOptions } from "sharp";

export type TmdbLogoSize = "w500" | "original";

const LOGO_MAX_WIDTH = 800;
const LOGO_FALLBACK_WIDTH = 400;
const TMDB_LOGO_TTL_MS = 24 * 60 * 60 * 1000;
const TMDB_LOGO_NAMESPACE = "logo-source";
const TMDB_LOGO_SCOPE = "g";
const TMDB_LOGO_EXT = ".img";

export function isTmdbLogoPath(logoRef: string): boolean {
  return logoRef.startsWith("/");
}

export async function fetchLogoBytes(logoRef: string, size: TmdbLogoSize): Promise<Buffer | null> {
  if (!isTmdbLogoPath(logoRef)) return downloadArtworkOrThrow(logoRef);
  const cacheKey = `${size}${logoRef}`;
  const cached = await readPolisDiskBytes(TMDB_LOGO_NAMESPACE, TMDB_LOGO_SCOPE, cacheKey, TMDB_LOGO_EXT, TMDB_LOGO_TTL_MS);
  if (cached) return cached;
  return polisSingleflight(`${TMDB_LOGO_NAMESPACE}:${cacheKey}`, async () => {
    const bytes = await downloadArtworkOrThrow(`https://image.tmdb.org/t/p/${size}${logoRef}`, {
      revalidateSeconds: upstreamNextRevalidateSeconds(TMDB_LOGO_TTL_MS),
    });
    if (!bytes) return null;
    void writePolisDiskBytes(TMDB_LOGO_NAMESPACE, TMDB_LOGO_SCOPE, cacheKey, TMDB_LOGO_EXT, bytes).catch(
      (error: unknown) => console.warn(`[polis] logo cache write failed for ${logoRef}`, error),
    );
    return bytes;
  });
}

export async function renderLogoPng(
  logoRef: string | null,
  size: TmdbLogoSize = "original",
  cpuStage: CpuStage = runWithoutRenderLimit,
): Promise<Buffer | null> {
  ensurePolisSharpConfigured();
  if (!logoRef) return null;
  const buf = await fetchLogoBytes(logoRef, size);
  if (!buf) return null;
  return cpuStage(() => normalizeLogoPng(buf));
}

export function logoPixels(buf: Buffer): Promise<Buffer> {
  return normalizeLogoPng(buf, INTERMEDIATE_PNG);
}

async function normalizeLogoPng(buf: Buffer, png?: PngOptions): Promise<Buffer> {
  const meta = await sharp(buf).metadata();
  const w = meta.width ?? LOGO_FALLBACK_WIDTH;
  if (w <= LOGO_MAX_WIDTH) {
    return sharp(buf).png(png).toBuffer();
  }
  return sharp(buf)
    .resize({
      width: LOGO_MAX_WIDTH,
      fit: "inside",
      withoutEnlargement: false,
    })
    .png(png)
    .toBuffer();
}
