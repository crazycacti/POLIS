import { createConcurrencyLimit } from "@/lib/concurrency-limit";
import {
  fetchMdblistTitlesInBatch,
  hasFreshMdblistMediaInfo,
  MDBLIST_BATCH_MAX,
  rememberMdblistLacksTitles,
  type MdblistBatchKey,
} from "@/lib/mdblist-client";
import { polisDiskCacheEnabled } from "@/lib/polis-disk-cache";
import { readKnownImdbId, rememberImdbId } from "@/lib/tmdb-imdb-map";
import {
  findPolisCatalogDefinition,
  type PolisCatalogDefinition,
} from "@/lib/polis-catalogs";
import { defaultPosterQueryString, posterShapeFromQuery, type PosterShape } from "@/lib/poster-query";
import { appendTrendRankToPosterQuery } from "@/lib/poster-badges";
import { TMDB_TRENDING_TTL_SEC, tmdbTrendingUrl } from "@/lib/tmdb-trending-rank";
import { landscapePosterArtUrl, posterArtUrl } from "@/lib/polis-urls";
import {
  parseCatalogSkip,
  STREMIO_CATALOG_PAGE_SIZE,
} from "@/lib/stremio-catalog-extra";
import { BoundedTtlCache } from "@/lib/bounded-ttl-cache";
import { catalogTtlMs } from "@/lib/stremio-response-cache";
import { isImdbId } from "@/lib/stremio-imdb-id";
import type { TmdbCredential } from "@/lib/tmdb-auth";
import { tmdbApiGetResult } from "@/lib/tmdb-api-get";
import { rememberTmdbIdHint } from "@/lib/tmdb-resolve";
import { fetchUpstream } from "@/lib/upstream-fetch";
import { upstreamCredentialFingerprint, upstreamGuard } from "@/lib/upstream-guard";
import { hasFreshUpstreamJson, upstreamNextRevalidateSeconds, type UpstreamJsonResult } from "@/lib/upstream-json-cache";

export type StremioCatalogMeta = {
  id: string;
  type: "movie" | "series";
  name: string;
  poster?: string;
  landscapePoster?: string;
  posterShape?: PosterShape;
  releaseInfo?: string;
};

const TMDB_DISCOVER_PAGE_SIZE = 20;
const TMDB_CATALOG_PAGE_SIZE = STREMIO_CATALOG_PAGE_SIZE;
const TMDB_EXACT_SKIP_LIMIT = 500;
const TMDB_RESUME_POINT_LIMIT = 128;
const TMDB_RESUME_POINT_MIN_TTL_MS = 6 * 60 * 60 * 1000;
const TMDB_RESUME_SEEN_LIMIT = 1_000;
const TMDB_EXTERNAL_ID_CONCURRENCY = 16;
const TMDB_EXTERNAL_IDS_IN_FLIGHT_MAX = 12;
const TMDB_MAX_LIST_PAGE = 500;
const BATCH_LIST_PAGES = 6;
const BATCH_MIN_TITLES = 10;
const BATCH_WAIT_MAX_MS = 2_500;
const BATCH_PAUSE_MS = 5 * 60 * 1000;
const BATCH_PAUSED_KEYS_MAX = 1_000;
const TMDB_STALL_FAILURES = 12;
const TMDB_STALL_PAUSE_MS = 10_000;
const TMDB_EXTERNAL_IDS_TTL_SEC = 30 * 24 * 60 * 60;
const MDBLIST_CATALOG_REVALIDATE_SEC = 600;
const MDBLIST_RESUME_POINT_LIMIT = 256;
const MDBLIST_RESUME_POINT_TTL_MS = MDBLIST_CATALOG_REVALIDATE_SEC * 1000;
const MDBLIST_CURSOR_MAX_LENGTH = 512;

type TmdbTrendingRow = {
  id?: number;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
};

type TmdbPaged<T> = {
  results?: T[];
  page?: number;
  total_pages?: number;
};

type MdblistListRow = Record<string, unknown>;

type MdblistResumePoint = { listEnded: true } | { listEnded: false; cursor: string };

