import { useId, useRef, type KeyboardEvent } from "react";

import { CopyButton } from "@/components/copy-button";

const ARROW_STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function SetupSegmented<T extends string>(props: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  fill?: boolean;
  compactOnPhones?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = props.options.findIndex((option) => option.value === props.value);
  const focusIndex = Math.max(selectedIndex, 0);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = ARROW_STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (focusIndex + step + props.options.length) % props.options.length;
    const option = props.options[next];
    if (!option) return;
    props.onChange(option.value);
    refs.current[next]?.focus();
  }

  return (
    <div
      aria-label={props.label}
      className={`flex max-w-full rounded-full bg-white/8 p-1 ${props.fill ? "w-full" : "w-fit"}`}
      onKeyDown={onKeyDown}
      role="radiogroup"
    >
      {props.options.map((option, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            aria-checked={selected}
            className={`polis-focus min-h-8 min-w-0 rounded-full transition-colors pointer-coarse:min-h-11 ${
              props.fill ? "flex-1" : ""
            } ${props.compactOnPhones ? "px-3.5 text-sm max-sm:px-2 max-sm:text-xs" : "px-3.5 text-sm"} ${selected ? "polis-selected" : "text-zinc-400 hover:text-white"}`}
            key={option.value}
            onClick={() => props.onChange(option.value)}
            ref={(node) => {
              refs.current[index] = node;
            }}
            role="radio"
            tabIndex={index === focusIndex ? 0 : -1}
            type="button"
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SetupSegmentedField<T extends string>(props: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  asRow?: boolean;
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-y-2 sm:col-span-2 ${props.asRow ? "sm:justify-start" : "gap-x-6"}`}
    >
      <span aria-hidden className={props.asRow ? "text-base text-white sm:w-44 sm:text-sm" : "text-sm text-zinc-300"}>
        {props.label}
      </span>
      <SetupSegmented {...props} />
    </div>
  );
}

export function CopyRow({ label, value }: { label: string; value: string }) {
  const id = useId();
  return (
    <div>
      <label className="mb-1.5 block text-sm text-zinc-300" htmlFor={id}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          className="polis-input min-w-0 flex-1 truncate font-mono text-xs"
          id={id}
          onFocus={(e) => e.currentTarget.select()}
          readOnly
          value={value}
        />
        <CopyButton label="Copy" name={`Copy ${label}`} text={value} />
      </div>
    </div>
  );
}
