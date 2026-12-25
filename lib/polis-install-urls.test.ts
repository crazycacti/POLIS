import { describe, expect, it } from "bun:test";

import {
  STREMIO_MANIFEST_PATH,
  addonDeepLink,
  addonWebInstallUrl,
  configConfigurePath,
  configStremioManifestPath,
  polisConfigureUrl,
  stremioLegacyInstallUrl,
  stremioUserInstallUrl,
} from "@/lib/polis-install-urls";

describe("stremioUserInstallUrl", () => {
  it("ends with /manifest.json per Stremio HTTP transport", () => {
    const url = stremioUserInstallUrl("https://polis.example", "S7GfELZtKorB8QsuUrKP");
    expect(url).toBe("https://polis.example/S7GfELZtKorB8QsuUrKP/manifest.json");
    expect(url.endsWith(STREMIO_MANIFEST_PATH)).toBe(true);
    expect(url).not.toContain("manifest.full.json");
  });

  it("configStremioManifestPath uses manifest.json only", () => {
    expect(configStremioManifestPath("abc")).toBe("/abc/manifest.json");
  });

  it("legacy root install uses manifest.json", () => {
    expect(stremioLegacyInstallUrl("https://polis.example")).toBe(
      "https://polis.example/manifest.json",
    );
  });

  it("configConfigurePath uses per-profile configure route", () => {
    expect(configConfigurePath("abc")).toBe("/abc/configure");
    expect(polisConfigureUrl("https://polis.example", "abc")).toBe(
      "https://polis.example/abc/configure",
    );
  });
});

it("addon links open the app only for https installs", () => {
  expect(addonDeepLink("https://polis.example/abc/manifest.json")).toBe("stremio://polis.example/abc/manifest.json");
  expect(addonDeepLink("http://localhost:3000/abc/manifest.json")).toBeNull();
  expect(addonWebInstallUrl("https://polis.example/a/manifest.json")).toContain("addon=https%3A%2F%2Fpolis.example");
});
