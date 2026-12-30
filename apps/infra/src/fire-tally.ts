import { authOrigin, resolveSessionToken } from "./auth.ts";
import type { TelemetryEnv } from "./env.ts";
import {
  downloadAsnDb,
  openAsnDb,
  openGeoDb,
  toAsn,
  toCountryCity,
} from "./geo.ts";
import type { Mmdb } from "./mmdb.ts";

interface FireFeedSummary {
  id: string;
  label: string;
  entries: number;
  fetched_at: number | null;
  ok_at: number | null;
  error: string | null;
}

interface FireHitRow {
  day: string;
  rule: string;
  action: "block" | "log";
  count: number;
}

export interface FireStatusPayload {
  version: number;
  modes: { feeds: string; tripwire: string };
  feeds: FireFeedSummary[];
  active_bans: number;
  allow: Array<{ cidr: string; note: string | null }>;
  hits: FireHitRow[];
}

export interface FireBanRow {
  ip: string;
  reason: string;
  path: string | null;
  user_agent: string | null;
  hits: number;
  created_at: number;
  expires_at: number;
}

interface EnrichedFireBan extends FireBanRow {
  country: string;
  city: string;
  asn: number | null;
  org: string;
}

export interface FireTallySnapshot {
  ok: true;
  days: number;
  modes: { feeds: string; tripwire: string };
  feeds: FireFeedSummary[];
  activeBans: number;
  totalBlocked: number;
  todayBlocked: number;
  uniqueCountries: number;
  uniqueNetworks: number;
  asnDbReady: boolean;
  byCountry: Array<{ country: string; bans: number; hits: number }>;
  byNetwork: Array<{
    asn: number | null;
    org: string;
    bans: number;
    hits: number;
  }>;
  byReason: Array<{ reason: string; bans: number; hits: number }>;
  byPath: Array<{ path: string; bans: number; hits: number }>;
  dailyBlocks: Array<{ day: string; count: number }>;
  bans: EnrichedFireBan[];
}

export type FireTallyResult = FireTallySnapshot | { ok: false; error: string };

let asnDownloadAttemptedAt = 0;
const MMDB_CACHE_TTL_MS = 10 * 60_000;
const geoDbCache = new WeakMap<R2Bucket, { db: Mmdb; openedAt: number }>();
const asnDbCache = new WeakMap<R2Bucket, { db: Mmdb; openedAt: number }>();

async function cachedOpenDb(
  bucket: R2Bucket,
  cache: WeakMap<R2Bucket, { db: Mmdb; openedAt: number }>,
  opener: (b: R2Bucket) => Promise<Mmdb | null>,
): Promise<Mmdb | null> {
  const now = Date.now();
  const hit = cache.get(bucket);
  if (hit && now - hit.openedAt < MMDB_CACHE_TTL_MS) return hit.db;
  const db = await opener(bucket).catch(() => null);
  if (db) cache.set(bucket, { db, openedAt: now });
  return db;
}

function hubBase(url: URL, env: TelemetryEnv): string {
  return env.INFRA_HUB_URL?.trim() || authOrigin(url, env);
}

