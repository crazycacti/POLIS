"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useDebouncedValue } from "@/components/setup/use-preloaded-poster-src";
import { parsePreviewSearchTitles, type PreviewSearchTitle } from "@/lib/preview-title-list";
import { isImdbId } from "@/lib/stremio-imdb-id";

const SEARCH_DEBOUNCE_MS = 400;
const SEARCH_MIN_CHARS = 2;
const SEARCH_MAX_CHARS = 80;
const IMDB_ID_START = /^tt\d/i;
const TYPE_LABEL: Record<PreviewSearchTitle["type"], string> = { movie: "Movie", series: "Series" };

type SearchState =
  | { state: "idle" }
  | { state: "searching"; query: string }
  | { state: "done"; query: string; titles: PreviewSearchTitle[] }
  | { state: "failed"; query: string; message: string };

export function SetupTitleSearch(props: { tmdbKey: string | null; onPick: (title: { imdbId: string; title: string }) => void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SearchState>({ state: "idle" });
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const query = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const searchable = open && query === text.trim() && query.length >= SEARCH_MIN_CHARS && !IMDB_ID_START.test(query);

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    setResult({ state: "searching", query });
    (async () => {
      try {
        const res = await fetch("/api/preview/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query, ...(props.tmdbKey ? { tmdbKey: props.tmdbKey } : {}) }),
          signal: controller.signal,
        });
        const data = (await res.json()) as { titles?: unknown; error?: unknown };
        if (controller.signal.aborted) return;
        const titles = res.ok ? parsePreviewSearchTitles(data.titles) : null;
        if (titles) setResult({ state: "done", query, titles });
        else setResult({ state: "failed", query, message: typeof data.error === "string" ? data.error : "Search failed. Try again." });
      } catch {
        if (!controller.signal.aborted) setResult({ state: "failed", query, message: "Search failed. Try again." });
      }
    })();
    return () => controller.abort();
  }, [props.tmdbKey, query, searchable]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function pick(title: { imdbId: string; title: string }) {
    props.onPick(title);
    setText(title.title);
    setOpen(false);
    setResult({ state: "idle" });
  }

  function change(value: string) {
    setText(value);
    const id = value.trim().toLowerCase();
    if (isImdbId(id)) {
      props.onPick({ imdbId: id, title: id });
      setOpen(false);
      return;
    }
    if (result.state !== "idle" && result.query !== value.trim()) setResult({ state: "idle" });
    setOpen(value.trim().length >= SEARCH_MIN_CHARS && !IMDB_ID_START.test(id));
  }

  const message =
    result.state === "failed"
      ? result.message
      : result.state === "done" && result.titles.length === 0
        ? "No titles found."
        : result.state === "done"
          ? null
          : "Searching";

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        setOpen(false);
        inputRef.current?.focus();
      }}
      ref={rootRef}
    >
      <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
      <input
        aria-controls={open ? resultsId : undefined}
        aria-label="Preview any title"
        autoComplete="off"
        className="polis-focus h-10 w-full rounded-full bg-white/8 pl-10 pr-4 text-sm text-white placeholder:text-zinc-400 pointer-coarse:h-11 pointer-coarse:text-base"
        maxLength={SEARCH_MAX_CHARS}
        onChange={(e) => change(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        placeholder="Preview any title"
        ref={inputRef}
        spellCheck={false}
        type="text"
        value={text}
      />
      {open ? (
        <div
          className="absolute inset-x-0 z-30 mt-2 lg:left-auto lg:-right-1.5 lg:w-80 overflow-hidden rounded-2xl bg-zinc-800 py-1.5 shadow-2xl lg:bottom-full lg:mb-2 lg:mt-0"
          id={resultsId}
        >
          <p className={message ? "px-4 py-2 text-sm text-zinc-300" : "sr-only"} role="status">
            {message ?? `${result.state === "done" ? result.titles.length : 0} titles`}
          </p>
          {result.state === "done" && result.titles.length > 0 ? (
            <ul>
              {result.titles.map((title) => (
                <li key={title.imdbId}>
                  <button
                    className="flex min-h-11 w-full flex-col justify-center px-4 py-1.5 text-left text-sm hover:bg-white/10 focus-visible:bg-white/10 focus-visible:-outline-offset-2"
                    onClick={() => pick(title)}
                    type="button"
                  >
                    <span className="w-full truncate text-white">{title.title}</span>
                    <span className="flex gap-2.5 text-xs text-zinc-400">
                      <span>{TYPE_LABEL[title.type]}</span>
                      {title.year ? <span className="tabular-nums">{title.year}</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
