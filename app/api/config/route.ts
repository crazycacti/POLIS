import { NextResponse } from "next/server";

import type { PolisCatalogDefinition } from "@/lib/polis-catalogs";
import { parsePolisCatalogDefinition } from "@/lib/polis-catalogs-json";
import { authorizeConfigWrite, issueConfigureSessionToken } from "@/lib/polis-config-api-auth";
import { CONFIG_JSON_BODY_MAX_BYTES, readJsonBody } from "@/lib/request-json-body";
import {
  configureSessionCookieHeader,
  hashConfigPassword,
  validateNewPasswordPair,
} from "@/lib/polis-config-auth";
import { isValidPolisConfigId } from "@/lib/polis-config-id";
import {
  createPolisConfig,
  getPolisConfig,
  updatePolisConfig,
  type PolisConfigIntegratorPatch,
  type StoredPolisConfig,
} from "@/lib/polis-config-store";
import { normalizeConfigLabel } from "@/lib/polis-config-label";
import {
  profileCreateClientKey,
  profileCreateRetryAfterSeconds,
  recordProfileCreated,
} from "@/lib/polis-profile-create-limit";
import { parsePosterOverlayQuery, serializePosterQuery } from "@/lib/poster-query";
import type { PosterOverlayQuery } from "@/lib/poster-query";
import { isSameOriginRequest } from "@/lib/same-origin-request";
import { isSealedSecret } from "@/lib/stored-secret";
import { parseCustomBadges } from "@/lib/custom-badges";
import { tvdbKeyForProfile } from "@/lib/tvdb-credentials";

export const runtime = "nodejs";

const MAX_POSTER_QUERY_LEN = 4096;
const MAX_CATALOGS = 32;
const SECONDS_PER_MINUTE = 60;

type ConfigBody = {
  configId?: string;
  label?: string;
  posterQuery?: string;
  overlay?: PosterOverlayQuery;
  catalogs?: unknown;
  integrator?: {
    tmdbSecret?: string | null;
    mdblistApiKey?: string | null;
    fanartApiKey?: string | null;
    tvdbApiKey?: string | null;
  };
  password?: string;
  passwordConfirm?: string;
  customBadges?: unknown;
};

function labelFromBody(body: ConfigBody): string | undefined | null {
  if (body.label === undefined) return undefined;
  if (typeof body.label !== "string") return null;
  const trimmed = body.label.trim();
  if (!trimmed) return undefined;
  return normalizeConfigLabel(trimmed);
}

function posterQueryFromBody(body: ConfigBody): string {
  if (typeof body.posterQuery === "string" && body.posterQuery.trim()) {
    return serializePosterQuery(parsePosterOverlayQuery(new URLSearchParams(body.posterQuery)));
  }
  if (body.overlay && typeof body.overlay === "object") {
    return serializePosterQuery(body.overlay);
  }
  return serializePosterQuery(parsePosterOverlayQuery(new URLSearchParams()));
}

