/**
 * IP and CIDR parsing for the firewall. IPv4 stays a plain number so the hot
 * path never touches BigInt; IPv6 keeps only its top 64 bits, the routing
 * prefix every blocklist and ban works at (one /64 is one subscriber).
 */

export type ParsedIp = { v: 4; n: number } | { v: 6; hi: bigint };

export interface IpRange {
  readonly v: 4 | 6;
  readonly start: number | bigint;
  readonly end: number | bigint;
}

const U64 = (1n << 64n) - 1n;

function parseV4(s: string): number | null {
  let n = 0;
  let part = 0;
  let digits = 0;
  let dots = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 46) {
      if (digits === 0 || ++dots > 3) return null;
      n = n * 256 + part;
      part = 0;
      digits = 0;
    } else if (c >= 48 && c <= 57) {
      part = part * 10 + (c - 48);
      if (++digits > 3 || part > 255) return null;
    } else return null;
  }
  if (dots !== 3 || digits === 0) return null;
  return n * 256 + part;
}

function parseV6Half(part: string): number[] | null {
  if (part === "") return [];
  const out: number[] = [];
  const pieces = part.split(":");
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]!;
    if (i === pieces.length - 1 && p.includes(".")) {
      const v4 = parseV4(p);
      if (v4 === null) return null;
      out.push(Math.floor(v4 / 65536), v4 % 65536);
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/i.test(p)) return null;
    out.push(Number.parseInt(p, 16));
  }
  return out;
}

/** The eight 16-bit groups of an IPv6 address, or null. */
function parseV6Groups(input: string): number[] | null {
  let s = input;
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = parseV6Half(halves[0]!);
  const tail = halves.length === 2 ? parseV6Half(halves[1]!) : [];
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  return [...head, ...Array.from({ length: missing }, () => 0), ...tail];
}

const groupsHi = (g: readonly number[]): bigint =>
  (BigInt(g[0]!) << 48n) |
  (BigInt(g[1]!) << 32n) |
  (BigInt(g[2]!) << 16n) |
  BigInt(g[3]!);

/** Parses a client address. IPv4-mapped IPv6 (`::ffff:1.2.3.4`) reads as IPv4. */
export function parseIp(s: string): ParsedIp | null {
  if (!s) return null;
  if (!s.includes(":")) {
    const n = parseV4(s);
    return n === null ? null : { v: 4, n };
  }
  const g = parseV6Groups(s);
  if (!g) return null;
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0xffff
  ) {
    return { v: 4, n: g[6]! * 65536 + g[7]! };
  }
  return { v: 6, hi: groupsHi(g) };
}

/** Stable key for bans: the IPv4 address, or the IPv6 /64. */
export function ipKey(ip: ParsedIp): string {
  return ip.v === 4 ? `4:${ip.n}` : `6:${ip.hi.toString(16)}`;
}

/**
 * Parses `a.b.c.d/n`, `v6::/n`, or a bare address. IPv6 prefixes longer than
 * /64 widen to their /64.
 */
export function parseCidr(input: string): IpRange | null {
  const s = input.trim();
  const slash = s.indexOf("/");
  const addr = slash >= 0 ? s.slice(0, slash) : s;
  const ip = parseIp(addr);
  if (!ip) return null;
  const isV6Text = addr.includes(":");
  const maxBits = ip.v === 4 && !isV6Text ? 32 : 128;
  let bits = maxBits;
  if (slash >= 0) {
    const raw = s.slice(slash + 1);
    if (!/^\d{1,3}$/.test(raw)) return null;
    bits = Number(raw);
    if (bits > maxBits) return null;
  }
  if (ip.v === 4) {
    // A mapped v6 prefix counts its bits over the full 128.
    const b = isV6Text ? bits - 96 : bits;
    if (b < 0) return null;
    const size = 2 ** (32 - b);
    const start = ip.n - (ip.n % size);
    return { v: 4, start, end: start + size - 1 };
  }
  const b = Math.min(bits, 64);
  const span = b === 0 ? U64 : (1n << BigInt(64 - b)) - 1n;
  const start = ip.hi & (U64 ^ span);
  return { v: 6, start, end: start | span };
}
