import { describe, expect, test } from "bun:test";
import sharp from "sharp";

import { parseCustomBadges } from "@/lib/custom-badges";
import { parsePosterOverlayQuery, POSTER_OVERLAY_DEFAULTS, serializePosterQuery } from "@/lib/poster-query";
import { measureSoftText, softFontAvailable } from "@/lib/poster-soft-font";
import { labelTextPx, scoreTextPx } from "@/lib/poster-type-scale";
import {
  capsuleAt,
  fitBadgeRow,
  fitTopRow,
  logoLegibleShare,
  logoScrimAlpha,
  POSTER_TOP_ROW_MIN_SCALE,
  RATING_BADGE_SCALE,
  ratingCapsuleAt,
  renderSoftPoster,
  topTabAt,
} from "@/lib/render-poster-soft";

describe("poster look options", () => {
  test("soft and medium logo are the defaults and survive a round trip", () => {
    const parsed = parsePosterOverlayQuery(new URLSearchParams());
    expect(parsed.look).toBe("soft");
    expect(parsed.logoSize).toBe("medium");
    const again = parsePosterOverlayQuery(
      new URLSearchParams(serializePosterQuery({ ...parsed, look: "classic", logoSize: "large" })),
    );
    expect(again.look).toBe("classic");
    expect(again.logoSize).toBe("large");
  });

  test("unknown values fall back to the defaults", () => {
    const parsed = parsePosterOverlayQuery(new URLSearchParams("look=neon&logo_size=huge"));
    expect(parsed.look).toBe("soft");
    expect(parsed.logoSize).toBe("medium");
  });
});

