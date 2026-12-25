"use client";

import { ChevronDown, Eye, EyeOff } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { ApiKeyProvider, ApiKeyValidateResult } from "@/lib/api-key-validate";
import { inferTmdbCredentialParams } from "@/lib/tmdb-credential-infer";
import { parseTvdbCredentials } from "@/lib/tvdb-credentials";

type ApiKeyRowDef = {
  id: ApiKeyProvider;
  label: string;
  href: string;
  placeholder: string;
  purpose: string;
};

const TMDB_KEY: ApiKeyRowDef = {
  id: "tmdb",
  label: "TMDB",
  href: "https://www.themoviedb.org/settings/api",
  placeholder: "v3 API key or read access token",
  purpose: "Posters, titles and artwork",
};

const MDBLIST_KEY: ApiKeyRowDef = {
  id: "mdblist",
  label: "MDBList",
  href: "https://mdblist.com/preferences/",
  placeholder: "MDBList API key",
  purpose: "Ratings and labels",
};

const ART_SOURCE_KEYS: ApiKeyRowDef[] = [
  {
    id: "fanart",
    label: "Fanart.tv",
    href: "https://fanart.tv/get-an-api-key/",
    placeholder: "Fanart.tv API key",
    purpose: "More logos and backdrops",
  },
  {
    id: "tvdb",
    label: "TheTVDB",
    href: "https://thetvdb.com/api-information",
    placeholder: "API key or key:pin",
    purpose: "Series art and logos",
  },
];

const MASK_VISIBLE_CHARS = 4;
const MASK_MIN_LENGTH = MASK_VISIBLE_CHARS * 2;
const MASK_DOTS = "••••";

export type ApiKeyRowSource = {
  browserValue: string;
  hasServer: boolean;
  hasProfile: boolean;
  browserOnly?: boolean;
};

type Validation =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "rejected"; message: string };

function maskedKey(id: ApiKeyProvider, value: string): string {
  const visible = id === "tvdb" ? (parseTvdbCredentials(value)?.apiKey ?? value) : value;
  if (visible.length < MASK_MIN_LENGTH) return "Saved";
  return `Saved ${MASK_DOTS}${visible.slice(-MASK_VISIBLE_CHARS)}`;
}

function ApiKeyInput(props: {
  id: ApiKeyProvider;
  label: string;
  placeholder: string;
  value: string;
  disabled: boolean;
  autoFocus: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const inputId = `polis-api-key-${props.id}`;

  return (
    <div className="relative min-w-0 flex-1">
      <input
        aria-label={`${props.label} key`}
        autoComplete="off"
        autoFocus={props.autoFocus}
        className="polis-input w-full pr-12 font-mono"
        disabled={props.disabled}
        id={inputId}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") props.onSubmit();
          if (e.key === "Escape") props.onCancel();
        }}
        placeholder={props.placeholder}
        spellCheck={false}
        type={visible ? "text" : "password"}
        value={props.value}
      />
      <button
        aria-controls={inputId}
        aria-label={visible ? "Hide API key" : "Show API key"}
        aria-pressed={visible}
        className="polis-icon-btn absolute right-0.5 top-1/2 h-10 w-10 -translate-y-1/2"
        onClick={() => setVisible((v) => !v)}
        type="button"
      >
        {visible ? <EyeOff aria-hidden className="h-4 w-4" /> : <Eye aria-hidden className="h-4 w-4" />}
      </button>
    </div>
  );
}

