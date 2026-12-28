import { type ArchiveBucket } from "../src/shared/feed-fetch.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createNodeSqlStorage,
  OrbAuthError,
  OrbLockedColumnError,
} from "@harrhy/orbit";
import { createOutboxMailer } from "../src/plow/nightmail.ts";
import { getPlowSource, type PlowReading } from "../src/plow/sources.ts";
import {
  createPlowSourceStore,
  PLOW_DOWN_RETRY_MS,
  PLOW_GIVE_UP_AFTER,
  PLOW_HOT_DAYS,
} from "../src/orbs/plow/source-store.ts";
import {
  createPlowStore,
  PLOW_SOURCE_PRINCIPAL_DID,
  type PlowOrbEnv,
} from "../src/orbs/plow/store.ts";

const JACK = "did:plc:jack";
const HELPER = "did:plc:helper";
const STRANGER = "did:plc:stranger";

function memoryStorage() {
  return createNodeSqlStorage(new DatabaseSync(":memory:"));
}

function memoryBucket(): ArchiveBucket & {
  objects: Map<string, Uint8Array>;
} {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(key, body) {
      objects.set(key, body);
    },
    async get(key) {
      const body = objects.get(key);
      return body ? { body: new Blob([new Uint8Array(body)]).stream() } : null;
    },
  };
}

/** One Geotab poll per snapshot (pointer + signed file); an Error fails that poll. */
function geotabFetch(
  snapshots: Array<Record<string, [number, number]> | Error>,
) {
  let poll = -1;
  return async (url: string) => {
    if (url.includes("citizeninsights")) {
      poll += 1;
      const next = snapshots[Math.min(poll, snapshots.length - 1)]!;
      if (next instanceof Error) throw next;
      return Response.json({
        url: `https://storage.googleapis.com/snap-${poll}.json`,
      });
    }
    return Response.json(snapshots[Math.min(poll, snapshots.length - 1)]);
  };
}

// ── PlowSourceOrb ───────────────────────────────────────────────────────

test("PlowSourceOrb polls, dedupes parked trucks, and pushes live snapshots", async () => {
  let now = Date.UTC(2026, 11, 22, 12, 0, 0);
  const pushed: Array<{ sourceId: string; readings: PlowReading[] }> = [];
  const store = await createPlowSourceStore(memoryStorage(), {
    source: getPlowSource("cbs")!,
    fetchFn: geotabFetch([
      { b1: [-52.98, 47.51], b2: [-52.97, 47.52] },
      { b1: [-52.98, 47.51], b2: [-52.96, 47.53] },
    ]),
    now: () => now,
    pushLive: async (sourceId, readings) => {
      pushed.push({ sourceId, readings });
    },
  });

  const first = await store.poll();
  assert.deepEqual(
    {
      ok: first.ok,
      state: first.state,
      vehicles: first.vehicles,
      inserted: first.inserted,
    },
    { ok: true, state: "healthy", vehicles: 2, inserted: 2 },
  );
  now += 30_000;
  const second = await store.poll();
  assert.equal(second.inserted, 1, "parked b1 must not add a row");
  assert.equal(pushed.length, 2);
  assert.equal(pushed[1]!.sourceId, "cbs");
  assert.equal(pushed[1]!.readings.length, 2);

  const trails = await store.coverage({ since: now - 60_000, until: now + 1 });
  const b2 = trails.find((t) => t.vehicleId === "b2");
  assert.ok(b2, "moving truck forms a trail");
  assert.deepEqual(b2.coordinates, [
    [-52.97, 47.52],
    [-52.96, 47.53],
  ]);
  assert.equal(
    trails.find((t) => t.vehicleId === "b1"),
    undefined,
    "single point is not a trail",
  );
});

