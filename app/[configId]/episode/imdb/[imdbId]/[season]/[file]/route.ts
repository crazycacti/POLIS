import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { handleEpisodeRequest, parseEpisodeTarget } from "@/lib/episode-route-handler";
import { isValidPolisConfigId } from "@/lib/polis-config-id";
import { stremioCorsHeaders } from "@/lib/stremio-cors";

export const runtime = "nodejs";

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: stremioCorsHeaders() });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ configId: string; imdbId: string; season: string; file: string }> },
) {
  const { configId, imdbId, season, file } = await params;
  if (!isValidPolisConfigId(configId)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const target = parseEpisodeTarget(imdbId, season, file);
  if (!target) return new NextResponse("Bad request", { status: 400 });
  return handleEpisodeRequest(request, configId, target);
}
