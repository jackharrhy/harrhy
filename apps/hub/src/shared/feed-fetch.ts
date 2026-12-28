/** Shared plumbing for the upstream HTTP feeds the hub's Data Orbs poll. */

export type FeedFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export const FEED_USER_AGENT = "where-the-plow (+https://plow.harrhy.xyz)";

/** The slice of an R2 bucket the Data Orb archives use. */
export interface ArchiveBucket {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array> } | null>;
}

export const NL511_ORIGIN = "https://511nl.ca";

export function nl511ApiUrl(resource: string, key: string): string {
  const url = new URL(`/api/v2/get/${resource}`, NL511_ORIGIN);
  url.searchParams.set("key", key);
  url.searchParams.set("format", "json");
  return url.toString();
}

const MAX_RETRY_AFTER_MS = 60 * 60_000;

/** Parse HTTP `Retry-After` (delta-seconds or HTTP-date) into milliseconds. */
function parseRetryAfterMs(
  header: string | null,
  now = Date.now(),
): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed);
    if (!Number.isFinite(secs) || secs <= 0) return null;
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(1_000, secs * 1_000));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return null;
  const delta = dateMs - now;
  if (delta <= 0) return null;
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(1_000, delta));
}

export class FeedHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;

  constructor(
    message: string,
    status: number,
    retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "FeedHttpError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface FetchFeedOptions {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: BodyInit | null;
  readonly timeoutMs?: number;
  /** Allow 304 Not Modified to be returned directly without throwing. */
  readonly allowNotModified?: boolean;
  /** Secret substring (e.g. API key) scrubbed from any thrown error message. */
  readonly scrubSecret?: string | null;
  /** Human-readable upstream label used in error messages (defaults to host). */
  readonly label?: string;
}

/**
 * Canonical outbound HTTP fetcher for Data Orbs:
 * - Always sends an honest `User-Agent` (`FEED_USER_AGENT` unless overridden)
 * - Enforces an `AbortSignal.timeout`
 * - Drains/cancels non-OK response bodies so `workerd` sockets are never leaked
 * - Parses `Retry-After` on 429/503 into `FeedHttpError` for `runSchedule` backoff
 * - Scrubs optional secrets from thrown errors
 */
export async function fetchFeed(
  fetchFn: FeedFetch,
  url: string,
  options: FetchFeedOptions = {},
): Promise<Response> {
  const secret = options.scrubSecret?.trim() || null;
  const label =
    options.label ??
    (() => {
      try {
        return new URL(url).host;
      } catch {
        return "upstream";
      }
    })();

  let res: Response;
  try {
    res = await fetchFn(url, {
      method: options.method,
      body: options.body,
      headers: {
        "User-Agent": FEED_USER_AGENT,
        ...options.headers,
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
  } catch (err) {
    if (secret && err instanceof Error) {
      throw new Error(err.message.replaceAll(secret, "***"), { cause: err });
    }
    throw err;
  }

  if (options.allowNotModified && res.status === 304) {
    await res.body?.cancel().catch(() => undefined);
    return res;
  }

  if (!res.ok) {
    const retryAfterMs =
      res.status === 429 || res.status === 503
        ? parseRetryAfterMs(res.headers.get("Retry-After"))
        : null;
    await res.body?.cancel().catch(() => undefined);
    throw new FeedHttpError(
      `${label} responded ${res.status}`,
      res.status,
      retryAfterMs,
    );
  }

  return res;
}

/** Fetch a 511 NL developer API JSON resource while scrubbing `key` from errors. */
export async function fetch511Json(
  resource: string,
  key: string,
  fetchFn: FeedFetch,
  timeoutMs = 15_000,
): Promise<unknown> {
  const res = await fetchFeed(fetchFn, nl511ApiUrl(resource, key), {
    timeoutMs,
    scrubSecret: key,
    label: `511nl.ca ${resource}`,
  });
  return res.json();
}

/** Run `fn` over `items` with bounded concurrency (respecting `workerd`'s 6-socket cap). */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const concurrency = Math.max(1, Math.min(limit, items.length || 1));
  const results = Array.from<R>({ length: items.length });
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]!, idx);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

/** 32-bit FNV-1a content hash as lowercase hex for Data Orb span deduplication. */
export function fnv1aHex(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "\u2019",
  lsquo: "\u2018",
  ldquo: "\u201c",
  rdquo: "\u201d",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
    if (code.startsWith("#")) {
      const n =
        code[1]?.toLowerCase() === "x"
          ? Number.parseInt(code.slice(2), 16)
          : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff
        ? String.fromCodePoint(n)
        : m;
    }
    return HTML_ENTITIES[code.toLowerCase()] ?? m;
  });
}

