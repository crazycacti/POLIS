"use client";

import { ChevronDown, Star } from "lucide-react";
import { useRef, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from "react";

import { PolisSwitch } from "@/components/setup/polis-switch";
import {
  SetupOverlayColor,
  SetupOverlayField,
  SetupOverlayRange,
} from "@/components/setup/setup-overlay-controls";
import { LOGO_CELL_LABELS, SetupLogoPosition } from "@/components/setup/setup-logo-position";
import {
  posterPartBodyId,
  posterPartHeaderId,
  type PosterPart,
} from "@/components/setup/setup-poster-parts";
import { SetupSegmentedField } from "@/components/setup/setup-ui";
import { useDebouncedValue, usePreloadedPosterSrc } from "@/components/setup/use-preloaded-poster-src";
import {
  mapLegacyArtworkSource,
  POSTER_ARTWORK_UI_OPTIONS,
} from "@/lib/artwork-source-ui";
import type {
  GenreMode,
  GridCell,
  LogoSize,
  PosterLook,
  PosterOverlayQuery,
  RatingStyle,
  ShadeLevel,
} from "@/lib/poster-query";
import {
  parseEpisodeParts,
  toggleEpisodePart,
  type EpisodePart,
  type EpisodeStyle,
} from "@/lib/episode-overlay";
import { LOGO_SOURCES_AUTO, PILL_ALPHA_MAX, PILL_ALPHA_MIN, serializePosterQuery } from "@/lib/poster-query";
import {
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  TEXT_SIZE_PRESETS,
  textSizeFields,
  textSizePresetOf,
} from "@/lib/poster-text-size";
import {
  MAX_RATING_BADGE_CHOICES,
  MAX_RATING_BADGES,
  parseRatingBadgeSources,
  type RatingBadgeSource,
  type RatingBadgePosition,
  type RatingBadgeScale,
  type RatingBadgeStyle,
  type RatingSource,
} from "@/lib/ratings";

const EPISODE_STYLE_OPTIONS: { value: Exclude<EpisodeStyle, "off">; label: string }[] = [
  { value: "corner", label: "Corner tags" },
  { value: "band", label: "Title band" },
  { value: "match", label: "Match posters" },
];

const EPISODE_PART_OPTIONS: { value: EpisodePart; label: string }[] = [
  { value: "score", label: "Score" },
  { value: "new", label: "New" },
  { value: "number", label: "Episode number" },
  { value: "milestone", label: "Premiere and finale" },
];

const EPISODE_PREVIEW_PATH = "/preview/episode";

function episodeSummary(overlay: PosterOverlayQuery): string | null {
  return EPISODE_STYLE_OPTIONS.find((option) => option.value === overlay.episodeStyle)?.label ?? null;
}

const EPISODE_PREVIEW_DEBOUNCE_MS = 400;

function EpisodePreview(props: { overlay: PosterOverlayQuery }) {
  const src = useDebouncedValue(
    `${EPISODE_PREVIEW_PATH}?${serializePosterQuery({ ...props.overlay, trendRank: null })}`,
    EPISODE_PREVIEW_DEBOUNCE_MS,
  );
  const { displaySrc, isLoading, loadFailed } = usePreloadedPosterSrc(src);
  return (
    <div className="relative aspect-video w-full max-w-xs overflow-hidden rounded-lg bg-zinc-950 sm:col-span-2">
      {displaySrc ? (
        <img
          alt="Episode thumbnail preview"
          className={`h-full w-full object-cover transition-opacity duration-200 ${isLoading ? "opacity-60" : "opacity-100"}`}
          decoding="async"
          height={270}
          src={displaySrc}
          width={480}
        />
      ) : null}
      {!displaySrc || loadFailed ? (
        <p
          className={`absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-zinc-400 ${displaySrc ? "bg-black/60" : ""}`}
          role="status"
        >
          {loadFailed ? "Could not load the preview." : "Loading preview"}
        </p>
      ) : null}
    </div>
  );
}

const LOGO_SOURCE_ORDERS: { value: string; label: string }[] = [
  { value: LOGO_SOURCES_AUTO, label: "Match the art" },
  { value: "tmdb,fanart,tvdb", label: "TMDB first" },
  { value: "fanart,tmdb,tvdb", label: "Fanart first" },
  { value: "tvdb,tmdb,fanart", label: "TVDB first" },
];

const CUSTOM_LOGO_SOURCE_LABEL = "Custom";

const LOGO_SIZES: { value: LogoSize; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

const RATING_SOURCES: { value: RatingSource; label: string }[] = [
  { value: "average", label: "Average" },
  { value: "imdb", label: "IMDb" },
  { value: "tmdb", label: "TMDB" },
  { value: "tomatoes", label: "Rotten Tomatoes" },
  { value: "metacritic", label: "Metacritic" },
  { value: "trakt", label: "Trakt" },
  { value: "letterboxd", label: "Letterboxd" },
  { value: "mdblist", label: "MDBList" },
];

const RATING_BADGE_OPTIONS: { value: RatingBadgeSource; label: string }[] = [
  { value: "imdb", label: "IMDb" },
  { value: "tomatoes", label: "Rotten Tomatoes" },
  { value: "tomatoesaudience", label: "RT Audience" },
  { value: "metacritic", label: "Metacritic" },
  { value: "letterboxd", label: "Letterboxd" },
  { value: "trakt", label: "Trakt" },
  { value: "tmdb", label: "TMDB" },
  { value: "mdblist", label: "MDBList" },
];

function toggleRatingBadge(current: string, source: RatingBadgeSource, on: boolean): string {
  const list = parseRatingBadgeSources(current).filter((s) => s !== source);
  if (on) list.push(source);
  return list.slice(0, MAX_RATING_BADGE_CHOICES).join(",");
}

const RATING_LOGO_NOTICE =
  "Site logos are trademarks of their owners. POLIS is not affiliated with or endorsed by them.";

const SCORE_STYLES: { value: PosterLook; label: string }[] = [
  { value: "soft", label: "Circle" },
  { value: "classic", label: "Star pill" },
];

const SCORE_SAMPLE = "8.4";

const RATING_BADGE_STYLES: { value: RatingBadgeStyle; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "logo", label: "Logo" },
];

const RATING_BADGE_SCALES: { value: RatingBadgeScale; label: string }[] = [
  { value: "own", label: "Each site's own" },
  { value: "ten", label: "Out of 10" },
];

const RATING_BADGE_POSITIONS: { value: RatingBadgePosition; label: string }[] = [
  { value: "bottom", label: "Bottom" },
  { value: "top", label: "Top right" },
];

const GENRE_MODES: { value: GenreMode; label: string }[] = [
  { value: "first", label: "Main genre" },
  { value: "top3", label: "Up to three" },
];

const SHADES: { value: ShadeLevel; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "strong", label: "Strong" },
  { value: "off", label: "Off" },
];

