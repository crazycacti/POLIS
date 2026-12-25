import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Credits",
  description: "Where POLIS gets its titles, posters and artwork.",
  alternates: { canonical: "/credits" },
};

const linkClass = "text-zinc-100 underline decoration-zinc-600 underline-offset-2 hover:text-white polis-focus";

export default function CreditsPage() {
  return (
    <main className="mx-auto max-w-[76rem] px-4 py-12 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-semibold text-white">Credits</h1>
        <div className="mt-10 space-y-6 text-sm leading-6 text-zinc-300">
          <div className="space-y-3">
            <img alt="TMDB" height={9} src="/legal/tmdb-short.svg" width={69} />
            <p>
              This product uses{" "}
              <a className={linkClass} href="https://www.themoviedb.org" rel="noopener noreferrer" target="_blank">
                TMDB
              </a>{" "}
              and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.
            </p>
          </div>
          <p>
            Metadata provided by{" "}
            <a className={linkClass} href="https://thetvdb.com" rel="noopener noreferrer" target="_blank">
              TheTVDB
            </a>
            .
          </p>
          <p>
            Artwork provided by{" "}
            <a className={linkClass} href="https://fanart.tv" rel="noopener noreferrer" target="_blank">
              Fanart.tv
            </a>
            .
          </p>
        </div>
      </div>
    </main>
  );
}
