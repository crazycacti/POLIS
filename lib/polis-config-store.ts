import { getPolisDb } from "@/lib/db";
import { hashConfigPassword } from "@/lib/polis-config-auth";
import { purgePolisConfigDiskCache } from "@/lib/polis-disk-cache";
import { generatePolisConfigId, isValidPolisConfigId } from "@/lib/polis-config-id";
import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";
import {
  parsePolisCatalogDefinitionsFromJson,
  serializePolisCatalogDefinitions,
} from "@/lib/polis-catalogs-json";
import {
  parsePosterOverlayQuery,
  serializePosterQuery,
  type PosterOverlayQuery,
} from "@/lib/poster-query";
import { normalizeConfigLabel } from "@/lib/polis-config-label";
import { purgePosterMemoryCacheForConfig } from "@/lib/poster-render-cache";
import { parseStoredCustomBadges, serializeCustomBadges, type CustomBadge } from "@/lib/custom-badges";
import { hasStoredSecretKey, isSealedSecret, openSecret, sealSecret } from "@/lib/stored-secret";
import type { PolisManifestKind } from "@/lib/stremio-manifest";

export type StoredPolisConfig = {
  id: string;
  label: string | null;
  posterQuery: string;
  manifestKind: PolisManifestKind;
  catalogs: PolisCatalogDefinition[];
  tmdbIntegratorSecret: string | null;
  mdblistIntegratorKey: string | null;
  fanartIntegratorKey: string | null;
  tvdbIntegratorKey: string | null;
  hasPassword: boolean;
  customBadges: CustomBadge[];
  createdAt: number;
  updatedAt: number;
};

export type PolisConfigIntegratorPatch = {
  tmdbSecret?: string | null;
  mdblistApiKey?: string | null;
  fanartApiKey?: string | null;
  tvdbApiKey?: string | null;
};

const KEY_COLUMNS = {
  tmdbSecret: "tmdb_integrator_secret",
  mdblistApiKey: "mdblist_integrator_key",
  fanartApiKey: "fanart_integrator_key",
  tvdbApiKey: "tvdb_integrator_key",
} as const satisfies Record<keyof PolisConfigIntegratorPatch, string>;

const KEY_FIELDS = Object.keys(KEY_COLUMNS) as (keyof typeof KEY_COLUMNS)[];
const KEY_COLUMN_LIST = KEY_FIELDS.map((field) => KEY_COLUMNS[field]).join(", ");
const KEY_COLUMN_ASSIGNMENTS = KEY_FIELDS.map((field) => `${KEY_COLUMNS[field]} = ?`).join(", ");

type KeyColumns = Record<(typeof KEY_COLUMNS)[keyof typeof KEY_COLUMNS], string | null>;

type Row = KeyColumns & {
  id: string;
  label: string | null;
  poster_query: string;
  manifest_kind: string;
  catalogs_json: string;
  password_hash: string | null;
  custom_badges_json: string | null;
  created_at: number;
  updated_at: number;
};

function sealedKeyValues(patch: PolisConfigIntegratorPatch = {}, stored?: KeyColumns | null): (string | null)[] {
  return KEY_FIELDS.map((field) => {
    const value = patch[field];
    return value === undefined ? (stored?.[KEY_COLUMNS[field]] ?? null) : sealSecret(value?.trim() || null);
  });
}

function manifestKindFromCatalogs(catalogs: PolisCatalogDefinition[]): PolisManifestKind {
  return catalogs.length > 0 ? "full" : "meta";
}

