import { describe, expect, test } from "bun:test";

import { episodeFactsFromSeason, safeTmdbStillPath } from "@/lib/tmdb-episode-facts";

describe("episodeFactsFromSeason", () => {
  const season = {
    episodes: [
      { episode_number: 1, name: "Pilot", still_path: "/a1.jpg", vote_average: 7.9, vote_count: 12 },
      {
        episode_number: 2,
        name: " Second ",
        air_date: "2026-12-01",
        runtime: 48,
        vote_average: 8.1,
        vote_count: 3,
        episode_type: "finale",
        still_path: "/b2.jpg",
      },
    ],
  };

  test("picks the asked episode and reads its fields", () => {
    expect(episodeFactsFromSeason(season, 3, 2)).toEqual({
      season: 3,
      episode: 2,
      title: "Second",
      airDate: "2026-12-01",
      runtimeMin: 48,
      voteAverage: 8.1,
      voteCount: 3,
      episodeType: "finale",
      stillPath: "/b2.jpg",
    });
  });

  test("returns null for a missing episode or a malformed payload", () => {
    expect(episodeFactsFromSeason(season, 3, 9)).toBeNull();
    expect(episodeFactsFromSeason({ episodes: "nope" }, 1, 1)).toBeNull();
    expect(episodeFactsFromSeason(null, 1, 1)).toBeNull();
  });

  test("ignores fields of the wrong type", () => {
    const facts = episodeFactsFromSeason({ episodes: [{ episode_number: 1, vote_average: "9", runtime: null }] }, 1, 1);
    expect(facts?.voteAverage).toBeNull();
    expect(facts?.runtimeMin).toBeNull();
    expect(facts?.title).toBeNull();
  });
});

describe("safeTmdbStillPath", () => {
  test("accepts TMDB image paths only", () => {
    expect(safeTmdbStillPath("/abcDEF123.jpg")).toBe("/abcDEF123.jpg");
    expect(safeTmdbStillPath("/../etc/passwd")).toBeNull();
    expect(safeTmdbStillPath("//evil.example/x.jpg")).toBeNull();
    expect(safeTmdbStillPath("/a.jpg?x=1")).toBeNull();
    expect(safeTmdbStillPath(42)).toBeNull();
  });
});
