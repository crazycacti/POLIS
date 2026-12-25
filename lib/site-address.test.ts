import { afterEach, expect, mock, test } from "bun:test";

import { metadata as creditsMetadata } from "@/app/credits/page";
import { metadata as privacyMetadata } from "@/app/privacy/page";
import robots, { dynamic as robotsRendering } from "@/app/robots";
import sitemap, { dynamic as sitemapRendering } from "@/app/sitemap";

const original = process.env.POLIS_PUBLIC_URL;

afterEach(() => {
  if (original === undefined) delete process.env.POLIS_PUBLIC_URL;
  else process.env.POLIS_PUBLIC_URL = original;
});

test("search engines get the address the server runs with, not the one it was built with", () => {
  process.env.POLIS_PUBLIC_URL = "https://posters.example.com/";

  expect(robotsRendering).toBe("force-dynamic");
  expect(sitemapRendering).toBe("force-dynamic");
  expect(robots().sitemap).toBe("https://posters.example.com/sitemap.xml");
  expect(sitemap().map((entry) => entry.url)).toEqual([
    "https://posters.example.com/",
    "https://posters.example.com/configure",
    "https://posters.example.com/privacy",
    "https://posters.example.com/credits",
  ]);
});

test("privacy and credits name their own page instead of the homepage", () => {
  expect(privacyMetadata.alternates?.canonical).toBe("/privacy");
  expect(creditsMetadata.alternates?.canonical).toBe("/credits");
});

test("pages render with the running server's address", async () => {
  const font = () => ({ variable: "" });
  mock.module("next/font/google", () => ({ Geist: font, Geist_Mono: font }));

  const layout = await import("@/app/layout");

  expect(layout.dynamic).toBe("force-dynamic");
});
