import type { ApiKeyProvider } from "@/lib/api-key-validate";
import { serializeCustomBadges, type CustomBadge } from "@/lib/custom-badges";
import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";

export type SetupKeyInputs = Record<ApiKeyProvider, string>;

export type SetupKeyChanges = Record<ApiKeyProvider, boolean>;

export const NO_KEY_INPUTS: SetupKeyInputs = { tmdb: "", mdblist: "", fanart: "", tvdb: "" };

export const NO_KEY_CHANGES: SetupKeyChanges = { tmdb: false, mdblist: false, fanart: false, tvdb: false };

export type ProfileKeyFlags = {
  hasTmdbIntegrator?: boolean;
  hasMdblistIntegrator?: boolean;
  hasFanartIntegrator?: boolean;
  hasTvdbIntegrator?: boolean;
};

export function savedProfileKeys(flags: ProfileKeyFlags): SetupKeyChanges {
  return {
    tmdb: Boolean(flags.hasTmdbIntegrator),
    mdblist: Boolean(flags.hasMdblistIntegrator),
    fanart: Boolean(flags.hasFanartIntegrator),
    tvdb: Boolean(flags.hasTvdbIntegrator),
  };
}

export function parseUnsentKeys(stored: string | null): Set<ApiKeyProvider> {
  const ids = new Set((stored ?? "").split(","));
  return new Set(PROVIDERS.filter((provider) => ids.has(provider)));
}

const PATCH_FIELDS = {
  tmdb: "tmdbSecret",
  mdblist: "mdblistApiKey",
  fanart: "fanartApiKey",
  tvdb: "tvdbApiKey",
} as const satisfies Record<ApiKeyProvider, string>;

const PROVIDERS = Object.keys(PATCH_FIELDS) as ApiKeyProvider[];

export function mapKeys<T>(value: (provider: ApiKeyProvider) => T): Record<ApiKeyProvider, T> {
  return { tmdb: value("tmdb"), mdblist: value("mdblist"), fanart: value("fanart"), tvdb: value("tvdb") };
}

function keyInputChanged(current: string, sent: string): boolean {
  const trimmed = current.trim();
  return trimmed !== "" && trimmed !== sent.trim();
}

export function setupKeyChanges(
  current: SetupKeyInputs,
  sent: SetupKeyInputs,
  profileRemovals: SetupKeyChanges = NO_KEY_CHANGES,
): SetupKeyChanges {
  return mapKeys(
    (provider) =>
      keyInputChanged(current[provider], sent[provider]) ||
      (profileRemovals[provider] && current[provider].trim() === ""),
  );
}

export type SetupIntegratorPatch = Partial<Record<(typeof PATCH_FIELDS)[ApiKeyProvider], string | null>>;

export function setupIntegratorPatch(
  current: SetupKeyInputs,
  profileRemovals: SetupKeyChanges,
  sent: SetupKeyInputs = NO_KEY_INPUTS,
): SetupIntegratorPatch {
  const patch: SetupIntegratorPatch = {};
  for (const provider of PROVIDERS) {
    const key = current[provider].trim();
    if (keyInputChanged(key, sent[provider])) patch[PATCH_FIELDS[provider]] = key;
    else if (!key && profileRemovals[provider]) patch[PATCH_FIELDS[provider]] = null;
  }
  return patch;
}

export function setupSnapshot(
  posterQuery: string,
  catalogs: readonly PolisCatalogDefinition[],
  keyChanges: SetupKeyChanges = NO_KEY_CHANGES,
  customBadges: readonly CustomBadge[] = [],
): string {
  return JSON.stringify([
    posterQuery,
    catalogs.map((c) => [
      c.type,
      c.id,
      c.name,
      c.provider.kind,
      c.provider.list,
      c.provider.kind === "mdblist" ? (c.provider.listId ?? null) : null,
      c.home !== false,
    ]),
    PROVIDERS.map((provider) => keyChanges[provider]),
    serializeCustomBadges([...customBadges]),
  ]);
}

export function hasUnsavedSetupChanges(saved: string | null, current: string): boolean {
  return saved !== null && saved !== current;
}