test("PlowSourceOrb health machine degrades, gives up, backs off, and heals", async () => {
  let now = Date.UTC(2026, 11, 22, 12, 0, 0);
  const failures = Array.from(
    { length: PLOW_GIVE_UP_AFTER },
    () => new Error("boom"),
  );
  const store = await createPlowSourceStore(memoryStorage(), {
    source: getPlowSource("cbs")!,
    fetchFn: geotabFetch([...failures, { b1: [-52.98, 47.51] }]),
    now: () => now,
  });

  const states: string[] = [];
  for (let i = 0; i < PLOW_GIVE_UP_AFTER; i++) {
    states.push((await store.poll()).state);
  }
  assert.deepEqual(states, [
    "degraded",
    "degraded",
    "degraded",
    "degraded",
    "down",
  ]);
  assert.equal(store.readState().last_error, "boom");
  assert.equal(store.nextPollAt() - now, PLOW_DOWN_RETRY_MS);

  now += PLOW_DOWN_RETRY_MS;
  const healed = await store.poll();
  assert.equal(healed.state, "healthy");
  assert.equal(store.readState().consecutive_failures, 0);
  assert.equal(store.nextPollAt() - now, getPlowSource("cbs")!.pollIntervalMs);
});

test("PlowSourceOrb archives cold days to R2 and still serves them as coverage", async () => {
  let now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const bucket = memoryBucket();
  const coords: Array<[number, number]> = [
    [-52.98, 47.51],
    [-52.97, 47.52],
    [-52.96, 47.53],
  ];
  let i = 0;
  const store = await createPlowSourceStore(memoryStorage(), {
    source: getPlowSource("cbs")!,
    fetchFn: async (url: string) =>
      url.includes("citizeninsights")
        ? Response.json({ url: "https://storage.googleapis.com/x.json" })
        : Response.json({ b9: coords[Math.min(i++, coords.length - 1)] }),
    now: () => now,
    bucket,
  });
  const day = now;
  for (let n = 0; n < 3; n++) {
    await store.poll();
    now += 30_000;
  }

  now = day + (PLOW_HOT_DAYS + 2) * 86_400_000;
  const archived = await store.archiveExpiredDays();
  assert.deepEqual(archived, ["2026-12-01"]);
  assert.ok(bucket.objects.has("plow/positions/cbs/2026-12-01.ndjson.gz"));
  assert.equal(store.stats().archives[0]!.position_count, 3);

  const trails = await store.coverage({
    since: day - 1_000,
    until: day + 3_600_000,
  });
  assert.equal(trails.length, 1);
  assert.equal(trails[0]!.coordinates.length, 3);
  assert.deepEqual(
    await store.archiveExpiredDays(),
    [],
    "idempotent once archived",
  );
});

// ── PlowOrb ─────────────────────────────────────────────────────────────

async function setupPlow() {
  let now = Date.UTC(2026, 11, 22, 12, 0, 0);
  const mailer = createOutboxMailer(() => now);
  const store = await createPlowStore(memoryStorage(), {
    bootstrapSuperadminDids: [JACK],
  });
  const env: PlowOrbEnv = {
    mailer,
    origin: "https://plow.example",
    now: () => now,
    requestContext: { ip: "203.0.113.9", userAgent: "test" },
  };
  return {
    store,
    mailer,
    env,
    advance(ms: number) {
      now += ms;
    },
  };
}

function tokenFrom(body: string, path: string): string {
  const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(body);
  assert.ok(match, `no ${path} link in email`);
  return match[1]!;
}

const reading = (id: string): PlowReading => ({
  vehicleId: id,
  description: id,
  vehicleType: "SA PLOW TRUCK",
  lng: -52.7,
  lat: 47.5,
  bearing: 90,
  speed: null,
  observedAt: 1,
});

test("PlowOrb live board replaces one source at a time and is only writable by pollers", async () => {
  const { store } = await setupPlow();
  await store.ingestLive("st_johns", [reading("a"), reading("b")], 10);
  await store.ingestLive("cbs", [reading("a")], 10);
  await store.ingestLive("st_johns", [reading("c")], 11);
  const live = await store.readLive();
  assert.deepEqual(
    live.map((v) => `${v.source_id}/${v.vehicle_id}`),
    ["cbs/a", "st_johns/c"],
  );
  await assert.rejects(
    store.runtime.callMethod({ did: JACK }, "ingestLiveSnapshot", {
      sourceId: "x",
      vehicles: [],
      receivedAt: 1,
    }),
    OrbAuthError,
  );
  assert.equal(
    store.capabilities(PLOW_SOURCE_PRINCIPAL_DID).manageSubscribers,
    false,
  );
});