const ST_JOHNS_LANDMARKS: ReadonlyArray<{
  readonly match: RegExp;
  readonly lat: number;
  readonly lon: number;
}> = [
  { match: /city hall|10 new gower/i, lat: 47.5615, lon: -52.7126 },
  { match: /ship pub|265 duckworth/i, lat: 47.5659, lon: -52.7073 },
  { match: /bannerman park|military rd/i, lat: 47.5699, lon: -52.7059 },
  { match: /george st|black sheep/i, lat: 47.5624, lon: -52.7111 },
  { match: /water st|second stage|3 sisters/i, lat: 47.5636, lon: -52.7087 },
  { match: /duckworth st|lucy'?s/i, lat: 47.5666, lon: -52.7061 },
  { match: /freshwater rd|freshwater road/i, lat: 47.5648, lon: -52.7285 },
  { match: /kenmount/i, lat: 47.5542, lon: -52.7689 },
  { match: /topsail/i, lat: 47.5305, lon: -52.7695 },
  {
    match: /elizabeth ave|mun|memorial university|prince philip/i,
    lat: 47.5738,
    lon: -52.7351,
  },
  { match: /quidi vidi/i, lat: 47.5819, lon: -52.6776 },
  { match: /carpasian/i, lat: 47.5762, lon: -52.7204 },
  { match: /stavanger/i, lat: 47.6145, lon: -52.7147 },
  { match: /torbay rd|torbay road/i, lat: 47.5945, lon: -52.7186 },
  { match: /mount pearl|commonwealth ave/i, lat: 47.5189, lon: -52.8058 },
  { match: /paradise/i, lat: 47.5356, lon: -52.8685 },
  { match: /cbs|conception bay south/i, lat: 47.5082, lon: -52.9978 },
  { match: /st\.?\s*john'?s/i, lat: 47.5615, lon: -52.7126 },
  { match: /corner brook/i, lat: 48.9483, lon: -57.9522 },
  { match: /gander/i, lat: 48.9569, lon: -54.6089 },
  { match: /grand falls|windsor/i, lat: 48.9369, lon: -55.6644 },
  { match: /happy valley|goose bay/i, lat: 53.3017, lon: -60.3261 },
  { match: /clarenville/i, lat: 48.1636, lon: -53.9652 },
  { match: /carbonear/i, lat: 47.7375, lon: -53.2294 },
  { match: /bay roberts/i, lat: 47.5978, lon: -53.2647 },
  { match: /old perlican/i, lat: 48.0811, lon: -53.0056 },
];

export function geocodeNlLocation(
  text?: string | null,
): { lat: number; lon: number } | null {
  if (!text) return null;
  for (const lm of ST_JOHNS_LANDMARKS) {
    if (lm.match.test(text)) {
      let hash = 0;
      for (let i = 0; i < text.length; i++) {
        hash = (hash * 31 + text.charCodeAt(i)) | 0;
      }
      const dLat = ((hash & 0xff) / 255 - 0.5) * 0.0022;
      const dLon = (((hash >> 8) & 0xff) / 255 - 0.5) * 0.003;
      return {
        lat: Number((lm.lat + dLat).toFixed(5)),
        lon: Number((lm.lon + dLon).toFixed(5)),
      };
    }
  }
  return null;
}
