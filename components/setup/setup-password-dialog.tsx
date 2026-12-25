"use client";

import { useEffect, useId, useRef } from "react";

import { SetupPasswordForm } from "@/components/setup/setup-password-form";
import { restoreFocus } from "@/lib/focus-restore";

export function SetupPasswordDialog(props: {
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (password: string, passwordConfirm: string) => void;
  username: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!props.open) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.querySelector<HTMLInputElement>("input[name='new-password']")?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      restoreFocus(returnFocusRef.current);
    };
  }, [props.open]);

  function keepFocusInside(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const focusable = [
      ...panelRef.current.querySelectorAll<HTMLElement>("input:not([tabindex='-1']), button"),
    ].filter((el) => !el.hasAttribute("disabled"));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function handleClose() {
    if (props.saving) return;
    props.onClose();
  }

  if (!props.open) return null;

  // Not a modal <dialog>: showModal makes everything outside it inert, which blocks password manager menus.
  return (
    <div className="polis-overlay" role="presentation">
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className="w-full max-w-md"
        onKeyDown={keepFocusInside}
        ref={panelRef}
        role="dialog"
      >
        <SetupPasswordForm
          actions={
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button className="polis-btn-secondary" disabled={props.saving} onClick={handleClose} type="button">
                Cancel
              </button>
              <button className="polis-btn" disabled={props.saving} type="submit">
                {props.saving ? "Saving" : "Save profile"}
              </button>
            </div>
          }
          className="polis-dialog-panel"
          error={props.error}
          header={
            <>
              <h2 className="text-lg font-semibold text-white" id={titleId}>
                Set a profile password
              </h2>
              <p className="mb-5 mt-2 text-sm text-zinc-400">
                This profile has no password yet. Set one so only you can change it.
              </p>
            </>
          }
          onConfirm={props.onConfirm}
          saving={props.saving}
          username={props.username}
        />
      </div>
    </div>
  );
}