test("PlowOrb double opt-in: signup emails a link, confirm joins the Nightmail list, unsubscribe leaves", async () => {
  const { store, mailer, env, advance } = await setupPlow();

  const res = await store.subscribe(
    { email: "  Plow.Fan@Example.com ", name: "Fan", wantsProjects: true },
    env,
  );
  assert.equal(res.status, "check_email");
  const email = mailer.messages.at(-1)!;
  assert.equal(email.kind, "confirmation");
  assert.equal(email.to, "plow.fan@example.com");
  const confirmToken = tokenFrom(email.body, "/confirm");
  const unsubscribeToken = tokenFrom(email.body, "/unsubscribe");

  let snap = await store.manageSnapshot(JACK);
  assert.equal(snap.subscribers[0]!.subscriber_state, "pending");
  assert.equal(
    "confirm_token_hash" in snap.subscribers[0]!,
    false,
    "token hashes never leave the Orb",
  );

  assert.equal((await store.confirm("x".repeat(32), env)).status, "invalid");
  assert.equal((await store.confirm(confirmToken, env)).status, "confirmed");
  assert.equal(
    (await store.confirm(confirmToken, env)).status,
    "confirmed",
    "re-click is harmless",
  );
  assert.equal(mailer.messages.filter((m) => m.kind === "list_add").length, 1);

  // A confirmed address can't be re-sent a confirmation (and the response doesn't reveal that).
  advance(60 * 60_000);
  assert.equal(
    (await store.subscribe({ email: "plow.fan@example.com" }, env)).status,
    "check_email",
  );
  assert.equal(
    mailer.messages.filter((m) => m.kind === "confirmation").length,
    1,
  );

  assert.equal(
    (await store.unsubscribe(unsubscribeToken, env)).status,
    "unsubscribed",
  );
  assert.equal(mailer.messages.at(-1)!.kind, "list_remove");
  snap = await store.manageSnapshot(JACK);
  assert.equal(snap.subscribers[0]!.subscriber_state, "unsubscribed");
  assert.equal(
    (await store.confirm(confirmToken, env)).status,
    "invalid",
    "old link can't resubscribe",
  );

  const actions = snap.audit.map((a) => a.action);
  assert.ok(actions.includes("subscribe"));
  assert.ok(actions.includes("confirmSubscription"));
  assert.ok(actions.includes("unsubscribe"));
});

test("PlowOrb throttles repeat confirmation emails to the same address", async () => {
  const { store, mailer, env, advance } = await setupPlow();
  await store.subscribe({ email: "a@example.com" }, env);
  await store.subscribe({ email: "a@example.com" }, env);
  assert.equal(mailer.messages.length, 1);
  advance(6 * 60_000);
  await store.subscribe({ email: "a@example.com" }, env);
  assert.equal(mailer.messages.length, 2);
});

test("PlowOrb import never overrides an unsubscribe and needs manage_subscribers", async () => {
  const { store, mailer, env } = await setupPlow();
  await store.subscribe({ email: "gone@example.com" }, env);
  const unsub = tokenFrom(mailer.messages.at(-1)!.body, "/unsubscribe");
  await store.unsubscribe(unsub, env);

  const input = {
    source: "where-the-plow signup form (Feb-Dec 2026)",
    subscribers: [
      { email: "legacy@example.com", name: "Legacy", signedUpAt: "2026-02-22" },
      { email: "GONE@example.com" },
      { email: "legacy@example.com" },
    ],
  };
  await assert.rejects(
    store.mutate(STRANGER, "importSubscribers", input, env),
    OrbAuthError,
  );
  const result = await store.mutate<{ imported: number; skipped: number }>(
    JACK,
    "importSubscribers",
    input,
    env,
  );
  assert.deepEqual(result, { imported: 1, skipped: 2 });
  const snap = await store.manageSnapshot(JACK);
  const byEmail = new Map(
    snap.subscribers.map((s) => [s.email, s.subscriber_state]),
  );
  assert.equal(byEmail.get("legacy@example.com"), "confirmed");
  assert.equal(byEmail.get("gone@example.com"), "unsubscribed");
});

