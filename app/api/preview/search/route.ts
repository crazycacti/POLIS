import { NextResponse } from "next/server";

import { proxyClientKey } from "@/lib/client-request-context";
import { polisEnvPositiveInt } from "@/lib/polis-env-int";
import { cleanPreviewKey } from "@/lib/preview-keys";
import { cleanTitleSearch, searchPreviewTitles } from "@/lib/preview-title-search";
import { readJsonBody, SMALL_JSON_BODY_MAX_BYTES } from "@/lib/request-json-body";
import { SlidingWindowLimiter } from "@/lib/sliding-window-limiter";
import { tmdbCredentialFromRaw } from "@/lib/tmdb-credential-infer";
import { serverTmdbCredential } from "@/lib/tmdb-server-credential";

export const runtime = "nodejs";

const SEARCH_WINDOW_MS = 60 * 1000;
const DEFAULT_SEARCHES_PER_CLIENT_PER_MIN = 30;
const NO_STORE = { "Cache-Control": "no-store" };

const searches = new SlidingWindowLimiter(
  SEARCH_WINDOW_MS,
  () => polisEnvPositiveInt("POLIS_TITLE_SEARCHES_PER_CLIENT_PER_MIN") ?? DEFAULT_SEARCHES_PER_CLIENT_PER_MIN,
);

function failure(status: number, error: string, headers: Record<string, string> = {}) {
  return NextResponse.json({ titles: [], error }, { status, headers: { ...NO_STORE, ...headers } });
}

export async function POST(request: Request) {
  const clientKey = proxyClientKey(request);
  if (!searches.take(clientKey)) {
    return failure(429, "Too many searches. Try again in a minute.", {
      "Retry-After": String(searches.retryAfterSec(clientKey)),
    });
  }
  const parsed = await readJsonBody(request, SMALL_JSON_BODY_MAX_BYTES);
  if (!parsed.ok) return failure(parsed.status, "Invalid JSON body");
  const body = (parsed.value ?? {}) as { query?: unknown; tmdbKey?: unknown };
  const query = cleanTitleSearch(body.query);
  if (!query) return failure(400, "Type at least two letters.");
  const callerKey = cleanPreviewKey(body.tmdbKey);
  const credential = (callerKey ? tmdbCredentialFromRaw(callerKey) : null) ?? serverTmdbCredential();
  if (!credential) return failure(401, "Add a TMDB key to search.");
  try {
    return NextResponse.json({ titles: await searchPreviewTitles(query, credential) }, { headers: NO_STORE });
  } catch {
    return failure(502, "TMDB did not answer. Try again.");
  }
}
