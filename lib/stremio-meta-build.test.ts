import { describe, expect, test } from "bun:test";

import { buildStremioMetaRecord } from "@/lib/stremio-meta-build";
import type { ResolvedTitle } from "@/lib/tmdb-resolve";

function resolvedTitle(overrides: Partial<ResolvedTitle> = {}): ResolvedTitle {
  return {
    imdbId: "tt0000001",
    stremioType: "movie",
    title: "Test",
    overview: "",
    releaseYear: "2020",
    releaseInfo: "2020",
    releasedIso: null,
    lastAirDateIso: null,
    status: null,
    runtimeMinutes: null,
    posterPath: "/p.jpg",
    backdropPath: null,
    voteAverage: null,
    voteCount: null,
    genreNames: [],
    cast: ["Lead", "Second"],
    castMembers: [
      { name: "Lead", character: "Hero", profilePath: "/lead.jpg" },
      { name: "Second", character: null, profilePath: null },
    ],
    directors: [],
    country: null,
    tmdbNumericId: 1,
    tvdbId: null,
    logoPath: "/logo.png",
    certification: null,
    videos: null,
    ...overrides,
  };
}

describe("buildStremioMetaRecord", () => {
  test("uses the landscape shape when the poster query asks for it", () => {
    const meta = buildStremioMetaRecord(resolvedTitle(), "https://polis.test", undefined, "shape=landscape");
    expect(meta.posterShape).toBe("landscape");
    expect(String(meta.poster)).toContain("shape=landscape");
  });

  test("stays portrait without a shape", () => {
    const meta = buildStremioMetaRecord(resolvedTitle(), "https://polis.test", undefined, "logo=1");
    expect(meta.posterShape).toBe("poster");
  });

  test("sends the logo when the poster also draws it", () => {
    const meta = buildStremioMetaRecord(resolvedTitle(), "https://polis.test", undefined, "logo=1");
    expect(meta.logo).toBe("https://polis.test/logo/imdb/default/tt0000001.png");
  });

  test("omits the logo when the title has none", () => {
    const meta = buildStremioMetaRecord(resolvedTitle({ logoPath: null }), "https://polis.test", undefined, undefined);
    expect(meta.logo).toBeUndefined();
  });

  test("serves cast photos through POLIS and keeps plain cast names", () => {
    const meta = buildStremioMetaRecord(resolvedTitle(), "https://polis.test", undefined, undefined);
    expect(meta.cast).toEqual(["Lead", "Second"]);
    expect(meta.app_extras).toEqual({
      cast: [
        { name: "Lead", character: "Hero", photo: "https://polis.test/cast/tmdb/lead.jpg" },
        { name: "Second" },
      ],
    });
  });

  test("leaves out a cast photo whose path is not a plain TMDB file name", () => {
    const resolved = resolvedTitle();
    resolved.castMembers = [{ name: "Odd", character: null, profilePath: "/../etc/passwd.jpg" }];
    const meta = buildStremioMetaRecord(resolved, "https://polis.test", undefined, undefined);
    expect(meta.app_extras).toEqual({ cast: [{ name: "Odd" }] });
    expect(JSON.stringify(meta)).not.toContain("image.tmdb.org");
  });

  test("does not label the TMDB vote average as an IMDb rating", () => {
    const meta = buildStremioMetaRecord(resolvedTitle({ voteAverage: 7.4 }), "https://polis.test", undefined, undefined);
    expect(meta.imdbRating).toBeUndefined();
  });

  test("leaves out app_extras when there is no cast", () => {
    const meta = buildStremioMetaRecord(
      resolvedTitle({ cast: [], castMembers: [] }),
      "https://polis.test",
      undefined,
      undefined,
    );
    expect(meta.app_extras).toBeUndefined();
  });
});

describe("episode thumbnails in series meta", () => {
  const series = () =>
    resolvedTitle({
      stremioType: "series",
      videos: [
        {
          id: "tt0000001:1:2",
          title: "Two",
          season: 1,
          episode: 2,
          thumbnail: "https://image.tmdb.org/t/p/w780/still.jpg",
        },
      ],
    });

  test("keeps the direct still when episode overlays are off", () => {
    const meta = buildStremioMetaRecord(series(), "https://polis.test", undefined, "logo=1", "cfg123");
    const videos = meta.videos as { thumbnail: string }[];
    expect(videos[0]?.thumbnail).toBe("https://image.tmdb.org/t/p/w780/still.jpg");
  });

  test("points thumbnails at the profile's episode route when overlays are on", () => {
    const meta = buildStremioMetaRecord(series(), "https://polis.test/", undefined, "ep=corner&ep_parts=score", "cfg123");
    const videos = meta.videos as { thumbnail: string }[];
    expect(videos[0]?.thumbnail).toMatch(
      /^https:\/\/polis\.test\/cfg123\/episode\/imdb\/tt0000001\/1\/2\.jpg\?v=[0-9a-f]{8}$/,
    );
    expect(String(meta.poster)).not.toContain("ep=");
  });

  test("needs a profile to rewrite thumbnails", () => {
    const meta = buildStremioMetaRecord(series(), "https://polis.test", undefined, "ep=corner", null);
    const videos = meta.videos as { thumbnail: string }[];
    expect(videos[0]?.thumbnail).toBe("https://image.tmdb.org/t/p/w780/still.jpg");
  });
});
