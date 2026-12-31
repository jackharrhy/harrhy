import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_KEYS,
  checkRateLimit,
  clientRateLimitKey,
  resetRateLimits,
} from "../src/shared/rate-limit.ts";

test("checkRateLimit allows up to limit and blocks subsequent requests until window expires", () => {
  resetRateLimits();
  const t0 = 1_700_000_000_000;

  assert.deepEqual(checkRateLimit("plow:1.2.3.4", 3, 60_000, t0), {
    allowed: true,
    limit: 3,
    remaining: 2,
    resetSec: 60,
    retryAfterSec: 0,
  });
  assert.deepEqual(checkRateLimit("plow:1.2.3.4", 3, 60_000, t0 + 1_000), {
    allowed: true,
    limit: 3,
    remaining: 1,
    resetSec: 59,
    retryAfterSec: 0,
  });
  assert.deepEqual(checkRateLimit("plow:1.2.3.4", 3, 60_000, t0 + 2_000), {
    allowed: true,
    limit: 3,
    remaining: 0,
    resetSec: 58,
    retryAfterSec: 0,
  });

  const blocked = checkRateLimit("plow:1.2.3.4", 3, 60_000, t0 + 10_500);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 50);

  // Different key is unaffected.
  assert.deepEqual(checkRateLimit("plow:5.6.7.8", 3, 60_000, t0 + 10_500), {
    allowed: true,
    limit: 3,
    remaining: 2,
    resetSec: 60,
    retryAfterSec: 0,
  });

  // Once the window expires, the counter resets.
  assert.deepEqual(checkRateLimit("plow:1.2.3.4", 3, 60_000, t0 + 60_000), {
    allowed: true,
    limit: 3,
    remaining: 2,
    resetSec: 60,
    retryAfterSec: 0,
  });
});

test("resetRateLimits clears all buckets", () => {
  resetRateLimits();
  const t0 = 1_700_000_000_000;

  assert.equal(checkRateLimit("k", 1, 60_000, t0).allowed, true);
  assert.equal(checkRateLimit("k", 1, 60_000, t0 + 100).allowed, false);

  resetRateLimits();
  assert.equal(checkRateLimit("k", 1, 60_000, t0 + 100).allowed, true);
});

test("checkRateLimit evicts expired or oldest entries at MAX_KEYS", () => {
  resetRateLimits();
  const t0 = 1_700_000_000_000;

  for (let i = 0; i < MAX_KEYS; i++) {
    checkRateLimit(`key:${i}`, 1, 60_000, t0);
  }
  // Oldest key (key:0) is currently blocked.
  assert.equal(checkRateLimit("key:0", 1, 60_000, t0 + 100).allowed, false);

  // Inserting a new key past MAX_KEYS evicts key:0.
  assert.equal(
    checkRateLimit("key:overflow", 1, 60_000, t0 + 100).allowed,
    true,
  );
  // key:0 was evicted, so it is allowed again.
  assert.equal(checkRateLimit("key:0", 1, 60_000, t0 + 100).allowed, true);
});

test("clientRateLimitKey prefers X-Forwarded-For over CF-Connecting-IP", () => {
  const spoofed = new Request("https://plow.harrhy.xyz/api/search?q=water", {
    headers: {
      "X-Forwarded-For": "203.0.113.5, 10.0.0.1",
      "CF-Connecting-IP": "198.51.100.99",
    },
  });
  assert.equal(
    clientRateLimitKey(spoofed, "plow-search"),
    "plow-search:203.0.113.5",
  );

  const fallback = new Request("https://plow.harrhy.xyz/api/search?q=water");
  assert.equal(
    clientRateLimitKey(fallback, "plow-search"),
    "plow-search:unknown",
  );
});
