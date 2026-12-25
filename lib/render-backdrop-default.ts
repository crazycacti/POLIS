import { downloadArtworkOrThrow } from "@/lib/artwork-download";
import { type CpuStage, runWithoutRenderLimit } from "@/lib/polis-render-limit";
import { ensurePolisSharpConfigured } from "@/lib/polis-sharp-config";
import { upstreamNextRevalidateSeconds } from "@/lib/upstream-json-cache";
import sharp from "sharp";

const TMDB_BACKDROP_TTL_MS = 24 * 60 * 60 * 1000;

export async function renderBackdropJpeg(
  backdropPath: string | null,
  cpuStage: CpuStage = runWithoutRenderLimit,
): Promise<Buffer | null> {
  ensurePolisSharpConfigured();
  if (!backdropPath) return null;
  const url = `https://image.tmdb.org/t/p/original${backdropPath}`;
  const buf = await downloadArtworkOrThrow(url, {
    revalidateSeconds: upstreamNextRevalidateSeconds(TMDB_BACKDROP_TTL_MS),
  });
  if (!buf) return null;
  return cpuStage(() =>
    sharp(buf)
      .resize({
        width: 1920,
        height: 1080,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer(),
  );
}
