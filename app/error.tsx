"use client";

import { useEffect } from "react";

import { BlankPoster } from "@/components/blank-poster";

export default function ErrorPage(props: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(props.error);
  }, [props.error]);

  return (
    <main className="px-6 py-16 text-center sm:py-24">
      <BlankPoster filledShare={0.5} label="Error" score="500" />
      <h1 className="mt-8 text-2xl font-semibold tracking-tight text-white">This page did not load</h1>
      <p className="mt-2 text-sm text-zinc-400">Try again, or reload in a minute.</p>
      <div className="mt-6 flex justify-center">
        <button className="polis-btn pointer-coarse:min-h-11" onClick={props.reset} type="button">
          Try again
        </button>
      </div>
    </main>
  );
}
