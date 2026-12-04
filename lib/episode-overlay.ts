export type EpisodeStyle = "off" | "corner" | "band" | "match";

export type EpisodePart = "number" | "score" | "new" | "milestone";

export const EPISODE_STYLES: readonly EpisodeStyle[] = ["off", "corner", "band", "match"];

export const EPISODE_PARTS: readonly EpisodePart[] = ["number", "score", "new", "milestone"];

export const EPISODE_STYLE_DEFAULT: EpisodeStyle = "off";

export const EPISODE_PARTS_DEFAULT = "score,new";

export const EPISODE_NEW_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const EPISODE_MIN_VOTES = 1;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const HEX_RADIX = 16;
const VERSION_HEX_LENGTH = 8;

export function parseEpisodeStyle(raw: string | null | undefined): EpisodeStyle {
  const value = raw?.trim().toLowerCase();
  return EPISODE_STYLES.find((style) => style === value) ?? EPISODE_STYLE_DEFAULT;
}

export function parseEpisodeParts(raw: string | null | undefined): EpisodePart[] {
  if (raw == null) return parseEpisodeParts(EPISODE_PARTS_DEFAULT);
  const wanted = new Set(
    raw
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  );
  return EPISODE_PARTS.filter((part) => wanted.has(part));
}

export function serializeEpisodeParts(parts: readonly EpisodePart[]): string {
  return EPISODE_PARTS.filter((part) => parts.includes(part)).join(",");
}

export function toggleEpisodePart(current: string, part: EpisodePart, on: boolean): string {
  const parts = parseEpisodeParts(current).filter((existing) => existing !== part);
  return serializeEpisodeParts(on ? [...parts, part] : parts);
}

export type EpisodeFacts = {
  season: number;
  episode: number;
  title: string | null;
  airDate: string | null;
  runtimeMin: number | null;
  voteAverage: number | null;
  voteCount: number | null;
  episodeType: string | null;
};

export type EpisodeMilestone = "premiere" | "finale" | "midseason";

export type EpisodeLabels = {
  number: string | null;
  score: number | null;
  tag: "New" | "Premiere" | "Finale" | "Midseason finale" | null;
  title: string | null;
  runtime: string | null;
};

function airDateMs(raw: string | null): number | null {
  const date = raw?.trim();
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function isNewEpisode(airDate: string | null, now = Date.now()): boolean {
  const ms = airDateMs(airDate);
  if (ms == null) return false;
  const days = (now - ms) / MS_PER_DAY;
  return days >= 0 && days <= EPISODE_NEW_DAYS;
}

export function episodeMilestone(facts: Pick<EpisodeFacts, "season" | "episode" | "episodeType">): EpisodeMilestone | null {
  const type = facts.episodeType?.trim().toLowerCase();
  if (type === "finale") return "finale";
  if (type === "mid_season") return "midseason";
  if (facts.season >= 1 && facts.episode === 1) return "premiere";
  return null;
}

const MILESTONE_TAG: Record<EpisodeMilestone, EpisodeLabels["tag"]> = {
  premiere: "Premiere",
  finale: "Finale",
  midseason: "Midseason finale",
};

export function episodeScore(facts: Pick<EpisodeFacts, "voteAverage" | "voteCount">): number | null {
  const average = facts.voteAverage;
  if (average == null || !Number.isFinite(average) || average <= 0 || average > 10) return null;
  if ((facts.voteCount ?? 0) < EPISODE_MIN_VOTES) return null;
  return Math.round(average * 10) / 10;
}

function runtimeLabel(minutes: number | null): string | null {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return null;
  return `${Math.round(minutes)} min`;
}

export function episodeLabels(params: {
  style: EpisodeStyle;
  parts: readonly EpisodePart[];
  facts: EpisodeFacts;
  now?: number;
}): EpisodeLabels {
  const { style, parts, facts } = params;
  if (style === "off") return { number: null, score: null, tag: null, title: null, runtime: null };
  const milestone = parts.includes("milestone") ? episodeMilestone(facts) : null;
  const fresh = parts.includes("new") && isNewEpisode(facts.airDate, params.now);
  const tag = milestone ? MILESTONE_TAG[milestone] : fresh ? "New" : null;
  return {
    number: parts.includes("number") ? `S${facts.season} E${facts.episode}` : null,
    score: parts.includes("score") ? episodeScore(facts) : null,
    tag,
    title: style === "band" ? facts.title?.trim() || null : null,
    runtime: style === "band" ? runtimeLabel(facts.runtimeMin) : null,
  };
}

export function episodeLabelsActive(labels: EpisodeLabels): boolean {
  return Boolean(labels.number || labels.score != null || labels.tag || labels.title || labels.runtime);
}

export function episodeOverlayVersion(style: EpisodeStyle, parts: string, lookQuery: string): string {
  const input = [style, serializeEpisodeParts(parseEpisodeParts(parts)), lookQuery].join("\0");
  let hash = FNV_OFFSET;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return (hash >>> 0).toString(HEX_RADIX).padStart(VERSION_HEX_LENGTH, "0");
}
