import { describe, expect, test } from "bun:test";

import { hasRequiredSetupKeys } from "@/lib/setup-required-keys";

const none = {
  hasServerTmdb: false,
  hasProfileTmdb: false,
  tmdbInput: "",
  hasServerMdblist: false,
  hasProfileMdblist: false,
  mdblistInput: "",
  needsMdblist: true,
};

describe("hasRequiredSetupKeys", () => {
  test("is false with no server, profile or browser keys", () => {
    expect(hasRequiredSetupKeys(none)).toBe(false);
  });

  test("counts keys stored on the saved profile when the browser has none", () => {
    expect(
      hasRequiredSetupKeys({ ...none, hasProfileTmdb: true, hasProfileMdblist: true }),
    ).toBe(true);
  });

  test("still needs both services when the profile stores only one", () => {
    expect(hasRequiredSetupKeys({ ...none, hasProfileTmdb: true })).toBe(false);
    expect(
      hasRequiredSetupKeys({ ...none, hasProfileTmdb: true, mdblistInput: "browser-key" }),
    ).toBe(true);
  });

  test("needs only TMDB when the look and catalogs do not use MDBList", () => {
    expect(hasRequiredSetupKeys({ ...none, tmdbInput: "a".repeat(32), needsMdblist: false })).toBe(true);
    expect(hasRequiredSetupKeys({ ...none, needsMdblist: false })).toBe(false);
  });
});
