import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import {
  parseNetset,
  parsePathList,
  parseSpamhausNdjson,
  type FireFeed,
} from "../src/fire/feeds.ts";
import {
  fireCheck,
  recordNotFoundProbe,
  resetFireGuard,
} from "../src/fire/guard.ts";
import { ipKey, parseCidr, parseIp } from "../src/fire/ip.ts";
import { compileTable, lookup } from "../src/fire/table.ts";
import {
  compileTripwireMatcher,
  isTripwirePath,
  PROBE_404_THRESHOLD,
} from "../src/fire/tripwire.ts";
import type { HubEnv } from "../src/env.ts";
import { createFireStore } from "../src/orbs/fire/store.ts";

const ip = (s: string) => parseIp(s)!;

test("parseIp reads IPv4, IPv6 and IPv4-mapped IPv6, and rejects junk", () => {
  assert.deepEqual(parseIp("1.2.3.4"), { v: 4, n: 0x01020304 });
  assert.deepEqual(parseIp("::ffff:1.2.3.4"), { v: 4, n: 0x01020304 });
  assert.deepEqual(parseIp("2001:db8::1"), { v: 6, hi: 0x20010db800000000n });
  assert.deepEqual(parseIp("[2001:db8:1:2::]"), {
    v: 6,
    hi: 0x20010db800010002n,
  });
  for (const bad of [
    "",
    "1.2.3",
    "1.2.3.256",
    "1.2.3.4.5",
    "a.b.c.d",
    "1::2::3",
    "2001:db8",
  ])
    assert.equal(parseIp(bad), null, bad);
  assert.equal(ipKey(ip("2001:db8:1:2::99")), ipKey(ip("2001:db8:1:2::1")));
});

test("parseCidr aligns the network and widens IPv6 past /64", () => {
  assert.deepEqual(parseCidr("10.1.2.3/8"), {
    v: 4,
    start: 0x0a000000,
    end: 0x0affffff,
  });
  assert.deepEqual(parseCidr("0.0.0.0/0"), { v: 4, start: 0, end: 0xffffffff });
  assert.deepEqual(parseCidr("2001:db8::/32"), {
    v: 6,
    start: 0x20010db800000000n,
    end: 0x20010db8ffffffffn,
  });
  assert.deepEqual(parseCidr("2001:db8:0:5::/96"), {
    v: 6,
    start: 0x20010db800000005n,
    end: 0x20010db800000005n,
  });
  assert.equal(parseCidr("1.2.3.4/33"), null);
  assert.equal(parseCidr("1.2.3.4/x"), null);
});

test("lookup finds the covering range across overlaps and gaps", () => {
  const t = compileTable([
    { cidr: "10.0.0.0/8", rule: 0 },
    { cidr: "10.5.0.0/16", rule: 1 },
    { cidr: "11.0.0.0/8", rule: 1 },
    { cidr: "192.0.2.7", rule: 2 },
    { cidr: "2001:db8::/32", rule: 2 },
  ]);
  assert.equal(t.v4Start.length, 3, "adjacent and nested spans merge");
  assert.equal(lookup(t, ip("10.5.1.1")), 0);
  assert.equal(lookup(t, ip("11.255.255.255")), 1);
  assert.equal(lookup(t, ip("12.0.0.0")), -1);
  assert.equal(lookup(t, ip("9.255.255.255")), -1);
  assert.equal(lookup(t, ip("192.0.2.7")), 2);
  assert.equal(lookup(t, ip("192.0.2.8")), -1);
  assert.equal(lookup(t, ip("2001:db8:ffff::1")), 2);
  assert.equal(lookup(t, ip("2001:db9::1")), -1);
  assert.equal(lookup(compileTable([]), ip("1.1.1.1")), -1);
});

test("lookup agrees with a brute-force scan on random ranges", () => {
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const cidrs = Array.from({ length: 400 }, () => {
    const n = Math.floor(rand() * 2 ** 32);
    const bits = 8 + Math.floor(rand() * 25);
    return `${n >>> 24}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}/${bits}`;
  });
  const t = compileTable(cidrs.map((cidr) => ({ cidr, rule: 0 })));
  const ranges = cidrs.map((c) => parseCidr(c)!);
  for (let i = 0; i < 3000; i++) {
    const n = Math.floor(rand() * 2 ** 32);
    const expected = ranges.some(
      (r) => n >= (r.start as number) && n <= (r.end as number),
    );
    assert.equal(lookup(t, { v: 4, n }) >= 0, expected);
  }
});

