import { describe, expect, it, setSystemTime } from "bun:test";

import { CatalogResumePoints } from "@/lib/catalog-resume-points";

describe("CatalogResumePoints", () => {
  it("drops the least recently used point past the cap", () => {
    const points = new CatalogResumePoints<number>(2, 60_000);
    points.set("a", 1);
    points.set("b", 2);
    expect(points.get("a")).toBe(1);
    points.set("c", 3);
    expect(points.get("b")).toBeNull();
    expect(points.get("a")).toBe(1);
    expect(points.get("c")).toBe(3);
    expect(points.size).toBe(2);
  });

  it("forgets a point after its time to live", () => {
    const points = new CatalogResumePoints<number>(4, 1_000);
    try {
      setSystemTime(new Date("2026-12-03T00:00:00Z"));
      points.set("a", 1);
      setSystemTime(new Date("2026-12-03T00:00:02Z"));
      expect(points.get("a")).toBeNull();
      expect(points.size).toBe(0);
    } finally {
      setSystemTime();
    }
  });
});
