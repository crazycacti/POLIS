import Link from "next/link";

import { PolisLogo } from "@/components/polis-logo";
import { SiteSupportLinks } from "@/components/site-support-links";

export function SiteNav() {
  return (
    <nav className="border-b border-white/10 bg-black/50 backdrop-blur-xs">
      <div className="polis-page-row mx-auto flex items-center justify-between gap-4 px-4 py-3 sm:gap-6 sm:px-6">
        <Link
          className="inline-flex h-10 items-center transition-opacity hover:opacity-90 sm:h-7"
          href="/"
          prefetch={false}
        >
          <PolisLogo />
        </Link>
        <SiteSupportLinks className="max-sm:-mr-3" />
      </div>
    </nav>
  );
}
