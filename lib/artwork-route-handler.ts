import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { imageResponse } from "@/lib/cached-file-response";
import { proxyClientKey } from "@/lib/client-request-context";
import { artworkRendersPerClient } from "@/lib/client-render-budget";
import { getPolisConfig } from "@/lib/polis-config-store";
import {
  renderBackdropJpegCached,
  renderLogoPngCached,
  resolveCachedBackdropDiskPath,
  resolveCachedLogoDiskPath,
} from "@/lib/artwork-render-cache";
import { resolvePolisIntegratorAuth } from "@/lib/stremio-integrator-auth";
import { resolveTmdbAuth } from "@/lib/tmdb-auth";
import { stremioCorsHeaders } from "@/lib/stremio-cors";
import { upstreamFailureResponse } from "@/lib/upstream-failure-response";
import { resolveTitleForArtwork } from "@/lib/tmdb-resolve";

function renderLimitedResponse(request: NextRequest): NextResponse | null {
  const clientKey = proxyClientKey(request);
  if (artworkRendersPerClient.take(clientKey)) return null;
  return new NextResponse("Too many requests", {
    status: 429,
    headers: {
      "Cache-Control": "no-store",
      "Retry-After": String(artworkRendersPerClient.retryAfterSec(clientKey)),
      ...stremioCorsHeaders(),
    },
  });
}

async function orUpstreamFailure(imdbId: string, respond: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await respond();
  } catch (error) {
    return upstreamFailureResponse(imdbId, error);
  }
}

export async function handleBackdropRequest(
  request: NextRequest,
  imdbId: string,
  configId: string | null,
): Promise<NextResponse> {
  return orUpstreamFailure(imdbId, () => handleBackdropRequestInner(request, imdbId, configId));
}

async function handleBackdropRequestInner(
  request: NextRequest,
  imdbId: string,
  configId: string | null,
): Promise<NextResponse> {
  if (!/^tt\d+$/.test(imdbId)) {
    return new NextResponse("Bad request", { status: 400 });
  }

  const config = configId ? getPolisConfig(configId) : null;
  if (configId && !config) {
    return new NextResponse("Not found", { status: 404 });
  }

  const integrator = resolvePolisIntegratorAuth(request, config);
  const auth = integrator.tmdb ?? resolveTmdbAuth(request);
  if (!auth) {
    return new NextResponse("Unavailable", { status: 503 });
  }

  const language = process.env.TMDB_LANGUAGE?.trim() || "en-US";

  const cachedBackdropPath = await resolveCachedBackdropDiskPath(imdbId, language, configId);
  if (cachedBackdropPath) {
    return imageResponse(request, { path: cachedBackdropPath }, {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=86400",
      ...stremioCorsHeaders(),
    });
  }

  const limited = renderLimitedResponse(request);
  if (limited) return limited;

  const resolved = await resolveTitleForArtwork(imdbId, auth.credential, language);
  if (!resolved?.backdropPath) {
    return new NextResponse("Not found", { status: 404 });
  }

  const jpeg = await renderBackdropJpegCached(
    resolved.backdropPath,
    imdbId,
    language,
    configId,
  );
  if (!jpeg) {
    return new NextResponse("Not found", { status: 404 });
  }

  return imageResponse(request, { bytes: jpeg }, {
    "Content-Type": "image/jpeg",
    "Cache-Control": "public, max-age=86400",
    ...stremioCorsHeaders(),
  });
}

export async function handleLogoRequest(
  request: NextRequest,
  imdbId: string,
  configId: string | null,
): Promise<NextResponse> {
  return orUpstreamFailure(imdbId, () => handleLogoRequestInner(request, imdbId, configId));
}

async function handleLogoRequestInner(
  request: NextRequest,
  imdbId: string,
  configId: string | null,
): Promise<NextResponse> {
  if (!/^tt\d+$/.test(imdbId)) {
    return new NextResponse("Bad request", { status: 400 });
  }

  const config = configId ? getPolisConfig(configId) : null;
  if (configId && !config) {
    return new NextResponse("Not found", { status: 404 });
  }

  const integrator = resolvePolisIntegratorAuth(request, config);
  const auth = integrator.tmdb ?? resolveTmdbAuth(request);
  if (!auth) {
    return new NextResponse("Unavailable", { status: 503 });
  }

  const language = process.env.TMDB_LANGUAGE?.trim() || "en-US";

  const cachedLogoPath = await resolveCachedLogoDiskPath(imdbId, language, configId);
  if (cachedLogoPath) {
    return imageResponse(request, { path: cachedLogoPath }, {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
      ...stremioCorsHeaders(),
    });
  }

  const limited = renderLimitedResponse(request);
  if (limited) return limited;

  const resolved = await resolveTitleForArtwork(imdbId, auth.credential, language);
  if (!resolved?.logoPath) {
    return new NextResponse("Not found", { status: 404 });
  }

  const png = await renderLogoPngCached(resolved.logoPath, imdbId, language, configId);
  if (!png) {
    return new NextResponse("Not found", { status: 404 });
  }

  return imageResponse(request, { bytes: png }, {
    "Content-Type": "image/png",
    "Cache-Control": "public, max-age=86400",
    ...stremioCorsHeaders(),
  });
}
