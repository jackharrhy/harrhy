import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import {
  createFireRateLimitStore,
  isBannableRateLimitIp,
  type ConsumeRateLimitOptions,
} from "../src/fire/table.ts";
import { createFireStore } from "../src/orbs/fire/store.ts";
import type { FireOrbObject } from "../src/orbs/fire/orb.ts";
import {
  checkDurableRateLimit,
  resetRateLimits,
} from "../src/shared/rate-limit.ts";

async function createTestHarness(
  initialNow = Date.UTC(2026, 11, 28, 12, 0, 0),
) {
  let now = initialNow;
  const sql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const fireStore = await createFireStore(sql, {
    feeds: [],
    now: () => now,
    fetchFn: async () => new Response("", { status: 404 }),
  });
  const rateStore = createFireRateLimitStore(sql, {
    now: () => now,
    onEscalateBan: (input) => {
      fireStore.ban(input);
    },
  });
  return {
    fireStore,
    rateStore,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
      return now;
    },
  };
}

test("token bucket consumes exact burst and rejects with accurate resetAt", async () => {
  const { rateStore, now } = await createTestHarness();
  const key = "harbour-job-submit:203.0.113.10";
  const ip = "203.0.113.10";
  const limit = 5;
  const windowMs = 60_000; // 1 token every 12_000 ms

  for (let i = 0; i < limit; i++) {
    const res = rateStore.consume(key, ip, limit, windowMs);
    assert.equal(res.allowed, true);
    assert.equal(res.limit, limit);
    assert.equal(res.remaining, limit - 1 - i);
    assert.equal(res.escalated, false);
  }

  const denied = rateStore.consume(key, ip, limit, windowMs);
  assert.equal(denied.allowed, false);
  assert.equal(denied.remaining, 0);
  assert.equal(denied.limit, limit);
  assert.equal(denied.escalated, false);
  assert.equal(denied.resetAt, now() + 12_000);
});

test("token bucket refills continuously over time and caps at limit", async () => {
  const { rateStore, now, advance } = await createTestHarness();
  const key = "fourm-register:198.51.100.20";
  const ip = "198.51.100.20";
  const limit = 4;
  const windowMs = 40_000; // 1 token per 10_000 ms

  // Drain all 4 tokens
  for (let i = 0; i < 4; i++) {
    assert.equal(rateStore.consume(key, ip, limit, windowMs).allowed, true);
  }

  // Half a token after 5s -> still denied, 5s remaining until next token
  advance(5_000);
  const half = rateStore.consume(key, ip, limit, windowMs);
  assert.equal(half.allowed, false);
  assert.equal(half.resetAt, now() + 5_000);

  // Another 5s -> 1 full token available
  advance(5_000);
  const refilled = rateStore.consume(key, ip, limit, windowMs);
  assert.equal(refilled.allowed, true);
  assert.equal(refilled.remaining, 0);

  // Immediately after consuming that token, bucket is empty again
  assert.equal(rateStore.consume(key, ip, limit, windowMs).allowed, false);

  // Advancing far past windowMs caps tokens at `limit` (4), never above
  advance(10 * windowMs);
  const afterLongIdle = rateStore.consume(key, ip, limit, windowMs);
  assert.equal(afterLongIdle.allowed, true);
  assert.equal(afterLongIdle.remaining, limit - 1);
});

test("repeated 429 trips auto-escalate into a FireOrb IP ban", async () => {
  const { fireStore, rateStore, advance } = await createTestHarness();
  const ip = "203.0.113.77";
  const key = `harbour-job-submit:${ip}`;

  // Exhaust 1-token burst
  assert.equal(rateStore.consume(key, ip, 1, 60_000).allowed, true);

  // Trips 1..4 do not escalate (default escalateAfterTrips = 5)
  for (let trip = 1; trip <= 4; trip++) {
    const res = rateStore.consume(key, ip, 1, 60_000);
    assert.equal(res.allowed, false);
    assert.equal(res.escalated, false, `trip ${trip} should not escalate yet`);
    assert.equal(fireStore.check(ip).banned, null);
  }

  // 5th trip escalates into a 1-hour FireOrb ban
  const escalated = rateStore.consume(key, ip, 1, 60_000);
  assert.equal(escalated.allowed, false);
  assert.equal(escalated.escalated, true);

  const check = fireStore.check(ip);
  assert.ok(check.banned, "IP should now be banned in FireOrb");
  assert.equal(
    check.banned.reason,
    "Auto-ban: repeated 429 rate-limit trips on harbour-job-submit",
  );
  assert.equal(check.banned.expires_at - check.banned.created_at, 3_600_000);
  assert.equal(fireStore.snapshot()!.banV4.length, 1);

  // Trip counter resets after 15 minutes of quiet on another IP
  const ip2 = "198.51.100.88";
  const key2 = `fourm-register:${ip2}`;
  rateStore.consume(key2, ip2, 1, 60_000);
  rateStore.consume(key2, ip2, 1, 60_000, { escalateAfterTrips: 3 }); // trip 1
  rateStore.consume(key2, ip2, 1, 60_000, { escalateAfterTrips: 3 }); // trip 2
  advance(16 * 60_000); // > 15 min trip window; bucket also refilled
  assert.equal(rateStore.consume(key2, ip2, 1, 60_000).allowed, true); // drain again
  const postResetTrip1 = rateStore.consume(key2, ip2, 1, 60_000, {
    escalateAfterTrips: 3,
    banDurationMs: 1_800_000,
  });
  assert.equal(postResetTrip1.allowed, false);
  assert.equal(
    postResetTrip1.escalated,
    false,
    "trips should have reset after 15m window",
  );
  assert.equal(fireStore.check(ip2).banned, null);
});