const mdblistResumePoints = new BoundedTtlCache<MdblistResumePoint>(
  MDBLIST_RESUME_POINT_LIMIT,
  MDBLIST_RESUME_POINT_TTL_MS,
);

function mdblistResumeKey(path: string, credentialFingerprint: string, titlesSent: number): string {
  return `${path}\0${credentialFingerprint}\0${titlesSent}`;
}

function mdblistNextPage(payload: unknown): MdblistResumePoint | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const pagination = (payload as Record<string, unknown>).pagination;
  if (!pagination || typeof pagination !== "object") return null;
  const { has_more: hasMore, next_cursor: nextCursor } = pagination as Record<string, unknown>;
  if (hasMore === false) return { listEnded: true };
  if (hasMore !== true) return null;
  if (typeof nextCursor !== "string" || !nextCursor || nextCursor.length > MDBLIST_CURSOR_MAX_LENGTH) return null;
  return { listEnded: false, cursor: nextCursor };
}

function imdbFromMdblistRow(row: MdblistListRow): string | null {
  const ids = row.ids;
  if (ids && typeof ids === "object") {
    const imdb = (ids as { imdb?: unknown }).imdb;
    if (typeof imdb === "string" && isImdbId(imdb)) return imdb;
  }
  const direct = row.imdb_id ?? row.imdbid ?? row.imdb;
  if (typeof direct === "string" && isImdbId(direct)) return direct;
  return null;
}

function titleFromMdblistRow(row: MdblistListRow): string {
  const title = row.title ?? row.name;
  if (typeof title === "string" && title.trim()) return title.trim();
  return "Unknown";
}

function yearFromMdblistRow(row: MdblistListRow): string | undefined {
  const y = row.year ?? row.release_year;
  if (typeof y === "number" && y > 0) return String(y);
  if (typeof y === "string" && y.trim()) return y.trim().slice(0, 4);
  return undefined;
}

function mdblistRowsForCatalogType(
  payload: unknown,
  stremioType: "movie" | "series",
): MdblistListRow[] {
  if (Array.isArray(payload)) return mdblistRowsOfType(payload, stremioType);
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  const keyed = stremioType === "movie" ? record.movies : record.shows;
  if (Array.isArray(keyed)) {
    return keyed.filter((r): r is MdblistListRow => Boolean(r) && typeof r === "object");
  }
  if (Array.isArray(record.items)) return mdblistRowsOfType(record.items, stremioType);
  return [];
}

function mdblistRowsOfType(rows: unknown[], stremioType: "movie" | "series"): MdblistListRow[] {
  return rows.filter((r): r is MdblistListRow => {
    if (!r || typeof r !== "object") return false;
    const record = r as Record<string, unknown>;
    const kind = record.mediatype ?? record.media_type;
    if (typeof kind !== "string" || !kind.trim()) return true;
    const isMovie = kind.trim().toLowerCase() === "movie";
    return stremioType === "movie" ? isMovie : !isMovie;
  });
}