test("feed parsers read Spamhaus NDJSON and FireHOL netsets", () => {
  assert.deepEqual(
    parseSpamhausNdjson(
      '{"cidr":"1.10.16.0/20","sblid":"SBL1"}\n{"cidr":"2001:678::/48"}\n{"type":"metadata","records":2}\n{torn',
    ),
    ["1.10.16.0/20", "2001:678::/48"],
  );
  assert.deepEqual(parseNetset("# header\n\n1.2.3.0/24\n 5.6.7.8 \n"), [
    "1.2.3.0/24",
    "5.6.7.8",
  ]);
  assert.deepEqual(
    parsePathList("# OWASP CRS\n\n .env \n/server-status\n.sql.gz\n"),
    [".env", "/server-status", ".sql.gz"],
  );
});

test("compileTripwireMatcher merges upstream feed entries, local splices, and safe exclusions", () => {
  const m = compileTripwireMatcher([
    "server-status",
    ".sql",
    ".bak",
    "backup/db.tar",
    "admin",
    "about",
    "contact",
    "robots.txt",
    ".well-known/security.txt",
  ]);
  for (const p of [
    "/server-status",
    "/dump.sql",
    "/site/config.bak",
    "/backup/db.tar",
    "/.dev.vars",
    "/.env.production",
    "/app/.env.local",
  ]) {
    assert.ok(isTripwirePath(p, m), `expected tripwire: ${p}`);
  }
  for (const p of [
    "/about",
    "/contact",
    "/admin",
    "/robots.txt",
    "/.well-known/security.txt",
    "/humans.txt",
    "/sitemap.xml",
    "/llms.txt",
    "/mcp",
  ]) {
    assert.ok(!isTripwirePath(p, m), `expected safe path: ${p}`);
  }
});

test("tripwire catches scanner paths but not real hub routes", () => {
  for (const p of [
    "/wp-login.php",
    "/index.php?x=1",
    "/.env",
    "/app/.env",
    "/.git/config",
    "/wp-admin/",
    "/cgi-bin/luci",
    "/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php",
    "/xmlrpc.php",
    "/.aws/credentials",
  ])
    assert.ok(isTripwirePath(p), p);
  for (const p of [
    "/",
    "/api/vehicles",
    "/.well-known/oauth-client-metadata.json",
    "/.github",
    "/assets/plow-client.js",
    "/environment",
    "/notes/php-is-fine",
    "/replay",
  ])
    assert.ok(!isTripwirePath(p), p);
});

const FEEDS: FireFeed[] = [
  { id: "a", label: "A", urls: ["https://feeds.test/a"], parse: parseNetset },
  { id: "b", label: "B", urls: ["https://feeds.test/b"], parse: parseNetset },
];

function netset(prefix: string, n: number): string {
  return Array.from({ length: n }, (_, i) => `${prefix}.${i}.0/24`).join("\n");
}

async function fireStore() {
  let now = Date.UTC(2026, 11, 25, 12);
  const bodies: Record<string, string | number> = {
    "https://feeds.test/a": `# list\n${netset("203.0", 60)}`,
    "https://feeds.test/b": netset("198.51", 60),
  };
  const store = await createFireStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      feeds: FEEDS,
      now: () => now,
      fetchFn: async (url) => {
        const b = bodies[url];
        return typeof b === "number"
          ? new Response("nope", { status: b })
          : new Response(b ?? "", { status: b ? 200 : 404 });
      },
    },
  );
  return { store, bodies, advance: (ms: number) => (now += ms) };
}

test("feeds compile into the snapshot; a failed or shrunken read keeps the last good list", async () => {
  const { store, bodies, advance } = await fireStore();
  const v0 = store.snapshot()!.version;
  await store.refreshFeeds();
  const s1 = store.snapshot()!;
  assert.ok(s1.version > v0);
  assert.deepEqual(s1.modes, { feeds: "log", tripwire: "log" });
  assert.equal(s1.feedIds[lookup(s1.feeds, ip("203.0.5.9"))], "a");
  assert.equal(s1.feedIds[lookup(s1.feeds, ip("198.51.59.1"))], "b");
  assert.equal(
    store.snapshot(s1.version),
    null,
    "unchanged version returns null",
  );

  bodies["https://feeds.test/a"] = 503;
  bodies["https://feeds.test/b"] = netset("198.51", 10);
  advance(61 * 60_000);
  const status = await store.refreshFeeds();
  assert.match(status[0]!.error!, /503/);
  assert.match(status[1]!.error!, /only 10 entries/);
  assert.equal(store.snapshot(s1.version), null, "nothing changed");
  assert.equal(store.check("203.0.5.9").feeds[0], "a");
});

