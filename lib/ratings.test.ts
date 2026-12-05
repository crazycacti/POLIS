import { describe, expect, test } from "bun:test";

import {
  buildRatingBadges,
  collectMdblistRatings,
  computeAverageScore,
  mergeRatingScores,
  ratingBadgeText,
  resolveRatingDisplay,
} from "@/lib/ratings";

function label(source: Parameters<typeof resolveRatingDisplay>[0], ratings: unknown) {
  return resolveRatingDisplay(source, collectMdblistRatings({ ratings }), null, "score")?.label ?? null;
}

describe("rating scale", () => {
  test("converts letterboxd and rogerebert once", () => {
    expect(label("letterboxd", [{ source: "letterboxd", value: 2 }])).toBe("4.0");
    expect(label("letterboxd", [{ source: "letterboxd", value: 4.2 }])).toBe("8.4");
    expect(label("rogerebert", [{ source: "rogerebert", value: 1.5 }])).toBe("3.8");
  });

  test("reads low percentages as percentages", () => {
    expect(label("tomatoes", [{ source: "tomatoes", value: 7 }])).toBe("0.7");
    expect(label("metacritic", [{ source: "metacritic", value: 81 }])).toBe("8.1");
    expect(label("trakt", [{ source: "trakt", value: 9 }])).toBe("0.9");
  });

  test("keeps ten-point sources as they are", () => {
    expect(label("imdb", [{ source: "imdb", value: 7.4 }])).toBe("7.4");
    expect(label("metacriticuser", [{ source: "metacriticuser", value: 6.1 }])).toBe("6.1");
  });

  test("falls back to the normalized score and caps at ten", () => {
    expect(label("letterboxd", [{ source: "letterboxd", value: null, score: 70 }])).toBe("7.0");
    expect(label("imdb", [{ source: "imdb", value: 140 }])).toBe("10.0");
  });

  test("averages values already on the ten-point scale", () => {
    const scores = collectMdblistRatings({
      ratings: [
        { source: "letterboxd", value: 2 },
        { source: "tomatoes", value: 7 },
        { source: "imdb", value: 3.1 },
      ],
    });
    const average = resolveRatingDisplay("average", scores, null, "score");
    expect(average?.label).toBe("2.6");
  });

  test("skips missing and zero ratings", () => {
    const scores = collectMdblistRatings({
      ratings: [
        { source: "tomatoes", value: 0 },
        { source: "imdb", value: null },
      ],
    });
    expect(scores).toEqual({});
    expect(resolveRatingDisplay("average", mergeRatingScores(scores, null), null, "score")).toBeNull();
  });
});

const shawshankRows = [
  { source: "imdb", value: 9.3, score: 93, votes: 3270710 },
  { source: "metacritic", value: 82, score: 82, votes: 22 },
  { source: "metacriticuser", value: 9.2, score: 92, votes: 2286 },
  { source: "trakt", value: 91, score: 91, votes: 50201 },
  { source: "tomatoes", value: 89, score: 89, votes: 147 },
  { source: "popcorn", value: 98, score: 98, votes: 250000 },
  { source: "tmdb", value: 87, score: 87, votes: 32002 },
  { source: "letterboxd", value: 4.6, score: 92, votes: 3292577 },
  { source: "rogerebert", value: 3.5, score: null, votes: null },
  { source: "myanimelist", value: null, score: null, votes: null },
];

describe("mdblist response", () => {
  test("reads popcorn as the rotten tomatoes audience score", () => {
    const scores = collectMdblistRatings({ ratings: shawshankRows });
    expect(scores.tomatoesaudience).toBeCloseTo(9.8);
    expect(buildRatingBadges(["tomatoesaudience"], scores)[0]?.text).toBe("RT Audience 98%");
  });

  test("reads the tmdb row as a percentage even when it is below ten", () => {
    expect(collectMdblistRatings({ ratings: [{ source: "tmdb", value: 87 }] }).tmdb).toBeCloseTo(8.7);
    expect(collectMdblistRatings({ ratings: [{ source: "tmdb", value: 9 }] }).tmdb).toBeCloseTo(0.9);
  });

  test("keeps a tmdb vote from mdblist over the tmdb api vote", () => {
    const scores = mergeRatingScores(collectMdblistRatings({ ratings: [{ source: "tmdb", value: 87 }] }), 8.712);
    expect(scores.tmdb).toBeCloseTo(8.7);
  });

  test("average counts each source once and leaves out the mdblist score", () => {
    const scores = collectMdblistRatings({ score: 40, ratings: shawshankRows });
    expect(scores.mdblist).toBeCloseTo(4);
    const expected = (9.3 + 8.2 + 9.2 + 9.1 + 8.9 + 9.8 + 8.7 + 9.2 + 8.75) / 9;
    expect(computeAverageScore(scores)).toBeCloseTo(expected);
    expect(resolveRatingDisplay("average", scores, null, "score")?.label).toBe(expected.toFixed(1));
  });

  test("average uses the mdblist score when it is the only one", () => {
    expect(computeAverageScore({ mdblist: 7.2 })).toBeCloseTo(7.2);
    expect(computeAverageScore({})).toBeNull();
  });
});

describe("rating badges", () => {
  const scores = collectMdblistRatings({ score: 89, ratings: shawshankRows });

  test("show each source on its own scale", () => {
    const sources = ["imdb", "tomatoes", "tomatoesaudience", "metacritic", "letterboxd", "trakt", "tmdb", "mdblist"] as const;
    expect(sources.map((source) => ratingBadgeText(source, scores[source] ?? Number.NaN))).toEqual([
      "IMDb 9.3",
      "RT 89%",
      "RT Audience 98%",
      "MC 82",
      "LB 4.6",
      "Trakt 91%",
      "TMDB 8.7",
      "MDBList 89",
    ]);
  });

  test("show every source out of ten when asked", () => {
    expect(ratingBadgeText("letterboxd", scores.letterboxd ?? Number.NaN, "ten")).toBe("LB 9.2");
    expect(ratingBadgeText("metacritic", scores.metacritic ?? Number.NaN, "ten")).toBe("MC 8.2");
  });
});