describe("renderSoftPoster", () => {
  test("renders a 500x750 poster with or without a rating", async () => {
    if (!softFontAvailable()) return;
    const art = await sharp({
      create: { width: 600, height: 900, channels: 3, background: "#335577" },
    })
      .png()
      .toBuffer();
    const overlay = parsePosterOverlayQuery(new URLSearchParams("trend=1"));
    for (const ratingValueTen of [8.4, null]) {
      const out = await renderSoftPoster({
        imageBuffer: art,
        artTextless: true,
        overlay,
        genreNames: ["Science Fiction"],
        ratingValueTen,
        ratingColorSource: "imdb",
        trendBadges: [{ text: "Top 10 today", kind: "trend" }],
        qualityMarkIds: [],
        ageBadge: null,
        logoPath: null,
      });
      expect(out).not.toBeNull();
      const meta = await sharp(out!).metadata();
      expect(meta.width).toBe(500);
      expect(meta.height).toBe(750);
    }
  });

  test.skipIf(!softFontAvailable())("the quality mark size setting changes the marks", async () => {
    const art = await sharp({ create: { width: 500, height: 750, channels: 3, background: "#556677" } })
      .png()
      .toBuffer();
    const render = (query: string) =>
      renderSoftPoster({
        imageBuffer: art,
        artTextless: true,
        overlay: parsePosterOverlayQuery(new URLSearchParams(query)),
        genreNames: [],
        ratingValueTen: null,
        ratingColorSource: null,
        trendBadges: [],
        qualityMarkIds: ["4k"],
        ageBadge: { text: "PG-13", kind: "age" },
        logoPath: null,
      });
    const markedRows = async (buf: Buffer | null) => {
      if (!buf) throw new Error("poster did not render");
      const { data, info } = await sharp(buf).extract({ left: 0, top: 0, width: 500, height: 200 }).raw().toBuffer({ resolveWithObject: true });
      const rows = new Set<number>();
      for (let i = 0; i < data.length; i += info.channels) {
        const changed = Math.abs((data[i] ?? 0) - 0x55) > 24 || Math.abs((data[i + 2] ?? 0) - 0x77) > 24;
        if (changed) rows.add(Math.floor(i / info.channels / info.width));
      }
      return rows.size;
    };
    const small = await markedRows(await render("quality=1&age=1&rating=0&mark_font=30"));
    const large = await markedRows(await render("quality=1&age=1&rating=0&mark_font=72"));
    expect(large).toBeGreaterThan(small);
  });

  test.skipIf(!softFontAvailable())("draws a top right custom badge below the top right rating badges", async () => {
    const art = await sharp({ create: { width: 500, height: 750, channels: 3, background: "#6a7a8a" } })
      .png()
      .toBuffer();
    const customBadges =
      parseCustomBadges([{ text: "Rewatch", icon: "heart", corner: "top-right", color: "#111111", background: "#fbbf24" }]) ?? [];
    const render = (withCustom: boolean) =>
      renderSoftPoster({
        imageBuffer: art,
        artTextless: true,
        overlay: parsePosterOverlayQuery(new URLSearchParams("trend=0&rating_badges=imdb&rating_position=top")),
        genreNames: [],
        ratingValueTen: 8.6,
        ratingColorSource: "imdb",
        ratingBadges: [{ source: "imdb", text: "IMDb 8.6", value: "8.6" }],
        customBadges: withCustom ? customBadges : [],
        trendBadges: [],
        qualityMarkIds: [],
        ageBadge: null,
        logoPath: null,
      });
    const raw = async (buf: Buffer | null, top: number, height: number) => {
      if (!buf) throw new Error("poster did not render");
      return sharp(buf).extract({ left: 250, top, width: 250, height }).raw().toBuffer();
    };
    const meanDifference = (a: Buffer, b: Buffer) => {
      let total = 0;
      for (let i = 0; i < a.length; i += 1) total += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
      return total / a.length;
    };
    const without = await render(false);
    const withCustom = await render(true);
    const ratingArea = meanDifference(await raw(withCustom, 0, 60), await raw(without, 0, 60));
    const belowArea = meanDifference(await raw(withCustom, 72, 110), await raw(without, 72, 110));
    expect(ratingArea).toBeLessThan(1);
    expect(belowArea).toBeGreaterThan(5);
  });

  test.skipIf(!softFontAvailable())("top right rating badges leave the bottom of the poster as it is without badges", async () => {
    const art = await sharp({ create: { width: 500, height: 750, channels: 3, background: "#7a8899" } })
      .png()
      .toBuffer();
    const render = (query: string, withBadges: boolean) =>
      renderSoftPoster({
        imageBuffer: art,
        artTextless: true,
        overlay: parsePosterOverlayQuery(new URLSearchParams(query)),
        genreNames: [],
        ratingValueTen: 8.6,
        ratingColorSource: "imdb",
        ratingBadges: withBadges
          ? [
              { source: "imdb", text: "IMDb 8.6", value: "8.6" },
              { source: "tomatoes", text: "RT 99%", value: "99%" },
            ]
          : [],
        trendBadges: [],
        qualityMarkIds: [],
        ageBadge: null,
        logoPath: null,
      });
    const bottomHalf = async (buf: Buffer | null) => {
      if (!buf) throw new Error("poster did not render");
      return sharp(buf).extract({ left: 0, top: 375, width: 500, height: 375 }).raw().toBuffer();
    };
    const top = await render("trend=0&rating_badges=imdb,tomatoes&rating_position=top", true);
    const bottom = await render("trend=0&rating_badges=imdb,tomatoes", true);
    const none = await render("trend=0&rating=0", false);
    expect((await bottomHalf(top)).equals(await bottomHalf(none))).toBe(true);
    expect((await bottomHalf(bottom)).equals(await bottomHalf(none))).toBe(false);
  });
});

describe("logoScrimAlpha", () => {
  test("leaves light logos on dark art alone", () => {
    expect(logoScrimAlpha(0.9, 0.05)).toBe(0);
  });

  test("darkens bright art behind a white logo enough for 3:1, capped", () => {
    const alpha = logoScrimAlpha(1, 0.8);
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThanOrEqual(0.6);
    expect(logoScrimAlpha(1, 0.4)).toBeLessThan(alpha);
  });

  test("never scrims dark logos", () => {
    expect(logoScrimAlpha(0.1, 0.9)).toBe(0);
  });
});