test("bans extend instead of duplicating, expire on prune, and allow entries win", async () => {
  const { store, advance } = await fireStore();
  assert.deepEqual(
    store.ban({
      ip: "192.0.2.10",
      reason: "tripwire",
      path: "/.env",
      ttlMs: 3_600_000,
    }),
    {
      banned: true,
    },
  );
  const v = store.snapshot()!.version;
  assert.deepEqual(
    store.ban({ ip: "192.0.2.10", reason: "tripwire", ttlMs: 3_600_000 }),
    {
      banned: false,
    },
  );
  assert.equal(
    store.snapshot(v),
    null,
    "a repeat ban doesn't change the snapshot",
  );
  store.ban({ ip: "2001:db8:1:2::5", reason: "manual", ttlMs: 86_400_000 });
  const snap = store.snapshot()!;
  assert.deepEqual(snap.banV4, [0xc000020a]);
  assert.deepEqual(snap.banV6, ["20010db800010002"]);

  store.report({
    hits: [{ rule: "tripwire", action: "block", count: 3 }],
    banHits: [{ key: "4:3221225994", count: 3 }],
  });
  store.report({
    hits: [{ rule: "tripwire", action: "block", count: 2 }],
    banHits: [],
  });
  assert.equal(store.listBans().find((b) => b.ip === "192.0.2.10")!.hits, 3);
  assert.deepEqual(store.status().hits, [
    { day: "2026-12-25", rule: "tripwire", action: "block", count: 5 },
  ]);

  store.allow("192.0.2.0/24", "home");
  assert.equal(store.check("192.0.2.10").allowed, true);
  assert.equal(
    store.check("127.0.0.1").allowed,
    true,
    "reserved space is always allowed",
  );
  assert.throws(() => store.allow("not-a-cidr"));

  advance(2 * 3_600_000);
  store.prune();
  assert.deepEqual(store.snapshot()!.banV4, []);
  assert.equal(store.listBans().length, 1);
  assert.equal(store.unban("2001:db8:1:2::abc"), true, "unban matches the /64");
});

function fakeEnv(
  store: Awaited<ReturnType<typeof fireStore>>["store"],
  calls: string[],
) {
  const stub = {
    snapshot: async (v?: number) => store.snapshot(v),
    report: async (r: Parameters<typeof store.report>[0]) => {
      calls.push(
        `report:${r.hits.map((h) => `${h.action}|${h.rule}=${h.count}`).join(",")}`,
      );
      store.report(r);
    },
    ban: async (b: Parameters<typeof store.ban>[0]) => {
      calls.push(`ban:${b.ip}:${b.path}`);
      return store.ban(b);
    },
  };
  return { FIRE_ORBS: { getByName: () => stub } } as unknown as HubEnv;
}

const req = (addr: string, path = "/") =>
  new Request(`https://plow.harrhy.xyz${path}`, {
    headers: { "X-Forwarded-For": addr },
  });

test("fireCheck enforces modes from the cached snapshot and syncs in the background", async () => {
  resetFireGuard();
  const { store } = await fireStore();
  await store.refreshFeeds();
  const calls: string[] = [];
  const env = fakeEnv(store, calls);
  const pending: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => void pending.push(p);
  const settle = async () => {
    await Promise.all(pending.splice(0));
  };

  assert.equal(
    fireCheck(req("203.0.5.9"), env, waitUntil),
    null,
    "no snapshot yet: fail open",
  );
  await settle();

  assert.deepEqual(fireCheck(req("203.0.5.9"), env, waitUntil), {
    rule: "a",
    action: "log",
  });
  assert.equal(fireCheck(req("8.8.8.8"), env, waitUntil), null);
  assert.equal(
    fireCheck(req("10.0.0.5", "/.env"), env, waitUntil),
    null,
    "private space is never banned",
  );
  assert.equal(
    fireCheck(new Request("https://x.test/"), env, waitUntil),
    null,
    "no address",
  );

  assert.equal(
    fireCheck(req("8.8.4.4", "/wp-login.php"), env, waitUntil),
    null,
    "one strike is forgiven",
  );
  assert.equal(fireCheck(req("8.8.4.4", "/.env"), env, waitUntil), null);
  assert.equal(
    fireCheck(req("8.8.4.4"), env, waitUntil),
    null,
    "not banned yet",
  );
  assert.deepEqual(fireCheck(req("8.8.4.4", "/wp-login.php"), env, waitUntil), {
    rule: "tripwire",
    action: "log",
  });
  await settle();
  assert.deepEqual(calls, ["ban:8.8.4.4:/wp-login.php"]);
  assert.deepEqual(fireCheck(req("8.8.4.4"), env, waitUntil), {
    rule: "tripwire",
    action: "log",
  });

  store.setMode("feeds", "block");
  store.setMode("tripwire", "off");
  resetFireGuard();
  fireCheck(req("8.8.8.8"), env, waitUntil);
  await settle();
  assert.deepEqual(fireCheck(req("198.51.3.3"), env, waitUntil), {
    rule: "b",
    action: "block",
  });
  assert.equal(
    fireCheck(req("8.8.4.4"), env, waitUntil),
    null,
    "tripwire off ignores bans",
  );
  assert.equal(fireCheck(req("8.8.8.8", "/.git/config"), env, waitUntil), null);
});