function catalogsFromBody(body: ConfigBody): PolisCatalogDefinition[] | undefined {
  if (!Array.isArray(body.catalogs)) return undefined;
  const out: PolisCatalogDefinition[] = [];
  const seen = new Set<string>();
  for (const row of body.catalogs) {
    const def = parsePolisCatalogDefinition(row);
    if (!def) continue;
    const key = `${def.type}:${def.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(def);
  }
  return out;
}

function isPlainSecretInput(value: unknown): value is string {
  return typeof value === "string" && !isSealedSecret(value.trim());
}

function integratorFromBody(body: ConfigBody): PolisConfigIntegratorPatch | undefined | null {
  if (!body.integrator || typeof body.integrator !== "object") return undefined;
  const patch: PolisConfigIntegratorPatch = {};
  if (body.integrator.tmdbSecret !== undefined) {
    if (body.integrator.tmdbSecret !== null && !isPlainSecretInput(body.integrator.tmdbSecret)) {
      return null;
    }
    patch.tmdbSecret = body.integrator.tmdbSecret;
  }
  if (body.integrator.mdblistApiKey !== undefined) {
    if (body.integrator.mdblistApiKey !== null && !isPlainSecretInput(body.integrator.mdblistApiKey)) {
      return null;
    }
    patch.mdblistApiKey = body.integrator.mdblistApiKey;
  }
  if (body.integrator.fanartApiKey !== undefined) {
    if (body.integrator.fanartApiKey !== null && !isPlainSecretInput(body.integrator.fanartApiKey)) {
      return null;
    }
    patch.fanartApiKey = body.integrator.fanartApiKey;
  }
  if (body.integrator.tvdbApiKey !== undefined) {
    const tvdbApiKey = body.integrator.tvdbApiKey;
    if (tvdbApiKey !== null && (!isPlainSecretInput(tvdbApiKey) || !tvdbKeyForProfile(tvdbApiKey))) {
      return null;
    }
    patch.tvdbApiKey = tvdbApiKey;
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

function configResponse(config: StoredPolisConfig) {
  return {
    configId: config.id,
    label: config.label,
    posterQuery: config.posterQuery,
    manifestKind: config.manifestKind,
    catalogs: config.catalogs,
    customBadges: config.customBadges,
    hasPassword: config.hasPassword,
    hasTmdbIntegrator: Boolean(config.tmdbIntegratorSecret),
    hasMdblistIntegrator: Boolean(config.mdblistIntegratorKey),
    hasFanartIntegrator: Boolean(config.fanartIntegratorKey),
    hasTvdbIntegrator: Boolean(config.tvdbIntegratorKey),
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
  };
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = await readJsonBody(request, CONFIG_JSON_BODY_MAX_BYTES);
  if (!parsed.ok) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: parsed.status });
  }
  const body = (parsed.value ?? {}) as ConfigBody;

  const posterQuery = posterQueryFromBody(body);
  if (posterQuery.length > MAX_POSTER_QUERY_LEN) {
    return NextResponse.json({ error: "Poster settings string is too long." }, { status: 400 });
  }
  const overlay = parsePosterOverlayQuery(new URLSearchParams(posterQuery));
  const catalogs = catalogsFromBody(body);
  if (catalogs && catalogs.length > MAX_CATALOGS) {
    return NextResponse.json({ error: `At most ${MAX_CATALOGS} catalogs allowed.` }, { status: 400 });
  }
  const integrator = integratorFromBody(body);
  if (integrator === null) {
    return NextResponse.json({ error: "Invalid integrator key fields." }, { status: 400 });
  }
  const customBadges = body.customBadges === undefined ? undefined : parseCustomBadges(body.customBadges);
  if (customBadges === null) {
    return NextResponse.json({ error: "Invalid custom badges." }, { status: 400 });
  }
  const label = labelFromBody(body);
  if (label === null) {
    return NextResponse.json(
      { error: "Profile name must be 1–32 letters, numbers, or spaces." },
      { status: 400 },
    );
  }

  if (body.configId && isValidPolisConfigId(body.configId)) {
    const auth = await authorizeConfigWrite(request, body.configId, body.password);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const existingBefore = getPolisConfig(body.configId);
    if (!existingBefore) {
      return NextResponse.json({ error: "Config not found" }, { status: 404 });
    }

    let passwordHash: string | undefined;
    if (!existingBefore.hasPassword) {
      const pair = validateNewPasswordPair(body.password, body.passwordConfirm);
      if (!pair.ok) {
        return NextResponse.json({ error: pair.error }, { status: 400 });
      }
      passwordHash = await hashConfigPassword(pair.password);
    }

    const updated = updatePolisConfig(body.configId, {
      overlay,
      ...(catalogs !== undefined ? { catalogs } : {}),
      ...(integrator !== undefined ? { integrator } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(passwordHash !== undefined ? { passwordHash } : {}),
      ...(customBadges !== undefined ? { customBadges } : {}),
    });
    if (!updated) {
      return NextResponse.json({ error: "Config not found" }, { status: 404 });
    }

    const headers: HeadersInit = {};
    const token = issueConfigureSessionToken(body.configId);
    headers["Set-Cookie"] = configureSessionCookieHeader(token);

    return NextResponse.json(configResponse(updated), { headers });
  }

  const pair = validateNewPasswordPair(body.password, body.passwordConfirm);
  if (!pair.ok) {
    return NextResponse.json({ error: pair.error }, { status: 400 });
  }

  const clientKey = profileCreateClientKey(request);
  const retryAfter = profileCreateRetryAfterSeconds(clientKey);
  if (retryAfter != null) {
    return NextResponse.json(
      {
        error: `Too many new profiles right now. Try again in ${Math.ceil(retryAfter / SECONDS_PER_MINUTE)} minutes.`,
      },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  recordProfileCreated(clientKey);
  const passwordHash = await hashConfigPassword(pair.password);
  const created = createPolisConfig({
    overlay,
    catalogs,
    integrator,
    label,
    passwordHash,
    customBadges,
  });

  const token = issueConfigureSessionToken(created.id);
  return NextResponse.json(configResponse(created), {
    status: 201,
    headers: { "Set-Cookie": configureSessionCookieHeader(token) },
  });
}