const QUALITY_BADGE_LABEL = "4K, HDR and Dolby";
const AGE_BADGE_LABEL = "Age rating";
const NONE_SUMMARY = "None";
const LABEL_RANGE_MIN = TEXT_SIZE_MIN;
const LABEL_RANGE_MAX = TEXT_SIZE_MAX;
const LANDSCAPE_ARTWORK_NOTE = "Landscape uses TMDB backdrops.";

function shortSourceLabel(options: { value: string; label: string }[], value: string): string {
  const label = options.find((option) => option.value === value)?.label ?? value;
  return label.replace(/ \(.*\)$/, "");
}

function artworkSummary(overlay: PosterOverlayQuery, landscape: boolean): string {
  if (landscape) return "TMDB";
  return shortSourceLabel(POSTER_ARTWORK_UI_OPTIONS, mapLegacyArtworkSource(overlay.artwork));
}

function logoSummary(overlay: PosterOverlayQuery, landscape: boolean): string | null {
  if (!overlay.logoOnPoster) return null;
  if (landscape) return LOGO_SIZES.find((option) => option.value === overlay.logoSize)?.label ?? overlay.logoSize;
  return LOGO_CELL_LABELS[overlay.gridCell];
}

function badgesSummary(overlay: PosterOverlayQuery): string {
  if (overlay.qualityTags && overlay.ageRating) return "Both";
  if (overlay.qualityTags) return QUALITY_BADGE_LABEL;
  return overlay.ageRating ? AGE_BADGE_LABEL : NONE_SUMMARY;
}