describe("logoLegibleShare", () => {
  const sample = (logo: number[], backdrop: number[]) => ({
    logoLum: Float64Array.from(logo),
    weight: Float64Array.from(logo.map(() => 1)),
    backdropLum: Float64Array.from(backdrop),
  });

  test("counts a white logo on dark art as fully legible", () => {
    expect(logoLegibleShare(sample([1, 1], [0.02, 0.03]), 0)).toBe(1);
  });

  test("catches the dark half of a two-tone logo on dark art", () => {
    expect(logoLegibleShare(sample([0.02, 1], [0.03, 0.03]), 0)).toBe(0.5);
  });

  test("credits the scrim when it darkens bright art", () => {
    const bright = sample([1], [0.5]);
    expect(logoLegibleShare(bright, 0)).toBe(0);
    expect(logoLegibleShare(bright, 0.6)).toBe(1);
  });
});

// Stremio skips poster images over 100 KB, so the busiest look must stay under it.
const STREMIO_POSTER_MAX_BYTES = 100 * 1024;

describe("poster size", () => {
  test("every sample title stays under the poster size limit with all options on", async () => {
    if (!softFontAvailable()) return;
    const { DEMO_TITLES } = await import("@/lib/demo-catalog");
    const { loadDemoArtBuffer } = await import("@/lib/demo-art-cache");
    const overlay = parsePosterOverlayQuery(
      new URLSearchParams("genre=1&rating=1&trend=1&quality=1&age=1&logo=0"),
    );
    for (const demo of DEMO_TITLES) {
      const art = await loadDemoArtBuffer(demo.id);
      expect(art).not.toBeNull();
      const out = await renderSoftPoster({
        imageBuffer: art!,
        artTextless: demo.artTextless,
        overlay,
        genreNames: demo.genreNames,
        ratingValueTen: demo.voteAverage,
        ratingColorSource: "average",
        trendBadges: demo.trendText ? [{ text: demo.trendText, kind: "trend" }] : [],
        qualityMarkIds: demo.qualityMarkIds,
        ageBadge: demo.ageLabel ? { text: demo.ageLabel, kind: "age" } : null,
        logoPath: null,
      });
      expect(out!.length).toBeLessThan(STREMIO_POSTER_MAX_BYTES);
    }
  });
});

describe("fitTopRow", () => {
  const text = (width: number) => ({ kind: "text" as const, text: "x", width });

  test("keeps everything at full size when it fits", () => {
    if (!softFontAvailable()) return;
    const row = fitTopRow({ label: "Top Rated", items: [text(30)], fs: 29, w: 500, padX: 40 });
    expect(row.fs).toBe(29);
    expect(row.items).toHaveLength(1);
  });

  test("never runs wider than the poster, dropping the last marks first", () => {
    if (!softFontAvailable()) return;
    const items = [text(60), text(60), text(60), text(60), text(60)];
    const row = fitTopRow({ label: "Golden Globe Winner", items, fs: 29, w: 500, padX: 40 });
    expect(row.items.length).toBeLessThan(items.length);
    expect(row.fs).toBeGreaterThanOrEqual(Math.round(29 * 0.75));
    expect(row.itemsWidth).toBeLessThanOrEqual(500 - 80);
  });

  test.skipIf(!softFontAvailable())("sizes the marks on their own and shrinks both sizes together when the row is too wide", () => {
    const fits = fitTopRow({ label: "New", items: [text(20)], fs: 20, itemsFs: 40, w: 500, padX: 40 });
    expect(fits.fs).toBe(20);
    expect(fits.itemsFs).toBe(40);
    const tight = fitTopRow({ label: "Golden Globe Winner", items: [text(120), text(120)], fs: 29, itemsFs: 58, w: 500, padX: 40 });
    expect(tight.itemsFs / tight.fs).toBeCloseTo(2, 1);
    expect(tight.itemsWidth).toBeLessThanOrEqual(500 - 80);
  });
});

