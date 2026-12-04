import { describe, expect, test } from "bun:test";

import { catalogsUseMdblist, overlayUsesMdblist } from "@/lib/overlay-requirements";
import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";

const tmdbOnly = {
  trendTags: false,
  qualityTags: false,
  ageRating: false,
  rating: true,
  ratingSource: "tmdb" as const,
  ratingBadges: "",
};

describe("overlayUsesMdblist", () => {
  test("is false for a TMDB score with no MDBList parts", () => {
    expect(overlayUsesMdblist(tmdbOnly)).toBe(false);
    expect(overlayUsesMdblist({ ...tmdbOnly, rating: false, ratingSource: "average" })).toBe(false);
  });

  test("is true for trend, quality or age parts", () => {
    expect(overlayUsesMdblist({ ...tmdbOnly, trendTags: true })).toBe(true);
    expect(overlayUsesMdblist({ ...tmdbOnly, qualityTags: true })).toBe(true);
    expect(overlayUsesMdblist({ ...tmdbOnly, ageRating: true })).toBe(true);
  });

  test("is true when a rating badge site comes from MDBList even with a TMDB rating source", () => {
    expect(overlayUsesMdblist({ ...tmdbOnly, ratingBadges: "imdb,tmdb" })).toBe(true);
    expect(overlayUsesMdblist({ ...tmdbOnly, ratingBadges: "tmdb" })).toBe(false);
  });
});

describe("catalogsUseMdblist", () => {
  const tmdbRow: PolisCatalogDefinition = {
    id: "tmdb-trending",
    type: "movie",
    name: "Trending",
    provider: { kind: "tmdb", list: "trending" },
  };

  test("is true only when a catalog reads from MDBList", () => {
    expect(catalogsUseMdblist([tmdbRow])).toBe(false);
    expect(
      catalogsUseMdblist([
        tmdbRow,
        { id: "mdblist-watchlist-movie", type: "movie", name: "Watchlist", provider: { kind: "mdblist", list: "watchlist" } },
      ]),
    ).toBe(true);
  });
});
