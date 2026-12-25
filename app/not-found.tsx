import type { Metadata } from "next";
import Link from "next/link";

import { BlankPoster } from "@/components/blank-poster";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="px-6 py-16 text-center sm:py-24">
      <BlankPoster filledShare={0.4} label="Not Found" score="404" />
      <h1 className="mt-8 text-2xl font-semibold tracking-tight text-white">Page not found</h1>
      <p className="mt-2 text-sm text-zinc-400">The link is wrong, or the profile was deleted.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link className="polis-btn pointer-coarse:min-h-11" href="/configure" prefetch={false}>
          Configure
        </Link>
        <Link className="polis-btn-secondary pointer-coarse:min-h-11" href="/" prefetch={false}>
          Home
        </Link>
      </div>
    </main>
  );
}
