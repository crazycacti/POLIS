import { describe, expect, test } from "bun:test";

import { createConcurrencyLimit } from "@/lib/concurrency-limit";

describe("concurrency limit", () => {
  test("never runs more than the limit, and earlier turns go first", async () => {
    const limit = createConcurrencyLimit(2);
    const started: string[] = [];
    let active = 0;
    let peak = 0;
    const task = (name: string) => async () => {
      started.push(name);
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
    };
    await Promise.all([
      limit(task("second-1"), 2),
      limit(task("second-2"), 2),
      limit(task("second-3"), 2),
      limit(task("first-1"), 1),
      limit(task("first-2"), 1),
    ]);
    expect(peak).toBe(2);
    expect(started).toEqual(["second-1", "second-2", "first-1", "first-2", "second-3"]);
  });

  test("a failed task gives its place back", async () => {
    const limit = createConcurrencyLimit(1);
    await expect(limit(() => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await limit(async () => "ok")).toBe("ok");
  });
});