test("tripwire strikes reset after the window", async () => {
  resetFireGuard();
  const { store } = await fireStore();
  const env = fakeEnv(store, []);
  const pending: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => void pending.push(p);
  fireCheck(req("8.8.8.8"), env, waitUntil);
  await Promise.all(pending.splice(0));
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    fireCheck(req("192.0.2.200", "/.env"), env, waitUntil);
    fireCheck(req("192.0.2.200", "/.env"), env, waitUntil);
    now += 6 * 60_000;
    assert.equal(fireCheck(req("192.0.2.200", "/.env"), env, waitUntil), null);
    assert.equal(fireCheck(req("192.0.2.200", "/.env"), env, waitUntil), null);
    assert.ok(fireCheck(req("192.0.2.200", "/.env"), env, waitUntil));
  } finally {
    Date.now = realNow;
  }
});

test("recordNotFoundProbe auto-bans after distinct non-static 404s but ignores static or repeated paths", async () => {
  resetFireGuard();
  const { store } = await fireStore();
  const calls: string[] = [];
  const env = fakeEnv(store, calls);
  const pending: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => void pending.push(p);

  fireCheck(req("8.8.8.8"), env, waitUntil);
  await Promise.all(pending.splice(0));

  // Static asset 404s and repeated hits on the same path must not trigger a ban.
  for (let i = 0; i < PROBE_404_THRESHOLD + 5; i++) {
    recordNotFoundProbe(
      req("198.51.100.1", `/img-${i}.png`),
      404,
      env,
      waitUntil,
    );
    recordNotFoundProbe(
      req("198.51.100.2", "/same-missing-page"),
      404,
      env,
      waitUntil,
    );
  }
  await Promise.all(pending.splice(0));
  assert.deepEqual(calls, []);

  // Distinct non-static 404 paths from one IP trigger a 24h http-probing-404 ban.
  for (let i = 1; i < PROBE_404_THRESHOLD; i++) {
    recordNotFoundProbe(
      req("198.51.100.9", `/probe-${i}`),
      404,
      env,
      waitUntil,
    );
  }
  assert.equal(calls.length, 0, "below threshold");
  recordNotFoundProbe(
    req("198.51.100.9", `/probe-${PROBE_404_THRESHOLD}`),
    404,
    env,
    waitUntil,
  );
  await Promise.all(pending.splice(0));
  assert.deepEqual(calls, [`ban:198.51.100.9:/probe-${PROBE_404_THRESHOLD}`]);
  assert.deepEqual(fireCheck(req("198.51.100.9", "/"), env, waitUntil), {
    rule: "tripwire",
    action: "log",
  });
});

test("lookup over 10k ranges stays well under a microsecond", () => {
  const cidrs = Array.from(
    { length: 10_000 },
    (_, i) => `${(i >> 8) + 1}.${i & 255}.0.0/20`,
  );
  const t = compileTable(cidrs.map((cidr) => ({ cidr, rule: 0 })));
  const probes = Array.from({ length: 1000 }, (_, i) => ({
    v: 4 as const,
    n: (i * 2654435761) >>> 0,
  }));
  let hits = 0;
  const start = performance.now();
  for (let r = 0; r < 200; r++)
    for (const p of probes) if (lookup(t, p) >= 0) hits++;
  const perLookupUs =
    ((performance.now() - start) * 1000) / (200 * probes.length);
  assert.ok(hits >= 0);
  assert.ok(perLookupUs < 1, `${perLookupUs.toFixed(3)}µs per lookup`);
});
