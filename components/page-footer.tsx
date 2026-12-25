import Link from "next/link";

const LINKS = [
  { href: "/privacy", label: "Privacy" },
  { href: "/credits", label: "Credits" },
] as const;

export function PageFooter() {
  return (
    <footer className="sticky top-[100dvh] border-t border-white/5">
      <div className="polis-page-row mx-auto flex gap-6 px-4 py-4 text-sm sm:px-6">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            className="inline-flex min-h-11 items-center text-zinc-400 transition-colors hover:text-white polis-focus"
            href={link.href}
            prefetch={false}
          >
            {link.label}
          </Link>
        ))}
      </div>
    </footer>
  );
}
