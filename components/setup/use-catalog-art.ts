"use client";

import { useEffect, useState } from "react";

import { parseCatalogArt, type CatalogArt } from "@/lib/preview-catalog-art-list";

export function useCatalogArt(tmdbKey: string | null): CatalogArt | null {
  const [art, setArt] = useState<CatalogArt | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/preview/catalog-art", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tmdbKey ? { tmdbKey } : {}),
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { art?: unknown } | null) => {
        if (!controller.signal.aborted) setArt(parseCatalogArt(data?.art));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.warn("Catalog posters did not load.", error);
      });
    return () => controller.abort();
  }, [tmdbKey]);
  return art;
}