// Upstream URLs carry api keys; keep them out of logged messages.
function errorMessageWithout(error: unknown, secret: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return secret ? message.split(secret).join("[redacted]") : message;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const limitExternalIdLookups = createConcurrencyLimit(TMDB_EXTERNAL_IDS_IN_FLIGHT_MAX);
let externalIdFailuresInARow = 0;
let externalIdsPausedUntil = 0;

async function externalIdsUnlessStalled(url: URL, credential: TmdbCredential): Promise<UpstreamJsonResult<unknown>> {
  const cached = () => hasFreshUpstreamJson("tmdb", `${url.pathname}${url.search}`, TMDB_EXTERNAL_IDS_TTL_SEC * 1000);
  if (Date.now() < externalIdsPausedUntil && !(await cached())) return { value: null, outcome: "unavailable" };
  try {
    const result = await tmdbApiGetResult(url, credential, { ttlSec: TMDB_EXTERNAL_IDS_TTL_SEC });
    externalIdFailuresInARow = 0;
    return result;
  } catch (error) {
    externalIdFailuresInARow += 1;
    if (externalIdFailuresInARow >= TMDB_STALL_FAILURES) externalIdsPausedUntil = Date.now() + TMDB_STALL_PAUSE_MS;
    throw error;
  }
}

export async function tmdbImdbIdForItem(params: {
  tmdbId: number;
  stremioType: "movie" | "series";
  credential: TmdbCredential;
  onUnavailable?: () => void;
  turn?: number;
}): Promise<string | null> {
  const known = await readKnownImdbId(params.stremioType, params.tmdbId);
  if (known?.imdbId) {
    await rememberCatalogTitle(params.stremioType, params.tmdbId, known.imdbId);
    return known.imdbId;
  }
  const kind = params.stremioType === "movie" ? "movie" : "tv";
  const url = new URL(
    `https://api.themoviedb.org/3/${kind}/${params.tmdbId}/external_ids`,
  );
  const result = await limitExternalIdLookups(
    () => externalIdsUnlessStalled(url, params.credential),
    params.turn,
  );
  if (result.outcome === "unavailable") params.onUnavailable?.();
  const raw = result.value as { imdb_id?: string | null } | null;
  const imdb = typeof raw?.imdb_id === "string" && isImdbId(raw.imdb_id) ? raw.imdb_id : null;
  if (result.outcome !== "unavailable" && !known) {
    await rememberImdbId(params.stremioType, params.tmdbId, imdb).catch((error: unknown) =>
      console.warn(`[polis] imdb id write failed for tmdb ${params.tmdbId}`, error),
    );
  }
  if (imdb) await rememberCatalogTitle(params.stremioType, params.tmdbId, imdb);
  return imdb;
}

async function rememberCatalogTitle(stremioType: "movie" | "series", tmdbId: number, imdbId: string): Promise<void> {
  try {
    await rememberTmdbIdHint(imdbId, { stremioType, tmdbId });
  } catch (error) {
    console.warn(`[polis] tmdb id hint write failed for ${imdbId}`, error);
  }
}

async function learnTmdbTitlesInBatch(params: {
  tmdbIds: number[];
  stremioType: "movie" | "series";
  ratingsKey: MdblistBatchKey;
}): Promise<boolean> {
  const { stremioType, ratingsKey } = params;
  const knownImdbIds = new Map<number, string>();
  const needed = await mapWithConcurrency(params.tmdbIds, TMDB_EXTERNAL_ID_CONCURRENCY, async (tmdbId) => {
    const known = await readKnownImdbId(stremioType, tmdbId);
    if (!known) return true;
    if (!known.imdbId) return false;
    knownImdbIds.set(tmdbId, known.imdbId);
    return !(await hasFreshMdblistMediaInfo(stremioType, known.imdbId));
  });
  const tmdbIds = params.tmdbIds.filter((_, index) => needed[index]).slice(0, MDBLIST_BATCH_MAX);
  if (tmdbIds.length < BATCH_MIN_TITLES) return true;
  const titles = await fetchMdblistTitlesInBatch({ ...ratingsKey, stremioType, tmdbIds });
  if (!titles) return false;
  await mapWithConcurrency(titles, TMDB_EXTERNAL_ID_CONCURRENCY, async ({ tmdbId, imdbId }) => {
    if (tmdbId != null && !knownImdbIds.has(tmdbId)) await rememberImdbId(stremioType, tmdbId, imdbId);
  });
  const answered = new Set(titles.map((title) => title.imdbId));
  const requested = tmdbIds.flatMap((tmdbId) => knownImdbIds.get(tmdbId) ?? []);
  await rememberUnansweredTitles(stremioType, requested, answered);
  return true;
}

async function loadRatingsInBatch(
  metas: StremioCatalogMeta[],
  stremioType: "movie" | "series",
  ratingsKey: MdblistBatchKey,
): Promise<boolean> {
  const fresh = await mapWithConcurrency(metas, TMDB_EXTERNAL_ID_CONCURRENCY, (meta) =>
    hasFreshMdblistMediaInfo(stremioType, meta.id),
  );
  const imdbIds = metas.filter((_, index) => !fresh[index]).map((meta) => meta.id);
  if (imdbIds.length < BATCH_MIN_TITLES) return true;
  const titles = await fetchMdblistTitlesInBatch({ ...ratingsKey, stremioType, imdbIds });
  if (!titles) return false;
  await rememberUnansweredTitles(stremioType, imdbIds, new Set(titles.map((title) => title.imdbId)));
  return true;
}

async function rememberUnansweredTitles(
  stremioType: "movie" | "series",
  requested: string[],
  answered: Set<string>,
): Promise<void> {
  if (answered.size === 0) return;
  await rememberMdblistLacksTitles(stremioType, requested.filter((imdbId) => !answered.has(imdbId)));
}

const pausedBatchKeys = new BoundedTtlCache<true>(BATCH_PAUSED_KEYS_MAX, BATCH_PAUSE_MS);

async function waitBrieflyForBatch(load: () => Promise<boolean>, apiKey: string): Promise<void> {
  const pauseKey = upstreamCredentialFingerprint(apiKey);
  if (pausedBatchKeys.get(pauseKey)) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), BATCH_WAIT_MAX_MS);
  });
  const loaded = load().catch((error: unknown) => {
    console.warn(`[polis] catalog batch failed: ${errorMessageWithout(error, apiKey)}`);
    return false;
  });
  const done = await Promise.race([loaded, slow]);
  clearTimeout(timer);
  if (done) return;
  pausedBatchKeys.set(pauseKey, true);
  console.warn("[polis] catalog batch was slow or refused, using single lookups for a while");
}

