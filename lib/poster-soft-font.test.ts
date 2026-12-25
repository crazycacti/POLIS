import { describe, expect, test } from "bun:test";

import { measureSoftText, softCapHeight, softFontAvailable, softTextPath } from "@/lib/poster-soft-font";

describe("softTextPath", () => {
  test.skipIf(!softFontAvailable())("writes only finite coordinates for every score at every ring size", () => {
    for (const fontSize of [24, 39, 40.56, 43.68, 47.3, 75.68]) {
      for (const centerY of [662, 667, 672, 679, 680]) {
        for (let tenths = 0; tenths <= 100; tenths += 1) {
          const label = tenths === 100 ? "10" : (tenths / 10).toFixed(1);
          const x = 410 - measureSoftText(label, fontSize, 700) / 2;
          const placed = softTextPath(label, x, centerY + softCapHeight(fontSize, 700) / 2, fontSize, 700);
          expect(placed?.d).not.toMatch(/NaN|Infinity|e/);
        }
      }
    }
  });
});
