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
export const TRIPWIRE_FEEDS: readonly FireFeed[] = [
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
