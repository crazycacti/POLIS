"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { pushOverlayHistory, sameOverlay } from "@/lib/overlay-history";
import type { PosterOverlayQuery } from "@/lib/poster-query";

const TEXT_ENTRY = "input:not([type=checkbox]):not([type=range]):not([type=color]), textarea, select, dialog";

export function useOverlayUndo(
  overlay: PosterOverlayQuery,
  settledOverlay: PosterOverlayQuery,
  apply: (overlay: PosterOverlayQuery) => void,
  shortcutActive: boolean,
) {
  const [history, setHistory] = useState<PosterOverlayQuery[]>([]);
  const checkpoint = useRef(settledOverlay);
  const editedByUser = useRef(false);

  const markEdited = useCallback(() => {
    editedByUser.current = true;
  }, []);

  const reset = useCallback((loaded: PosterOverlayQuery) => {
    checkpoint.current = loaded;
    editedByUser.current = false;
    setHistory([]);
  }, []);

  useEffect(() => {
    const previous = checkpoint.current;
    if (sameOverlay(previous, settledOverlay)) return;
    checkpoint.current = settledOverlay;
    if (!editedByUser.current) return;
    editedByUser.current = false;
    setHistory((past) => pushOverlayHistory(past, previous));
  }, [settledOverlay]);

  const undo = useCallback(() => {
    if (editedByUser.current && !sameOverlay(overlay, checkpoint.current)) {
      editedByUser.current = false;
      apply(checkpoint.current);
      return;
    }
    const previous = history.at(-1);
    if (!previous) return;
    editedByUser.current = false;
    checkpoint.current = previous;
    setHistory(history.slice(0, -1));
    apply(previous);
  }, [apply, history, overlay]);

  useEffect(() => {
    if (!shortcutActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(TEXT_ENTRY)) return;
      event.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcutActive, undo]);

  return { markEdited, reset, undo, canUndo: history.length > 0 };
}