describe("classic score pill", () => {
  test("ends at the right inset and grows to fit the star", () => {
    const plain = ratingCapsuleAt({ valueTen: 8.4, fs: 30, right: 460, centerY: 700, star: false });
    const starred = ratingCapsuleAt({ valueTen: 8.4, fs: 30, right: 460, centerY: 700, star: true });
    expect(plain.rect.left + plain.rect.width).toBe(460);
    expect(starred.rect.left + starred.rect.width).toBe(460);
    expect(starred.rect.width).toBeGreaterThan(plain.rect.width);
    expect(starred.text).toBe("8.4");
  });
});

describe("long top labels", () => {
  test.skipIf(!softFontAvailable())("the longest label is never cut, even at TV text size", () => {
    for (const fs of [35, 42, 56]) {
      const label = "Golden Globe Nominee";
      const row = fitTopRow({ label, items: [], fs, w: 500, padX: 40 });
      expect(topTabAt(label, row.fs, 500, 420)?.text).toBe(label);
    }
  });
});

async function renderOn(art: Buffer, query: string, extra: Partial<Parameters<typeof renderSoftPoster>[0]> = {}) {
  const out = await renderSoftPoster({
    imageBuffer: art,
    artTextless: true,
    overlay: parsePosterOverlayQuery(new URLSearchParams(query)),
    genreNames: [],
    ratingValueTen: null,
    ratingColorSource: "imdb",
    trendBadges: [],
    qualityMarkIds: [],
    ageBadge: null,
    logoPath: null,
    ...extra,
  });
  return sharp(out!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

describe("default sizes on the poster", () => {
  test.skipIf(!softFontAvailable())("the top label stays readable on art that is half white and half black", async () => {
    const black = await sharp({ create: { width: 250, height: 750, channels: 3, background: "#000" } }).png().toBuffer();
    const art = await sharp({ create: { width: 500, height: 750, channels: 3, background: "#fff" } })
      .composite([{ input: black, left: 250, top: 0 }])
      .png()
      .toBuffer();
    const { data, info } = await renderOn(art, "trend=1&logo=0&rating=0", {
      trendBadges: [{ text: "Certified Fresh", kind: "trend" }],
    });
    const behindLabel = Array.from({ length: 60 }, (_, x) => data[(5 * info.width + 175 + x) * info.channels]!);
    expect(Math.max(...behindLabel)).toBeLessThanOrEqual(128);
  });

  test.skipIf(!softFontAvailable())("a label, two marks and an age rating all fit", () => {
    const fs = labelTextPx(500, POSTER_OVERLAY_DEFAULTS, "trendFontSize");
    const items = ["4K", "HDR", "TV-MA"].map((text) => ({
      kind: "text" as const,
      text,
      width: measureSoftText(text, fs, 600),
    }));
    const row = fitTopRow({ label: "Certified Fresh", items, fs, minScale: POSTER_TOP_ROW_MIN_SCALE, w: 500, padX: 40 });
    expect(row.items).toHaveLength(3);
  });

  test.skipIf(!softFontAvailable())("three site scores all fit beside each other", () => {
    const fs = Math.round(scoreTextPx(500, POSTER_OVERLAY_DEFAULTS) * RATING_BADGE_SCALE);
    const boxes = ["IMDb 8.4", "RT 93%", "TMDB 8.4"].map((text) => ({ width: capsuleAt(text, fs, 0, 0, 420)!.rect.width }));
    expect(fitBadgeRow(boxes, 10, 420)).toHaveLength(3);
  });
});

describe("unusual source art", () => {
  test.skipIf(!softFontAvailable())("grayscale and half transparent art still make an opaque poster", async () => {
    const plain = sharp({ create: { width: 500, height: 750, channels: 3, background: "#8090a0" } });
    const gray = await plain.clone().grayscale().toColourspace("b-w").png().toBuffer();
    const transparent = await plain.clone().ensureAlpha(0.5).png().toBuffer();
    for (const art of [gray, transparent]) {
      const { info } = await renderOn(art, "trend=1&logo=0", {
        trendBadges: [{ text: "Certified Fresh", kind: "trend" }],
        ratingValueTen: 8.4,
      });
      expect([info.width, info.height, info.channels]).toEqual([500, 750, 3]);
    }
  });
});
