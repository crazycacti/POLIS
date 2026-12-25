"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

export function ConfigureUnlockPanel(props: {
  configId: string;
  onUnlocked: () => void;
}) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const filled = String(new FormData(e.currentTarget).get("current-password") ?? password);
    setPassword(filled);
    if (!filled.trim()) {
      setError("Enter the profile password.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/config/${encodeURIComponent(props.configId)}/unlock`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: filled }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not unlock this profile.");
        return;
      }
      props.onUnlocked();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm px-6 py-24">
      <h1 className="text-2xl font-semibold tracking-tight text-white">Unlock your profile</h1>
      <form className="mt-6 space-y-4" onSubmit={submit}>
        <input
          aria-hidden
          autoComplete="username"
          className="sr-only"
          name="username"
          readOnly
          tabIndex={-1}
          type="text"
          value={props.configId}
        />
        <label className="block">
          <span className="mb-1.5 block text-sm text-zinc-300">Password</span>
          <div className="relative">
            <input
              autoComplete="current-password"
              className="polis-input pr-10"
              disabled={loading}
              id="polis-current-password"
              name="current-password"
              onChange={(e) => setPassword(e.target.value)}
              spellCheck={false}
              type={visible ? "text" : "password"}
              value={password}
            />
            <button
              aria-label={visible ? "Hide password" : "Show password"}
              className="absolute right-0.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 transition-colors hover:text-zinc-200 polis-focus"
              disabled={loading}
              onClick={() => setVisible((v) => !v)}
              type="button"
            >
              {visible ? (
                <EyeOff aria-hidden className="h-4 w-4" />
              ) : (
                <Eye aria-hidden className="h-4 w-4" />
              )}
            </button>
          </div>
        </label>
        {error ? (
          <p className="text-sm text-amber-200" role="alert">
            {error}
          </p>
        ) : null}
        <button className="polis-btn w-full pointer-coarse:min-h-11" disabled={loading} type="submit">
          {loading ? "Unlocking" : "Unlock"}
        </button>
      </form>
    </div>
  );
}
