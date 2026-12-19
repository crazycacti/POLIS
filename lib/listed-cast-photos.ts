import { getPolisDb } from "@/lib/db";
import { CAST_PHOTO_FILE } from "@/lib/tmdb-cast-photo-path";

const DAY_MS = 24 * 60 * 60 * 1000;
export const CAST_LISTING_WINDOW_MS = 7 * DAY_MS;
const RELIST_INTERVAL_MS = DAY_MS;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const WARN_INTERVAL_MS = 10 * 60 * 1000;
const WRITTEN_MEMORY_MAX = 50_000;
const CAST_ART_PATH = /^\/cast\/tmdb\/([^/]+)$/;

const writtenAt = new Map<string, number>();
let lastPruneAt = Number.NEGATIVE_INFINITY;
let warnedAt = Number.NEGATIVE_INFINITY;

function warnStoreFailure(action: string, error: unknown): void {
  const now = Date.now();
  if (now - warnedAt < WARN_INTERVAL_MS) return;
  warnedAt = now;
  console.warn(`[polis] cast photo list ${action} failed: ${error instanceof Error ? error.message : "unknown error"}`);
}

export function castPhotoFilesInMeta(meta: Record<string, unknown>): string[] {
  const cast = (meta.app_extras as { cast?: unknown } | undefined)?.cast;
  if (!Array.isArray(cast)) return [];
  const files = new Set<string>();
  for (const member of cast) {
    const photo = (member as { photo?: unknown } | null)?.photo;
    if (typeof photo !== "string") continue;
    let pathname: string;
    try {
      pathname = new URL(photo).pathname;
    } catch {
      continue;
    }
    const file = CAST_ART_PATH.exec(pathname)?.[1];
    if (file && CAST_PHOTO_FILE.test(file)) files.add(file);
  }
  return [...files];
}

export function rememberListedCastPhotos(files: readonly string[], now = Date.now()): void {
  const due = files.filter((file) => {
    if (!CAST_PHOTO_FILE.test(file)) return false;
    const last = writtenAt.get(file);
    return last === undefined || now - last >= RELIST_INTERVAL_MS || now < last;
  });
  if (due.length === 0) return;
  try {
    const db = getPolisDb();
    const upsert = db.query(
      "INSERT INTO listed_cast_photos (file, listed_at) VALUES (?, ?) ON CONFLICT(file) DO UPDATE SET listed_at = excluded.listed_at",
    );
    db.transaction(() => {
      for (const file of due) upsert.run(file, now);
    })();
    if (writtenAt.size + due.length > WRITTEN_MEMORY_MAX) writtenAt.clear();
    for (const file of due) writtenAt.set(file, now);
    if (now - lastPruneAt >= PRUNE_INTERVAL_MS) {
      lastPruneAt = now;
      db.query("DELETE FROM listed_cast_photos WHERE listed_at < ?").run(now - CAST_LISTING_WINDOW_MS);
    }
  } catch (error) {
    warnStoreFailure("write", error);
  }
}

export function isListedCastPhoto(file: string, now = Date.now()): boolean {
  if (!CAST_PHOTO_FILE.test(file)) return false;
  try {
    const row = getPolisDb()
      .query<{ listed_at: number }, [string]>("SELECT listed_at FROM listed_cast_photos WHERE file = ?")
      .get(file);
    return row !== null && row.listed_at >= now - CAST_LISTING_WINDOW_MS;
  } catch (error) {
    warnStoreFailure("read", error);
    return false;
  }
}
