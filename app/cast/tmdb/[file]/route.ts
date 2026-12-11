import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { stremioCorsHeaders } from "@/lib/stremio-cors";
import { handleCastPhotoRequest } from "@/lib/tmdb-cast-photo";

export const runtime = "nodejs";

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: stremioCorsHeaders() });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  return handleCastPhotoRequest(request, file);
}