function ratingSummary(overlay: PosterOverlayQuery): string | null {
  if (!overlay.rating) return null;
  const badges = parseRatingBadgeSources(overlay.ratingBadges).slice(0, MAX_RATING_BADGES);
  if (badges.length > 0) {
    return badges.map((badge) => RATING_BADGE_OPTIONS.find((option) => option.value === badge)?.label ?? badge).join(", ");
  }
  return RATING_SOURCES.find((option) => option.value === overlay.ratingSource)?.label ?? overlay.ratingSource;
}

function ratingDetails(overlay: PosterOverlayQuery): string[] {
  const badges = parseRatingBadgeSources(overlay.ratingBadges);
  if (!overlay.rating || badges.length === 0) return [];
  return [
    badges.length > MAX_RATING_BADGES ? `${badges.length - MAX_RATING_BADGES} more as fallback` : null,
    overlay.ratingBadgeScale === "ten" ? "Out of 10" : null,
    overlay.ratingBadgePosition === "top" ? "Top right" : null,
  ].filter((part): part is string => part != null);
}

function genreSummary(overlay: PosterOverlayQuery): string | null {
  if (!overlay.genre) return null;
  return GENRE_MODES.find((option) => option.value === overlay.genreMode)?.label ?? overlay.genreMode;
}

function shadeSummary(overlay: PosterOverlayQuery): string {
  return SHADES.find((option) => option.value === overlay.shade)?.label ?? overlay.shade;
}

function ChipToggle(props: {
  label: string;
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  disabled?: boolean;
  order?: number;
}) {
  return (
    <button
      aria-label={props.order != null ? `${props.label}, ${props.order}` : undefined}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      className={`polis-focus min-h-10 rounded-full px-4 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11 ${
        props.pressed ? "bg-white text-black" : "bg-white/8 text-zinc-300 hover:bg-white/15 hover:text-white"
      }`}
      onClick={() => props.onChange(!props.pressed)}
      type="button"
    >
      {props.order != null ? (
        <span aria-hidden className="mr-1.5 tabular-nums text-zinc-600">
          {props.order}
        </span>
      ) : null}
      {props.label}
    </button>
  );
}

function ScoreStyleSample(props: { look: PosterLook }) {
  if (props.look === "classic") {
    return (
      <span aria-hidden className="flex h-7 items-center gap-1 rounded-full bg-black/70 px-2.5 text-xs font-semibold text-white ring-1 ring-white/15">
        <Star aria-hidden className="h-3 w-3 fill-amber-400 text-amber-400" />
        {SCORE_SAMPLE}
      </span>
    );
  }
  return (
    <span aria-hidden className="relative flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-xs font-bold text-white">
      <svg className="absolute inset-0 -rotate-90 text-emerald-400" viewBox="0 0 36 36">
        <circle
          cx="18"
          cy="18"
          fill="none"
          pathLength={100}
          r="17"
          stroke="currentColor"
          strokeDasharray={`${Number(SCORE_SAMPLE) * 10} 100`}
          strokeLinecap="round"
          strokeWidth="2"
        />
      </svg>
      {SCORE_SAMPLE}
    </span>
  );
}

