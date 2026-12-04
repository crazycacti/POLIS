import { describe, expect, test } from "bun:test";

import {
  episodeLabels,
  episodeOverlayVersion,
  isNewEpisode,
  parseEpisodeParts,
  parseEpisodeStyle,
  toggleEpisodePart,
  type EpisodeFacts,
} from "@/lib/episode-overlay";

const NOW = Date.parse("2026-12-04T12:00:00Z");

function facts(overrides: Partial<EpisodeFacts> = {}): EpisodeFacts {
  return {
    season: 2,
    episode: 5,
    title: "The Long Night",
    airDate: "2026-12-02",
    runtimeMin: 52,
    voteAverage: 8.37,
    voteCount: 40,
    episodeType: "standard",
    ...overrides,
  };
}

describe("episode overlay settings", () => {
  test("unknown styles fall back to off", () => {
    expect(parseEpisodeStyle("sparkles")).toBe("off");
    expect(parseEpisodeStyle(" Corner ")).toBe("corner");
  });

  test("missing parts use score and new, an empty list stays empty", () => {
    expect(parseEpisodeParts(null)).toEqual(["score", "new"]);
    expect(parseEpisodeParts("")).toEqual([]);
    expect(parseEpisodeParts("milestone,bogus,number")).toEqual(["number", "milestone"]);
  });

  test("toggling a part keeps a stable order", () => {
    expect(toggleEpisodePart("new,score", "number", true)).toBe("number,score,new");
    expect(toggleEpisodePart("number,score,new", "score", false)).toBe("number,new");
  });

  test("the version changes when the style or parts change", () => {
    const base = episodeOverlayVersion("corner", "score,new", "look=soft");
    expect(base).toMatch(/^[0-9a-f]{8}$/);
    expect(episodeOverlayVersion("band", "score,new", "look=soft")).not.toBe(base);
    expect(episodeOverlayVersion("corner", "score", "look=soft")).not.toBe(base);
    expect(episodeOverlayVersion("corner", "new,score", "look=soft")).toBe(base);
  });
});

describe("episode labels", () => {
  test("off draws nothing", () => {
    const labels = episodeLabels({ style: "off", parts: ["score", "new"], facts: facts(), now: NOW });
    expect(labels).toEqual({ number: null, score: null, tag: null, title: null, runtime: null });
  });

  test("corner tags show the rounded score and New within a week of airing", () => {
    const labels = episodeLabels({ style: "corner", parts: ["score", "new"], facts: facts(), now: NOW });
    expect(labels.score).toBe(8.4);
    expect(labels.tag).toBe("New");
    expect(labels.number).toBeNull();
    expect(labels.title).toBeNull();
  });

  test("New stops after seven days and never shows for unaired episodes", () => {
    expect(isNewEpisode("2026-11-28", NOW)).toBe(true);
    expect(isNewEpisode("2026-11-27", NOW)).toBe(false);
    expect(isNewEpisode("2026-12-10", NOW)).toBe(false);
    expect(isNewEpisode("not a date", NOW)).toBe(false);
  });

  test("a score without votes is hidden", () => {
    const labels = episodeLabels({
      style: "corner",
      parts: ["score"],
      facts: facts({ voteAverage: 7, voteCount: 0 }),
      now: NOW,
    });
    expect(labels.score).toBeNull();
  });

  test("a finale tag wins over New when milestones are on", () => {
    const labels = episodeLabels({
      style: "match",
      parts: ["new", "milestone"],
      facts: facts({ episodeType: "finale" }),
      now: NOW,
    });
    expect(labels.tag).toBe("Finale");
  });

  test("episode one of a season is a premiere, but not the specials season", () => {
    const parts = ["milestone"] as const;
    expect(episodeLabels({ style: "corner", parts, facts: facts({ episode: 1 }), now: NOW }).tag).toBe("Premiere");
    expect(episodeLabels({ style: "corner", parts, facts: facts({ season: 0, episode: 1 }), now: NOW }).tag).toBeNull();
  });

  test("the title band carries the title and runtime", () => {
    const labels = episodeLabels({ style: "band", parts: ["number"], facts: facts(), now: NOW });
    expect(labels.title).toBe("The Long Night");
    expect(labels.runtime).toBe("52 min");
    expect(labels.number).toBe("S2 E5");
  });
});