async function tmdbRowToCatalogMeta(params: {
  row: TmdbTrendingRow;
  stremioType: "movie" | "series";
  credential: TmdbCredential;
  publicBase: string;
  posterQs: string;
  trendRank?: number | null;
  configId?: string | null;
  onIncomplete?: () => void;
  turn: number;
}): Promise<StremioCatalogMeta | null> {
  const tmdbId = params.row.id;
  if (typeof tmdbId !== "number") return null;

  const imdbId = await tmdbImdbIdForItem({
    tmdbId,
    stremioType: params.stremioType,
    credential: params.credential,
    onUnavailable: params.onIncomplete,
    turn: params.turn,
  });
  if (!imdbId) return null;

  const name =
    (params.stremioType === "movie" ? params.row.title : params.row.name)?.trim() || imdbId;
  const date = params.row.release_date ?? params.row.first_air_date;
  const releaseInfo = date?.slice(0, 4);

  return {
    id: imdbId,
    type: params.stremioType,
    name,
    releaseInfo: releaseInfo || undefined,
    poster: posterArtUrl({
      publicBase: params.publicBase,
      imdbId,
      query: appendTrendRankToPosterQuery(params.posterQs, params.trendRank ?? null),
      configId: params.configId,
    }),
    landscapePoster: landscapePosterArtUrl({
      publicBase: params.publicBase,
      imdbId,
      query: appendTrendRankToPosterQuery(params.posterQs, params.trendRank ?? null),
      configId: params.configId,
    }),
  };
}

type TmdbWalkCursor = {
  tmdbPage: number;
  offsetInPage: number;
  rowsWalked: number;
  titlesToSkip: number;
  seen: Set<string>;
};

type TmdbResumePoint = {
  listEnded: boolean;
  tmdbPage: number;
  offsetInPage: number;
  rowsWalked: number;
  seen: string[];
};

const tmdbResumePoints = new BoundedTtlCache<TmdbResumePoint>(
  TMDB_RESUME_POINT_LIMIT,
  Math.max(TMDB_RESUME_POINT_MIN_TTL_MS, 2 * catalogTtlMs()),
);

function tmdbResumeKey(path: string, language: string, titlesSent: number): string {
  return `${path}\0${language}\0${titlesSent}`;
}

export function clearCatalogResumePoints(): void {
  tmdbResumePoints.clear();
  externalIdFailuresInARow = 0;
  externalIdsPausedUntil = 0;
  mdblistResumePoints.clear();
}