function rowToConfig(row: Row): StoredPolisConfig {
  const catalogs = parsePolisCatalogDefinitionsFromJson(row.catalogs_json);
  const storedKind = row.manifest_kind === "full" ? "full" : "meta";
  const manifestKind = catalogs.length > 0 ? "full" : storedKind;
  return {
    id: row.id,
    label: normalizeConfigLabel(row.label),
    posterQuery: row.poster_query,
    manifestKind,
    catalogs,
    tmdbIntegratorSecret: openSecret(row.tmdb_integrator_secret?.trim() || null),
    mdblistIntegratorKey: openSecret(row.mdblist_integrator_key?.trim() || null),
    fanartIntegratorKey: openSecret(row.fanart_integrator_key?.trim() || null),
    tvdbIntegratorKey: openSecret(row.tvdb_integrator_key?.trim() || null),
    hasPassword: Boolean(row.password_hash?.trim()),
    customBadges: parseStoredCustomBadges(row.custom_badges_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getConfigPasswordHash(configId: string): string | null {
  if (!isValidPolisConfigId(configId)) return null;
  const row = getPolisDb()
    .query<{ password_hash: string | null }, [string]>(
      "SELECT password_hash FROM user_configs WHERE id = ?",
    )
    .get(configId);
  return row?.password_hash?.trim() || null;
}

export function getPolisConfig(configId: string): StoredPolisConfig | null {
  if (!isValidPolisConfigId(configId)) return null;
  const db = getPolisDb();
  const row = db
    .query<Row, [string]>("SELECT * FROM user_configs WHERE id = ?")
    .get(configId);
  if (!row) return null;
  sealPlaintextKeys(row);
  return rowToConfig(row);
}

function sealPlaintextKeys(row: Row): void {
  const stored = KEY_FIELDS.map((field) => row[KEY_COLUMNS[field]]?.trim() || null);
  if (!stored.some((value) => value != null && !isSealedSecret(value)) || !hasStoredSecretKey()) return;
  getPolisDb()
    .query(`UPDATE user_configs SET ${KEY_COLUMN_ASSIGNMENTS} WHERE id = ?`)
    .run(...stored.map(sealSecret), row.id);
}

export function createPolisConfig(params: {
  overlay: PosterOverlayQuery;
  manifestKind?: PolisManifestKind;
  catalogs?: PolisCatalogDefinition[];
  integrator?: PolisConfigIntegratorPatch;
  label?: string | null;
  passwordHash: string;
  customBadges?: CustomBadge[];
}): StoredPolisConfig {
  const id = generatePolisConfigId();
  const now = Date.now();
  const posterQuery = serializePosterQuery(params.overlay);
  const catalogs = params.catalogs ?? [];
  const manifestKind = manifestKindFromCatalogs(catalogs);
  const catalogsJson = serializePolisCatalogDefinitions(catalogs);
  const label = normalizeConfigLabel(params.label);
  getPolisDb()
    .query(
      `INSERT INTO user_configs (
         id, label, poster_query, manifest_kind, catalogs_json,
         ${KEY_COLUMN_LIST}, password_hash,
         custom_badges_json, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ${KEY_FIELDS.map(() => "?").join(", ")}, ?, ?, ?, ?)`,
    )
    .run(
      id,
      label,
      posterQuery,
      manifestKind,
      catalogsJson,
      ...sealedKeyValues(params.integrator),
      params.passwordHash,
      serializeCustomBadges(params.customBadges ?? []),
      now,
      now,
    );
  return getPolisConfig(id)!;
}

export async function setPolisConfigPassword(
  configId: string,
  password: string,
): Promise<StoredPolisConfig | null> {
  const existing = getPolisConfig(configId);
  if (!existing) return null;
  const passwordHash = await hashConfigPassword(password);
  const now = Date.now();
  getPolisDb()
    .query(`UPDATE user_configs SET password_hash = ?, updated_at = ? WHERE id = ?`)
    .run(passwordHash, now, configId);
  return getPolisConfig(configId);
}

export function updatePolisConfig(
  configId: string,
  params: {
    overlay: PosterOverlayQuery;
    manifestKind?: PolisManifestKind;
    catalogs?: PolisCatalogDefinition[];
    integrator?: PolisConfigIntegratorPatch;
    label?: string | null;
    passwordHash?: string | null;
    customBadges?: CustomBadge[];
  },
): StoredPolisConfig | null {
  const existing = getPolisConfig(configId);
  if (!existing) return null;
  const now = Date.now();
  const posterQuery = serializePosterQuery(params.overlay);
  const catalogs = params.catalogs !== undefined ? params.catalogs : existing.catalogs;
  const manifestKind = manifestKindFromCatalogs(catalogs);
  const catalogsJson = serializePolisCatalogDefinitions(catalogs);
  const storedKeys = getPolisDb()
    .query<KeyColumns, [string]>(`SELECT ${KEY_COLUMN_LIST} FROM user_configs WHERE id = ?`)
    .get(configId);
  const keyValues = sealedKeyValues(params.integrator, storedKeys);
  const keysChanged = KEY_FIELDS.some((field) => {
    const next = params.integrator?.[field];
    const stored = storedKeys?.[KEY_COLUMNS[field]]?.trim() || null;
    return next !== undefined && (next?.trim() || null) !== openSecret(stored);
  });
  const label =
    params.label !== undefined
      ? normalizeConfigLabel(params.label) ?? existing.label
      : existing.label;
  const passwordHash =
    params.passwordHash !== undefined ? params.passwordHash : undefined;
  const customBadgesJson = serializeCustomBadges(params.customBadges ?? existing.customBadges);

  if (passwordHash !== undefined) {
    getPolisDb()
      .query(
        `UPDATE user_configs
         SET label = ?, poster_query = ?, manifest_kind = ?, catalogs_json = ?,
             ${KEY_COLUMN_ASSIGNMENTS},
             password_hash = ?, custom_badges_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        label,
        posterQuery,
        manifestKind,
        catalogsJson,
        ...keyValues,
        passwordHash,
        customBadgesJson,
        now,
        configId,
      );
  } else {
    getPolisDb()
      .query(
        `UPDATE user_configs
         SET label = ?, poster_query = ?, manifest_kind = ?, catalogs_json = ?,
             ${KEY_COLUMN_ASSIGNMENTS},
             custom_badges_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        label,
        posterQuery,
        manifestKind,
        catalogsJson,
        ...keyValues,
        customBadgesJson,
        now,
        configId,
      );
  }
  if (keysChanged) {
    void purgePolisConfigDiskCache(configId).catch(() => {});
    purgePosterMemoryCacheForConfig(configId);
  }
  return getPolisConfig(configId);
}

export function deletePolisConfig(configId: string): boolean {
  if (!isValidPolisConfigId(configId)) return false;
  const result = getPolisDb().query(`DELETE FROM user_configs WHERE id = ?`).run(configId);
  if (result.changes === 0) return false;
  void purgePolisConfigDiskCache(configId).catch(() => {});
  purgePosterMemoryCacheForConfig(configId);
  return true;
}

export function rotatePolisConfigId(configId: string): StoredPolisConfig | null {
  if (!getPolisConfig(configId)) return null;
  const nextId = generatePolisConfigId();
  getPolisDb()
    .query(`UPDATE user_configs SET id = ?, updated_at = ? WHERE id = ?`)
    .run(nextId, Date.now(), configId);
  void purgePolisConfigDiskCache(configId).catch(() => {});
  purgePosterMemoryCacheForConfig(configId);
  return getPolisConfig(nextId);
}

export function overlayFromStoredConfig(config: StoredPolisConfig): PosterOverlayQuery {
  return parsePosterOverlayQuery(new URLSearchParams(config.posterQuery));
}
