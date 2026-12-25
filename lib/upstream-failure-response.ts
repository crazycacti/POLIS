import { NextResponse } from "next/server";

import { stremioCorsHeaders } from "@/lib/stremio-cors";

const UPSTREAM_FAILURE_CACHE_SEC = 60;

export function upstreamFailureResponse(imdbId: string, error: unknown): NextResponse {
  console.warn(`[polis] artwork failed for ${imdbId}`, error);
  return new NextResponse("Artwork source unavailable", {
    status: 502,
    headers: { "Cache-Control": `public, max-age=${UPSTREAM_FAILURE_CACHE_SEC}`, ...stremioCorsHeaders() },
  });
}