test("loopback and invalid IPs are never auto-banned", async () => {
  const { fireStore, rateStore } = await createTestHarness();

  for (const addr of [
    "127.0.0.1",
    "127.255.0.1",
    "::ffff:127.0.0.1",
    "::1",
    "[::1]",
    "",
    "unknown",
  ]) {
    assert.equal(
      isBannableRateLimitIp(addr),
      false,
      `${addr} must not be bannable`,
    );
    const key = `fourm-register:${addr || "unknown"}`;
    // Exhaust bucket + trigger 8 trips
    rateStore.consume(key, addr, 1, 60_000);
    for (let i = 0; i < 8; i++) {
      const res = rateStore.consume(key, addr, 1, 60_000, {
        escalateAfterTrips: 2,
      });
      assert.equal(res.allowed, false);
      assert.equal(res.escalated, false, `${addr} must never escalate`);
    }
  }

  assert.equal(fireStore.listBans().length, 0);
});

test("stale buckets older than 1 hour are pruned automatically and on explicit prune()", async () => {
  const { rateStore, advance } = await createTestHarness();

  rateStore.consume("b1:203.0.113.1", "203.0.113.1", 5, 60_000);
  rateStore.consume("b2:203.0.113.2", "203.0.113.2", 5, 60_000);
  assert.equal(rateStore.bucketCount(), 2);

  // Advance 30 minutes and touch b2 so it stays fresh
  advance(30 * 60_000);
  rateStore.consume("b2:203.0.113.2", "203.0.113.2", 5, 60_000);
  assert.equal(rateStore.bucketCount(), 2);

  // Advance another 31 minutes (b1 is now 61m old, b2 is 31m old)
  // Periodic prune triggers inside consume() because > 10m passed since last prune
  advance(31 * 60_000);
  rateStore.consume("b3:203.0.113.3", "203.0.113.3", 5, 60_000);
  assert.equal(
    rateStore.bucketCount(),
    2,
    "b1 pruned automatically; b2 and b3 remain",
  );

  // Advance 2 hours and explicitly prune everything
  advance(2 * 60 * 60_000);
  const removed = rateStore.prune();
  assert.equal(removed, 2);
  assert.equal(rateStore.bucketCount(), 0);
});

test("checkDurableRateLimit uses FireOrb when bound and falls back to in-memory when unbound", async () => {
  resetRateLimits();
  const { fireStore, rateStore } = await createTestHarness(Date.now());

  const stub = {
    async consumeRateLimit(
      key: string,
      ip: string,
      limit: number,
      windowMs: number,
      options?: ConsumeRateLimitOptions,
    ) {
      return rateStore.consume(key, ip, limit, windowMs, options);
    },
  };
  const env = {
    FIRE_ORBS: {
      getByName: () => stub,
    } as unknown as DurableObjectNamespace<FireOrbObject>,
  };

  const req = new Request("https://siliconharbour.dev/jobs/submit", {
    method: "POST",
    headers: { "X-Forwarded-For": "203.0.113.55" },
  });

  const first = await checkDurableRateLimit(
    env,
    req,
    "harbour-job-submit",
    1,
    60_000,
    { escalateAfterTrips: 2 },
  );
  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 0);
  assert.equal(first.escalated, false);

  const trip1 = await checkDurableRateLimit(
    env,
    req,
    "harbour-job-submit",
    1,
    60_000,
    { escalateAfterTrips: 2 },
  );
  assert.equal(trip1.allowed, false);
  assert.equal(trip1.escalated, false);
  assert.ok(trip1.retryAfterSec >= 1);

  const trip2 = await checkDurableRateLimit(
    env,
    req,
    "harbour-job-submit",
    1,
    60_000,
    { escalateAfterTrips: 2 },
  );
  assert.equal(trip2.allowed, false);
  assert.equal(trip2.escalated, true);
  assert.ok(fireStore.check("203.0.113.55").banned);

  // Fallback when FIRE_ORBS is not bound
  const fallbackReq = new Request("https://4orm.harrhy.xyz/register", {
    method: "POST",
    headers: { "X-Forwarded-For": "198.51.100.99" },
  });
  const fb1 = await checkDurableRateLimit(
    undefined,
    fallbackReq,
    "fourm-register",
    1,
    60_000,
  );
  assert.equal(fb1.allowed, true);
  assert.equal(fb1.escalated, false);

  const fb2 = await checkDurableRateLimit(
    undefined,
    fallbackReq,
    "fourm-register",
    1,
    60_000,
  );
  assert.equal(fb2.allowed, false);
  assert.equal(fb2.escalated, false);
});