async function callHubFireOrb<T>(
  request: Request,
  env: TelemetryEnv,
  op: string,
  input: Record<string, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const url = new URL(request.url);
  const token = await resolveSessionToken(request, env);
  if (!token) return { ok: false, error: "no operator session for hub" };
  try {
    const res = await fetch(
      `${hubBase(url, env)}/api/orbs/do:FireOrbObject/default/call/${encodeURIComponent(op)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input),
      },
    );
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      error?: string;
    } | null;
    if (!res.ok || !body) {
      return {
        ok: false,
        error: body?.error ?? `hub answered ${res.status}`,
      };
    }
    if (body.result === undefined) {
      return { ok: false, error: "unexpected FireOrb payload from hub" };
    }
    return { ok: true, data: body.result };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function normalizeReasonBucket(reason: string): string {
  if (reason === "tripwire" || reason === "http-probing-404") return reason;
  return "manual / custom";
}

export async function buildFireTally(
  status: FireStatusPayload,
  rawBans: FireBanRow[],
  days: number,
  lookup: {
    geo?: (ip: string) => Promise<{ country: string; city: string } | null>;
    asn?: (ip: string) => Promise<{ asn: number; org: string } | null>;
    asnDbReady: boolean;
  },
  now = Date.now(),
): Promise<FireTallySnapshot> {
  const bans: EnrichedFireBan[] = await Promise.all(
    rawBans.map(async (b) => {
      const [place, asnInfo] = await Promise.all([
        lookup.geo ? lookup.geo(b.ip).catch(() => null) : null,
        lookup.asn ? lookup.asn(b.ip).catch(() => null) : null,
      ]);
      return {
        ...b,
        country: place?.country || "",
        city: place?.city || "",
        asn: asnInfo?.asn ?? null,
        org: asnInfo?.org || "",
      };
    }),
  );

  bans.sort((a, b) => b.hits - a.hits || b.created_at - a.created_at);

  const today = new Date(now).toISOString().slice(0, 10);
  const dailyMap = new Map<string, number>();
  let totalBlocked = 0;
  let todayBlocked = 0;
  for (const h of status.hits) {
    if (h.action !== "block") continue;
    totalBlocked += h.count;
    if (h.day === today) todayBlocked += h.count;
    dailyMap.set(h.day, (dailyMap.get(h.day) ?? 0) + h.count);
  }
  const dailyBlocks = [...dailyMap.entries()]
    .toSorted((a, b) => a[0].localeCompare(b[0]))
    .map(([day, count]) => ({ day, count }));

  const countryMap = new Map<string, { bans: number; hits: number }>();
  const networkMap = new Map<
    string,
    { asn: number | null; org: string; bans: number; hits: number }
  >();
  const reasonMap = new Map<string, { bans: number; hits: number }>();
  const pathMap = new Map<string, { bans: number; hits: number }>();

  for (const b of bans) {
    const c = b.country || "Unknown";
    const ce = countryMap.get(c) ?? { bans: 0, hits: 0 };
    ce.bans += 1;
    ce.hits += b.hits;
    countryMap.set(c, ce);

    const netKey = b.org ? `${b.asn ?? ""}|${b.org}` : "unknown";
    const ne = networkMap.get(netKey) ?? {
      asn: b.asn,
      org: b.org || "Unknown network",
      bans: 0,
      hits: 0,
    };
    ne.bans += 1;
    ne.hits += b.hits;
    networkMap.set(netKey, ne);

    const rKey = normalizeReasonBucket(b.reason);
    const re = reasonMap.get(rKey) ?? { bans: 0, hits: 0 };
    re.bans += 1;
    re.hits += b.hits;
    reasonMap.set(rKey, re);

    if (b.path) {
      const pe = pathMap.get(b.path) ?? { bans: 0, hits: 0 };
      pe.bans += 1;
      pe.hits += b.hits;
      pathMap.set(b.path, pe);
    }
  }

  const byCountry = [...countryMap.entries()]
    .map(([country, v]) => ({ country, ...v }))
    .toSorted((a, b) => b.bans - a.bans || b.hits - a.hits)
    .slice(0, 15);

  const byNetwork = [...networkMap.values()]
    .toSorted((a, b) => b.bans - a.bans || b.hits - a.hits)
    .slice(0, 15);

  const byReason = [...reasonMap.entries()]
    .map(([reason, v]) => ({ reason, ...v }))
    .toSorted((a, b) => b.bans - a.bans || b.hits - a.hits);

  const byPath = [...pathMap.entries()]
    .map(([path, v]) => ({ path, ...v }))
    .toSorted((a, b) => b.bans - a.bans || b.hits - a.hits)
    .slice(0, 12);

  const uniqueCountries = [...countryMap.keys()].filter(
    (c) => c !== "Unknown",
  ).length;
  const uniqueNetworks = [...networkMap.values()].filter(
    (n) => n.org !== "Unknown network",
  ).length;

  return {
    ok: true,
    days,
    modes: status.modes,
    feeds: status.feeds,
    activeBans: status.active_bans,
    totalBlocked,
    todayBlocked,
    uniqueCountries,
    uniqueNetworks,
    asnDbReady: lookup.asnDbReady,
    byCountry,
    byNetwork,
    byReason,
    byPath,
    dailyBlocks,
    bans,
  };
}

export async function loadFireTally(
  request: Request,
  env: TelemetryEnv,
  days: number,
): Promise<FireTallyResult> {
  const [statusRes, bansRes] = await Promise.all([
    callHubFireOrb<FireStatusPayload>(request, env, "status", { days }),
    callHubFireOrb<FireBanRow[]>(request, env, "listBans", { limit: 200 }),
  ]);
  if (!statusRes.ok) return statusRes;
  if (!bansRes.ok) return bansRes;
  if (
    !Array.isArray(bansRes.data) ||
    !statusRes.data ||
    !Array.isArray(statusRes.data.hits) ||
    !Array.isArray(statusRes.data.feeds)
  ) {
    return { ok: false, error: "unexpected FireOrb payload from hub" };
  }

  const bucket = env.TELEMETRY_BUCKET;
  const [geoDb, initialAsnDb] = bucket
    ? await Promise.all([
        cachedOpenDb(bucket, geoDbCache, openGeoDb),
        cachedOpenDb(bucket, asnDbCache, openAsnDb),
      ])
    : [null, null];

  let asnDb = initialAsnDb;
  if (!asnDb && bucket && Date.now() - asnDownloadAttemptedAt > 10 * 60_000) {
    asnDownloadAttemptedAt = Date.now();
    const downloaded = await downloadAsnDb(bucket, Date.now()).catch(
      () => null,
    );
    if (downloaded) {
      asnDb = await cachedOpenDb(bucket, asnDbCache, openAsnDb);
    }
  }

  return buildFireTally(statusRes.data, bansRes.data, days, {
    geo: geoDb
      ? async (ip) => toCountryCity(await geoDb.lookup(ip).catch(() => null))
      : undefined,
    asn: asnDb
      ? async (ip) => toAsn(await asnDb.lookup(ip).catch(() => null))
      : undefined,
    asnDbReady: Boolean(asnDb),
  });
}