function startingTmdbCursor(skip: number, resume: TmdbResumePoint | null): TmdbWalkCursor {
  if (resume) {
    return {
      tmdbPage: resume.tmdbPage,
      offsetInPage: resume.offsetInPage,
      rowsWalked: resume.rowsWalked,
      titlesToSkip: 0,
      seen: new Set(resume.seen),
    };
  }
  if (skip <= TMDB_EXACT_SKIP_LIMIT) {
    return { tmdbPage: 1, offsetInPage: 0, rowsWalked: 0, titlesToSkip: skip, seen: new Set() };
  }
  return {
    tmdbPage: Math.floor(skip / TMDB_DISCOVER_PAGE_SIZE) + 1,
    offsetInPage: skip % TMDB_DISCOVER_PAGE_SIZE,
    rowsWalked: skip,
    titlesToSkip: 0,
    seen: new Set(),
  };
}

let nextCatalogTurn = 1;

async function fetchTmdbCatalogMetas(params: {
  def: PolisCatalogDefinition;
  credential: TmdbCredential;
  language: string;
  publicBase: string;
  skip: number;
  posterQueryString?: string;
  configId?: string | null;
  onIncomplete?: () => void;
  ratingsKey?: MdblistBatchKey | null;
}): Promise<StremioCatalogMeta[]> {
  const { def, credential, language, publicBase, skip } = params;
  const turn = nextCatalogTurn++;
  const stremioType = def.type;
  const posterQs = params.posterQueryString?.trim() || defaultPosterQueryString();
  const credentialSecret = credential.kind === "api_key" ? credential.key : credential.token;

  let path: string;
  if (def.provider.kind !== "tmdb") return [];
  if (def.provider.list === "trending") {
    path = stremioType === "movie" ? "/trending/movie/day" : "/trending/tv/day";
  } else {
    path = `/${stremioType === "movie" ? "movie" : "tv"}/${def.provider.list}`;
  }

  const metas: StremioCatalogMeta[] = [];
  const isTrendingCatalog = def.provider.list === "trending";
  let incomplete = false;
  const markIncomplete = () => {
    incomplete = true;
    params.onIncomplete?.();
  };
  // Clients send skip as the number of titles received; TMDB repeats rows and some lack an IMDb id.
  const resume = skip > 0 ? tmdbResumePoints.get(tmdbResumeKey(path, language, skip)) : null;
  if (resume?.listEnded) return metas;
  const cursor = startingTmdbCursor(skip, resume);
  let listEnded = false;

  const loadListPage = (page: number) => {
    const url = isTrendingCatalog
      ? tmdbTrendingUrl(stremioType, language, page)
      : new URL(`https://api.themoviedb.org/3${path}`);
    url.searchParams.set("language", language);
    url.searchParams.set("page", String(page));
    return tmdbApiGetResult(url, credential, isTrendingCatalog ? { ttlSec: TMDB_TRENDING_TTL_SEC } : {});
  };

  if (params.ratingsKey && polisDiskCacheEnabled()) {
    const ratingsKey = params.ratingsKey;
    const learn = async () => {
      const pages = Array.from({ length: BATCH_LIST_PAGES }, (_, index) => cursor.tmdbPage + index);
      const results = await Promise.all(pages.filter((page) => page <= TMDB_MAX_LIST_PAGE).map(loadListPage));
      const tmdbIds = results.flatMap((result) =>
        ((result.value as TmdbPaged<TmdbTrendingRow> | null)?.results ?? []).flatMap((row) =>
          typeof row.id === "number" ? [row.id] : [],
        ),
      );
      return learnTmdbTitlesInBatch({ tmdbIds: [...new Set(tmdbIds)], stremioType, ratingsKey });
    };
    await waitBrieflyForBatch(learn, ratingsKey.apiKey);
  }

  while (metas.length < TMDB_CATALOG_PAGE_SIZE) {
    const pageResult = await loadListPage(cursor.tmdbPage);
    if (pageResult.outcome === "unavailable") markIncomplete();
    const raw = pageResult.value as TmdbPaged<TmdbTrendingRow> | null;
    const rows = raw?.results ?? [];
    if (!rows.length) {
      listEnded = true;
      break;
    }

    const slice = rows.slice(cursor.offsetInPage);
    const rowsWalkedBefore = cursor.rowsWalked;

    let failedRows = 0;
    let lastRowError: unknown = null;
    const resolved = await mapWithConcurrency(
      slice.map((row, index) => ({ row, index })),
      TMDB_EXTERNAL_ID_CONCURRENCY,
      ({ row, index }) =>
        tmdbRowToCatalogMeta({
          row,
          stremioType,
          credential,
          publicBase,
          posterQs,
          trendRank: isTrendingCatalog ? rowsWalkedBefore + index + 1 : null,
          configId: params.configId,
          onIncomplete: markIncomplete,
          turn,
        }).catch((error: unknown) => {
          failedRows += 1;
          lastRowError = error;
          return null;
        }),
    );
    if (failedRows > 0) {
      markIncomplete();
      console.warn(
        `[polis] ${failedRows} of ${slice.length} tmdb catalog rows failed for ${def.id}: ${errorMessageWithout(lastRowError, credentialSecret)}`,
      );
    }

    let consumed = 0;
    for (const meta of resolved) {
      consumed += 1;
      if (!meta || cursor.seen.has(meta.id)) continue;
      cursor.seen.add(meta.id);
      if (cursor.titlesToSkip > 0) {
        cursor.titlesToSkip -= 1;
        continue;
      }
      metas.push(meta);
      if (metas.length >= TMDB_CATALOG_PAGE_SIZE) break;
    }
    cursor.rowsWalked += consumed;

    if (cursor.offsetInPage + consumed < rows.length) {
      cursor.offsetInPage += consumed;
      continue;
    }

    const totalPages = raw?.total_pages ?? cursor.tmdbPage;
    if (cursor.tmdbPage >= totalPages || rows.length < TMDB_DISCOVER_PAGE_SIZE) {
      listEnded = true;
      break;
    }
    cursor.tmdbPage += 1;
    cursor.offsetInPage = 0;
  }

  if (!incomplete && metas.length > 0) {
    tmdbResumePoints.set(tmdbResumeKey(path, language, skip + metas.length), {
      listEnded,
      tmdbPage: cursor.tmdbPage,
      offsetInPage: cursor.offsetInPage,
      rowsWalked: cursor.rowsWalked,
      seen: [...cursor.seen].slice(-TMDB_RESUME_SEEN_LIMIT),
    });
  }

  return metas;
}

