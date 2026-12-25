import Link from "next/link";

import { DEMO_TITLES } from "@/lib/demo-catalog";
import { COMPARISON_POSTERS, staticDemoPosterSrc } from "@/lib/demo-poster-static";

const POSTER_CLASS =
  "h-auto rounded-xl bg-zinc-900 outline-1 -outline-offset-1 outline-white/10";

export function LandingHero() {
  return (
    <div className="polis-landing mx-auto max-w-[88rem] pb-16 pt-4 text-center sm:pt-6">
      <div
        aria-label="Sample posters"
        className="flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 [scrollbar-width:none] sm:scroll-px-6 sm:px-6 md:gap-4"
        role="group"
        tabIndex={0}
      >
        {DEMO_TITLES.map((demo, index) => (
          <img
            key={demo.id}
            alt={demo.title}
            className={`${POSTER_CLASS} w-[62vw] max-w-72 shrink-0 snap-start md:w-0 md:max-w-none md:flex-1`}
            fetchPriority={index === 0 ? "high" : undefined}
            height={750}
            src={staticDemoPosterSrc(demo.id)}
            width={500}
          />
        ))}
      </div>

      <div className="px-4 sm:px-6">
        <h1 className="mx-auto mt-8 max-w-[23em] text-balance text-[1.625rem] font-semibold leading-tight tracking-tight text-zinc-100 sm:mt-10 md:text-4xl">
          POLIS adds ratings, labels and quality badges to the posters in your media app.
        </h1>
        <Link
          className="mt-6 inline-flex min-h-11 items-center rounded-full bg-white px-6 py-2 text-base font-semibold text-black transition-colors hover:bg-zinc-200 polis-focus sm:mt-8"
          href="/configure"
        >
          Set up your posters
        </Link>

        <div className="mx-auto mt-16 flex max-w-xl justify-center gap-3 sm:gap-4 lg:mt-20">
          {COMPARISON_POSTERS.map((poster) => (
            <figure key={poster.id} className="min-w-0 flex-1">
              <img
                alt={poster.alt}
                className={`${POSTER_CLASS} w-full`}
                height={750}
                loading="lazy"
                src={staticDemoPosterSrc(poster.id)}
                width={500}
              />
              <figcaption className="mt-3 text-sm text-zinc-400">{poster.caption}</figcaption>
            </figure>
          ))}
        </div>

        <p className="mt-12 text-sm leading-relaxed text-zinc-400">
          <span className="block">
            Built for{" "}
            <a
              className="text-zinc-200 underline decoration-zinc-600 underline-offset-2 hover:text-white"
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
    </div>
  );
}
