import { hasMdblistCredential } from "@/lib/overlay-requirements";
import { inferTmdbCredentialParams } from "@/lib/tmdb-credential-infer";

export function hasTmdbCredential(serverKey: boolean, secretInput: string): boolean {
  if (serverKey) return true;
  return Boolean(inferTmdbCredentialParams(secretInput).params);
}

export function hasRequiredSetupKeys(params: {
  hasServerTmdb: boolean;
  hasProfileTmdb: boolean;
  tmdbInput: string;
  hasServerMdblist: boolean;
  hasProfileMdblist: boolean;
  mdblistInput: string;
  needsMdblist: boolean;
}): boolean {
  return (
    hasTmdbCredential(params.hasServerTmdb || params.hasProfileTmdb, params.tmdbInput) &&
    (!params.needsMdblist ||
      hasMdblistCredential(params.hasServerMdblist || params.hasProfileMdblist, params.mdblistInput))
  );
}