function ScoreStylePicker(props: { value: PosterLook; onChange: (look: PosterLook) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const current = SCORE_STYLES.findIndex((option) => option.value === props.value);
    const next = (current + step + SCORE_STYLES.length) % SCORE_STYLES.length;
    props.onChange(SCORE_STYLES[next]!.value);
    refs.current[next]?.focus();
  }

  return (
    <div className="sm:col-span-2">
      <span className="mb-1.5 block text-sm text-zinc-300" id="score-style-label">
        Score style
      </span>
      <div aria-labelledby="score-style-label" className="flex gap-3" onKeyDown={onKeyDown} role="radiogroup">
        {SCORE_STYLES.map((option, index) => {
          const selected = props.value === option.value;
          return (
            <button
              aria-checked={selected}
              className="polis-focus group flex w-24 flex-col items-center gap-2 rounded-lg p-1.5"
              key={option.value}
              onClick={() => props.onChange(option.value)}
              ref={(node) => {
                refs.current[index] = node;
              }}
              role="radio"
              tabIndex={selected ? 0 : -1}
              type="button"
            >
              <span
                className={`relative flex h-14 w-full items-center justify-center rounded-md bg-zinc-800 ${selected ? "ring-2 ring-white" : ""}`}
              >
                <ScoreStyleSample look={option.value} />
              </span>
              <span className={`text-sm ${selected ? "text-white" : "text-zinc-400 group-hover:text-zinc-200"}`}>
                {option.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PosterPartRow(props: {
  part: PosterPart;
  name: string;
  summary: string | null;
  details?: string[];
  open: boolean;
  onToggle: () => void;
  enabled?: { checked: boolean; onChange: (checked: boolean) => void };
  onPoint?: (part: PosterPart | null) => void;
  startsGroup?: boolean;
  children: ReactNode;
}) {
  const headerId = posterPartHeaderId(props.part);
  const bodyId = posterPartBodyId(props.part);
  return (
    <li
      className={props.startsGroup ? "mt-6" : ""}
      onPointerEnter={() => props.onPoint?.(props.part)}
      onPointerLeave={() => props.onPoint?.(null)}
    >
      <div className="-mx-3 flex items-center gap-3 rounded-xl px-3 transition-colors hover:bg-white/5">
        <button
          aria-controls={bodyId}
          aria-expanded={props.open}
          className="polis-focus -ml-3 flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 text-left sm:gap-0"
          id={headerId}
          onClick={props.onToggle}
          type="button"
        >
          <span className="min-w-0 flex-1 text-base text-white sm:w-44 sm:flex-none sm:text-sm">{props.name}</span>
          <span className="max-w-[55%] text-right text-sm text-zinc-400 sm:min-w-0 sm:max-w-none sm:pr-2 sm:text-left sm:empty:pr-0">
            {props.summary ? <span className="block truncate">{props.summary}</span> : null}
            {props.details && props.details.length > 0 ? (
              <span className="mt-0.5 flex flex-wrap justify-end gap-x-3 text-xs sm:justify-start">
                {props.details.map((detail) => (
                  <span key={detail}>{detail}</span>
                ))}
              </span>
            ) : null}
          </span>
          <ChevronDown
            aria-hidden
            className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform motion-reduce:transition-none ${props.open ? "rotate-180" : ""}`}
          />
        </button>
        <span className="flex w-12 shrink-0 justify-end">
          {props.enabled ? (
            <PolisSwitch
              aria-label={props.name}
              checked={props.enabled.checked}
              onChange={props.enabled.onChange}
            />
          ) : null}
        </span>
      </div>
      <div
        aria-labelledby={headerId}
        className="grid gap-5 pb-6 pt-2 sm:grid-cols-2 sm:pl-44"
        hidden={!props.open}
        id={bodyId}
        role="region"
      >
        {props.open ? props.children : null}
      </div>
    </li>
  );
}

export function SetupOverlayPanel(props: {
  overlay: PosterOverlayQuery;
  setOverlay: Dispatch<SetStateAction<PosterOverlayQuery>>;
  artworkControls: ReactNode;
  openPart: PosterPart | null;
  onOpenPartChange: (part: PosterPart | null) => void;
  onPointPart: (part: PosterPart | null) => void;
}) {
  const { overlay, setOverlay, openPart, onOpenPartChange } = props;
  const landscape = overlay.posterShape === "landscape";
  const classic = overlay.look === "classic" && !landscape;
  const badgeMode = parseRatingBadgeSources(overlay.ratingBadges).length > 0;
  const toggle = (part: PosterPart) => () => onOpenPartChange(openPart === part ? null : part);
  const sizePreset = textSizePresetOf(overlay);

  return (
    <ul aria-label="Poster parts" className="mb-8">
      <li className="mb-4">
        <SetupSegmentedField
          asRow
          label="Text size"
          onChange={(preset) => setOverlay((o) => ({ ...o, ...textSizeFields(preset) }))}
          options={TEXT_SIZE_PRESETS}
          value={sizePreset}
        />
      </li>

      <PosterPartRow
        enabled={{
          checked: overlay.logoOnPoster,
          onChange: (logoOnPoster) => setOverlay((o) => ({ ...o, logoOnPoster })),
        }}
        name="Title logo"
        onToggle={toggle("logo")}
        open={openPart === "logo"}
        part="logo"
        onPoint={props.onPointPart}
        summary={logoSummary(overlay, landscape)}
      >
        {landscape ? null : (
          <SetupLogoPosition
            onChange={(gridCell: GridCell) => setOverlay((o) => ({ ...o, gridCell }))}
            value={overlay.gridCell}
          />
        )}
        <div className="grid content-start gap-4">
          <SetupSegmentedField
            label="Size"
            onChange={(logoSize) => setOverlay((o) => ({ ...o, logoSize }))}
            options={LOGO_SIZES}
            value={overlay.logoSize}
          />
          <SetupOverlayField label="Logo source">
            <select
              className="polis-select w-full"
              onChange={(e) => setOverlay((o) => ({ ...o, logoSources: e.target.value }))}
              value={overlay.logoSources}
            >
              {LOGO_SOURCE_ORDERS.map((order) => (
                <option key={order.value} value={order.value}>
                  {order.label}
                </option>
              ))}
              {LOGO_SOURCE_ORDERS.some((order) => order.value === overlay.logoSources) ? null : (
                <option value={overlay.logoSources}>{CUSTOM_LOGO_SOURCE_LABEL}</option>
              )}
            </select>
          </SetupOverlayField>
        </div>
      </PosterPartRow>

      <PosterPartRow
        enabled={{
          checked: overlay.trendTags,
          onChange: (trendTags) => setOverlay((o) => ({ ...o, trendTags })),
        }}
        name="Trend label"
        onToggle={toggle("trend")}
        open={openPart === "trend"}
        part="trend"
        onPoint={props.onPointPart}
        summary={overlay.trendTags ? `Size ${overlay.trendFontSize}` : null}
      >
        <SetupOverlayRange
          label="Size"
          max={LABEL_RANGE_MAX}
          min={LABEL_RANGE_MIN}
          onChange={(trendFontSize) => setOverlay((o) => ({ ...o, trendFontSize }))}
          value={overlay.trendFontSize}
        />
      </PosterPartRow>

      <PosterPartRow
        name="Quality and age"
        onToggle={toggle("badges")}
        open={openPart === "badges"}
        part="badges"
        onPoint={props.onPointPart}
        summary={badgesSummary(overlay)}
      >
        <div aria-label="Quality and age" className="flex flex-wrap gap-2 sm:col-span-2" role="group">
          <ChipToggle
            label={QUALITY_BADGE_LABEL}
            onChange={(qualityTags) => setOverlay((o) => ({ ...o, qualityTags }))}
            pressed={overlay.qualityTags}
          />
          <ChipToggle
            label={AGE_BADGE_LABEL}
            onChange={(ageRating) => setOverlay((o) => ({ ...o, ageRating }))}
            pressed={overlay.ageRating}
          />
        </div>
        {overlay.qualityTags || overlay.ageRating ? (
          <SetupOverlayRange
            label="Size"
            max={LABEL_RANGE_MAX}
            min={LABEL_RANGE_MIN}
            onChange={(qualityMarkSize) => setOverlay((o) => ({ ...o, qualityMarkSize }))}
            value={overlay.qualityMarkSize}
          />
        ) : null}
      </PosterPartRow>

      <PosterPartRow
        enabled={{
          checked: overlay.rating,
          onChange: (rating) => setOverlay((o) => ({ ...o, rating })),
        }}
        name="Rating"
        onToggle={toggle("rating")}
        open={openPart === "rating"}
        part="rating"
        onPoint={props.onPointPart}
        details={ratingDetails(overlay)}
        summary={ratingSummary(overlay)}
      >
        <div aria-labelledby="rating-sites-label" className="sm:col-span-2" role="group">
          <span className="mb-1.5 block text-sm text-zinc-300" id="rating-sites-label">
            Separate site scores
          </span>
          <div className="flex flex-wrap gap-2">
            {RATING_BADGE_OPTIONS.map((option) => {
              const selected = parseRatingBadgeSources(overlay.ratingBadges);
              const pressed = selected.includes(option.value);
              return (
                <ChipToggle
                  disabled={!pressed && selected.length >= MAX_RATING_BADGE_CHOICES}
                  key={option.value}
                  label={option.label}
                  order={pressed ? selected.indexOf(option.value) + 1 : undefined}
                  onChange={(on) =>
                    setOverlay((o) => ({ ...o, ratingBadges: toggleRatingBadge(o.ratingBadges, option.value, on) }))
                  }
                  pressed={pressed}
                />
              );
            })}
          </div>
        </div>
        {badgeMode ? (
          <SetupSegmentedField
            label="Badge style"
            onChange={(ratingBadgeStyle) => setOverlay((o) => ({ ...o, ratingBadgeStyle }))}
            options={RATING_BADGE_STYLES}
            value={overlay.ratingBadgeStyle}
          />
        ) : null}
        {badgeMode ? (
          <SetupSegmentedField
            label="Scale"
            onChange={(ratingBadgeScale) => setOverlay((o) => ({ ...o, ratingBadgeScale }))}
            options={RATING_BADGE_SCALES}
            value={overlay.ratingBadgeScale}
          />
        ) : null}
        {badgeMode ? (
          <SetupSegmentedField
            label="Position"
            onChange={(ratingBadgePosition) => setOverlay((o) => ({ ...o, ratingBadgePosition }))}
            options={RATING_BADGE_POSITIONS}
            value={overlay.ratingBadgePosition}
          />
        ) : null}
        {landscape || badgeMode ? null : (
          <ScoreStylePicker
            onChange={(look) => setOverlay((o) => ({ ...o, look }))}
            value={overlay.look}
          />
        )}
        {badgeMode ? null : (
        <SetupOverlayField label="Source">
          <select
            className="polis-select w-full"
            onChange={(e) =>
              setOverlay((o) => ({
                ...o,
                ratingSource: e.target.value as RatingSource,
              }))
            }
            value={overlay.ratingSource}
          >
            {RATING_SOURCES.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </SetupOverlayField>
        )}
        {classic && !badgeMode ? (
          <SetupOverlayField label="Format">
            <select
              className="polis-select w-full"
              onChange={(e) => setOverlay((o) => ({ ...o, ratingStyle: e.target.value as RatingStyle }))}
              value={overlay.ratingStyle}
            >
              <option value="min">Star + score (★ 8.2)</option>
              <option value="score">Score (8.2)</option>
              <option value="votes">Score + votes</option>
            </select>
          </SetupOverlayField>
        ) : null}
        <SetupOverlayRange
          label="Size"
          max={LABEL_RANGE_MAX}
          min={LABEL_RANGE_MIN}
          onChange={(ratingFontSize) => setOverlay((o) => ({ ...o, ratingFontSize }))}
          value={overlay.ratingFontSize}
        />
{badgeMode ? null : (
        <SetupOverlayColor
          auto={overlay.ratingColor === "auto"}
          autoLabel={classic ? "Auto text color" : "Ring color follows the score"}
          color={overlay.ratingColor}
          onAutoChange={(auto) =>
            setOverlay((o) => ({
              ...o,
              ratingColor: auto ? "auto" : "#ffffff",
            }))
          }
          onColorChange={(ratingColor) => setOverlay((o) => ({ ...o, ratingColor }))}
        />
        )}
      {badgeMode && overlay.ratingBadgeStyle === "logo" ? (
          <p className="text-xs text-zinc-400 sm:col-span-2">{RATING_LOGO_NOTICE}</p>
        ) : null}
      </PosterPartRow>

      {landscape ? null : (
        <PosterPartRow
          enabled={{
            checked: overlay.genre,
            onChange: (genre) => setOverlay((o) => ({ ...o, genre })),
          }}
          name="Genre"
          onToggle={toggle("genre")}
          open={openPart === "genre"}
          part="genre"
          summary={genreSummary(overlay)}
        >
          <SetupSegmentedField
            label="Genres"
            onChange={(genreMode) => setOverlay((o) => ({ ...o, genreMode }))}
            options={GENRE_MODES}
            value={overlay.genreMode}
          />
          <SetupOverlayRange
            label="Size"
            max={LABEL_RANGE_MAX}
            min={LABEL_RANGE_MIN}
            onChange={(genreFontSize) => setOverlay((o) => ({ ...o, genreFontSize }))}
            value={overlay.genreFontSize}
          />
          <SetupOverlayColor
            auto={overlay.genreColor === "auto"}
            autoLabel="Match poster colors"
            color={overlay.genreColor}
            onAutoChange={(auto) =>
              setOverlay((o) => ({
                ...o,
                genreColor: auto ? "auto" : "#e4e4e7",
              }))
            }
            onColorChange={(genreColor) => setOverlay((o) => ({ ...o, genreColor }))}
          />
        </PosterPartRow>
      )}

      <PosterPartRow
        name="Artwork"
        onToggle={toggle("artwork")}
        open={openPart === "artwork"}
        part="artwork"
        startsGroup
        summary={artworkSummary(overlay, landscape)}
      >
        {landscape ? (
          <p className="text-sm text-zinc-400 sm:col-span-2">{LANDSCAPE_ARTWORK_NOTE}</p>
        ) : (
          <div className="sm:col-span-2">{props.artworkControls}</div>
        )}
      </PosterPartRow>

      <PosterPartRow
        name="Background shade"
        onToggle={toggle("shade")}
        open={openPart === "shade"}
        part="shade"
        summary={shadeSummary(overlay)}
      >
        <SetupSegmentedField
            label="Shade"
            onChange={(shade) => setOverlay((o) => ({ ...o, shade }))}
            options={SHADES}
            value={overlay.shade}
          />
        <SetupOverlayRange
          label="Behind labels"
          max={PILL_ALPHA_MAX}
          min={PILL_ALPHA_MIN}
          onChange={(pillAlpha) => setOverlay((o) => ({ ...o, pillAlpha }))}
          unit="%"
          value={overlay.pillAlpha}
        />
      </PosterPartRow>

      <PosterPartRow
        enabled={{
          checked: overlay.episodeStyle !== "off",
          onChange: (on) => setOverlay((o) => ({ ...o, episodeStyle: on ? "corner" : "off" })),
        }}
        name="Episode thumbnails"
        onToggle={toggle("episodes")}
        open={openPart === "episodes"}
        part="episodes"
        summary={episodeSummary(overlay)}
      >
        {overlay.episodeStyle === "off" ? null : (
          <>
            <SetupSegmentedField
              label="Style"
              onChange={(episodeStyle) => setOverlay((o) => ({ ...o, episodeStyle }))}
              options={EPISODE_STYLE_OPTIONS}
              value={overlay.episodeStyle}
            />
            <div aria-label="Show on each thumbnail" className="flex flex-wrap gap-2 sm:col-span-2" role="group">
              {EPISODE_PART_OPTIONS.map((option) => (
                <ChipToggle
                  key={option.value}
                  label={option.label}
                  onChange={(on) =>
                    setOverlay((o) => ({ ...o, episodeParts: toggleEpisodePart(o.episodeParts, option.value, on) }))
                  }
                  pressed={parseEpisodeParts(overlay.episodeParts).includes(option.value)}
                />
              ))}
            </div>
            <EpisodePreview overlay={overlay} />
          </>
        )}
      </PosterPartRow>
    </ul>
  );
}
