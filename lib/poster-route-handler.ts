import { CUSTOM_BADGES_PARAM, decodeCustomBadgesParam, type CustomBadge } from "@/lib/custom-badges";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { imageResponse } from "@/lib/cached-file-response";
import { proxyClientKey } from "@/lib/client-request-context";
import {
  posterRendersPerClient,
  RenderLimitedError,
  renderAdmissionFor,
  renderLimitedResponseInit,
} from "@/lib/client-render-budget";
import { getPolisConfig } from "@/lib/polis-config-store";
import { resolveFanartAuth } from "@/lib/fanart-auth";
import { resolveTvdbAuth } from "@/lib/tvdb-auth";
import { posterContentType } from "@/lib/poster-output-format";
import { degradedPosterHttpCacheControl, posterHttpCacheControl } from "@/lib/poster-cache-headers";
import { parsePosterOverlayQuery } from "@/lib/poster-query";
import { POLIS_RENDERER_REVISION } from "@/lib/polis-renderer";
import { DEGRADED_POSTER_TTL_SEC, renderPosterForImdbCached } from "@/lib/poster-render-cache";
import { resolvePolisIntegratorAuth, serverKeyProfileFor } from "@/lib/stremio-integrator-auth";
import { resolveTmdbAuth } from "@/lib/tmdb-auth";
import { stremioCorsHeaders } from "@/lib/stremio-cors";
import { upstreamFailureResponse } from "@/lib/upstream-failure-response";

export async function handlePosterDefaultRequest(
  request: NextRequest,
  imdbId: string,
  configId: string | null,
): Promise<NextResponse> {
  return handlePosterDefaultRequestInner(request, imdbId, configId);
}

function badgesForRequest(request: NextRequest, saved: CustomBadge[] | null): CustomBadge[] {
  if (saved == null) return [];
  const draft = request.nextUrl.searchParams.get(CUSTOM_BADGES_PARAM);
  return draft == null ? saved : decodeCustomBadgesParam(draft);
}

async function handlePosterDefaultRequestInner(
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

  const mdblistApiKey = integrator.mdblistApiKey;
  const fanartApiKey = resolveFanartAuth(request, config?.fanartIntegratorKey)?.apiKey ?? null;
  const tvdbCredentials = resolveTvdbAuth(request, config?.tvdbIntegratorKey)?.credentials ?? null;

  const language = process.env.TMDB_LANGUAGE?.trim() || "en-US";
  const overlay = parsePosterOverlayQuery(request.nextUrl.searchParams);

  let cached: Awaited<ReturnType<typeof renderPosterForImdbCached>>;
  try {
    cached = await renderPosterForImdbCached({
      imdbId,
      overlay,
      credential: auth.credential,
      language,
      mdblistApiKey,
      mdblistServerKeyProfile: serverKeyProfileFor(integrator.mdblistKeySource, configId),
      fanartApiKey,
      tvdbCredentials,
      configId,
      customBadges: badgesForRequest(request, config?.customBadges ?? null),
      admitRender: renderAdmissionFor(posterRendersPerClient, proxyClientKey(request)),
    });
  } catch (error) {
    if (error instanceof RenderLimitedError) {
      return new NextResponse("Too many new posters", renderLimitedResponseInit(error, stremioCorsHeaders()));
    }
    return upstreamFailureResponse(imdbId, error);
  }

  if (!cached) {
    return new NextResponse("Not found", { status: 404 });
  }

  const headers = {
    "Content-Type": posterContentType(),
    "Cache-Control": cached.degraded
      ? degradedPosterHttpCacheControl(DEGRADED_POSTER_TTL_SEC)
      : posterHttpCacheControl(),
    "X-Polis-Renderer": String(POLIS_RENDERER_REVISION),
    ...stremioCorsHeaders(),
  };

  return imageResponse(
    request,
    cached.source === "disk" ? { path: cached.path } : { bytes: cached.image },
    headers,
  );
}
