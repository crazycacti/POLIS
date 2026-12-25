import type { ArtworkCandidate } from "@/lib/artwork-candidate";
import { fetchArtworkResponse, readArtworkResponseBytes } from "@/lib/artwork-url-allow";
import { BoundedTtlCache } from "@/lib/bounded-ttl-cache";
import { polisSingleflight } from "@/lib/polis-singleflight";
import { fetchUpstream, type UpstreamFetchInit } from "@/lib/upstream-fetch";

export type ArtworkDownload =
  | { outcome: "ok"; bytes: Buffer }
  | { outcome: "missing" }
  | { outcome: "unavailable"; reason: string };

const UNAVAILABLE_MEMORY_MS = 60 * 1000;
const UNAVAILABLE_MAX_KEYS = 5_000;
const RETRYABLE_CLIENT_STATUSES = new Set([408, 425, 429]);

const recentlyUnavailable = new BoundedTtlCache<string>(UNAVAILABLE_MAX_KEYS, UNAVAILABLE_MEMORY_MS);

const HTML_PAGE_RE = /^\s*<(?:!doctype\s+html|html)/i;
const HTML_PAGE_PROBE_BYTES = 256;

function isHtmlPage(bytes: Buffer): boolean {
  return HTML_PAGE_RE.test(bytes.toString("utf8", 0, HTML_PAGE_PROBE_BYTES));
}

function isOutageStatus(status: number): boolean {
  return status >= 500 || RETRYABLE_CLIENT_STATUSES.has(status);
}

async function requestArtwork(url: string, init: UpstreamFetchInit): Promise<ArtworkDownload> {
  try {
    const response = await fetchArtworkResponse(url, (target, redirectInit) =>
      fetchUpstream(target, { ...init, ...redirectInit }),
    );
    if (!response) return { outcome: "missing" };
    if (!response.ok) {
      await response.body?.cancel();
      return isOutageStatus(response.status)
        ? { outcome: "unavailable", reason: `HTTP ${response.status}` }
        : { outcome: "missing" };
    }
    const bytes = await readArtworkResponseBytes(response);
    if (!bytes) return { outcome: "missing" };
    return isHtmlPage(bytes) ? { outcome: "unavailable", reason: "HTML page" } : { outcome: "ok", bytes };
  } catch (error) {
    return { outcome: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
}

export async function downloadArtwork(url: string, init: UpstreamFetchInit = {}): Promise<ArtworkDownload> {
  const recentReason = recentlyUnavailable.get(url);
  if (recentReason != null) return { outcome: "unavailable", reason: recentReason };
  return polisSingleflight(`artwork-download:${url}`, async () => {
    const download = await requestArtwork(url, init);
    if (download.outcome === "unavailable") recentlyUnavailable.set(url, download.reason);
    return download;
  });
}

export async function downloadArtworkOrThrow(url: string, init?: UpstreamFetchInit): Promise<Buffer | null> {
  const download = await downloadArtwork(url, init);
  if (download.outcome === "unavailable") throw new Error(`artwork host unavailable: ${download.reason}`);
  return download.outcome === "ok" ? download.bytes : null;
}

export type FirstArtwork = { art: { buffer: Buffer; textless: boolean } | null; skippedUnavailable: boolean };

export async function firstLoadableArtwork(params: {
  imdbId: string;
  candidates: readonly ArtworkCandidate[];
  fit: (input: Buffer) => Promise<Buffer>;
  onArtCandidate?: (textless: boolean) => void;
}): Promise<FirstArtwork> {
  let skippedUnavailable = false;
  for (const { url, textless } of params.candidates) {
    params.onArtCandidate?.(textless);
    const download = await downloadArtwork(url);
    if (download.outcome === "unavailable") {
      skippedUnavailable = true;
      console.warn(`[polis] artwork host unavailable for ${params.imdbId}: ${download.reason}`);
    }
    if (download.outcome !== "ok") continue;
    try {
      return { art: { buffer: await params.fit(download.bytes), textless }, skippedUnavailable };
    } catch (error) {
      console.warn(`[polis] artwork candidate failed for ${params.imdbId}`, error);
    }
  }
  return { art: null, skippedUnavailable };
}
