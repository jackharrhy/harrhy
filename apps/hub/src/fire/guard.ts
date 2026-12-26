import { getFireOrbStub, type HubEnv } from "../env.ts";
import { clientAddress } from "../telemetry-enrichment.ts";
import { ipKey, parseIp } from "./ip.ts";
import type { FireSnapshot } from "./snapshot.ts";
import { lookup } from "./table.ts";
import {
  compileTripwireMatcher,
  isTripwirePath,
  PROBE_404_THRESHOLD,
  PROBE_404_WINDOW_MS,
  TRIPWIRE_BAN_MS,
  TRIPWIRE_STRIKES,
  TRIPWIRE_WINDOW_MS,
  type TripwireMatcher,
} from "./tripwire.ts";

/**
 * The per-request half of the firewall. Each isolate keeps the FireOrb's
 * compiled snapshot in memory and re-syncs in the background, so a request
 * costs one address parse and a couple of binary searches: no DO call.
 */

const SYNC_MS = 30_000;
/** Bounds the strike map if something sprays tripwire paths from many addresses. */
const MAX_STRIKE_KEYS = 10_000;

export interface FireVerdict {
  readonly rule: string;
  readonly action: "block" | "log";
}

interface Matcher {
  readonly snap: FireSnapshot;
  readonly banV4: Set<number>;
  readonly banV6: Set<bigint>;
  readonly tripwire: TripwireMatcher;
}

let matcher: Matcher | null = null;
let nextSyncAt = 0;
let syncing: Promise<void> | null = null;
const hitCounts = new Map<string, number>();
const banHitCounts = new Map<string, number>();
/** Tripwire hits per address that isn't banned yet: count and first hit time. */
const strikes = new Map<string, { count: number; since: number }>();
/** Distinct non-static 404 paths per address (CrowdSec http-probing style). */
const probes404 = new Map<string, { paths: Set<string>; since: number }>();

const STATIC_EXT_RE =
  /\.(?:js|mjs|css|map|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|eot|mp4|webm|mp3|ogg|wav)$/i;

/** Counts a tripwire hit; true once the address reaches the ban threshold. */
function strike(key: string, now: number): boolean {
  const s = strikes.get(key);
  if (!s || now - s.since > TRIPWIRE_WINDOW_MS) {
    if (strikes.size >= MAX_STRIKE_KEYS) strikes.clear();
    strikes.set(key, { count: 1, since: now });
    return TRIPWIRE_STRIKES <= 1;
  }
  s.count += 1;
  if (s.count < TRIPWIRE_STRIKES) return false;
  strikes.delete(key);
  return true;
}

function buildMatcher(snap: FireSnapshot): Matcher {
  return {
    snap,
    banV4: new Set(snap.banV4),
    banV6: new Set(snap.banV6.map((h) => BigInt(`0x${h}`))),
    tripwire: compileTripwireMatcher(snap.tripwirePaths ?? []),
  };
}

