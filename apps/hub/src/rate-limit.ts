import { clientAddress } from "./telemetry-enrichment.ts";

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

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): { allowed: boolean; retryAfterSec: number } {
  if (limit <= 0) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)),
    };
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    if (!existing && buckets.size >= MAX_KEYS) {
      pruneOrEvict(now);
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function clientRateLimitKey(request: Request, scope: string): string {
  const ip = clientAddress(request) || "unknown";
  return `${scope}:${ip}`;
}

export function resetRateLimits(): void {
  buckets.clear();
}
