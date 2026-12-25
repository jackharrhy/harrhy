import { parseCidr, type ParsedIp } from "./ip.ts";

/**
 * Sorted, non-overlapping ranges in typed arrays, searched by bisection. With
 * ~10k ranges a lookup is ~14 comparisons and allocates nothing for IPv4.
 */
export interface RangeTable {
  readonly v4Start: Uint32Array;
  readonly v4End: Uint32Array;
  readonly v4Rule: Uint16Array;
  readonly v6Start: BigUint64Array;
  readonly v6End: BigUint64Array;
  readonly v6Rule: Uint16Array;
}

export interface RuleEntry {
  readonly cidr: string;
  /** Index into the snapshot's rule names; earlier rules win overlaps. */
  readonly rule: number;
}

interface Span<T> {
  start: T;
  end: T;
  rule: number;
}

function merge<T extends number | bigint>(
  spans: Span<T>[],
  next: (x: T) => T,
): Span<T>[] {
  spans.sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : a.rule - b.rule,
  );
  const out: Span<T>[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (!last || s.start > last.end) {
      out.push({ ...s });
    } else if (s.end > last.end) {
      // Overlap: the earlier span keeps its rule; any tail past it is its own span.
      if (s.rule === last.rule) last.end = s.end;
      else out.push({ start: next(last.end), end: s.end, rule: s.rule });
    }
  }
  return out;
}

/** Compiles CIDRs into a table; unparseable entries are skipped. */
export function compileTable(entries: readonly RuleEntry[]): RangeTable {
  const v4: Span<number>[] = [];
  const v6: Span<bigint>[] = [];
  for (const e of entries) {
    const r = parseCidr(e.cidr);
    if (!r) continue;
    if (r.v === 4) {
      v4.push({ start: r.start as number, end: r.end as number, rule: e.rule });
    } else {
      v6.push({ start: r.start as bigint, end: r.end as bigint, rule: e.rule });
    }
  }
  const m4 = merge(v4, (x) => x + 1);
  const m6 = merge(v6, (x) => x + 1n);
  return {
    v4Start: Uint32Array.from(m4, (s) => s.start),
    v4End: Uint32Array.from(m4, (s) => s.end),
    v4Rule: Uint16Array.from(m4, (s) => s.rule),
    v6Start: BigUint64Array.from(m6, (s) => s.start),
    v6End: BigUint64Array.from(m6, (s) => s.end),
    v6Rule: Uint16Array.from(m6, (s) => s.rule),
  };
}

/** Rule index covering `ip`, or -1. */
export function lookup(table: RangeTable, ip: ParsedIp): number {
  if (ip.v === 4) {
    const starts = table.v4Start;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid]! <= ip.n) lo = mid + 1;
      else hi = mid - 1;
    }
    return hi >= 0 && ip.n <= table.v4End[hi]! ? table.v4Rule[hi]! : -1;
  }
  const starts = table.v6Start;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid]! <= ip.hi) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi >= 0 && ip.hi <= table.v6End[hi]! ? table.v6Rule[hi]! : -1;
}
