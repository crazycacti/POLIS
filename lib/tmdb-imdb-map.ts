import { readPolisDiskJson, writePolisDiskJson } from "@/lib/polis-disk-cache";
import { isImdbId } from "@/lib/stremio-imdb-id";

const NAMESPACE = "imdb-id";
const SCOPE = "g";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

type StremioType = "movie" | "series";
export type KnownImdbId = { imdbId: string | null };

function mapKey(stremioType: StremioType, tmdbId: number): string {
  return `${stremioType}\0${tmdbId}`;
}

export async function readKnownImdbId(stremioType: StremioType, tmdbId: number): Promise<KnownImdbId | null> {
  const raw = await readPolisDiskJson<Partial<KnownImdbId>>(NAMESPACE, SCOPE, mapKey(stremioType, tmdbId), TTL_MS);
  if (!raw || typeof raw !== "object") return null;
  if (raw.imdbId === null) return { imdbId: null };
  return typeof raw.imdbId === "string" && isImdbId(raw.imdbId) ? { imdbId: raw.imdbId } : null;
}

export function rememberImdbId(stremioType: StremioType, tmdbId: number, imdbId: string | null): Promise<void> {
  return writePolisDiskJson(NAMESPACE, SCOPE, mapKey(stremioType, tmdbId), { imdbId });
}