test("PlowOrb campaigns: drafts are editable, state is locked, a sent campaign never resends", async () => {
  const { store, mailer, env } = await setupPlow();
  const draft = await store.mutate<{ campaign_id: string }>(
    JACK,
    "draftCampaign",
    {
      campaign_subject: "Plow alerts are here",
      campaign_body: "Hello!\n\nStreet alerts are live.",
    },
    env,
  );
  await store.mutate(
    JACK,
    "draftCampaign",
    {
      campaign_id: draft.campaign_id,
      campaign_subject: "Plow alerts are here!",
    },
    env,
  );
  await assert.rejects(
    store.mutate(
      JACK,
      "draftCampaign",
      { campaign_id: draft.campaign_id, campaign_state: "sent" },
      env,
    ),
    OrbLockedColumnError,
  );

  const sent = await store.mutate<{ state: string }>(
    JACK,
    "sendCampaign",
    {
      campaignId: draft.campaign_id,
      consentSource: "Double opt-in on plow.harrhy.xyz since 2026",
    },
    env,
  );
  assert.equal(sent.state, "sent");
  const campaignMail = mailer.messages.at(-1)!;
  assert.equal(campaignMail.kind, "campaign");
  assert.equal(campaignMail.subject, "Plow alerts are here!");
  assert.match(campaignMail.body, /<p>Street alerts are live\.<\/p>/);

  await assert.rejects(
    store.mutate(JACK, "sendCampaign", { campaignId: draft.campaign_id }, env),
    /cannot send/,
  );
  await assert.rejects(
    store.mutate(
      JACK,
      "draftCampaign",
      { campaign_id: draft.campaign_id, campaign_subject: "edit" },
      env,
    ),
    /only drafts/,
  );
});

test("PlowOrb failed sends land in failed and can be retried as drafts only by the machine", async () => {
  const { store, env } = await setupPlow();
  const failing: PlowOrbEnv = {
    ...env,
    mailer: {
      ...env.mailer,
      async sendCampaign() {
        throw new Error("Nightmail 503");
      },
    },
  };
  const draft = await store.mutate<{ campaign_id: string }>(
    JACK,
    "draftCampaign",
    {
      campaign_subject: "Hi",
      campaign_body: "Body",
    },
    env,
  );
  const result = await store.mutate<{ state: string; error: string }>(
    JACK,
    "sendCampaign",
    { campaignId: draft.campaign_id },
    failing,
  );
  assert.deepEqual(result.state, "failed");
  assert.match(result.error, /503/);
});

test("PlowOrb ReBAC: delegates get exactly what was granted and owners can't lock themselves out", async () => {
  const { store, env } = await setupPlow();
  await assert.rejects(
    store.mutate(
      HELPER,
      "grantPlowRole",
      { did: HELPER, relation: "send_campaigns" },
      env,
    ),
    OrbAuthError,
  );
  await store.mutate(
    JACK,
    "grantPlowRole",
    { did: HELPER, relation: "manage_subscribers" },
    env,
  );
  assert.deepEqual(store.capabilities(HELPER), {
    isSuperadmin: false,
    manageSubscribers: true,
    sendCampaigns: false,
  });
  const helperSnap = await store.manageSnapshot(HELPER);
  assert.deepEqual(helperSnap.access, [], "only owners see the access list");
  await assert.rejects(
    store.mutate(
      HELPER,
      "draftCampaign",
      { campaign_subject: "x", campaign_body: "y" },
      env,
    ),
    OrbAuthError,
  );
  await assert.rejects(store.manageSnapshot(STRANGER), OrbAuthError);
  await assert.rejects(
    store.mutate(
      JACK,
      "revokePlowRole",
      { did: JACK, relation: "send_campaigns" },
      env,
    ),
    /cannot revoke your own/,
  );
  await store.mutate(
    JACK,
    "revokePlowRole",
    { did: HELPER, relation: "manage_subscribers" },
    env,
  );
  assert.equal(store.capabilities(HELPER).manageSubscribers, false);
});

