"use client";

import { useCallback, useEffect, useState } from "react";

import { ConfigureUnlockPanel } from "@/components/setup/configure-unlock-panel";
import { SetupWorkspace } from "@/components/setup/setup-workspace";
import type { ConfigurePageServerProps } from "@/lib/configure-page";

export function ConfigureWorkspace(
  props: ConfigurePageServerProps & {
    routeConfigId?: string;
  },
) {
  const configId = props.routeConfigId?.trim() || null;
  const [authChecked, setAuthChecked] = useState(!configId);
  const [authenticated, setAuthenticated] = useState(!configId);
  const [hasPassword, setHasPassword] = useState(false);
  const [configMissing, setConfigMissing] = useState(false);

  const checkAuth = useCallback(async () => {
    if (!configId) return;
    try {
      const res = await fetch(`/api/config/${encodeURIComponent(configId)}/auth`, {
        credentials: "include",
      });
      if (res.status === 404) {
        setConfigMissing(true);
        setAuthChecked(true);
        return;
      }
      const data = (await res.json()) as {
        authenticated?: boolean;
        hasPassword?: boolean;
      };
      setHasPassword(Boolean(data.hasPassword));
      setAuthenticated(Boolean(data.authenticated));
    } catch {
      setAuthenticated(false);
    } finally {
      setAuthChecked(true);
    }
  }, [configId]);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  if (configMissing) {
    return (
      <div className="mx-auto max-w-sm px-6 py-24">
        <h1 className="text-2xl font-semibold tracking-tight text-white">Profile not found</h1>
        <p className="mb-6 mt-2 text-sm text-zinc-400">It was deleted or its install URL changed.</p>
        <a className="polis-btn" href="/configure">
          Set up a new profile
        </a>
      </div>
    );
  }

  if (!authChecked) {
    return (
      <div aria-busy="true" className="min-h-[70vh]">
        <span className="sr-only" role="status">
          Loading profile
        </span>
      </div>
    );
  }

  if (configId && hasPassword && !authenticated) {
    return (
      <ConfigureUnlockPanel
        configId={configId}
        onUnlocked={() => {
          setAuthenticated(true);
        }}
      />
    );
  }

  return <SetupWorkspace {...props} fixedConfigId={configId ?? undefined} />;
}