function ApiKeyRow(props: {
  def: ApiKeyRowDef;
  source: ApiKeyRowSource;
  required: boolean;
  onSave: (id: ApiKeyProvider, value: string) => void;
  onRemove: (id: ApiKeyProvider) => void;
}) {
  const { def, source } = props;
  const [editorOpen, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [validation, setValidation] = useState<Validation>({ state: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const refocusEditButton = useRef(false);
  const browserValue = source.browserValue.trim();
  const hasAnyKey = browserValue !== "" || source.hasProfile || source.hasServer;
  const alwaysOpen = props.required && !hasAnyKey;
  const editing = editorOpen || alwaysOpen;

  useEffect(() => {
    if (editing || !refocusEditButton.current) return;
    refocusEditButton.current = false;
    editButtonRef.current?.focus();
  }, [editing]);

  const focusInputWhenOpen = useRef(false);

  useEffect(() => {
    if (!alwaysOpen || !focusInputWhenOpen.current) return;
    focusInputWhenOpen.current = false;
    document.getElementById(`polis-api-key-${def.id}`)?.focus();
  }, [alwaysOpen, def.id]);
  const trimmedDraft = draft.trim();
  const checking = validation.state === "checking";
  const draftSaved = trimmedDraft !== "" && trimmedDraft === browserValue;
  const canSave = trimmedDraft !== "" && !draftSaved && !checking;
  const canRemove = browserValue !== "" || source.hasProfile;

  const statusLabel = checking
    ? "Checking"
    : validation.state === "rejected"
      ? "Rejected"
      : browserValue
          ? maskedKey(def.id, browserValue)
          : source.hasProfile
            ? "Saved to profile"
            : source.hasServer
              ? "Using the server key"
              : "Not set";
  const statusTone =
    validation.state === "rejected"
      ? "text-amber-200/95"
      : hasAnyKey
        ? "text-zinc-300"
        : "text-zinc-400";

  function openEditor() {
    setDraft("");
    setValidation({ state: "idle" });
    setNotice(null);
    setEditing(true);
  }

  function closeEditor() {
    refocusEditButton.current = true;
    setDraft("");
    setValidation({ state: "idle" });
    setEditing(false);
  }

  async function save() {
    if (!canSave) return;
    if (def.id === "tmdb") {
      const inferred = inferTmdbCredentialParams(trimmedDraft);
      if (inferred.error) {
        setValidation({ state: "rejected", message: inferred.error });
        return;
      }
    }
    setValidation({ state: "checking" });
    try {
      const res = await fetch("/api/keys/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: def.id, key: trimmedDraft }),
      });
      const data = (await res.json()) as Partial<ApiKeyValidateResult>;
      if (!data.ok) {
        setValidation({ state: "rejected", message: data.message ?? "This key was not accepted." });
        return;
      }
      props.onSave(def.id, trimmedDraft);
      setNotice(data.limited && data.message ? data.message : null);
      const focusStillHere = rowRef.current?.contains(document.activeElement) ?? false;
      closeEditor();
      if (!focusStillHere) refocusEditButton.current = false;
    } catch {
      setValidation({ state: "rejected", message: "Could not check the key. Try again." });
    }
  }

  function remove() {
    setNotice(null);
    focusInputWhenOpen.current = props.required && !source.hasServer;
    closeEditor();
    props.onRemove(def.id);
    if (!editing) {
      refocusEditButton.current = false;
      editButtonRef.current?.focus();
    }
  }

  return (
    <li className="py-3" ref={rowRef}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-zinc-100">{def.label}</p>
          {alwaysOpen && validation.state === "idle" ? <p className="text-sm text-zinc-400">{def.purpose}</p> : null}
          <p
            className={`text-sm ${statusTone} ${alwaysOpen && validation.state === "idle" ? "sr-only" : ""}`}
            role="status"
          >
            {statusLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          {canRemove && !editing ? null : (
            <a
              className="polis-link-btn -mx-3 pointer-coarse:min-h-11"
              href={def.href}
              rel="noopener noreferrer"
              target="_blank"
            >
              Get a key
            </a>
          )}
          {!editing ? (
            <button className="polis-btn-secondary" onClick={openEditor} ref={editButtonRef} type="button">
              {browserValue || source.hasProfile ? "Replace" : source.hasServer ? "Use my own key" : "Add key"}
            </button>
          ) : null}
          {!editing && canRemove ? (
            <button className="polis-link-btn -mx-3 pointer-coarse:min-h-11" onClick={remove} type="button">
              Remove
            </button>
          ) : null}
        </div>
      </div>

      {editing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <ApiKeyInput
            autoFocus={!alwaysOpen}
            disabled={checking}
            id={def.id}
            label={def.label}
            onCancel={
              alwaysOpen
                ? () => {
                    setDraft("");
                    setValidation({ state: "idle" });
                  }
                : closeEditor
            }
            onChange={(value) => {
              setDraft(value);
              if (validation.state === "rejected") setValidation({ state: "idle" });
            }}
            onSubmit={() => void save()}
            placeholder={def.placeholder}
            value={draft}
          />
          <button className="polis-btn-secondary" disabled={!canSave} onClick={() => void save()} type="button">
            {checking ? "Checking" : draftSaved ? "Saved" : "Save"}
          </button>
          {alwaysOpen ? null : (
            <button className="polis-btn-secondary" disabled={checking} onClick={closeEditor} type="button">
              Cancel
            </button>
          )}
        </div>
      ) : null}

      {validation.state === "rejected" ? (
        <p className="mt-2 text-sm text-amber-200/95" role="alert">
          {validation.message}
        </p>
      ) : null}
      {source.browserOnly && !editing ? (
        <p className="mt-2 text-sm text-zinc-400">
          A key with a PIN stays in this browser. Installed posters cannot use it.
        </p>
      ) : null}
      {notice && !editing ? (
        <p className="mt-2 text-sm text-zinc-400" role="status">
          {notice}
        </p>
      ) : null}
    </li>
  );
}

export function SetupApiKeysPanel(props: {
  keys: Record<ApiKeyProvider, ApiKeyRowSource>;
  onSave: (id: ApiKeyProvider, value: string) => void;
  onRemove: (id: ApiKeyProvider) => void;
  mdblistRequired: boolean;
  onUseTmdbOnly: (() => void) | null;
  optionalOpen: boolean;
  onOptionalOpenChange: (open: boolean) => void;
}) {
  const { optionalOpen } = props;
  const optionalId = useId();
  const requiredRows = props.mdblistRequired ? [TMDB_KEY, MDBLIST_KEY] : [TMDB_KEY];
  const optionalRows = props.mdblistRequired ? ART_SOURCE_KEYS : [MDBLIST_KEY, ...ART_SOURCE_KEYS];
  const row = (def: ApiKeyRowDef, required: boolean) => (
    <ApiKeyRow
      def={def}
      key={def.id}
      onRemove={props.onRemove}
      onSave={props.onSave}
      required={required}
      source={props.keys[def.id]}
    />
  );
  return (
    <section aria-labelledby="api-keys-heading" className="mb-10">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4">
        <h2 className="text-lg font-semibold text-white" id="api-keys-heading">
          API keys
        </h2>
        {props.onUseTmdbOnly ? (
          <button className="polis-link-btn -mr-3 pointer-coarse:min-h-11" onClick={props.onUseTmdbOnly} type="button">
            Use TMDB only
          </button>
        ) : null}
      </div>
      <ul>{requiredRows.map((def) => row(def, true))}</ul>
      <button
        aria-controls={optionalId}
        aria-expanded={optionalOpen}
        className="polis-focus flex min-h-13 w-full items-center justify-between rounded-md text-left text-sm text-zinc-300 hover:text-white"
        onClick={() => props.onOptionalOpenChange(!optionalOpen)}
        type="button"
      >
        Optional keys
        <ChevronDown
          aria-hidden
          className={`h-4 w-4 text-zinc-400 transition-transform motion-reduce:transition-none ${optionalOpen ? "rotate-180" : ""}`}
        />
      </button>
      <ul hidden={!optionalOpen} id={optionalId}>
        {optionalRows.map((def) => row(def, false))}
      </ul>
    </section>
  );
}