/** Uses the active isolate's OWASP+CrowdSec+local tripwire matcher when synced. */
export function isActiveTripwirePath(pathname: string): boolean {
  return isTripwirePath(pathname, matcher?.tripwire);
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

async function sync(env: HubEnv): Promise<void> {
  const stub = getFireOrbStub(env);
  if (hitCounts.size || banHitCounts.size) {
    const hits = [...hitCounts].map(([k, count]) => {
      const i = k.indexOf("|");
      return {
        action: k.slice(0, i) as FireVerdict["action"],
        rule: k.slice(i + 1),
        count,
      };
    });
    const banHits = [...banHitCounts].map(([key, count]) => ({ key, count }));
    hitCounts.clear();
    banHitCounts.clear();
    await stub.report({ hits, banHits });
  }
  const snap = await stub.snapshot(matcher?.snap.version);
  if (snap) matcher = buildMatcher(snap as FireSnapshot);
}

function maybeSync(env: HubEnv, waitUntil: (p: Promise<unknown>) => void) {
  const now = Date.now();
  if (syncing || now < nextSyncAt) return;
  nextSyncAt = now + SYNC_MS;
  syncing = sync(env)
    .catch(() => {
      // The firewall fails open: a broken DO must never take the hub down.
    })
    .finally(() => {
      syncing = null;
    });
  waitUntil(syncing);
}

/** Null for a clean request; otherwise which rule matched and what to do. */
export function fireCheck(
  request: Request,
  env: HubEnv,
  waitUntil: (p: Promise<unknown>) => void,
): FireVerdict | null {
  if (!env.FIRE_ORBS) return null;
  maybeSync(env, waitUntil);
  const m = matcher;
  if (!m) return null;
  const ip = parseIp(clientAddress(request));
  if (!ip) return null;
  const { snap } = m;
  if (lookup(snap.allow, ip) >= 0) return null;

  const tripMode = snap.modes.tripwire;
  const feedMode = snap.modes.feeds;
  let verdict: FireVerdict | null = null;

  if (tripMode !== "off") {
    const banned = ip.v === 4 ? m.banV4.has(ip.n) : m.banV6.has(ip.hi);
    if (banned) {
      verdict = { rule: "tripwire", action: tripMode };
      if (tripMode === "block") bump(banHitCounts, ipKey(ip));
    } else if (
      isTripwirePath(new URL(request.url).pathname, m.tripwire) &&
      strike(ipKey(ip), Date.now())
    ) {
      // Takes effect in this isolate now; the others pick it up on their next sync.
      if (ip.v === 4) m.banV4.add(ip.n);
      else m.banV6.add(ip.hi);
      const ua = request.headers.get("User-Agent") ?? undefined;
      waitUntil(
        getFireOrbStub(env)
          .ban({
            ip: clientAddress(request),
            reason: "tripwire",
            path: new URL(request.url).pathname,
            ...(ua ? { userAgent: ua } : {}),
            ttlMs: TRIPWIRE_BAN_MS,
          })
          .catch(() => {}),
      );
      verdict = { rule: "tripwire", action: tripMode };
    }
  }

  if (verdict?.action !== "block" && feedMode !== "off") {
    const r = lookup(snap.feeds, ip);
    if (r >= 0) {
      const feed: FireVerdict = {
        rule: snap.feedIds[r] ?? "feed",
        action: feedMode,
      };
      if (!verdict || feed.action === "block") verdict = feed;
    }
  }

  if (verdict) bump(hitCounts, `${verdict.action}|${verdict.rule}`);
  return verdict;
}

/**
 * CrowdSec `http-probing` style behavioral tripwire: if a single non-allowlisted
 * IP hits `PROBE_404_THRESHOLD` distinct non-static 404 paths inside
 * `PROBE_404_WINDOW_MS`, ban it for 24h regardless of whether the paths appear
 * on any wordlist.
 */
export function recordNotFoundProbe(
  request: Request,
  status: number,
  env: HubEnv,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
): void {
  if (status !== 404 || !env.FIRE_ORBS || !waitUntil) return;
  const m = matcher;
  if (!m || m.snap.modes.tripwire === "off") return;
  const pathname = new URL(request.url).pathname;
  if (STATIC_EXT_RE.test(pathname)) return;
  const ip = parseIp(clientAddress(request));
  if (!ip || lookup(m.snap.allow, ip) >= 0) return;
  if (ip.v === 4 ? m.banV4.has(ip.n) : m.banV6.has(ip.hi)) return;

  const key = ipKey(ip);
  const now = Date.now();
  let bucket = probes404.get(key);
  if (!bucket || now - bucket.since > PROBE_404_WINDOW_MS) {
    if (probes404.size >= MAX_STRIKE_KEYS) probes404.clear();
    bucket = { paths: new Set(), since: now };
    probes404.set(key, bucket);
  }
  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, "") || "/";
  bucket.paths.add(normalizedPath);
  if (bucket.paths.size < PROBE_404_THRESHOLD) return;

  probes404.delete(key);
  if (ip.v === 4) m.banV4.add(ip.n);
  else m.banV6.add(ip.hi);
  const ua = request.headers.get("User-Agent") ?? undefined;
  waitUntil(
    getFireOrbStub(env)
      .ban({
        ip: clientAddress(request),
        reason: "http-probing-404",
        path: pathname,
        ...(ua ? { userAgent: ua } : {}),
        ttlMs: TRIPWIRE_BAN_MS,
      })
      .catch(() => {}),
  );
  bump(hitCounts, `${m.snap.modes.tripwire}|tripwire`);
}

/** Test hook: forget the cached snapshot and counters. */
export function resetFireGuard(): void {
  matcher = null;
  nextSyncAt = 0;
  syncing = null;
  hitCounts.clear();
  banHitCounts.clear();
  strikes.clear();
  probes404.clear();
}
