"use client";

import { Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { PosterPart } from "@/components/setup/setup-poster-parts";
import { SetupTitleSearch } from "@/components/setup/setup-title-search";
import { SetupSegmented } from "@/components/setup/setup-ui";
import { useDebouncedValue, usePreloadedPosterSrc } from "@/components/setup/use-preloaded-poster-src";
import {
  usePreviewFallbacks,
  withPreviewRetry,
  withPreviewRetrySrcSet,
} from "@/components/setup/use-preview-fallbacks";
import { DEMO_TITLES } from "@/lib/demo-catalog";
import { demoPosterThumbPath, resolveSetupDemoPosterSrc } from "@/lib/demo-poster-urls";
import { overlayQueryStringFromRaw } from "@/lib/demo-poster-query";
import { parsePosterOverlayQuery, type PosterShape } from "@/lib/poster-query";
import { parseRatingBadgeSources } from "@/lib/ratings";
import { PREVIEW_SMALL_THUMB_WIDTH, previewThumbSrcSet } from "@/lib/preview-sizes";
import type { PreviewTitle } from "@/lib/preview-title-list";

const CUSTOM_TITLE = "custom";
const THUMB_REDRAW_DELAY_MS = 1500;
const CHIP_SIZES = "(min-width: 64rem) 72px, 48px";

export type PreviewImageSrcs = { full: string; thumb: string; thumbSrcSet?: string };

type TitleOption = {
  key: string;
  label: string;
  src: string;
  thumb: string;
  thumbSrcSet?: string;
  fallbackKey: string | null;
};

function demoOption(
  key: string,
  demoIndex: number,
  overlayQueryString: string,
  showcaseQueryString: string,
): TitleOption {
  const demo = DEMO_TITLES[demoIndex % DEMO_TITLES.length];
  if (!demo) throw new Error("The demo title list is empty.");
  const src = resolveSetupDemoPosterSrc(demo.id, overlayQueryString, showcaseQueryString);
  const usesStatic = overlayQueryStringFromRaw(overlayQueryString) === overlayQueryStringFromRaw(showcaseQueryString);
  return {
    key,
    label: demo.title,
    src,
    thumb: usesStatic ? src : demoPosterThumbPath(demo.id, overlayQueryString, PREVIEW_SMALL_THUMB_WIDTH),
    thumbSrcSet: usesStatic
      ? undefined
      : previewThumbSrcSet((width) => demoPosterThumbPath(demo.id, overlayQueryString, width)),
    fallbackKey: null,
  };
}

const SHAPES: { value: PosterShape; label: string }[] = [
  { value: "poster", label: "Portrait" },
  { value: "landscape", label: "Landscape" },
];

const LOGO_COLUMNS = ["left-[5%]", "left-[15%]", "left-[25%]"];
const LOGO_ROWS = ["top-[13%]", "top-[38%]", "top-[60%]"];

type Hotspot = { part: PosterPart; label: string; className: string };

const PORTRAIT_HOTSPOTS: Hotspot[] = [
  { part: "trend", label: "Edit trend label", className: "left-[28%] top-[2%] h-[11%] w-[44%]" },
  { part: "badges", label: "Edit quality and age", className: "right-[2%] top-[2%] h-[11%] w-[24%]" },
  { part: "logo", label: "Edit title logo", className: "left-[8%] top-[60%] h-[24%] w-[62%]" },
  { part: "rating", label: "Edit rating", className: "bottom-[2%] right-[2%] h-[17%] w-[27%]" },
];

const LANDSCAPE_HOTSPOTS: Hotspot[] = [
  { part: "logo", label: "Edit title logo", className: "left-[2%] top-[44%] h-[30%] w-[42%]" },
  { part: "rating", label: "Edit rating", className: "bottom-[4%] left-[2%] h-[20%] w-[11%]" },
  { part: "trend", label: "Edit trend label", className: "bottom-[4%] left-[13%] h-[20%] w-[24%]" },
  { part: "badges", label: "Edit quality and age", className: "bottom-[4%] left-[37%] h-[20%] w-[33%]" },
];

const RATING_ON_TOP_HOTSPOT: Record<"portrait" | "landscape", Hotspot> = {
  portrait: { part: "rating", label: "Edit rating", className: "right-[2%] top-[13%] h-[22%] w-[30%]" },
  landscape: { part: "rating", label: "Edit rating", className: "right-[2%] top-[4%] h-[30%] w-[22%]" },
};

function PosterHotspots(props: {
  landscape: boolean;
  ratingOnTop: boolean;
  gridCell: number;
  pointedPart: PosterPart | null;
  onEditPart: (part: PosterPart) => void;
}) {
  const base = props.landscape
    ? LANDSCAPE_HOTSPOTS
    : PORTRAIT_HOTSPOTS.map((hotspot) =>
        hotspot.part === "logo"
          ? { ...hotspot, className: `${LOGO_COLUMNS[props.gridCell % 3]} ${LOGO_ROWS[Math.floor(props.gridCell / 3)]} h-[24%] w-[70%]` }
          : hotspot,
      );
  const ratingSpot = RATING_ON_TOP_HOTSPOT[props.landscape ? "landscape" : "portrait"];
  const hotspots = props.ratingOnTop
    ? base.map((hotspot) => (hotspot.part === "rating" ? ratingSpot : hotspot))
    : base;
  return (
    <>
      {hotspots.map((hotspot) => (
        <button
          aria-label={hotspot.label}
          className={`absolute rounded-md outline-2 outline-offset-0 transition-[outline-color] hover:outline-white/70 focus-visible:outline-white ${
            props.pointedPart === hotspot.part ? "outline-white/70" : "outline-transparent"
          } ${hotspot.className}`}
          key={hotspot.part}
          onClick={() => props.onEditPart(hotspot.part)}
          title={hotspot.label}
          type="button"
        />
      ))}
    </>
  );
}

export function SetupPreviewSidebar(props: {
  imdbPreview: string;
  onImdbChange: (value: string) => void;
  livePreviewSrc: string | null;
  liveTitles: PreviewTitle[];
  previewForImdb: (imdbId: string) => PreviewImageSrcs;
  liveError: string | null;
  hiddenOnPhones: boolean;
  hasPreviewCredential: boolean;
  overlayQueryString: string;
  showcaseQueryString: string;
  landscape: boolean;
  shape: PosterShape;
  onShapeChange: (shape: PosterShape) => void;
  onEditPart: ((part: PosterPart) => void) | null;
  tmdbKey: string | null;
  onUndo: () => void;
  canUndo: boolean;
  onTintChange: (src: string | null) => void;
  pointedPart: PosterPart | null;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const overlay = useMemo(
    () => parsePosterOverlayQuery(new URLSearchParams(props.overlayQueryString)),
    [props.overlayQueryString],
  );
  const ratingOnTop = overlay.ratingBadgePosition === "top" && parseRatingBadgeSources(overlay.ratingBadges).length > 0;
  const { stateFor, reportError } = usePreviewFallbacks();

  const { liveTitles, previewForImdb, overlayQueryString, showcaseQueryString, landscape } = props;
  const look = useMemo(
    () => ({ previewForImdb, overlayQueryString, showcaseQueryString, landscape }),
    [landscape, overlayQueryString, previewForImdb, showcaseQueryString],
  );
  const [lookBeforeSettingsLoad] = useState(look);
  const settledLook = useDebouncedValue(look, THUMB_REDRAW_DELAY_MS);
  const thumbLook =
    settledLook === lookBeforeSettingsLoad || settledLook.landscape !== landscape ? look : settledLook;
  const options = useMemo<TitleOption[]>(
    () =>
      liveTitles.length > 0
        ? liveTitles.map((title, index) => {
            const { previewForImdb, overlayQueryString, showcaseQueryString } =
              title.imdbId === (selected ?? liveTitles[0]?.imdbId) ? look : thumbLook;
            const srcs = previewForImdb(title.imdbId);
            const state = stateFor(srcs.full);
            if (state?.fallback) return demoOption(title.imdbId, index, overlayQueryString, showcaseQueryString);
            const retried = state?.retried === true;
            return {
              key: title.imdbId,
              label: title.title,
              src: retried ? withPreviewRetry(srcs.full) : srcs.full,
              thumb: retried ? withPreviewRetry(srcs.thumb) : srcs.thumb,
              thumbSrcSet: srcs.thumbSrcSet && retried ? withPreviewRetrySrcSet(srcs.thumbSrcSet) : srcs.thumbSrcSet,
              fallbackKey: srcs.full,
            };
          })
        : DEMO_TITLES.map((demo, index) => {
            const { overlayQueryString, showcaseQueryString } =
              demo.id === (selected ?? DEMO_TITLES[0]?.id) ? look : thumbLook;
            return demoOption(demo.id, index, overlayQueryString, showcaseQueryString);
          }),
    [liveTitles, look, selected, stateFor, thumbLook],
  );
  const usingCustom = selected === CUSTOM_TITLE;
  const activeOption = usingCustom
    ? null
    : (options.find((option) => option.key === selected) ?? options[0] ?? null);
  const targetSrc = usingCustom ? props.livePreviewSrc : (activeOption?.src ?? null);
  const { displaySrc, isLoading, loadFailed } = usePreloadedPosterSrc(targetSrc);
  const activeFallbackKey = activeOption?.fallbackKey ?? null;
  useEffect(() => {
    if (loadFailed && targetSrc && activeFallbackKey) reportError(activeFallbackKey, targetSrc);
  }, [activeFallbackKey, loadFailed, reportError, targetSrc]);
  const tintSrc = activeOption?.thumb ?? displaySrc;
  const { onTintChange } = props;
  useEffect(() => onTintChange(tintSrc), [onTintChange, tintSrc]);
  const waitingForPreview = Boolean(targetSrc) && !displaySrc && !loadFailed;
  const showPoster = Boolean(displaySrc) && !loadFailed;

  const liveMessage =
    (usingCustom ? props.liveError : null) ??
    (loadFailed
      ? usingCustom
        ? "Could not load this title. Try another one."
        : "Could not load the preview."
      : null) ??
    (waitingForPreview ? "Loading preview" : null) ??
    (usingCustom && !props.hasPreviewCredential ? "Add a TMDB key to preview any title." : null);

  const undoButton = (
    <button
      aria-label="Undo look change"
      className="polis-icon-btn shrink-0 rounded-full pointer-coarse:h-11 pointer-coarse:w-11"
      disabled={!props.canUndo}
      onClick={props.onUndo}
      title="Undo look change"
      type="button"
    >
      <Undo2 aria-hidden className="h-4 w-4" />
    </button>
  );

  return (
    <aside
      aria-label="Preview"
      className={`polis-stage -mx-4 shrink-0 px-4 pb-4 pt-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:p-0 ${
        props.hiddenOnPhones ? "max-lg:hidden" : ""
      }`}
    >
      <div
        className={`polis-stage-grid ${props.landscape ? "polis-stage-grid-landscape" : ""}`}
      >
        <div className={`relative overflow-hidden rounded-xl bg-zinc-900 [grid-area:poster] lg:rounded-2xl ${props.landscape ? "aspect-video" : "aspect-2/3"}`}>
          {showPoster ? (
            <>
              <img
                alt="Poster preview with the current look"
                className={`h-full w-full object-cover transition-opacity duration-200 ${isLoading ? "opacity-70" : "opacity-100"}`}
                decoding="async"
                height={480}
                loading="eager"
                src={displaySrc!}
                width={320}
              />
              <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] outline-1 -outline-offset-1 outline-white/10" />
              {props.onEditPart ? (
                <PosterHotspots
                  gridCell={overlay.gridCell}
                  landscape={props.landscape}
                  onEditPart={props.onEditPart}
                  pointedPart={props.pointedPart}
                  ratingOnTop={ratingOnTop}
                />
              ) : null}
            </>
          ) : (
            <p className="flex h-full items-center justify-center px-4 text-center text-sm leading-snug text-zinc-400" role="status">
              {liveMessage}
            </p>
          )}
        </div>

          <div
            aria-label="Preview title"
            className={`grid min-w-0 grid-cols-6 gap-2 [grid-area:thumbs] max-sm:grid-cols-3 ${props.landscape ? "" : "lg:grid-cols-1"}`}
            role="group"
          >
            {options.map((option) => {
              const isSelected = option.key === activeOption?.key;
              const fallbackKey = option.fallbackKey;
              return (
                <button
                  aria-label={option.label}
                  aria-pressed={isSelected}
                  className={`polis-focus overflow-hidden rounded-md transition-opacity ${
                    isSelected ? "ring-2 ring-white ring-offset-2 ring-offset-black" : "opacity-55 hover:opacity-100"
                  }`}
                  key={option.key}
                  onClick={() => setSelected(option.key)}
                  title={option.label}
                  type="button"
                >
                  <img
                    alt=""
                    className={`${props.landscape ? "aspect-video" : "aspect-2/3 max-sm:aspect-3/4"} w-full object-cover`}
                    decoding="async"
                    loading="lazy"
                    onError={
                      fallbackKey
                        ? (event) => reportError(fallbackKey, event.currentTarget.currentSrc || option.thumb)
                        : undefined
                    }
                    sizes={option.thumbSrcSet ? CHIP_SIZES : undefined}
                    src={option.thumb}
                    srcSet={option.thumbSrcSet}
                  />
                </button>
              );
            })}
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 [grid-area:shape]">
            <SetupSegmented
              compactOnPhones
              label="Shape"
              onChange={props.onShapeChange}
              options={SHAPES}
              value={props.shape}
            />
            {props.hasPreviewCredential ? null : undoButton}
          </div>
        {props.hasPreviewCredential ? (
          <div className="flex min-w-0 items-center gap-1 [grid-area:search]">
            <div className="min-w-0 flex-1">
              <SetupTitleSearch
                onPick={(title) => {
                  props.onImdbChange(title.imdbId);
                  setSelected(CUSTOM_TITLE);
                }}
                tmdbKey={props.tmdbKey}
              />
            </div>
            {undoButton}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
