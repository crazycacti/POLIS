"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";

import { CREATE_PROFILE_FORM_ID, SetupInstallPanel, type InstallTarget } from "@/components/setup/setup-install-panel";
import { useOverlayUndo } from "@/components/setup/use-overlay-undo";
import { SetupApiKeysPanel } from "@/components/setup/setup-api-keys-panel";
import { SetupOverlayPanel } from "@/components/setup/setup-overlay-panel";
import { SetupCustomBadgesPanel } from "@/components/setup/setup-custom-badges-panel";
import { SetupLooks } from "@/components/setup/setup-looks";
import { posterPartHeaderId, type PosterPart } from "@/components/setup/setup-poster-parts";
import { SetupPreviewSidebar, type PreviewImageSrcs } from "@/components/setup/setup-preview-sidebar";
import { useDebouncedValue } from "@/components/setup/use-preloaded-poster-src";
import { SetupCatalogsPanel } from "@/components/setup/setup-catalogs-panel";
import { SetupTabs, type SetupTab, type SetupTabStatus } from "@/components/setup/setup-tabs";
import { SetupSaveBar, type SetupBarAction, type SetupSaveStatus } from "@/components/setup/setup-save-bar";
import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";
import { SetupPasswordDialog } from "@/components/setup/setup-password-dialog";
import { stremioUserInstallUrl } from "@/lib/polis-install-urls";
import { aiometadataArtPatterns } from "@/lib/polis-urls";
import { LOOK_CODE_PARAM, lookCodeFromSearch } from "@/lib/poster-look-code";
import { STARTER_LOOKS, matchesStarterLook } from "@/lib/poster-looks";
import { defaultCatalogsForCredentials } from "@/lib/catalog-defaults";
import { parsePolisCatalogDefinitionsFromJson } from "@/lib/polis-catalogs-json";
import {
  overlayStyleMatchesDefaults,
  parsePosterOverlayQuery,
  resetOverlayStyleToDefaults,
  serializePosterQuery,
  showcasePosterOverlay,
  type PosterArtworkFallback,
  type PosterArtworkMovieSource,
  type PosterArtworkSource,
  type PosterOverlayQuery,
} from "@/lib/poster-query";
import {
  pickDefaultArtworkMovieSource,
  pickDefaultArtworkSource,
  type ArtworkKeyAvailability,
} from "@/lib/artwork-defaults";
import {
  artworkOptionLabel,
  isArtworkKeySatisfied,
  mapLegacyArtworkMovieSource,
  mapLegacyArtworkSource,
  shouldAutoResetArtworkMovieSource,
  shouldAutoResetArtworkSource,
  type ArtworkSourceKey,
  POSTER_ARTWORK_FALLBACK_UI_OPTIONS,
  POSTER_ARTWORK_MOVIE_UI_OPTIONS,
  POSTER_ARTWORK_UI_OPTIONS,
} from "@/lib/artwork-source-ui";
import { catalogsUseMdblist, hasMdblistCredential, overlayUsesMdblist } from "@/lib/overlay-requirements";
import { hasRequiredSetupKeys, hasTmdbCredential } from "@/lib/setup-required-keys";
import { POLIS_RENDERER_REVISION } from "@/lib/polis-renderer";
import { inferTmdbCredentialParams } from "@/lib/tmdb-credential-infer";
import {
  hasUnsavedSetupChanges,
  NO_KEY_CHANGES,
  parseUnsentKeys,
  savedProfileKeys,
  type ProfileKeyFlags,
  mapKeys,
  NO_KEY_INPUTS,
  setupIntegratorPatch,
  setupKeyChanges,
  setupSnapshot,
  type SetupKeyChanges,
  type SetupKeyInputs,
} from "@/lib/setup-dirty-state";
import { tvdbKeyForProfile } from "@/lib/tvdb-credentials";
import { isImdbId } from "@/lib/stremio-imdb-id";
import type { ApiKeyProvider } from "@/lib/api-key-validate";
import { parsePreviewTitles, type PreviewTitle } from "@/lib/preview-title-list";
import {
  previewKeySetHash,
  previewKeysCookieHeader,
  previewProvidersTag,
  type PreviewCallerKeys,
} from "@/lib/preview-keys";
import { previewPosterPath } from "@/lib/preview-poster-urls";
import {
  CUSTOM_BADGES_PARAM,
  encodeCustomBadgesParam,
  parseCustomBadges,
  type CustomBadge,
} from "@/lib/custom-badges";
import { PREVIEW_SMALL_THUMB_WIDTH, previewThumbSrcSet } from "@/lib/preview-sizes";

const SIDE_BY_SIDE_LAYOUT_QUERY = "(min-width: 64rem)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function revealPosterPart(part: PosterPart) {
  const header = document.getElementById(posterPartHeaderId(part));
  if (!header) return;
  const stacked = !window.matchMedia(SIDE_BY_SIDE_LAYOUT_QUERY).matches;
  if (stacked) {
    const smooth = !window.matchMedia(REDUCED_MOTION_QUERY).matches;
    header.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  }
  header.focus({ preventScroll: stacked });
}

const LS_SECRET = "polis_user_tmdb_secret";
const LS_MDBLIST = "polis_user_mdblist_key";
const LS_FANART = "polis_user_fanart_key";
const LS_TVDB = "polis_user_tvdb_key";
const LS_CONFIG_ID = "polis_config_id";
const BROWSER_KEY_STORAGE: Record<ApiKeyProvider, string> = {
  tmdb: LS_SECRET,
  mdblist: LS_MDBLIST,
  fanart: LS_FANART,
  tvdb: LS_TVDB,
};
const NEW_PROFILE_USERNAME = "POLIS profile";
const LS_UNSENT_KEYS = "polis_unsent_keys";
const LS_CATALOGS = "polis_user_catalogs";
const LS_CATALOGS_CUSTOMIZED = "polis_catalogs_customized";

const PREVIEW_TITLES_DEBOUNCE_MS = 600;

const CONFIG_FETCH_INIT = { credentials: "include" as const };

const ARTWORK_KEY_NOTICE: Partial<Record<NonNullable<ArtworkSourceKey>, string>> = {
  fanart: "Fanart.tv art needs a Fanart key. Add it under Install or choose another source.",
  tvdb: "TheTVDB art needs a TVDB key. Add it under Install or choose another source.",
};

