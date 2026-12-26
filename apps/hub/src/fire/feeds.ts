/**
 * Blocklist feeds the FireOrb pulls. Both are free, low-false-positive lists
 * meant for "drop everything": Spamhaus DROP (hijacked and criminal netblocks;
 * Spamhaus asks for at most hourly fetches) and FireHOL level1 (DROP plus
 * DShield's top attackers, abuse.ch Feodo C2s and unallocated space).
 */

export interface FireFeed {
  readonly id: string;
  readonly label: string;
  readonly urls: readonly string[];
  readonly parse: (body: string) => string[];
}

/** Spamhaus DROP JSON: one `{"cidr": ...}` object a line, then a metadata line. */
export function parseSpamhausNdjson(body: string): string[] {
  const out: string[] = [];
  for (const line of body.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try {
      const row = JSON.parse(t) as { cidr?: unknown };
      if (typeof row.cidr === "string") out.push(row.cidr);
    } catch {
      // A torn line: skip it, the rest of the list still counts.
    }
  }
  return out;
}

/** FireHOL netset: one CIDR or address a line, `#` comments. */
export function parseNetset(body: string): string[] {
  const out: string[] = [];
  for (const line of body.split("\n")) {
    const t = line.trim();
    if (t && !t.startsWith("#")) out.push(t);
  }
  return out;
}

export const FIRE_FEEDS: readonly FireFeed[] = [
  {
    id: "spamhaus_drop",
    label: "Spamhaus DROP",
    urls: [
      "https://www.spamhaus.org/drop/drop_v4.json",
      "https://www.spamhaus.org/drop/drop_v6.json",
    ],
    parse: parseSpamhausNdjson,
  },
  {
    id: "firehol_level1",
    label: "FireHOL level1",
    urls: [
      "https://raw.githubusercontent.com/firehol/blocklist-ipsets/master/firehol_level1.netset",
    ],
    parse: parseNetset,
  },
];

/** Plain-text probe path list: one path/filename/extension a line, `#` comments. */
export function parsePathList(body: string): string[] {
  const out: string[] = [];
  for (const line of body.split("\n")) {
    const t = line.trim().toLowerCase();
    if (t && !t.startsWith("#")) out.push(t);
  }
  return out;
}

/**
 * Upstream scanner probe path lists pulled on FireOrb's feed schedule:
 *   - OWASP Core Rule Set `restricted-files.data` (~640 dotfiles, creds, configs)
 *   - CrowdSec `sensitive_data.txt` (~110 backup/dump/secret suffixes & dotfiles)
 * Local site-specific additions & allowlist exclusions splice on top in `tripwire.ts`.
 */
const TRIPWIRE_FEEDS: readonly FireFeed[] = [
  {
    id: "owasp_restricted_files",
    label: "OWASP CRS restricted-files",
    urls: [
      "https://raw.githubusercontent.com/coreruleset/coreruleset/main/rules/restricted-files.data",
    ],
    parse: parsePathList,
  },
  {
    id: "crowdsec_sensitive_data",
    label: "CrowdSec sensitive_data",
    urls: [
      "https://raw.githubusercontent.com/crowdsecurity/sec-lists/master/web/sensitive_data.txt",
    ],
    parse: parsePathList,
  },
];

/**
 * Always allowed, whatever a feed says: FireHOL level1 lists private and
 * reserved space as bogons, which is where local dev, Caddy and Tailscale live.
 */
export const RESERVED_ALLOW: readonly string[] = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "224.0.0.0/3",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
];

export const TRIPWIRE_STORAGE_KEY = "fire:tripwire_paths";
export const TRIPWIRE_REV_KEY = "fire:tripwire_rev";
const TRIPWIRE_FEED_KEY_PREFIX = "fire:tripwire_feed:";
const MIN_TRIPWIRE_FEED_ENTRIES = 20;
const MIN_TRIPWIRE_FEED_RATIO = 0.5;

export interface TripwireKvStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<unknown>;
}

/**
 * Refreshes OWASP + CrowdSec tripwire path feeds with per-feed fallback and
 * minimum-size guards, bumping `fire:tripwire_rev` only when the merged list
 * actually changes.
 */
export async function refreshTripwireFeedPaths(
  storage: TripwireKvStorage,
  options: {
    fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
    feeds?: readonly FireFeed[];
    minEntries?: number;
  } = {},
): Promise<{
  paths: string[];
  counts: Record<string, number>;
  errors: Record<string, string>;
  changed: boolean;
}> {
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const feeds = options.feeds ?? TRIPWIRE_FEEDS;
  const minFloor = options.minEntries ?? MIN_TRIPWIRE_FEED_ENTRIES;
  const prevCombined =
    (await storage.get<string[]>(TRIPWIRE_STORAGE_KEY)) ?? [];

  const merged = new Set<string>();
  const updates: Record<string, unknown> = {};
  const counts: Record<string, number> = {};
  const errors: Record<string, string> = {};
  let anyFeedSucceededOrCached = false;

  for (const feed of feeds) {
    const feedKey = `${TRIPWIRE_FEED_KEY_PREFIX}${feed.id}`;
    const prevFeed = (await storage.get<string[]>(feedKey)) ?? [];
    try {
      const fetched: string[] = [];
      for (const url of feed.urls) {
        const res = await fetchFn(url, {
          headers: { "User-Agent": "harrhy-fire-orb/1.0" },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          throw new Error(`${new URL(url).host} responded ${res.status}`);
        }
        fetched.push(...feed.parse(await res.text()));
      }
      const unique = [...new Set(fetched)];
      const floor = Math.max(
        minFloor,
        Math.floor(prevFeed.length * MIN_TRIPWIRE_FEED_RATIO),
      );
      if (unique.length < floor) {
        throw new Error(`only ${unique.length} entries, expected ${floor}+`);
      }
      for (const p of unique) merged.add(p);
      counts[feed.id] = unique.length;
      anyFeedSucceededOrCached = true;
      if (
        unique.length !== prevFeed.length ||
        unique.some((p, i) => p !== prevFeed[i])
      ) {
        updates[feedKey] = unique;
      }
    } catch (err) {
      errors[feed.id] = (
        err instanceof Error ? err.message : String(err)
      ).slice(0, 300);
      for (const p of prevFeed) merged.add(p);
      counts[feed.id] = prevFeed.length;
      if (prevFeed.length > 0) anyFeedSucceededOrCached = true;
    }
  }

  // If upgrading from pre-per-feed storage while all upstreams fail, preserve existing combined paths.
  if (!anyFeedSucceededOrCached && prevCombined.length > 0) {
    for (const p of prevCombined) merged.add(p);
  }

  const paths = [...merged];
  const sameAsBefore =
    paths.length === prevCombined.length &&
    paths.every((p, i) => p === prevCombined[i]);
  let changed = false;

  if (paths.length > 0 && !sameAsBefore) {
    const rev = ((await storage.get<number>(TRIPWIRE_REV_KEY)) ?? 0) + 1;
    updates[TRIPWIRE_STORAGE_KEY] = paths;
    updates[TRIPWIRE_REV_KEY] = rev;
    changed = true;
  }

  if (Object.keys(updates).length > 0) {
    await storage.put(updates);
  }

  return { paths, counts, errors, changed };
}
