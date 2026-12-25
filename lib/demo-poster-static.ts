import { posterDiskExtension } from "@/lib/poster-output-format";
import { POLIS_RENDERER_REVISION } from "@/lib/polis-renderer";
import { showcasePosterQueryString } from "@/lib/poster-query";

export const COMPARISON_POSTERS = [
  { id: "fallout-plain", caption: "Before", alt: "Fallout poster with the title only" },
  {
    id: "fallout-badges",
    caption: "After",
    alt: "Fallout poster with a Certified Fresh label, 4K and Dolby badges and an 8.3 rating",
  },
] as const;

export function staticDemoPosterSrc(demoId: string): string {
  const ext = posterDiskExtension();
  return `/demo-posters/${demoId}${ext}?r=${POLIS_RENDERER_REVISION}`;
}

export function showcaseDemoPosterQueryString(): string {
  return showcasePosterQueryString();
}

export function isShowcaseDemoPosterQuery(queryString: string): boolean {
  return queryString === showcasePosterQueryString();
}
