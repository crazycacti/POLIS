import { NextResponse } from "next/server";

import { readArtworkResponseBytes } from "@/lib/artwork-url-allow";
import { imageResponse } from "@/lib/cached-file-response";
import { proxyClientKey } from "@/lib/client-request-context";
import { imageProxyFetchesPerClient } from "@/lib/client-render-budget";
import { sniffImageType } from "@/lib/image-sniff";
import { isListedCastPhoto } from "@/lib/listed-cast-photos";
import { polisArtworkDiskTtlMs, readPolisDiskBytes, storePolisDiskBytesInBackground } from "@/lib/polis-disk-cache";
import { polisSingleflight } from "@/lib/polis-singleflight";
import { stremioCorsHeaders } from "@/lib/stremio-cors";
import { CAST_PHOTO_FILE } from "@/lib/tmdb-cast-photo-path";
import { fetchUpstream, IMAGE_FETCH_TIMEOUT_MS } from "@/lib/upstream-fetch";

export const TMDB_CAST_PHOTO_SIZE = "w185";
const TMDB_CAST_PHOTO_BASE = `https://image.tmdb.org/t/p/${TMDB_CAST_PHOTO_SIZE}/`;
const CAST_NAMESPACE = "cast";
const CAST_SCOPE = "g";
const CAST_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
const CAST_MAX_AGE_SEC = 7 * 24 * 60 * 60;
const CAST_FAILURE_MAX_AGE_SEC = 60;

export async function fetchTmdbCastPhoto(
  file: string,
  fetchFn: typeof fetchUpstream = fetchUpstream,
): Promise<Buffer | null> {
  if (!CAST_PHOTO_FILE.test(file)) return null;
  const response = await fetchFn(new URL(`${TMDB_CAST_PHOTO_BASE}${file}`), {
    redirect: "manual",
    timeoutMs: IMAGE_FETCH_TIMEOUT_MS,
  });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const bytes = await readArtworkResponseBytes(response, CAST_PHOTO_MAX_BYTES);
  return bytes && sniffImageType(bytes) ? bytes : null;
}

function castHeaders(contentType: string): HeadersInit {
  return {
    "Content-Type": contentType,
    "Cache-Control": `public, max-age=${CAST_MAX_AGE_SEC}`,
    ...stremioCorsHeaders(),
  };
}

function castFailure(status: number, extra?: HeadersInit): NextResponse {
  return new NextResponse(null, {
    status,
    headers: { "Cache-Control": `public, max-age=${CAST_FAILURE_MAX_AGE_SEC}`, ...stremioCorsHeaders(), ...extra },
  });
}

export async function handleCastPhotoRequest(
  request: Request,
  file: string,
  fetchFn: typeof fetchUpstream = fetchUpstream,
): Promise<NextResponse> {
  if (!CAST_PHOTO_FILE.test(file) || !isListedCastPhoto(file)) return castFailure(404);

  const cached = await readPolisDiskBytes(CAST_NAMESPACE, CAST_SCOPE, file, "", polisArtworkDiskTtlMs());
  const cachedType = cached ? sniffImageType(cached) : null;
  if (cached && cachedType) return imageResponse(request, { bytes: cached }, castHeaders(cachedType));

  const clientKey = proxyClientKey(request);
  if (!imageProxyFetchesPerClient.take(clientKey)) {
    return new NextResponse(null, {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(imageProxyFetchesPerClient.retryAfterSec(clientKey)),
        ...stremioCorsHeaders(),
      },
    });
  }

  const bytes = await polisSingleflight(`${CAST_NAMESPACE}:${file}`, () => fetchTmdbCastPhoto(file, fetchFn)).catch(
    (error: unknown) => {
      console.warn(`[polis] cast photo fetch failed: ${error instanceof Error ? error.message : "unknown error"}`);
      return null;
    },
  );
  const contentType = bytes ? sniffImageType(bytes) : null;
  if (!bytes || !contentType) return castFailure(502);
  void storePolisDiskBytesInBackground(CAST_NAMESPACE, CAST_SCOPE, file, "", bytes);
  return imageResponse(request, { bytes }, castHeaders(contentType));
}