async function fetchMdblistCatalogMetas(params: {
  def: PolisCatalogDefinition;
  apiKey: string;
  publicBase: string;
  skip: number;
  posterQueryString?: string;
  configId?: string | null;
  ratingsKey?: MdblistBatchKey | null;
}): Promise<StremioCatalogMeta[]> {
  const { def, apiKey, publicBase, skip } = params;
  if (def.provider.kind !== "mdblist") return [];

  const mediaSegment = def.type === "movie" ? "movie" : "show";
  let url: URL;

  if (def.provider.list === "watchlist") {
    url = new URL(`https://api.mdblist.com/watchlist/items/${mediaSegment}`);
  } else if (def.provider.listId) {
    url = new URL(`https://api.mdblist.com/lists/${encodeURIComponent(def.provider.listId)}/items`);
  } else {
    return [];
  }

  const credentialFingerprint = upstreamCredentialFingerprint(apiKey);
  const resume = skip > 0 ? mdblistResumePoints.get(mdblistResumeKey(url.pathname, credentialFingerprint, skip)) : null;
  if (resume?.listEnded) return [];
  const resumePath = url.pathname;

  url.searchParams.set("apikey", apiKey);
  if (resume) url.searchParams.set("cursor", resume.cursor);
  else url.searchParams.set("offset", String(skip));
  url.searchParams.set("limit", String(STREMIO_CATALOG_PAGE_SIZE));

  let payload: unknown;
  try {
    const result = await upstreamGuard.request(
      {
        provider: "mdblist",
        credentialFingerprint,
        authFailureCooldown: false,
      },
      () =>
        fetchUpstream(url, {
          headers: { Accept: "application/json" },
          revalidateSeconds: upstreamNextRevalidateSeconds(MDBLIST_CATALOG_REVALIDATE_SEC * 1000),
        }),
      async (response) => {
        if (!response.ok) {
          await response.body?.cancel();
          return { ok: false as const, status: response.status };
        }
        return { ok: true as const, payload: (await response.json()) as unknown };
      },
    );
    if (!result.ok) {
      console.warn(`[polis] mdblist catalog ${def.id} skipped: ${result.reason}`);
      return [];
    }
    if (!result.value.ok) {
      console.warn(`[polis] mdblist catalog ${def.id} returned HTTP ${result.value.status}`);
      return [];
    }
    payload = result.value.payload;
  } catch (error) {
    console.warn(`[polis] mdblist catalog ${def.id} failed: ${errorMessageWithout(error, apiKey)}`);
    return [];
  }
  const rows = mdblistRowsForCatalogType(payload, def.type);

  const posterQs = params.posterQueryString?.trim() || defaultPosterQueryString();
  const metas: StremioCatalogMeta[] = [];

  for (const entry of rows) {
    if (metas.length >= STREMIO_CATALOG_PAGE_SIZE) break;
    if (!entry || typeof entry !== "object") continue;
    const row = entry as MdblistListRow;
    const imdbId = imdbFromMdblistRow(row);
    if (!imdbId) continue;

    metas.push({
      id: imdbId,
      type: def.type,
      name: titleFromMdblistRow(row),
      releaseInfo: yearFromMdblistRow(row),
      poster: posterArtUrl({ publicBase, imdbId, query: posterQs, configId: params.configId }),
      landscapePoster: landscapePosterArtUrl({ publicBase, imdbId, query: posterQs, configId: params.configId }),
    });
  }

  const nextPage = mdblistNextPage(payload);
  if (nextPage && (metas.length > 0 || nextPage.listEnded)) {
    mdblistResumePoints.set(mdblistResumeKey(resumePath, credentialFingerprint, skip + metas.length), nextPage);
  }

  if (params.ratingsKey && polisDiskCacheEnabled()) {
    const ratingsKey = params.ratingsKey;
    await waitBrieflyForBatch(() => loadRatingsInBatch(metas, def.type, ratingsKey), ratingsKey.apiKey);
  }

  return metas;
}

