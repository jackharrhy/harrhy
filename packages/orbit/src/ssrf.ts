export interface BlockedHostOptions {
  /** Additional exact hostnames or `.suffix` domains to block (lowercase). */
  readonly extraBlockedHosts?: readonly string[];
  /** Additional exact IPv4 octets `[a, b, c, d]` to block. */
  readonly extraBlockedIpv4?: readonly (readonly [
    number,
    number,
    number,
    number,
  ])[];
  /** Additional exact IPv6 8-group tuples to block. */
  readonly extraBlockedIpv6?: readonly (readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ])[];
}

function isBlockedIpv4(
  a: number,
  b: number,
  c: number,
  d: number,
  extra?: readonly (readonly [number, number, number, number])[],
): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a >= 224) return true; // multicast / reserved / broadcast
  if (extra) {
    for (const [ea, eb, ec, ed] of extra) {
      if (a === ea && b === eb && c === ec && d === ed) return true;
    }
  }
  return false;
}

function parseIpv4Octets(
  host: string,
): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return null;
  return [a, b, c, d];
}

function parseIpv6Side(part: string): number[] | null {
  if (!part) return [];
  const tokens = part.split(":");
  const out: number[] = [];
  for (const tok of tokens) {
    if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
    out.push(Number.parseInt(tok, 16));
  }
  return out;
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Parses an IPv6 literal (with or without `::` compression, trailing dotted-quad
 * IPv4, or `%zone` suffix) into 8 16-bit groups. Returns `null` if malformed.
 */
function parseIpv6Groups(raw: string): number[] | null {
  const zoneIdx = raw.indexOf("%");
  const addr = zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw;
  if (!addr) return null;

  let working = addr;
  let trailingIpv4Groups: [number, number] | null = null;

  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const octets = parseIpv4Octets(working.slice(lastColon + 1));
    if (!octets) return null;
    trailingIpv4Groups = [
      (octets[0] << 8) | octets[1],
      (octets[2] << 8) | octets[3],
    ];
    working = working.slice(0, lastColon);
    if (working === ":") working = "::";
  }

  const targetCount = trailingIpv4Groups ? 6 : 8;
  const doubleColonParts = working.split("::");
  if (doubleColonParts.length > 2) return null;

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseIpv6Side(doubleColonParts[0]!);
    const right = parseIpv6Side(doubleColonParts[1]!);
    if (!left || !right) return null;
    const missing = targetCount - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array.from({ length: missing }, () => 0), ...right];
  } else {
    const single = parseIpv6Side(doubleColonParts[0]!);
    if (!single || single.length !== targetCount) return null;
    groups = single;
  }

  if (trailingIpv4Groups) {
    groups.push(trailingIpv4Groups[0], trailingIpv4Groups[1]);
  }
  return groups.length === 8 ? groups : null;
}

function isBlockedIpv6Groups(
  g: number[],
  options?: BlockedHostOptions,
): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // Unspecified `::` or loopback `::1`
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    (g7 === 0 || g7 === 1)
  ) {
    return true;
  }
  // ULA `fc00::/7`
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // Link-local `fe80::/10`
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // Multicast `ff00::/8`
  if ((g0 & 0xff00) === 0xff00) return true;
  // NAT64 well-known `64:ff9b::/96` or local-use `64:ff9b:1::/48`
  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)
  ) {
    return true;
  }
  // 6to4 `2002::/16` (embeds IPv4 in g1..g2)
  if (g0 === 0x2002) {
    return isBlockedIpv4(
      g1 >> 8,
      g1 & 0xff,
      g2 >> 8,
      g2 & 0xff,
      options?.extraBlockedIpv4,
    );
  }
  if (options?.extraBlockedIpv6) {
    for (const ex of options.extraBlockedIpv6) {
      if (
        g0 === ex[0] &&
        g1 === ex[1] &&
        g2 === ex[2] &&
        g3 === ex[3] &&
        g4 === ex[4] &&
        g5 === ex[5] &&
        g6 === ex[6] &&
        g7 === ex[7]
      ) {
        return true;
      }
    }
  }
  // IPv4-mapped `::ffff:0:0/96`, deprecated IPv4-compatible `::a.b.c.d`, or IPv4-translated `::ffff:0:0:0/96`
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    ((g4 === 0 && g5 === 0xffff) ||
      (g4 === 0 && g5 === 0) ||
      (g4 === 0xffff && g5 === 0))
  ) {
    return isBlockedIpv4(
      g6 >> 8,
      g6 & 0xff,
      g7 >> 8,
      g7 & 0xff,
      options?.extraBlockedIpv4,
    );
  }
  return false;
}

/**
 * Returns `true` if `hostname` is an invalid, local, private, link-local,
 * CGNAT/Tailscale, loopback, ULA, NAT64, or IPv4-mapped private IPv6 host.
 */
export function isBlockedPublicHost(
  hostname: string,
  options?: BlockedHostOptions,
): boolean {
  if (!hostname) return true;
  if (/[/?#@\\\s]/.test(hostname) || hasControlChars(hostname)) return true;

  const unwrapped = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!unwrapped) return true;

  const normalized = unwrapped.replace(/\.+$/, "");
  if (!normalized) return true;

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal")
  ) {
    return true;
  }

  if (options?.extraBlockedHosts) {
    for (const rawPattern of options.extraBlockedHosts) {
      const pattern = rawPattern.toLowerCase().replace(/\.+$/, "");
      if (
        normalized === pattern ||
        normalized.endsWith(pattern.startsWith(".") ? pattern : `.${pattern}`)
      ) {
        return true;
      }
    }
  }

  const ipv4 = parseIpv4Octets(normalized);
  if (ipv4) {
    return isBlockedIpv4(
      ipv4[0],
      ipv4[1],
      ipv4[2],
      ipv4[3],
      options?.extraBlockedIpv4,
    );
  }

  if (normalized.includes(":")) {
    const groups = parseIpv6Groups(normalized);
    if (!groups) return true;
    return isBlockedIpv6Groups(groups, options);
  }

  return false;
}

/** Shared Harrhy infra SSRF blocklist (bowring public IPs + internal S3 bridge). */
export const HARRHY_BLOCKED_HOST_OPTIONS: BlockedHostOptions = {
  extraBlockedHosts: ["s3.harrhy.xyz"],
  extraBlockedIpv4: [[51, 222, 138, 167]],
  extraBlockedIpv6: [[0x2607, 0x5300, 0x0205, 0x0200, 0, 0, 0, 0xc7e2]],
};
