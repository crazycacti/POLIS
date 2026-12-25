import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/site-seo";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();

  return [
    {
      url: new URL("/", base).href,
      changeFrequency: "monthly",
      priority: 1,
    },
    {
      url: new URL("/configure", base).href,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: new URL("/privacy", base).href,
      changeFrequency: "yearly",
      priority: 0.3,
    },
    {
      url: new URL("/credits", base).href,
      changeFrequency: "yearly",
      priority: 0.1,
    },
  ];
}