export async function fetchPolisCatalogMetas(params: {
  type: "movie" | "series";
  catalogId: string;
  credential: TmdbCredential | null;
  mdblistApiKey: string | null;
  language: string;
  publicBase: string;
  extra: URLSearchParams;
  posterQueryString?: string;
  catalogDefinitions?: PolisCatalogDefinition[];
  configId?: string | null;
  onIncomplete?: () => void;
  ratingsKey?: MdblistBatchKey | null;
}): Promise<StremioCatalogMeta[]> {
  const def = findPolisCatalogDefinition(
    params.type,
    params.catalogId,
    params.catalogDefinitions,
  );
  if (!def) return [];

  const posterShape = posterShapeFromQuery(params.posterQueryString?.trim() || defaultPosterQueryString());
  const metas = await fetchCatalogMetasForDefinition(def, params);
  return metas.map((meta) => ({ ...meta, posterShape }));
}

async function fetchCatalogMetasForDefinition(
  def: PolisCatalogDefinition,
  params: Parameters<typeof fetchPolisCatalogMetas>[0],
): Promise<StremioCatalogMeta[]> {
  const skip = parseCatalogSkip(params.extra);

  if (def.provider.kind === "tmdb") {
    if (!params.credential) return [];
    return fetchTmdbCatalogMetas({
      def,
      credential: params.credential,
      language: params.language,
      publicBase: params.publicBase,
      skip,
      posterQueryString: params.posterQueryString,
      configId: params.configId,
      onIncomplete: params.onIncomplete,
      ratingsKey: params.ratingsKey,
    });
  }

  if (!params.mdblistApiKey) return [];
  return fetchMdblistCatalogMetas({
    def,
    apiKey: params.mdblistApiKey,
    publicBase: params.publicBase,
    skip,
    posterQueryString: params.posterQueryString,
    configId: params.configId,
    ratingsKey: params.ratingsKey,
  });
}
