import { jsonResponse } from "@harrhy/orbit/http";
import { API_ORIGIN } from "../brand.ts";
import { isCustomApiUserAgent } from "../telemetry-enrichment.ts";

export interface ApiErrorResponse extends Response {
  readonly __apiError?: true;
}

export function apiError(
  code: string,
  message: string,
  status: number,
  target?: string,
): ApiErrorResponse {
  return jsonResponse(
    {
      error: {
        code,
        message,
        ...(target ? { target } : {}),
      },
    },
    status,
    "no-store",
  ) as ApiErrorResponse;
}

export function validateApiUserAgent(
  request: Request,
): ApiErrorResponse | null {
  if (isCustomApiUserAgent(request.headers.get("User-Agent"))) return null;
  return apiError(
    "UserAgentRequired",
    `Set a descriptive User-Agent header identifying your script or app, e.g. 'my-app/1.0 (you@example.com)'. Docs: ${API_ORIGIN}/`,
    403,
    "User-Agent",
  );
}

export interface PageParams {
  readonly offset: number;
  readonly limit: number;
}

export function parsePagination(
  url: URL,
  defaultLimit = 100,
  maxLimit = 1000,
): PageParams | ApiErrorResponse {
  const rawLimit = url.searchParams.get("limit");
  let limit = defaultLimit;
  if (rawLimit !== null && rawLimit.trim() !== "") {
    const n = Number(rawLimit);
    if (!Number.isInteger(n) || n < 1 || n > maxLimit) {
      return apiError(
        "InvalidParameter",
        `limit must be an integer between 1 and ${maxLimit}`,
        400,
        "limit",
      );
    }
    limit = n;
  }

  const rawCursor = url.searchParams.get("cursor");
  let offset = 0;
  if (rawCursor !== null && rawCursor.trim() !== "") {
    try {
      const normalized = rawCursor.replace(/-/g, "+").replace(/_/g, "/");
      const decoded = atob(normalized);
      const n = Number(decoded);
      if (!Number.isInteger(n) || n < 0) {
        return apiError("InvalidParameter", "Invalid cursor", 400, "cursor");
      }
      offset = n;
    } catch {
      return apiError("InvalidParameter", "Invalid cursor", 400, "cursor");
    }
  }
  return { offset, limit };
}

function encodeCursor(offset: number): string {
  return btoa(String(offset))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function buildNextLink(url: URL, nextOffset: number, limit: number): string {
  const next = new URL(url.href);
  next.searchParams.set("limit", String(limit));
  next.searchParams.set("cursor", encodeCursor(nextOffset));
  return next.href;
}

export function paginateItems<T>(
  items: readonly T[],
  url: URL,
  page: PageParams,
): {
  readonly slice: T[];
  readonly count: number;
  readonly total: number;
  readonly nextLink: string | null;
} {
  const total = items.length;
  const slice = items.slice(page.offset, page.offset + page.limit);
  const nextOffset = page.offset + slice.length;
  const nextLink =
    nextOffset < total ? buildNextLink(url, nextOffset, page.limit) : null;
  return { slice, count: slice.length, total, nextLink };
}

const MAX_ECMASCRIPT_DATE_MS = 8_640_000_000_000_000;

export function parseTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 && n <= MAX_ECMASCRIPT_DATE_MS
      ? n
      : null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) && ms >= 0 && ms <= MAX_ECMASCRIPT_DATE_MS
    ? ms
    : null;
}

export function parseOptionalIntParam(
  url: URL,
  name: string,
  min: number,
  max: number,
): number | null | ApiErrorResponse {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    return apiError(
      "InvalidParameter",
      `${name} must be an integer between ${min} and ${max}`,
      400,
      name,
    );
  }
  return n;
}

export function parseHistoryDays(
  url: URL,
  nowMs: number,
  maxDays: number,
): number | null | ApiErrorResponse {
  const explicitDays = parseOptionalIntParam(url, "days", 1, maxDays);
  if (explicitDays instanceof Response) return explicitDays;
  if (explicitDays !== null) return explicitDays;

  const rawSince = url.searchParams.get("since");
  const rawUntil = url.searchParams.get("until");
  if (rawSince === null && rawUntil === null) return null;
  const since = rawSince ? parseTimestamp(rawSince) : null;
  const until = rawUntil ? parseTimestamp(rawUntil) : nowMs;
  if (since === null) {
    return apiError(
      "InvalidParameter",
      "since must be an ISO 8601 timestamp or epoch ms",
      400,
      "since",
    );
  }
  if (until === null || since > until) {
    return apiError(
      "InvalidParameter",
      "until must be a valid timestamp >= since",
      400,
      "until",
    );
  }
  const days = Math.max(1, Math.ceil((until - since) / 86_400_000));
  if (days > maxDays) {
    return apiError(
      "InvalidParameter",
      `time window cannot exceed ${maxDays} days`,
      400,
      "since",
    );
  }
  return days;
}

export function parseTimeRange(
  url: URL,
  nowMs: number,
  maxDays: number,
):
  | { readonly sinceMs: number; readonly untilMs: number }
  | null
  | ApiErrorResponse {
  const explicitDays = parseOptionalIntParam(url, "days", 1, maxDays);
  if (explicitDays instanceof Response) return explicitDays;

  const rawSince = url.searchParams.get("since");
  const rawUntil = url.searchParams.get("until");
  const hasSince = rawSince !== null && rawSince.trim() !== "";
  const hasUntil = rawUntil !== null && rawUntil.trim() !== "";

  if (explicitDays === null && !hasSince && !hasUntil) return null;

  const untilMs = hasUntil ? parseTimestamp(rawUntil) : nowMs;
  if (untilMs === null) {
    return apiError(
      "InvalidParameter",
      "until must be an ISO 8601 timestamp or epoch ms",
      400,
      "until",
    );
  }

  const sinceMs = hasSince
    ? parseTimestamp(rawSince)
    : untilMs - (explicitDays ?? 7) * 86_400_000;
  if (sinceMs === null) {
    return apiError(
      "InvalidParameter",
      "since must be an ISO 8601 timestamp or epoch ms",
      400,
      "since",
    );
  }
  if (sinceMs > untilMs) {
    return apiError(
      "InvalidParameter",
      "until must be a valid timestamp >= since",
      400,
      "until",
    );
  }
  if (untilMs - sinceMs > maxDays * 86_400_000) {
    return apiError(
      "InvalidParameter",
      `time window cannot exceed ${maxDays} days`,
      400,
      "since",
    );
  }
  return { sinceMs, untilMs };
}
