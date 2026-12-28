import { getFireOrbStub, type HubOrbBindings } from "../orb-bindings.gen.ts";
import type { FireOrbObject } from "../orbs/fire/orb.ts";
import { clientAddress } from "./request-ip.ts";

export const MAX_KEYS = 10_000;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateLimitBucket>();

function pruneOrEvict(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
  while (buckets.size >= MAX_KEYS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetSec: number;
  readonly retryAfterSec: number;
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): RateLimitResult {
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  if (limit <= 0) {
    return {
      allowed: false,
      limit: 0,
      remaining: 0,
      resetSec: windowSec,
      retryAfterSec: windowSec,
    };
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    if (!existing && buckets.size >= MAX_KEYS) {
      pruneOrEvict(now);
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      resetSec: windowSec,
      retryAfterSec: 0,
    };
  }

  const resetSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  if (existing.count >= limit) {
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetSec,
      retryAfterSec: resetSec,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - existing.count),
    resetSec,
    retryAfterSec: 0,
  };
}

export function rateLimitHeaders(
  result: RateLimitResult,
): Record<string, string> {
  return {
    "RateLimit-Limit": String(result.limit),
    "RateLimit-Remaining": String(result.remaining),
    "RateLimit-Reset": String(result.resetSec),
    ...(result.allowed ? {} : { "Retry-After": String(result.retryAfterSec) }),
  };
}

export function clientRateLimitKey(request: Request, scope: string): string {
  const ip = clientAddress(request) || "unknown";
  return `${scope}:${ip}`;
}

export interface DurableRateLimitOptions {
  readonly escalateAfterTrips?: number;
  readonly banDurationMs?: number;
}

/**
 * Durable token-bucket rate limit backed by `FireOrbObject` (with automatic
 * FireOrb IP ban escalation on repeated 429 trips). Falls back gracefully to
 * the in-memory fixed-window limiter when `FIRE_ORBS` is not bound.
 */
export async function checkDurableRateLimit(
  env: { FIRE_ORBS?: DurableObjectNamespace<FireOrbObject> } | undefined,
  request: Request,
  bucket: string,
  limit: number,
  windowMs: number,
  options?: DurableRateLimitOptions,
): Promise<RateLimitResult & { escalated?: boolean }> {
  const ip = clientAddress(request);
  const key = `${bucket}:${ip || "unknown"}`;

  if (env?.FIRE_ORBS) {
    try {
      const stub = getFireOrbStub(env as HubOrbBindings);
      if (typeof stub.consumeRateLimit === "function") {
        const now = Date.now();
        const res = await stub.consumeRateLimit(
          key,
          ip,
          limit,
          windowMs,
          options,
        );
        const resetSec = Math.max(1, Math.ceil((res.resetAt - now) / 1000));
        return {
          allowed: res.allowed,
          limit: res.limit,
          remaining: res.remaining,
          resetSec,
          retryAfterSec: res.allowed ? 0 : resetSec,
          escalated: res.escalated,
        };
      }
    } catch {
      // Fall back to local in-memory rate limiting if FireOrb is unavailable.
    }
  }

  return {
    ...checkRateLimit(key, limit, windowMs),
    escalated: false,
  };
}

export function resetRateLimits(): void {
  buckets.clear();
}