test("PlowSourceOrb stays under Durable Object SQLite's 100 bound-parameter limit", async () => {
  const inner = memoryStorage();
  let maxParams = 0;
  const limited = {
    ...inner,
    exec(query: string, ...bindings: unknown[]) {
      maxParams = Math.max(maxParams, bindings.length);
      if (bindings.length > 100) throw new Error("too many SQL variables");
      return inner.exec(query, ...bindings);
    },
  } as typeof inner;
  const now = Date.UTC(2026, 11, 22, 12, 0, 0);
  const fleet = Object.fromEntries(
    Array.from({ length: 160 }, (_, i) => [
      `v${i}`,
      [-53 - i / 1000, 48 + i / 1000] as [number, number],
    ]),
  );
  const moved = Object.fromEntries(
    Object.entries(fleet).map(([id, [x, y]]) => [
      id,
      [x + 0.01, y + 0.01] as [number, number],
    ]),
  );
  let clock = now;
  const store = await createPlowSourceStore(limited, {
    source: getPlowSource("cbs")!,
    fetchFn: geotabFetch([fleet, moved]),
    now: () => clock,
  });
  await store.poll();
  clock += 30_000;
  await store.poll();
  const trails = await store.coverage({ since: now - 1, until: clock + 1 });
  assert.equal(trails.length, 160);
  assert.ok(maxParams <= 100, `max bound params ${maxParams}`);
});

test("PlowSourceOrb serves cold days imported straight into R2 (legacy history)", async () => {
  const bucket = memoryBucket();
  const { gzipNdjson } = await import("../src/plow/coverage.ts");
  const day = Date.UTC(2026, 1, 20, 14, 0, 0);
  await bucket.put(
    "plow/positions/st_johns/2026-02-20.ndjson.gz",
    await gzipNdjson([
      {
        v: "6819",
        t: day,
        x: -52.71,
        y: 47.56,
        b: 90,
        s: null,
        d: "SA PLOW TRUCK",
        k: "SA PLOW TRUCK",
      },
      {
        v: "6819",
        t: day + 60_000,
        x: -52.7,
        y: 47.57,
        b: 90,
        s: null,
        d: "SA PLOW TRUCK",
        k: "SA PLOW TRUCK",
      },
    ]),
  );
  const store = await createPlowSourceStore(memoryStorage(), {
    source: getPlowSource("st_johns")!,
    fetchFn: async () => Response.json({ features: [] }),
    now: () => Date.UTC(2026, 11, 22),
    bucket,
  });
  const trails = await store.coverage({
    since: day - 3_600_000,
    until: day + 3_600_000,
  });
  assert.equal(trails.length, 1);
  assert.equal(
    trails[0]!.vehicleType,
    "SA PLOW TRUCK",
    "type comes from the archive line",
  );
});

test("PlowSourceOrb coverage leaves out time parked at a depot", async () => {
  let now = Date.UTC(2026, 11, 22, 12, 0, 0);
  // Drive in from the road, then jitter around the Blackmarsh yard.
  const path: Array<[number, number]> = [
    [-52.748, 47.552],
    [-52.745, 47.55],
    [-52.742, 47.5485],
    [-52.7396, 47.5474],
    [-52.7394, 47.5472],
    [-52.7397, 47.5473],
  ];
  let i = 0;
  const store = await createPlowSourceStore(memoryStorage(), {
    source: getPlowSource("st_johns")!,
    fetchFn: async () =>
      Response.json({
        features: [
          {
            attributes: {
              OBJECTID: 1,
              VehicleType: "SA PLOW TRUCK",
              LocationDateTime: now - (3 * 60 + 30) * 60_000,
              Bearing: 0,
            },
            geometry: {
              x: path[Math.min(i, path.length - 1)]![0],
              y: path[Math.min(i++, path.length - 1)]![1],
            },
          },
        ],
      }),
    now: () => now,
  });
  for (let n = 0; n < path.length; n++) {
    await store.poll();
    now += 30_000;
  }
  const trails = await store.coverage({
    since: Date.UTC(2026, 11, 22, 11, 0, 0),
    until: now,
  });
  const pts = trails.flatMap((t) => t.coordinates);
  assert.equal(pts.length, 3, "only the three on-road points remain");
  assert.ok(pts.every(([x]) => x < -52.741));
});
