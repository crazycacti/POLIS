import type { NextRequest } from "next/server";

import { handleEpisodePreviewRequest } from "@/lib/episode-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return handleEpisodePreviewRequest(request);
}
