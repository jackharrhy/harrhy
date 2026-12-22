/**
 * The selected vehicle's trail, as plain data: the route the server recorded,
 * a tail of live positions that arrived since, and the point the truck is
 * currently drawn at while it glides to the newest one.
 */

export type Coord = [number, number];

const same = (a: Coord, b: Coord) => a[0] === b[0] && a[1] === b[1];

/** A live position: appended (returning a new tail) only if the truck moved. */
export function extendTail(
  tail: readonly Coord[],
  recordedEnd: Coord | null | undefined,
  at: Coord,
): Coord[] | null {
  const last = tail.at(-1) ?? recordedEnd;
  return last && same(last, at) ? null : [...tail, at];
}

/** The server now has everything up to `recordedEnd`; keep only newer live points. */
export function trimTail(
  tail: readonly Coord[],
  recordedEnd: Coord | null | undefined,
): Coord[] {
  const i = recordedEnd ? tail.findIndex((c) => same(c, recordedEnd)) : -1;
  return i >= 0 ? tail.slice(i + 1) : [...tail];
}

/**
 * Lines to draw: the recorded ones, the last extended with the tail up to
 * `tip` (where the truck is drawn). Mid-glide, the point the truck is heading
 * to is left off, wherever it is (tail or the end of the recorded route), so
 * the line never runs ahead of the truck. With nothing recorded, the tail is
 * its own line once it has two points.
 */
export function trailLines(
  recorded: readonly (readonly Coord[])[],
  tail: readonly Coord[],
  gliding: boolean,
  tip?: Coord,
): Coord[][] {
  const lines = recorded.map((line) => [...line]);
  const last = lines.pop() ?? [];
  const path = [...last, ...tail];
  if (gliding) path.pop();
  if (tip) path.push(tip);
  if (recorded.length || path.length > 1) lines.push(path);
  return lines;
}

/** Larger moves than this (in degrees, |dx| + |dy|) snap instead of sliding across town. */
const SNAP_DEGREES = 0.02;

/** Where a vehicle is drawn at eased progress `k` from `from` to `to`. */
export function glide(from: Coord | undefined, to: Coord, k: number): Coord {
  if (!from || k >= 1) return to;
  if (Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]) > SNAP_DEGREES)
    return to;
  const ease = 1 - (1 - k) ** 3;
  return [
    from[0] + (to[0] - from[0]) * ease,
    from[1] + (to[1] - from[1]) * ease,
  ];
}
