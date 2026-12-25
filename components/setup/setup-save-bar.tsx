"use client";

import { useId } from "react";

export type SetupSaveStatus = "new" | "dirty" | "saved" | "saving";

export type SetupBarAction =
  | { kind: "next"; label: string; onClick: () => void }
  | { kind: "create"; formId: string }
  | { kind: "save"; onClick: () => void }
  | null;

const STATUS_LABEL: Record<SetupSaveStatus, string> = {
  new: "Not saved yet",
  dirty: "Unsaved changes",
  saved: "Saved",
  saving: "Saving",
};

const STATUS_DOT: Record<SetupSaveStatus, string> = {
  new: "bg-zinc-500",
  dirty: "bg-amber-400",
  saved: "bg-emerald-400",
  saving: "bg-zinc-400 motion-safe:animate-pulse",
};

export function SetupSaveBar(props: {
  status: SetupSaveStatus;
  error: string | null;
  lockReason: string | null;
  lockAction: { label: string; onClick: () => void } | null;
  action: SetupBarAction;
}) {
  const reasonId = useId();
  const { action } = props;
  const locked = Boolean(props.lockReason);
  const buttonClass =
    "polis-btn pointer-coarse:min-h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 disabled:cursor-not-allowed disabled:opacity-60";
  const lockProps = { "aria-describedby": locked ? reasonId : undefined, "aria-disabled": locked ? true : undefined };

  return (
    <div className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:bg-zinc-950/90 max-lg:backdrop-blur-md">
      <div className="flex min-h-16 items-center justify-between gap-4 max-lg:px-4 max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))] max-lg:pt-2 sm:max-lg:px-6 lg:gap-5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 text-sm lg:justify-end">
          {props.error ? (
            <p className="min-w-0 text-amber-200" role="alert">
              {props.error}
            </p>
          ) : null}
          <p
            aria-live="polite"
            className={`flex min-w-0 items-center gap-2 text-zinc-300 outline-none ${props.error ? "sr-only" : ""}`}
            data-polis-focus-fallback=""
            role="status"
            tabIndex={-1}
          >
            {locked ? (
              <span className="text-amber-200" id={reasonId}>
                {props.lockReason}
              </span>
            ) : (
              <>
                <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[props.status]}`} />
                {STATUS_LABEL[props.status]}
              </>
            )}
          </p>
          {locked && props.lockAction && !props.error ? (
            <button
              className="polis-link-btn shrink-0 pointer-coarse:min-h-11"
              onClick={props.lockAction.onClick}
              type="button"
            >
              {props.lockAction.label}
            </button>
          ) : null}
        </div>

        {action?.kind === "next" ? (
          <button className={buttonClass} onClick={action.onClick} type="button">
            {action.label}
          </button>
        ) : null}
        {action?.kind === "create" ? (
          <button
            {...lockProps}
            className={buttonClass}
            disabled={props.status === "saving"}
            form={action.formId}
            type="submit"
          >
            {props.status === "saving" ? "Saving" : "Create profile"}
          </button>
        ) : null}
        {action?.kind === "save" && (props.status !== "saved" || locked) ? (
          <button
            {...lockProps}
            className={buttonClass}
            disabled={props.status === "saving" || props.status === "saved"}
            onClick={() => {
              if (!locked) action.onClick();
            }}
            type="button"
          >
            {props.status === "saving" ? "Saving" : "Save"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
