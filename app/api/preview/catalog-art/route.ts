import { NextResponse } from "next/server";

import { proxyClientKey } from "@/lib/client-request-context";
import { polisEnvPositiveInt } from "@/lib/polis-env-int";
import { fetchCatalogArt, readCachedCatalogArt } from "@/lib/preview-catalog-art";
import { cleanPreviewKey } from "@/lib/preview-keys";
import { readJsonBody, SMALL_JSON_BODY_MAX_BYTES } from "@/lib/request-json-body";
import { SlidingWindowLimiter } from "@/lib/sliding-window-limiter";
import { tmdbCredentialFromRaw } from "@/lib/tmdb-credential-infer";
import { serverTmdbCredential } from "@/lib/tmdb-server-credential";

export const runtime = "nodejs";

const ART_WINDOW_MS = 60 * 1000;
const DEFAULT_ART_REQUESTS_PER_CLIENT_PER_MIN = 20;
const NO_STORE = { "Cache-Control": "no-store" };

const artRequests = new SlidingWindowLimiter(
  ART_WINDOW_MS,
  () => polisEnvPositiveInt("POLIS_CATALOG_ART_PER_CLIENT_PER_MIN") ?? DEFAULT_ART_REQUESTS_PER_CLIENT_PER_MIN,
);

export async function POST(request: Request) {
  const clientKey = proxyClientKey(request);
  if (!artRequests.take(clientKey)) {
    return NextResponse.json(
      { art: {} },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(artRequests.retryAfterSec(clientKey)) } },
    );
  }
  const parsed = await readJsonBody(request, SMALL_JSON_BODY_MAX_BYTES);
  if (!parsed.ok) return NextResponse.json({ art: {} }, { status: parsed.status, headers: NO_STORE });
  const callerKey = cleanPreviewKey(((parsed.value ?? {}) as { tmdbKey?: unknown }).tmdbKey);
  const credential = serverTmdbCredential() ?? (callerKey ? tmdbCredentialFromRaw(callerKey) : null);
  try {
    const art = credential ? await fetchCatalogArt(credential) : await readCachedCatalogArt();
    return NextResponse.json({ art: art ?? {} }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ art: {} }, { status: 502, headers: NO_STORE });
  }
}
