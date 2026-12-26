import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import {
  createOperatorAuthorize,
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  OrbValidationError,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { FIRE_FEEDS, RESERVED_ALLOW, type FireFeed } from "../../fire/feeds.ts";
import { ipKey, parseCidr, parseIp } from "../../fire/ip.ts";
import {
  FIRE_LAYERS,
  FIRE_MODES,
  type FireBanInput,
  type FireLayer,
  type FireMode,
  type FireReport,
  type FireSnapshot,
} from "../../fire/snapshot.ts";
import { compileTable, lookup, type RuleEntry } from "../../fire/table.ts";
import {
  fireAllow,
  fireBans,
  fireFeeds,
  fireHits,
  fireSchema,
  fireSettings,
} from "../fire-schema.gen.ts";
import { ORB_SCHEDULES } from "../orb-specs.gen.ts";

/** Spamhaus asks for at most hourly fetches of DROP (cadence from Lean `Orbs.lean`). */
const FEED_REFRESH_MS = ORB_SCHEDULES.FireOrbObject.jobs.feeds;
const HITS_KEEP_DAYS = 90;
/** A feed that shrinks below this share of its last good read is a bad read. */
const MIN_FEED_RATIO = 0.5;
const MIN_FEED_ENTRIES = 50;
const MAX_BAN_MS = 365 * 24 * 60 * 60_000;
const FIRE_USER_AGENT = "harrhy-fire/1.0 (+https://harrhy.xyz)";

/** Start in log-only, so a feed is checked against real traffic before it blocks. */
const DEFAULT_MODES: Record<FireLayer, FireMode> = {
  feeds: "log",
  tripwire: "log",
};

type FireFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface FireStoreOptions {
  readonly fetchFn: FireFetch;
  readonly now?: () => number;
  readonly feeds?: readonly FireFeed[];
  readonly operatorDid?: string | null;
}

export interface FireFeedStatus {
  readonly id: string;
  readonly label: string;
  readonly entries: number;
  readonly fetched_at: number | null;
  readonly ok_at: number | null;
  readonly error: string | null;
}

export interface FireBanRow {
  readonly ip: string;
  readonly reason: string;
  readonly path: string | null;
  readonly user_agent: string | null;
  readonly hits: number;
  readonly created_at: number;
  readonly expires_at: number;
}

export interface FireStatus {
  readonly version: number;
  readonly modes: Record<FireLayer, FireMode>;
  readonly feeds: FireFeedStatus[];
  readonly active_bans: number;
  readonly allow: { cidr: string; note: string | null; created_at: number }[];
  /** Per day, rule and action, newest first. */
  readonly hits: { day: string; rule: string; action: string; count: number }[];
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isFireLayer(v: unknown): v is FireLayer {
  return FIRE_LAYERS.includes(v as FireLayer);
}

export function isFireMode(v: unknown): v is FireMode {
  return FIRE_MODES.includes(v as FireMode);
}

export async function createFireStore(
  storage: OrbStorageInput,
  options: FireStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const feeds = options.feeds ?? FIRE_FEEDS;
  const fireOrb = defineOrb({
    id: "harrhy.fire",
    schema: fireSchema,
    views: {},
    queries: {
      status: orbQuery(
        z.object({
          days: z
            .number()
            .int()
            .min(1)
            .max(90)
            .optional()
            .describe("Lookback days"),
        }),
        (_ctx, input) => status(input.days ?? 7),
        {
          description:
            "Read firewall modes, feed health, allow list, and hit counts",
        },
      ),
      check: orbQuery(
        z.object({
          ip: z
            .string()
            .trim()
            .min(1)
            .describe("IPv4 or IPv6 address to check"),
        }),
        (_ctx, input) => {
          if (!parseIp(input.ip.trim())) {
            throw new OrbValidationError([
              { message: `Not an IP address: ${input.ip}` },
            ]);
          }
          return check(input.ip);
        },
        {
          description:
            "Check whether an IP matches allow rules, bans, or blocklist feeds",
        },
      ),
      listBans: orbQuery(
        z.object({
          limit: z
            .number()
            .int()
            .min(1)
            .max(1000)
            .optional()
            .describe("Max active bans"),
        }),
        (_ctx, input) => listBans(input.limit ?? 100),
        { description: "List active tripwire and manual IP bans" },
      ),
    },
    methods: {
      ban: orbMethod(
        z.object({
          ip: z.string().trim().min(1).describe("IPv4 or IPv6 address to ban"),
          reason: z.string().trim().min(1).max(64).describe("Ban reason"),
          ttlMs: z
            .number()
            .int()
            .min(60_000)
            .describe("Ban TTL in milliseconds"),
          path: z
            .string()
            .optional()
            .describe("Request path that triggered ban"),
          userAgent: z.string().optional().describe("User-Agent string"),
        }),
        (_ctx, input) => {
          if (!parseIp(input.ip)) {
            throw new OrbValidationError([
              { message: `Not an IP address: ${input.ip}` },
            ]);
          }
          return ban(input);
        },
        { description: "Ban an IP address for a bounded TTL" },
      ),
      unban: orbMethod(
        z.object({
          ip: z
            .string()
            .trim()
            .min(1)
            .describe("IPv4 or IPv6 address to unban"),
        }),
        (_ctx, input) => {
          if (!parseIp(input.ip)) {
            throw new OrbValidationError([
              { message: `Not an IP address: ${input.ip}` },
            ]);
          }
          return { unbanned: unban(input.ip) };
        },
        { description: "Remove an active ban on an IP address" },
      ),
      allow: orbMethod(
        z.object({
          cidr: z
            .string()
            .trim()
            .min(1)
            .describe("CIDR range or single IP address"),
          note: z
            .string()
            .max(200)
            .optional()
            .describe("Optional operator note"),
        }),
        (_ctx, input) => {
          if (!parseCidr(input.cidr.trim())) {
            throw new OrbValidationError([
              { message: `Not a CIDR or address: ${input.cidr}` },
            ]);
          }
          allow(input.cidr, input.note);
          return { ok: true, cidr: input.cidr.trim() };
        },
        { description: "Add a CIDR or IP address to the firewall allow list" },
      ),
      disallow: orbMethod(
        z.object({
          cidr: z
            .string()
            .trim()
            .min(1)
            .describe("CIDR range or IP address to remove"),
        }),
        (_ctx, input) => ({ removed: disallow(input.cidr) }),
        {
          description:
            "Remove a CIDR or IP address from the firewall allow list",
        },
      ),
      setMode: orbMethod(
        z.object({
          layer: z
            .enum(FIRE_LAYERS)
            .describe("Firewall layer (feeds or tripwire)"),
          mode: z
            .enum(FIRE_MODES)
            .describe("Enforcement mode (off, log, or block)"),
        }),
        (_ctx, input) => {
          setMode(input.layer, input.mode);
          return { layer: input.layer, mode: input.mode };
        },
        { description: "Set enforcement mode for a firewall layer" },
      ),
      refreshFeeds: orbMethod(
        z.object({
          force: z
            .boolean()
            .optional()
            .describe("Force refresh even if recently fetched"),
        }),
        (_ctx, input) => refreshFeeds(input.force ?? true),
        { description: "Refresh external blocklist feeds" },
      ),
    },
  });
  const runtime = new OrbRuntime(storage, fireOrb, {
    pollIntervalMs: 0,
    authorize: createOperatorAuthorize(options.operatorDid),
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  function getSetting(key: string): string | null {
    return (
      db
        .select({ value: fireSettings.value })
        .from(fireSettings)
        .where(eq(fireSettings.key, key))
        .get()?.value ?? null
    );
  }

  function putSetting(key: string, value: string): void {
    const row = { key, value, updated_at: clock() };
    db.insert(fireSettings)
      .values(row)
      .onConflictDoUpdate({ target: fireSettings.key, set: row })
      .run();
  }

  let version = Number(getSetting("version") ?? 0);
  let cached: FireSnapshot | null = null;

  /** Every change that alters what the worker enforces goes through here. */
  function bump(): void {
    version += 1;
    putSetting("version", String(version));
    cached = null;
  }

  function modes(): Record<FireLayer, FireMode> {
    const out = { ...DEFAULT_MODES };
    for (const layer of FIRE_LAYERS) {
      const v = getSetting(`mode.${layer}`);
      if (isFireMode(v)) out[layer] = v;
    }
    return out;
  }

  function setMode(layer: FireLayer, mode: FireMode): void {
    putSetting(`mode.${layer}`, mode);
    bump();
  }

  async function fetchFeed(feed: FireFeed): Promise<string[]> {
    const cidrs: string[] = [];
    for (const url of feed.urls) {
      const res = await options.fetchFn(url, {
        headers: { "User-Agent": FIRE_USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok)
        throw new Error(`${new URL(url).host} responded ${res.status}`);
      cidrs.push(...feed.parse(await res.text()));
    }
    return cidrs.filter((c) => parseCidr(c) !== null);
  }

  /** Re-reads feeds older than an hour (or all, when forced). Keeps the last good list on failure. */
  async function refreshFeeds(force = false): Promise<FireFeedStatus[]> {
    const now = clock();
    let changed = false;
    for (const feed of feeds) {
      const prev = db
        .select()
        .from(fireFeeds)
        .where(eq(fireFeeds.feed_id, feed.id))
        .get();
      if (!force && prev?.fetched_at && now - prev.fetched_at < FEED_REFRESH_MS)
        continue;
      try {
        const cidrs = await fetchFeed(feed);
        const floor = Math.max(
          MIN_FEED_ENTRIES,
          Math.floor((prev?.entries ?? 0) * MIN_FEED_RATIO),
        );
        if (cidrs.length < floor)
          throw new Error(`only ${cidrs.length} entries, expected ${floor}+`);
        const body = cidrs.join("\n");
        const row = {
          feed_id: feed.id,
          cidrs: body,
          entries: cidrs.length,
          fetched_at: now,
          ok_at: now,
          error: null,
        };
        db.insert(fireFeeds)
          .values(row)
          .onConflictDoUpdate({ target: fireFeeds.feed_id, set: row })
          .run();
        if (body !== prev?.cidrs) changed = true;
      } catch (err) {
        const error = String(err).slice(0, 500);
        db.insert(fireFeeds)
          .values({
            feed_id: feed.id,
            cidrs: prev?.cidrs ?? "",
            entries: prev?.entries ?? 0,
            fetched_at: now,
            ok_at: prev?.ok_at ?? null,
            error,
          })
          .onConflictDoUpdate({
            target: fireFeeds.feed_id,
            set: { fetched_at: now, error },
          })
          .run();
      }
    }
    if (changed) bump();
    return feedStatus();
  }

  function feedStatus(): FireFeedStatus[] {
    const rows = new Map(
      db
        .select({
          id: fireFeeds.feed_id,
          entries: fireFeeds.entries,
          fetched_at: fireFeeds.fetched_at,
          ok_at: fireFeeds.ok_at,
          error: fireFeeds.error,
        })
        .from(fireFeeds)
        .all()
        .map((r) => [r.id, r]),
    );
    return feeds.map((f) => {
      const r = rows.get(f.id);
      return {
        id: f.id,
        label: f.label,
        entries: r?.entries ?? 0,
        fetched_at: r?.fetched_at ?? null,
        ok_at: r?.ok_at ?? null,
        error: r?.error ?? null,
      };
    });
  }

  /** Drops expired bans and old hit counters. */
  function prune(): void {
    const now = clock();
    const expired = db
      .delete(fireBans)
      .where(lt(fireBans.expires_at, now))
      .returning({ k: fireBans.ip_key })
      .all();
    db.delete(fireHits)
      .where(lt(fireHits.day, dayOf(now - HITS_KEEP_DAYS * 86_400_000)))
      .run();
    if (expired.length) bump();
  }

  function snapshot(knownVersion?: number): FireSnapshot | null {
    if (knownVersion === version) return null;
    if (cached) return cached;
    const now = clock();
    const allowEntries: RuleEntry[] = [
      ...RESERVED_ALLOW,
      ...db
        .select({ cidr: fireAllow.cidr })
        .from(fireAllow)
        .all()
        .map((r) => r.cidr),
    ].map((cidr) => ({ cidr, rule: 0 }));
    const feedIds = feeds.map((f) => f.id);
    const feedEntries: RuleEntry[] = [];
    for (const row of db
      .select({ id: fireFeeds.feed_id, cidrs: fireFeeds.cidrs })
      .from(fireFeeds)
      .all()) {
      const rule = feedIds.indexOf(row.id);
      if (rule < 0 || !row.cidrs) continue;
      for (const cidr of row.cidrs.split("\n"))
        feedEntries.push({ cidr, rule });
    }
    const banV4: number[] = [];
    const banV6: string[] = [];
    for (const { key } of db
      .select({ key: fireBans.ip_key })
      .from(fireBans)
      .where(gte(fireBans.expires_at, now))
      .all()) {
      if (key.startsWith("4:")) banV4.push(Number(key.slice(2)));
      else banV6.push(key.slice(2));
    }
    cached = {
      version,
      modes: modes(),
      allow: compileTable(allowEntries),
      feeds: compileTable(feedEntries),
      feedIds,
      banV4,
      banV6,
    };
    return cached;
  }

  /** Records a ban; a repeat offender's ban is extended, not duplicated. */
  function ban(input: FireBanInput): { banned: boolean } {
    const ip = parseIp(input.ip);
    if (!ip) throw new Error(`Not an IP address: ${input.ip}`);
    const now = clock();
    const ttl = Math.min(Math.max(input.ttlMs, 60_000), MAX_BAN_MS);
    const row = {
      ip_key: ipKey(ip),
      ip: input.ip.slice(0, 64),
      reason: input.reason.slice(0, 64),
      path: input.path?.slice(0, 256) ?? null,
      user_agent: input.userAgent?.slice(0, 256) ?? null,
      hits: 0,
      created_at: now,
      expires_at: now + ttl,
    };
    const existed = db
      .select({ expires_at: fireBans.expires_at })
      .from(fireBans)
      .where(eq(fireBans.ip_key, row.ip_key))
      .get();
    const active = Boolean(existed && existed.expires_at >= now);
    db.insert(fireBans)
      .values(row)
      .onConflictDoUpdate({
        target: fireBans.ip_key,
        set: active
          ? {
              expires_at: row.expires_at,
              ...(row.path !== null ? { path: row.path } : {}),
              ...(row.user_agent !== null
                ? { user_agent: row.user_agent }
                : {}),
            }
          : row,
      })
      .run();
    if (!active) bump();
    return { banned: !active };
  }

  function unban(ipText: string): boolean {
    const ip = parseIp(ipText);
    if (!ip) throw new Error(`Not an IP address: ${ipText}`);
    const gone = db
      .delete(fireBans)
      .where(eq(fireBans.ip_key, ipKey(ip)))
      .returning({ k: fireBans.ip_key })
      .all();
    if (gone.length) bump();
    return gone.length > 0;
  }

  function listBans(limit = 100): FireBanRow[] {
    const safeLimit = Number.isFinite(limit) ? Math.trunc(limit) : 100;
    return db
      .select({
        ip: fireBans.ip,
        reason: fireBans.reason,
        path: fireBans.path,
        user_agent: fireBans.user_agent,
        hits: fireBans.hits,
        created_at: fireBans.created_at,
        expires_at: fireBans.expires_at,
      })
      .from(fireBans)
      .where(gte(fireBans.expires_at, clock()))
      .orderBy(desc(fireBans.created_at))
      .limit(Math.min(Math.max(safeLimit, 1), 1000))
      .all();
  }

  function allow(cidrText: string, note?: string): void {
    const cidr = cidrText.trim();
    if (!parseCidr(cidr)) throw new Error(`Not a CIDR or address: ${cidr}`);
    db.insert(fireAllow)
      .values({ cidr, note: note?.slice(0, 200) ?? null, created_at: clock() })
      .onConflictDoUpdate({
        target: fireAllow.cidr,
        set: { note: note?.slice(0, 200) ?? null },
      })
      .run();
    bump();
  }

  function disallow(cidrText: string): boolean {
    const gone = db
      .delete(fireAllow)
      .where(eq(fireAllow.cidr, cidrText.trim()))
      .returning({ c: fireAllow.cidr })
      .all();
    if (gone.length) bump();
    return gone.length > 0;
  }

  /** Adds hit counts the worker batched up; doesn't change the snapshot. */
  function report(r: FireReport): void {
    const day = dayOf(clock());
    for (const h of r.hits) {
      if (h.count <= 0) continue;
      db.insert(fireHits)
        .values({
          day,
          rule: h.rule.slice(0, 64),
          action: h.action,
          count: h.count,
        })
        .onConflictDoUpdate({
          target: [fireHits.day, fireHits.rule, fireHits.action],
          set: { count: sql`${fireHits.count} + ${h.count}` },
        })
        .run();
    }
    for (const b of r.banHits) {
      if (b.count <= 0) continue;
      db.update(fireBans)
        .set({ hits: sql`${fireBans.hits} + ${b.count}` })
        .where(eq(fireBans.ip_key, b.key))
        .run();
    }
  }

  /** Every rule an address matches, whatever the modes. */
  function check(ipText: string): {
    ip: string;
    allowed: boolean;
    banned: FireBanRow | null;
    feeds: string[];
  } {
    const ip = parseIp(ipText.trim());
    if (!ip) throw new Error(`Not an IP address: ${ipText}`);
    const snap = snapshot()!;
    const feedsHit: string[] = [];
    const ranges = feeds.map((f) => ({
      id: f.id,
      table: compileTable(
        (
          db
            .select({ cidrs: fireFeeds.cidrs })
            .from(fireFeeds)
            .where(eq(fireFeeds.feed_id, f.id))
            .get()?.cidrs ?? ""
        )
          .split("\n")
          .filter(Boolean)
          .map((cidr) => ({ cidr, rule: 0 })),
      ),
    }));
    for (const r of ranges) if (lookup(r.table, ip) >= 0) feedsHit.push(r.id);
    const banned =
      db
        .select({
          ip: fireBans.ip,
          reason: fireBans.reason,
          path: fireBans.path,
          user_agent: fireBans.user_agent,
          hits: fireBans.hits,
          created_at: fireBans.created_at,
          expires_at: fireBans.expires_at,
        })
        .from(fireBans)
        .where(
          and(
            eq(fireBans.ip_key, ipKey(ip)),
            gte(fireBans.expires_at, clock()),
          ),
        )
        .get() ?? null;
    return {
      ip: ipText.trim(),
      allowed: lookup(snap.allow, ip) >= 0,
      banned,
      feeds: feedsHit,
    };
  }

  function status(days = 7): FireStatus {
    const safeDays = Number.isFinite(days)
      ? Math.min(Math.max(Math.trunc(days), 1), 365)
      : 7;
    const since = dayOf(clock() - (safeDays - 1) * 86_400_000);
    return {
      version,
      modes: modes(),
      feeds: feedStatus(),
      active_bans:
        db
          .select({ n: sql<number>`count(*)` })
          .from(fireBans)
          .where(gte(fireBans.expires_at, clock()))
          .get()?.n ?? 0,
      allow: db
        .select({
          cidr: fireAllow.cidr,
          note: fireAllow.note,
          created_at: fireAllow.created_at,
        })
        .from(fireAllow)
        .all(),
      hits: db
        .select({
          day: fireHits.day,
          rule: fireHits.rule,
          action: fireHits.action,
          count: fireHits.count,
        })
        .from(fireHits)
        .where(gte(fireHits.day, since))
        .orderBy(desc(fireHits.day), desc(fireHits.count))
        .all(),
    };
  }

  function describe(): OrbManifest {
    return runtime.describe();
  }

  function invoke(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return runtime.invoke(op, input, principal);
  }

  return {
    runtime,
    describe,
    invoke,
    snapshot,
    refreshFeeds,
    prune,
    setMode,
    ban,
    unban,
    listBans,
    allow,
    disallow,
    report,
    check,
    status,
  };
}

export type FireStore = Awaited<ReturnType<typeof createFireStore>>;