function profileKeyInputs(raw: SetupKeyInputs): SetupKeyInputs {
  return { ...mapKeys((id) => raw[id].trim()), tvdb: tvdbKeyForProfile(raw.tvdb) ?? "" };
}

function readUnsentKeys(): Set<ApiKeyProvider> {
  return parseUnsentKeys(localStorage.getItem(LS_UNSENT_KEYS));
}

function writeUnsentKeys(ids: ReadonlySet<ApiKeyProvider>): void {
  if (ids.size > 0) localStorage.setItem(LS_UNSENT_KEYS, [...ids].join(","));
  else localStorage.removeItem(LS_UNSENT_KEYS);
}

type BaselineSource = { query: string; catalogs: PolisCatalogDefinition[] | null; customBadges: CustomBadge[] };

function artworkResetKey(
  options: readonly { value: string; key: ArtworkSourceKey }[],
  value: string,
): ArtworkSourceKey {
  return options.find((o) => o.value === value)?.key ?? null;
}

function clearStoredConfigId(expected?: string): void {
  try {
    if (expected === undefined || localStorage.getItem(LS_CONFIG_ID) === expected) {
      localStorage.removeItem(LS_CONFIG_ID);
    }
  } catch {}
}

export function SetupWorkspace(props: {
  initialOrigin: string;
  hasServerTmdb: boolean;
  hasServerMdblist: boolean;
  hasServerFanart: boolean;
  hasServerTvdb: boolean;
  initialOverlay: PosterOverlayQuery;
  fixedConfigId?: string;
}) {
  const [tab, setTab] = useState<SetupTab>("style");
  const [installTarget, setInstallTarget] = useState<InstallTarget>("addon");
  const [justCreated, setJustCreated] = useState(false);
  const [optionalKeysOpen, setOptionalKeysOpen] = useState(false);
  const [tintSrc, setTintSrc] = useState<string | null>(null);
  const [pointedPart, setPointedPart] = useState<PosterPart | null>(null);
  const markCreatedSeen = useCallback(() => setJustCreated(false), []);
  const [openPosterPart, setOpenPosterPart] = useState<PosterPart | null>(null);
  const [overlay, setOverlay] = useState(props.initialOverlay);
  const [imdbPreview, setImdbPreview] = useState("tt12042730");
  const [overlaySettled, setOverlaySettled] = useState(false);
  const [lookCodeParam, setLookCodeParam] = useState<string | null>(null);
  const [secretInput, setSecretInput] = useState("");
  const [mdblistInput, setMdblistInput] = useState("");
  const [fanartInput, setFanartInput] = useState("");
  const [tvdbInput, setTvdbInput] = useState("");
  const [configId, setConfigId] = useState<string | null>(props.fixedConfigId?.trim() || null);
  const [configHasPassword, setConfigHasPassword] = useState(false);
  const [profileKeys, setProfileKeys] = useState<SetupKeyChanges>(NO_KEY_CHANGES);
  const [configExists, setConfigExists] = useState(false);
  const [installUrl, setInstallUrl] = useState<string | null>(null);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [passwordDialogError, setPasswordDialogError] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configLoadFailed, setConfigLoadFailed] = useState(false);
  const createdHereConfigId = useRef<string | null>(null);
  const [configLoadAttempt, setConfigLoadAttempt] = useState(0);
  const [configSaving, setConfigSaving] = useState(false);
  const [selectedCatalogs, setSelectedCatalogs] = useState<PolisCatalogDefinition[]>([]);
  const [customBadges, setCustomBadges] = useState<CustomBadge[]>([]);
  const [catalogsCustomized, setCatalogsCustomized] = useState(false);
  const [catalogsHydrated, setCatalogsHydrated] = useState(false);
  const [baselineSource, setBaselineSource] = useState<BaselineSource | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [sentKeyInputs, setSentKeyInputs] = useState<SetupKeyInputs>(NO_KEY_INPUTS);
  const [profileKeyRemovals, setProfileKeyRemovals] = useState<SetupKeyChanges>(NO_KEY_CHANGES);
  const [artworkResetFrom, setArtworkResetFrom] = useState<ArtworkSourceKey>(null);
  const origin = props.initialOrigin.trim();
  const initialQueryString = useMemo(
    () => serializePosterQuery(props.initialOverlay),
    [props.initialOverlay],
  );

  const debouncedOverlay = useDebouncedValue(overlay, 400);
  const { markEdited, reset: resetUndo, undo, canUndo } = useOverlayUndo(overlay, debouncedOverlay, setOverlay, tab === "style");

  const changeOverlay = useCallback(
    (next: SetStateAction<PosterOverlayQuery>) => {
      markEdited();
      setOverlay(next);
    },
    [markEdited],
  );

  const changeArtwork = useCallback(
    (next: SetStateAction<PosterOverlayQuery>) => {
      setArtworkResetFrom(null);
      changeOverlay(next);
    },
    [changeOverlay],
  );

  function markCatalogsCustomized() {
    setCatalogsCustomized(true);
    try {
      localStorage.setItem(LS_CATALOGS_CUSTOMIZED, "1");
    } catch {}
  }

  function setCatalogSelection(next: PolisCatalogDefinition[], customized = true) {
    if (customized) markCatalogsCustomized();
    setSelectedCatalogs(next);
  }

  useEffect(() => {
    try {
      const s = localStorage.getItem(LS_SECRET) ?? "";
      const m = localStorage.getItem(LS_MDBLIST) ?? "";
      const f = localStorage.getItem(LS_FANART) ?? "";
      const t = localStorage.getItem(LS_TVDB) ?? "";
      const cid = props.fixedConfigId?.trim() || localStorage.getItem(LS_CONFIG_ID);
      setSecretInput(s);
      setMdblistInput(m);
      setFanartInput(f);
      setTvdbInput(t);
      const inputs = profileKeyInputs({ tmdb: s, mdblist: m, fanart: f, tvdb: t });
      const unsent = readUnsentKeys();
      setSentKeyInputs(mapKeys((id) => (unsent.has(id) ? "" : inputs[id])));
      if (cid?.trim()) setConfigId(cid.trim());
      if (localStorage.getItem(LS_CATALOGS_CUSTOMIZED) === "1") {
        setCatalogsCustomized(true);
      }
      const storedCatalogs = localStorage.getItem(LS_CATALOGS);
      if (storedCatalogs) {
        setSelectedCatalogs(parsePolisCatalogDefinitionsFromJson(storedCatalogs));
      }
    } catch {} finally {
      setCatalogsHydrated(true);
    }
  }, [props.fixedConfigId]);

  useEffect(() => {
    if (!catalogsHydrated) return;
    const cid = configId?.trim();
    setConfigLoadFailed(false);
    if (!cid) {
      setConfigExists(false);
      setProfileKeys(NO_KEY_CHANGES);
      setBaselineSource({ query: initialQueryString, catalogs: null, customBadges: [] });
      setOverlaySettled(true);
      return;
    }
    if (createdHereConfigId.current === cid) {
      createdHereConfigId.current = null;
      setOverlaySettled(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/config/${encodeURIComponent(cid)}`, CONFIG_FETCH_INIT);
        if (cancelled) return;
        if (res.status === 401) {
          window.location.assign(`/${encodeURIComponent(cid)}/configure`);
          return;
        }
        if (!res.ok && res.status !== 404) {
          setConfigLoadFailed(true);
          return;
        }
        if (!res.ok) {
          setConfigId(props.fixedConfigId?.trim() || null);
          if (!props.fixedConfigId?.trim()) clearStoredConfigId(cid);
          setConfigExists(false);
          setProfileKeys(NO_KEY_CHANGES);
          setBaselineSource({ query: initialQueryString, catalogs: null, customBadges: [] });
          return;
        }
        setConfigExists(true);
        const data = (await res.json()) as ProfileKeyFlags & {
          catalogs?: PolisCatalogDefinition[];
          posterQuery?: string;
          hasPassword?: boolean;
          customBadges?: unknown;
        };
        if (cancelled) return;
        setConfigHasPassword(Boolean(data.hasPassword));
        const saved = savedProfileKeys(data);
        setProfileKeys(saved);
        setSentKeyInputs((prev) => mapKeys((id) => (saved[id] ? prev[id] : "")));
        let baselineQuery = initialQueryString;
        if (typeof data.posterQuery === "string" && data.posterQuery.trim()) {
          const serverOverlay = parsePosterOverlayQuery(new URLSearchParams(data.posterQuery));
          baselineQuery = serializePosterQuery(serverOverlay);
          setOverlay(serverOverlay);
          resetUndo(serverOverlay);
        }
        const serverCatalogs =
          Array.isArray(data.catalogs) && data.catalogs.length > 0 ? data.catalogs : null;
        if (serverCatalogs) {
          setSelectedCatalogs(serverCatalogs);
          markCatalogsCustomized();
        }
        const serverBadges = parseCustomBadges(data.customBadges) ?? [];
        setCustomBadges(serverBadges);
        setBaselineSource({ query: baselineQuery, catalogs: serverCatalogs, customBadges: serverBadges });
        if (origin) {
          setInstallUrl(stremioUserInstallUrl(origin, cid));
        }
      } catch {
        if (!cancelled) setConfigLoadFailed(true);
      } finally {
        if (!cancelled) setOverlaySettled(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [catalogsHydrated, configId, configLoadAttempt, initialQueryString, origin, resetUndo]);

  useEffect(() => {
    setLookCodeParam(lookCodeFromSearch(window.location.search));
  }, []);

  const consumeLookLink = useCallback(() => {
    setLookCodeParam(null);
    const url = new URL(window.location.href);
    url.searchParams.delete(LOOK_CODE_PARAM);
    window.history.replaceState(window.history.state, "", url);
  }, []);

  useEffect(() => {
    if (!catalogsHydrated) return;
    try {
      localStorage.setItem(LS_CATALOGS, JSON.stringify(selectedCatalogs));
    } catch {}
  }, [catalogsHydrated, selectedCatalogs]);

  const queryString = useMemo(() => serializePosterQuery(overlay), [overlay]);
  const showcaseQueryString = useMemo(
    () => serializePosterQuery(showcasePosterOverlay()),
    [],
  );
  const savableBadges = useMemo(
    () => customBadges.filter((badge) => parseCustomBadges([badge]) != null),
    [customBadges],
  );
  const debouncedCustomBadges = useDebouncedValue(savableBadges, 400);
  const previewOverlayQuery = useMemo(() => {
    const query = serializePosterQuery(debouncedOverlay);
    const badges = encodeCustomBadgesParam(debouncedCustomBadges);
    return badges ? `${query}&${CUSTOM_BADGES_PARAM}=${badges}` : query;
  }, [debouncedCustomBadges, debouncedOverlay]);

  useEffect(() => {
    if (!configId) {
      setInstallUrl(null);
    }
  }, [queryString, selectedCatalogs, configId]);

  const needsPasswordOnSave = !configId || !configHasPassword;
  const secretCheck = useMemo(() => inferTmdbCredentialParams(secretInput), [secretInput]);
  const userAuthParams = secretCheck.params;
  const browserArtworkKeys = useMemo(
    () => ({
      mdblistApiKey: mdblistInput.trim() || null,
      fanartApiKey: fanartInput.trim() || null,
      tvdbApiKey: tvdbInput.trim() || null,
    }),
    [fanartInput, mdblistInput, tvdbInput],
  );
  const idOk = isImdbId(imdbPreview);
  const hasPreviewCredential = props.hasServerTmdb || Boolean(userAuthParams);
  const hasMdblist = hasMdblistCredential(
    props.hasServerMdblist,
    browserArtworkKeys.mdblistApiKey,
  );
  const hasProfileTmdb = configExists && profileKeys.tmdb && !profileKeyRemovals.tmdb;
  const hasProfileMdblist = configExists && profileKeys.mdblist && !profileKeyRemovals.mdblist;
  const hasProfileFanart = configExists && profileKeys.fanart && !profileKeyRemovals.fanart;
  const hasProfileTvdb = configExists && profileKeys.tvdb && !profileKeyRemovals.tvdb;
  // Watchlist and list catalogs never fall back to the server key (see resolvePolisIntegratorAuth).
  const hasCatalogMdblist = Boolean(browserArtworkKeys.mdblistApiKey) || hasProfileMdblist;
  const needsMdblist = overlayUsesMdblist(overlay) || catalogsUseMdblist(selectedCatalogs);
  const hasRequiredKeys = useMemo(
    () =>
      hasRequiredSetupKeys({
        hasServerTmdb: props.hasServerTmdb,
        hasProfileTmdb,
        tmdbInput: secretInput,
        hasServerMdblist: props.hasServerMdblist,
        hasProfileMdblist,
        mdblistInput: mdblistInput,
        needsMdblist,
      }),
    [
      hasProfileMdblist,
      hasProfileTmdb,
      mdblistInput,
      needsMdblist,
      props.hasServerMdblist,
      props.hasServerTmdb,
      secretInput,
    ],
  );
  const hasInstallTmdb = hasTmdbCredential(props.hasServerTmdb || hasProfileTmdb, secretInput);
  const hasInstallMdblist = hasMdblist || hasProfileMdblist;

  const missingKeyNames = useMemo(() => {
    const missing: string[] = [];
    if (!hasInstallTmdb) missing.push("TMDB");
    if (needsMdblist && !hasInstallMdblist) missing.push("MDBList");
    return missing;
  }, [hasInstallMdblist, hasInstallTmdb, needsMdblist]);

  const keysMissingReason = useMemo(() => {
    if (hasRequiredKeys) return null;
    if (missingKeyNames.length === 1) {
      return missingKeyNames[0] === "TMDB" ? "Add a TMDB key to save" : "Add an MDBList key to save";
    }
    return "Add TMDB and MDBList keys to save";
  }, [hasRequiredKeys, missingKeyNames]);

  const lookNeedsMissingMdblist =
    missingKeyNames.includes("MDBList") && overlayUsesMdblist(overlay);
  const activeTab: SetupTab | null = overlaySettled ? tab : null;

  function chooseTab(next: SetupTab) {
    setTab(next);
    window.scrollTo({ top: 0 });
  }

  const artworkKeys: ArtworkKeyAvailability = useMemo(
    () => ({
      hasTmdb: props.hasServerTmdb || Boolean(userAuthParams),
      hasFanart: props.hasServerFanart || hasProfileFanart || Boolean(fanartInput.trim()),
      hasTvdb: props.hasServerTvdb || hasProfileTvdb || Boolean(tvdbInput.trim()),
    }),
    [
      fanartInput,
      hasProfileFanart,
      hasProfileTvdb,
      props.hasServerFanart,
      props.hasServerTmdb,
      props.hasServerTvdb,
      tvdbInput,
      userAuthParams,
    ],
  );

  const defaultCatalogSelection = useMemo(
    () => defaultCatalogsForCredentials(true, hasCatalogMdblist),
    [hasCatalogMdblist],
  );

  useEffect(() => {
    if (!catalogsHydrated || catalogsCustomized) return;
    if (selectedCatalogs.length > 0) return;
    if (defaultCatalogSelection.length === 0) return;
    setSelectedCatalogs(defaultCatalogSelection);
  }, [
    catalogsHydrated,
    catalogsCustomized,
    selectedCatalogs.length,
    defaultCatalogSelection,
  ]);

  const isDefaultCatalogSelection = useMemo(() => {
    const rowKey = (def: PolisCatalogDefinition) => `${def.type}:${def.id}:${def.name}:${def.home !== false}`;
    return (
      selectedCatalogs.length === defaultCatalogSelection.length &&
      selectedCatalogs.every((def, index) => rowKey(def) === rowKey(defaultCatalogSelection[index]!))
    );
  }, [defaultCatalogSelection, selectedCatalogs]);

  function applyDefaultCatalogs() {
    setSelectedCatalogs(defaultCatalogSelection);
    markCatalogsCustomized();
  }

  useEffect(() => {
    const artwork = mapLegacyArtworkSource(overlay.artwork);
    const artworkMovie = mapLegacyArtworkMovieSource(overlay.artworkMovie);
    const fbOpt = POSTER_ARTWORK_FALLBACK_UI_OPTIONS.find((o) => o.value === overlay.artworkFallback);

    let resetKey: ArtworkSourceKey = null;

    let nextArtwork = artwork;
    if (shouldAutoResetArtworkSource(artwork, artworkKeys)) {
      resetKey = artworkResetKey(POSTER_ARTWORK_UI_OPTIONS, artwork);
      nextArtwork = pickDefaultArtworkSource(artworkKeys);
    }

    let nextMovie = artworkMovie;
    if (shouldAutoResetArtworkMovieSource(artworkMovie, artworkKeys)) {
      resetKey ??= artworkResetKey(POSTER_ARTWORK_MOVIE_UI_OPTIONS, artworkMovie);
      nextMovie = pickDefaultArtworkMovieSource(artworkKeys);
    }

    let nextFb = overlay.artworkFallback;
    if (!fbOpt || !isArtworkKeySatisfied(fbOpt.key, artworkKeys)) {
      resetKey ??= fbOpt?.key ?? null;
      nextFb = "metahub";
    }

    if (
      nextArtwork !== overlay.artwork ||
      nextMovie !== overlay.artworkMovie ||
      nextFb !== overlay.artworkFallback
    ) {
      if (resetKey) setArtworkResetFrom(resetKey);
      setOverlay((o) => ({
        ...o,
        artwork: nextArtwork,
        artworkMovie: nextMovie,
        artworkFallback: nextFb,
      }));
    }
  }, [artworkKeys, overlay.artwork, overlay.artworkMovie, overlay.artworkFallback]);

  const keyInputs = useMemo(
    () => profileKeyInputs({ tmdb: secretInput, mdblist: mdblistInput, fanart: fanartInput, tvdb: tvdbInput }),
    [fanartInput, mdblistInput, secretInput, tvdbInput],
  );
  const keyChanges = useMemo(
    () => setupKeyChanges(keyInputs, sentKeyInputs, profileKeyRemovals),
    [keyInputs, profileKeyRemovals, sentKeyInputs],
  );
  const tvdbStaysInBrowser = tvdbInput.trim() !== "" && keyInputs.tvdb === "";

  const browserTmdbKey = userAuthParams ? secretInput.trim() : null;
  const previewCallerKeys = useMemo<PreviewCallerKeys>(
    () => ({
      tmdb: browserTmdbKey,
      mdblist: browserArtworkKeys.mdblistApiKey,
      fanart: browserArtworkKeys.fanartApiKey,
      tvdb: browserArtworkKeys.tvdbApiKey,
    }),
    [browserArtworkKeys, browserTmdbKey],
  );
  const previewProviders = useMemo(
    () =>
      previewProvidersTag({
        tmdb: props.hasServerTmdb || browserTmdbKey != null,
        mdblist: props.hasServerMdblist || previewCallerKeys.mdblist != null,
        fanart: props.hasServerFanart || previewCallerKeys.fanart != null,
        tvdb: props.hasServerTvdb || previewCallerKeys.tvdb != null,
      }),
    [
      browserTmdbKey,
      previewCallerKeys,
      props.hasServerFanart,
      props.hasServerMdblist,
      props.hasServerTmdb,
      props.hasServerTvdb,
    ],
  );
  const [previewCookie, setPreviewCookie] = useState<{ keys: PreviewCallerKeys; tag: string } | null>(null);
  useEffect(() => {
    if (!catalogsHydrated) return;
    let cancelled = false;
    // Preview images read keys from this path-scoped cookie so keys stay out of image URLs; URLs change only after it is written.
    document.cookie = previewKeysCookieHeader(previewCallerKeys, window.location.protocol === "https:");
    void previewKeySetHash(previewCallerKeys).then((hash) => {
      if (!cancelled) setPreviewCookie({ keys: previewCallerKeys, tag: `${previewProviders}-${hash}` });
    });
    return () => {
      cancelled = true;
    };
  }, [catalogsHydrated, previewCallerKeys, previewProviders]);
  const previewCookieTag = previewCookie?.tag ?? null;

  const browserHoldsOwnKeys = tvdbStaysInBrowser || Object.values(keyChanges).some(Boolean);
  const profileCanRender = props.hasServerTmdb || profileKeys.tmdb;
  const profileHasMissingKey =
    (profileKeys.tmdb && !props.hasServerTmdb && !browserTmdbKey) ||
    (profileKeys.mdblist && !props.hasServerMdblist && !previewCallerKeys.mdblist) ||
    (profileCanRender &&
      !browserHoldsOwnKeys &&
      ((hasProfileFanart && !props.hasServerFanart && !previewCallerKeys.fanart) ||
        (hasProfileTvdb && !props.hasServerTvdb && !previewCallerKeys.tvdb)));
  const useConfigScopedPreview = Boolean(configId && configExists && profileHasMissingKey);

  const previewForImdb = useCallback(
    (imdbId: string): PreviewImageSrcs => {
      if (configId && useConfigScopedPreview) {
        const rev = `polis_r=${POLIS_RENDERER_REVISION}`;
        const qs = previewOverlayQuery ? `${previewOverlayQuery}&${rev}` : rev;
        const full = `/${configId}/poster/imdb/poster-default/${imdbId}.jpg?${qs}`;
        return { full, thumb: full };
      }
      const tag = previewCookieTag ?? previewProviders;
      return {
        full: previewPosterPath(imdbId, previewOverlayQuery, tag, null),
        thumb: previewPosterPath(imdbId, previewOverlayQuery, tag, PREVIEW_SMALL_THUMB_WIDTH),
        thumbSrcSet: previewThumbSrcSet((width) => previewPosterPath(imdbId, previewOverlayQuery, tag, width)),
      };
    },
    [configId, previewCookieTag, previewOverlayQuery, previewProviders, useConfigScopedPreview],
  );
  const previewSrcsReady = useConfigScopedPreview || previewCookie?.keys === previewCallerKeys;

  const livePreviewSrc = useMemo(
    () =>
      hasPreviewCredential && idOk && previewSrcsReady ? previewForImdb(imdbPreview).full : null,
    [hasPreviewCredential, idOk, imdbPreview, previewForImdb, previewSrcsReady],
  );

  const previewTitlesBody = useMemo(
    () =>
      browserTmdbKey && !props.hasServerTmdb
        ? JSON.stringify({
            tmdbKey: browserTmdbKey,
            mdblistKey: previewCallerKeys.mdblist,
            fanartKey: previewCallerKeys.fanart,
            tvdbKey: previewCallerKeys.tvdb,
          })
        : null,
    [browserTmdbKey, previewCallerKeys, props.hasServerTmdb],
  );
  const debouncedTitlesBody = useDebouncedValue(previewTitlesBody, PREVIEW_TITLES_DEBOUNCE_MS);
  const [previewTitles, setPreviewTitles] = useState<PreviewTitle[]>([]);
  useEffect(() => {
    if (!catalogsHydrated || debouncedTitlesBody !== previewTitlesBody) return;
    const controller = new AbortController();
    const init: RequestInit = debouncedTitlesBody
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: debouncedTitlesBody,
          signal: controller.signal,
        }
      : { signal: controller.signal };
    (async () => {
      try {
        const res = await fetch("/api/preview/titles", init);
        const data: unknown = res.ok ? await res.json() : null;
        const titles =
          data && typeof data === "object" ? parsePreviewTitles((data as { titles?: unknown }).titles) : null;
        if (!controller.signal.aborted) setPreviewTitles(titles ?? []);
      } catch {
        if (!controller.signal.aborted) setPreviewTitles([]);
      }
    })();
    return () => controller.abort();
  }, [catalogsHydrated, debouncedTitlesBody, previewTitlesBody]);

  const patterns = origin ? aiometadataArtPatterns(origin, queryString) : null;

  const currentSnapshot = useMemo(
    () => setupSnapshot(queryString, selectedCatalogs, keyChanges, savableBadges),
    [keyChanges, queryString, savableBadges, selectedCatalogs],
  );
  const hasUnsavedChanges = hasUnsavedSetupChanges(savedSnapshot, currentSnapshot);

  useEffect(() => {
    if (!overlaySettled || !baselineSource) return;
    setSavedSnapshot(
      setupSnapshot(
        baselineSource.query,
        baselineSource.catalogs ?? selectedCatalogs,
        NO_KEY_CHANGES,
        baselineSource.customBadges,
      ),
    );
    setBaselineSource(null);
  }, [baselineSource, overlaySettled, selectedCatalogs]);

  const artworkNotice =
    artworkResetFrom && !isArtworkKeySatisfied(artworkResetFrom, artworkKeys)
      ? (ARTWORK_KEY_NOTICE[artworkResetFrom] ?? null)
      : null;
  const catalogsMissingReason =
    overlaySettled && selectedCatalogs.length === 0 ? "Add at least one catalog" : null;
  const profileLoading = Boolean(configId?.trim()) && !overlaySettled && !configLoadFailed;
  const lockReason = configLoadFailed
    ? "Could not load this profile."
    : profileLoading
      ? "Loading profile"
      : (keysMissingReason ?? catalogsMissingReason);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedChanges]);

  const starterLookName = useMemo(
    () => STARTER_LOOKS.find((look) => matchesStarterLook(overlay, look))?.label ?? "Custom",
    [overlay],
  );

  const isNewProfile = !configId;
  const tabStatuses = useMemo<Record<SetupTab, SetupTabStatus> | null>(() => {
    if (!overlaySettled) return null;
    const missing = missingKeyNames.length;
    return {
      style: { text: starterLookName, needsAction: false },
      catalogs: {
        text: `${selectedCatalogs.length} ${selectedCatalogs.length === 1 ? "row" : "rows"}`,
        needsAction: selectedCatalogs.length === 0,
      },
      install:
        missing > 0
          ? { text: missing === 1 ? "1 key needed" : `${missing} keys needed`, needsAction: !isNewProfile }
          : { text: isNewProfile ? "Password needed" : "Ready", needsAction: false },
    };
  }, [isNewProfile, missingKeyNames, overlaySettled, selectedCatalogs.length, starterLookName]);

  const saveStatus: SetupSaveStatus = configSaving
    ? "saving"
    : !configExists
      ? "new"
      : hasUnsavedChanges
        ? "dirty"
        : "saved";
  async function rotateInstallUrl(): Promise<string | null> {
    const current = configId?.trim();
    if (!current || !origin) return "Save the profile first.";
    try {
      const res = await fetch(`/api/config/${encodeURIComponent(current)}/rotate`, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json().catch(() => ({}))) as { configId?: string; error?: string };
      if (!res.ok || !data.configId) return data.error ?? "Could not make a new install URL.";
      try {
        localStorage.setItem(LS_CONFIG_ID, data.configId);
      } catch {}
      if (props.fixedConfigId) {
        window.location.replace(`/${encodeURIComponent(data.configId)}/configure`);
        return null;
      }
      createdHereConfigId.current = data.configId;
      setConfigId(data.configId);
      setInstallUrl(stremioUserInstallUrl(origin, data.configId));
      return null;
    } catch {
      return "Network error. Try again.";
    }
  }

  async function deleteProfile(): Promise<string | null> {
    const current = configId?.trim();
    if (!current) return "Save the profile first.";
    try {
      const res = await fetch(`/api/config/${encodeURIComponent(current)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        return data.error ?? "Could not delete the profile.";
      }
      clearStoredConfigId(current);
      window.location.replace("/configure");
      return null;
    } catch {
      return "Network error. Try again.";
    }
  }

  function openPasswordDialog() {
    setPasswordDialogError(null);
    setPasswordDialogOpen(true);
  }

  function setPasswordToDelete() {
    if (lockReason) {
      setConfigError(lockReason);
      return;
    }
    openPasswordDialog();
  }

  function handleSaveClick() {
    if (lockReason) return;
    if (!origin) {
      setConfigError("Set POLIS_PUBLIC_URL on the server first.");
      return;
    }
    if (needsPasswordOnSave) {
      openPasswordDialog();
      return;
    }
    void saveConfigToServer();
  }

  async function saveConfigToServer(
    password?: string,
    passwordConfirm?: string,
    forceCreate = false,
  ) {
    if (!origin) {
      setConfigError("Set POLIS_PUBLIC_URL on the server first.");
      return;
    }
    setConfigSaving(true);
    setConfigError(null);
    setPasswordDialogError(null);
    const sentSnapshot = setupSnapshot(queryString, selectedCatalogs, NO_KEY_CHANGES, savableBadges);
    try {
      const existingConfigId =
        !forceCreate && configExists && configId?.trim() ? configId.trim() : undefined;

      const integrator = existingConfigId
        ? setupIntegratorPatch(keyInputs, profileKeyRemovals, sentKeyInputs)
        : setupIntegratorPatch(keyInputs, NO_KEY_CHANGES);

      const body: Record<string, unknown> = {
        posterQuery: queryString,
        catalogs: selectedCatalogs,
        customBadges: savableBadges,
        ...(Object.keys(integrator).length > 0 ? { integrator } : {}),
      };
      if (existingConfigId) body.configId = existingConfigId;
      if (needsPasswordOnSave || forceCreate) {
        body.password = password;
        body.passwordConfirm = passwordConfirm;
      }

      const res = await fetch("/api/config", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as ProfileKeyFlags & {
        configId?: string;
        error?: string;
        hasPassword?: boolean;
      };
      if (
        res.status === 404 &&
        existingConfigId &&
        data.error === "Config not found"
      ) {
        setConfigId(null);
        setConfigExists(false);
        clearStoredConfigId();
        if (password === undefined) {
          setInstallUrl(null);
          setConfigError("This profile no longer exists. Create it again.");
          setInstallTarget("addon");
          chooseTab("install");
          return;
        }
        return saveConfigToServer(password, passwordConfirm, true);
      }
      if (!res.ok || !data.configId) {
        const message =
          data.error ??
          (res.ok
            ? "Could not save config."
            : res.status >= 500
              ? `Could not save config (server error ${res.status}). Try again later.`
              : `Could not save config (HTTP ${res.status}).`);
        if (password !== undefined) {
          setPasswordDialogError(message);
        } else {
          setConfigError(message);
        }
        return;
      }
      setPasswordDialogOpen(false);
      setJustCreated(!existingConfigId);
      if (data.configId !== configId?.trim()) createdHereConfigId.current = data.configId;
      setConfigId(data.configId);
      setConfigExists(true);
      setConfigHasPassword(Boolean(data.hasPassword ?? true));
      try {
        localStorage.setItem(LS_CONFIG_ID, data.configId);
        const unsent = readUnsentKeys();
        for (const id of unsent) {
          if (localStorage.getItem(BROWSER_KEY_STORAGE[id]) === keyInputs[id]) unsent.delete(id);
        }
        writeUnsentKeys(unsent);
      } catch {}
      const savedKeys = savedProfileKeys(data);
      setProfileKeys(savedKeys);
      setProfileKeyRemovals(NO_KEY_CHANGES);
      setInstallUrl(stremioUserInstallUrl(origin, data.configId));
      setSavedSnapshot(sentSnapshot);
      setSentKeyInputs((prev) => mapKeys((id) => (savedKeys[id] ? keyInputs[id] || prev[id] : "")));
    } catch {
      const message = "Network error saving config.";
      if (password !== undefined) {
        setPasswordDialogError(message);
      } else {
        setConfigError(message);
      }
    } finally {
      setConfigSaving(false);
    }
  }

  const BROWSER_KEY_SETTERS: Record<ApiKeyProvider, (value: string) => void> = {
    tmdb: setSecretInput,
    mdblist: setMdblistInput,
    fanart: setFanartInput,
    tvdb: setTvdbInput,
  };

  function storeBrowserKey(id: ApiKeyProvider, value: string) {
    const trimmed = value.trim();
    BROWSER_KEY_SETTERS[id](trimmed);
    try {
      if (trimmed) localStorage.setItem(BROWSER_KEY_STORAGE[id], trimmed);
      else localStorage.removeItem(BROWSER_KEY_STORAGE[id]);
      const unsent = readUnsentKeys();
      if (trimmed) unsent.add(id);
      else unsent.delete(id);
      writeUnsentKeys(unsent);
    } catch {}
  }

  function saveBrowserKey(id: ApiKeyProvider, value: string) {
    storeBrowserKey(id, value);
    const staysInBrowser = id === "tvdb" && tvdbKeyForProfile(value) == null;
    setProfileKeyRemovals((prev) => ({ ...prev, [id]: staysInBrowser && profileKeys[id] }));
  }

  function removeKey(id: ApiKeyProvider) {
    storeBrowserKey(id, "");
    if (profileKeys[id]) {
      setProfileKeyRemovals((prev) => ({ ...prev, [id]: true }));
    }
  }

  const creatingHere = isNewProfile && installTarget === "addon";
  const barAction: SetupBarAction = !isNewProfile
    ? { kind: "save", onClick: handleSaveClick }
    : tab === "style"
      ? { kind: "next", label: "Next: Catalogs", onClick: () => chooseTab("catalogs") }
      : tab === "catalogs"
        ? { kind: "next", label: "Next: Install", onClick: () => chooseTab("install") }
        : creatingHere
          ? { kind: "create", formId: CREATE_PROFILE_FORM_ID }
          : null;
  const barLockReason = isNewProfile && !(tab === "install" && creatingHere) ? null : lockReason;

  function goToKeys() {
    setInstallTarget("addon");
    chooseTab("install");
  }

  const previewStage = (
          <SetupPreviewSidebar
            hasPreviewCredential={hasPreviewCredential}
            imdbPreview={imdbPreview}
            liveError={
              !props.hasServerTmdb && secretInput.trim() ? secretCheck.error : null
            }
            livePreviewSrc={livePreviewSrc}
            liveTitles={previewSrcsReady ? previewTitles : []}
            previewForImdb={previewForImdb}
            onImdbChange={setImdbPreview}
            landscape={overlay.posterShape === "landscape"}
            hiddenOnPhones={tab !== "style"}
            tmdbKey={browserTmdbKey}
            canUndo={canUndo}
            onUndo={undo}
            onTintChange={setTintSrc}
            pointedPart={tab === "style" ? pointedPart : null}
            onEditPart={
              tab === "style"
                ? (part) => {
                    setOpenPosterPart(part);
                    requestAnimationFrame(() => revealPosterPart(part));
                  }
                : null
            }
            onShapeChange={(posterShape) => changeOverlay((o) => ({ ...o, posterShape }))}
            shape={overlay.posterShape}
            overlayQueryString={previewOverlayQuery}
            showcaseQueryString={showcaseQueryString}
          />
  );

  const installPanel = (
    <SetupInstallPanel
      createBlocked={lockReason != null}
      createError={passwordDialogError ?? configError}
      installUrl={installUrl}
      isNew={isNewProfile}
      justCreated={justCreated}
      newUrlBlockedReason={
        !configHasPassword ? "Set a password first" : saveStatus === "saved" ? null : "Save your changes first"
      }
      onCreatedSeen={markCreatedSeen}
      keysPanel={
        <SetupApiKeysPanel
          keys={{
            tmdb: {
              browserValue: secretInput,
              hasServer: props.hasServerTmdb,
              hasProfile: hasProfileTmdb,
            },
            mdblist: {
              browserValue: mdblistInput,
              hasServer: props.hasServerMdblist,
              hasProfile: hasProfileMdblist,
            },
            fanart: { browserValue: fanartInput, hasServer: props.hasServerFanart, hasProfile: hasProfileFanart },
            tvdb: {
              browserValue: tvdbInput,
              hasServer: props.hasServerTvdb,
              hasProfile: hasProfileTvdb,
              browserOnly: tvdbStaysInBrowser,
            },
          }}
          mdblistRequired={needsMdblist}
          onUseTmdbOnly={lookNeedsMissingMdblist ? () => changeOverlay(withoutMdblistParts) : null}
          onOptionalOpenChange={setOptionalKeysOpen}
          onRemove={removeKey}
          onSave={saveBrowserKey}
          optionalOpen={optionalKeysOpen}
        />
      }
      landscapePattern={patterns?.landscapePattern ?? null}
      onCreate={(password, passwordConfirm) => {
        void saveConfigToServer(password, passwordConfirm);
      }}
      onDeleteProfile={configExists && configHasPassword ? deleteProfile : undefined}
      onNewInstallUrl={configExists && configHasPassword && saveStatus === "saved" ? rotateInstallUrl : undefined}
      onSetPasswordToDelete={configExists && !configHasPassword ? setPasswordToDelete : undefined}
      onTargetChange={setInstallTarget}
      posterPattern={patterns?.posterPattern ?? null}
      saving={configSaving}
      target={installTarget}
      username={NEW_PROFILE_USERNAME}
    />
  );

  return (
    <div className="polis-configure-page">
      {tintSrc ? (
        <div aria-hidden className="polis-canvas">
          <img alt="" src={tintSrc} />
        </div>
      ) : null}
      <div className="mx-auto max-w-[76rem] px-4 pb-24 pt-5 sm:px-6 lg:pb-10 lg:pt-3">
      <SetupPasswordDialog
        error={passwordDialogError}
        onClose={() => {
          if (!configSaving) setPasswordDialogOpen(false);
        }}
        onConfirm={(password, passwordConfirm) => {
          void saveConfigToServer(password, passwordConfirm);
        }}
        open={passwordDialogOpen}
        saving={configSaving}
        username={configId ?? NEW_PROFILE_USERNAME}
      />
      <h1 className="sr-only">{props.fixedConfigId ? "Edit your POLIS profile" : "Set up POLIS"}</h1>

      {!origin ? (
        <p className="mb-6 text-sm text-amber-200">
          Set <code className="font-mono text-xs">POLIS_PUBLIC_URL</code> for public install links.
        </p>
      ) : null}

      <div className="polis-setup-header">
        <SetupTabs active={activeTab} onChange={chooseTab} statuses={tabStatuses} />
      {barAction || configError ? (
      <SetupSaveBar
        action={barAction}
        error={creatingHere && tab === "install" ? null : configError}
        lockAction={
          configLoadFailed
            ? { label: "Retry", onClick: () => setConfigLoadAttempt((n) => n + 1) }
            : keysMissingReason
              ? tab === "install" && installTarget === "addon"
                ? null
                : { label: "Go to API keys", onClick: goToKeys }
              : catalogsMissingReason && tab !== "catalogs"
                ? { label: "Go to catalogs", onClick: () => chooseTab("catalogs") }
                : null
        }
        lockReason={barLockReason}
        status={saveStatus}
      />
      ) : null}
      </div>

      {activeTab === null ? <div aria-busy="true" className="min-h-[60vh]" /> : null}

      {activeTab === "style" || activeTab === "install" ? (
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-16">
          {previewStage}
          <div className="min-w-0 flex-1">
            {activeTab === "style" ? (
              <>
                {artworkNotice ? (
                  <ArtworkNotice
                    message={artworkNotice}
                    onGoToKeys={() => {
                      setOptionalKeysOpen(true);
                      goToKeys();
                    }}
                  />
                ) : null}
          <SetupLooks
            initialLookCode={overlaySettled ? lookCodeParam : null}
            onChange={changeOverlay}
            onLookLinkConsumed={consumeLookLink}
            onReset={() => changeOverlay((o) => resetOverlayStyleToDefaults(o))}
            resetDisabled={overlayStyleMatchesDefaults(overlay)}
            origin={origin}
            overlay={overlay}
          />
          <SetupOverlayPanel
            artworkControls={
              <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-sm text-zinc-300">
                Poster art source
                {overlay.artwork === "tvdb" ? " (TV series)" : ""}
              </span>
              <select
                className="polis-select w-full"
                onChange={(e) => {
                  const artwork = e.target.value as PosterArtworkSource;
                  changeArtwork((o) => ({
                    ...o,
                    artwork,
                    ...(artwork === "tvdb" ? { artworkMovie: o.artworkMovie ?? "tmdb" } : {}),
                  }));
                }}
                value={overlay.artwork}
              >
                {POSTER_ARTWORK_UI_OPTIONS.map((opt) => {
                  const available = isArtworkKeySatisfied(opt.key, artworkKeys);
                  return (
                    <option disabled={!available} key={opt.value} value={opt.value}>
                      {artworkOptionLabel(opt, available)}
                    </option>
                  );
                })}
              </select>
            </label>
            {overlay.artwork === "tvdb" ? (
              <label className="block">
                <span className="mb-1.5 block text-sm text-zinc-300">Movie poster source</span>
                <select
                  className="polis-select w-full"
                  onChange={(e) =>
                    changeArtwork((o) => ({
                      ...o,
                      artworkMovie: e.target.value as PosterArtworkMovieSource,
                    }))
                  }
                  value={overlay.artworkMovie}
                >
                  {POSTER_ARTWORK_MOVIE_UI_OPTIONS.map((opt) => {
                    const available = isArtworkKeySatisfied(opt.key, artworkKeys);
                    return (
                      <option disabled={!available} key={opt.value} value={opt.value}>
                        {artworkOptionLabel(opt, available)}
                      </option>
                    );
                  })}
                </select>
              </label>
            ) : null}
            <label className="block">
              <span className="mb-1.5 block text-sm text-zinc-300">Poster fallback</span>
              <select
                className="polis-select w-full"
                onChange={(e) =>
                  changeArtwork((o) => ({
                    ...o,
                    artworkFallback: e.target.value as PosterArtworkFallback,
                  }))
                }
                value={overlay.artworkFallback}
              >
                {POSTER_ARTWORK_FALLBACK_UI_OPTIONS.map((opt) => {
                  const available = isArtworkKeySatisfied(opt.key, artworkKeys);
                  return (
                    <option disabled={!available} key={opt.value} value={opt.value}>
                      {artworkOptionLabel(opt, available)}
                    </option>
                  );
                })}
              </select>
            </label>
              </div>
            }
            onOpenPartChange={setOpenPosterPart}
            onPointPart={setPointedPart}
            openPart={openPosterPart}
            overlay={overlay}
            setOverlay={changeOverlay}
          />
          <SetupCustomBadgesPanel badges={customBadges} onChange={setCustomBadges} />
              </>
            ) : (
              installPanel
            )}
          </div>
        </div>
      ) : null}

      {activeTab === "catalogs" ? (
        <SetupCatalogsPanel
          defaultCount={defaultCatalogSelection.length}
          isDefaultSelection={isDefaultCatalogSelection}
          hasMdblist={hasCatalogMdblist}
          mdblistApiKey={browserArtworkKeys.mdblistApiKey}
          tmdbKey={browserTmdbKey}
          onApplyDefaults={applyDefaultCatalogs}
          onGoToKeys={goToKeys}
          onChange={setCatalogSelection}
          selected={selectedCatalogs}
        />
      ) : null}

      </div>

    </div>
  );
}

function withoutMdblistParts(overlay: PosterOverlayQuery): PosterOverlayQuery {
  return {
    ...overlay,
    trendTags: false,
    qualityTags: false,
    ageRating: false,
    ratingSource: "tmdb",
    ratingBadges: overlay.ratingBadges
      .split(",")
      .filter((source) => source === "tmdb")
      .join(","),
  };
}

function ArtworkNotice(props: { message: string; onGoToKeys: () => void }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3">
      <p className="min-w-0 flex-1 basis-64 text-sm text-amber-200">{props.message}</p>
      <button className="polis-link-btn pointer-coarse:min-h-11" onClick={props.onGoToKeys} type="button">
        Go to API keys
      </button>
    </div>
  );
}
