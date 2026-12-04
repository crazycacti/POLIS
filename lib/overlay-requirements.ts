import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";
import type { PosterOverlayQuery } from "@/lib/poster-query";
import { parseRatingBadgeSources } from "@/lib/ratings";

type MdblistOverlayFields = Pick<
  PosterOverlayQuery,
  "trendTags" | "qualityTags" | "ageRating" | "rating" | "ratingSource" | "ratingBadges"
>;

export function overlayUsesMdblist(overlay: MdblistOverlayFields): boolean {
  if (overlay.trendTags || overlay.qualityTags || overlay.ageRating) return true;
  if (!overlay.rating) return false;
  if (parseRatingBadgeSources(overlay.ratingBadges).some((source) => source !== "tmdb")) return true;
  return overlay.ratingSource !== "tmdb";
}

export function catalogsUseMdblist(catalogs: readonly PolisCatalogDefinition[]): boolean {
  return catalogs.some((catalog) => catalog.provider.kind === "mdblist");
}

export function hasMdblistCredential(
  serverKey: boolean,
  browserKey: string | null | undefined,
): boolean {
  return serverKey || Boolean(browserKey?.trim());
}
