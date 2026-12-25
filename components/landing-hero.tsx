import Link from "next/link";

import { PolisLogo } from "@/components/polis-logo";
import { DEMO_TITLES } from "@/lib/demo-catalog";
import { staticDemoPosterSrc } from "@/lib/demo-poster-static";

export function LandingHero() {
  return (
    <div className="polis-landing mx-auto flex max-w-[76rem] flex-col items-center justify-center pb-12 pt-12 text-center sm:pt-16">
      <div className="px-6">
        <h1>
          <PolisLogo className="w-[min(20rem,70vw)] align-top" />
        </h1>
        <p className="mt-5 text-sm text-zinc-400">Poster Overlay Layer Integration Service</p>
        <p className="mx-auto mt-6 max-w-lg text-balance text-lg leading-relaxed text-zinc-200">
          Ratings, trend labels and quality badges on the posters in your library.
        </p>
        <Link
          className="mt-7 inline-flex min-h-12 items-center rounded-full border border-cyan-600 bg-cyan-950 px-9 text-base font-semibold text-white transition-colors hover:bg-cyan-900 polis-focus"
          href="/configure"
        >
          Configure
        </Link>
      </div>

      <div
        aria-label="Sample posters"
        className="mt-12 flex w-full snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 sm:scroll-px-6 sm:px-6 [scrollbar-width:none] md:gap-4"
        role="group"
        tabIndex={0}
      >
        {DEMO_TITLES.map((demo, index) => (
          <img
            key={demo.id}
            alt={demo.title}
            className="h-auto w-[42vw] max-w-56 shrink-0 snap-start rounded-xl bg-zinc-900 outline-1 -outline-offset-1 outline-white/10 md:w-0 md:max-w-none md:flex-1"
            fetchPriority={index === 0 ? "high" : undefined}
            height={750}
            src={staticDemoPosterSrc(demo.id)}
            width={500}
          />
        ))}
      </div>

      <p className="mt-10 px-6 text-sm leading-relaxed text-zinc-400">
        <span className="block">
          Built for{" "}
          <a
            className="text-zinc-200 underline decoration-zinc-600 underline-offset-2 hover:text-white polis-focus"
            href="https://auroramediacenter.com"
            rel="noopener noreferrer"
            target="_blank"
          >
            Aurora Media Center
          </a>
          .
        </span>
        <span className="block">Also works with Stremio and AIOMetadata.</span>
      </p>
    </div>
  );
}
