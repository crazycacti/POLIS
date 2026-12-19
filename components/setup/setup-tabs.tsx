"use client";

export type SetupTab = "style" | "catalogs" | "keys";

export type SetupTabStatus = { text: string; needsAction: boolean };

const TABS: { id: SetupTab; label: string }[] = [
  { id: "keys", label: "API keys" },
  { id: "style", label: "Overlays" },
  { id: "catalogs", label: "Catalogs" },
];

export function SetupTabs(props: {
  active: SetupTab | null;
  onChange: (tab: SetupTab) => void;
  statuses: Record<SetupTab, SetupTabStatus> | null;
}) {
  return (
    <nav aria-label="Setup sections" className="mb-6 flex gap-1 border-b border-white/5 sm:gap-2">
      {TABS.map((tab) => {
        const status = props.statuses?.[tab.id] ?? null;
        const active = props.active === tab.id;
        return (
          <button
            aria-current={active ? "page" : undefined}
            className={`polis-focus -mb-px flex min-h-11 flex-1 flex-col items-center justify-center rounded-t-md border-b-2 px-3 pb-2 pt-1.5 transition-colors sm:flex-none sm:items-start sm:px-4 ${
              active ? "border-cyan-400" : "border-transparent hover:bg-white/5"
            }`}
            key={tab.id}
            onClick={() => props.onChange(tab.id)}
            type="button"
          >
            <span className={`text-sm font-medium ${active ? "text-white" : "text-zinc-300"}`}>{tab.label}</span>
            {status ? (
              <span className={`text-xs ${status.needsAction ? "text-amber-300" : "text-zinc-400"}`}>{status.text}</span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
