"use client";

export type SetupTab = "style" | "catalogs" | "install";

export type SetupTabStatus = { text: string; needsAction: boolean };

export const SETUP_TABS: { id: SetupTab; label: string }[] = [
  { id: "style", label: "Posters" },
  { id: "catalogs", label: "Catalogs" },
  { id: "install", label: "Install" },
];

export function SetupTabs(props: {
  active: SetupTab | null;
  onChange: (tab: SetupTab) => void;
  statuses: Record<SetupTab, SetupTabStatus> | null;
}) {
  return (
    <nav aria-label="Setup steps" className="-mx-2 flex shrink-0 gap-2 sm:gap-6">
      {SETUP_TABS.map((tab) => {
        const status = props.statuses?.[tab.id] ?? null;
        const active = props.active === tab.id;
        return (
          <button
            aria-current={active ? "step" : undefined}
            className="polis-focus group flex min-h-14 flex-col items-start justify-center rounded-lg px-2 text-left"
            key={tab.id}
            onClick={() => props.onChange(tab.id)}
            type="button"
          >
            <span
              className={`text-xl font-semibold tracking-tight transition-colors sm:text-2xl ${
                active ? "text-white" : "text-zinc-400 group-hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </span>
            <span className={`min-h-5 text-sm ${status?.needsAction ? "text-amber-200" : "text-zinc-400"}`}>
              {status?.text}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
