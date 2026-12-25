/** Sampling a wind grid; kept free of the map so tests can import it. */

export interface Field {
  west: number;
  south: number;
  dx: number;
  dy: number;
  cols: number;
  rows: number;
  u: (number | null)[];
  v: (number | null)[];
}

/** Wind (m/s east, m/s north) at a point, bilinear between cell centres; null outside or mostly unknown. */
export function sampleWind(
  f: Field,
  lng: number,
  lat: number,
): [number, number] | null {
  const north = f.south + f.rows * f.dy;
  const fc = (lng - f.west) / f.dx - 0.5;
  const fr = (north - lat) / f.dy - 0.5;
  if (fc < 0 || fr < 0 || fc > f.cols - 1 || fr > f.rows - 1) return null;
  const c0 = Math.floor(fc);
  const r0 = Math.floor(fr);
  const c1 = Math.min(c0 + 1, f.cols - 1);
  const r1 = Math.min(r0 + 1, f.rows - 1);
  const tc = fc - c0;
  const tr = fr - r0;
  // Unknown corners (open sea edges, missing cells) drop out; too few known and there's no answer.
  const corners: [number, number][] = [
    [r0 * f.cols + c0, (1 - tc) * (1 - tr)],
    [r0 * f.cols + c1, tc * (1 - tr)],
    [r1 * f.cols + c0, (1 - tc) * tr],
    [r1 * f.cols + c1, tc * tr],
  ];
  const mix = (arr: (number | null)[]) => {
    let sum = 0;
    let weight = 0;
    for (const [i, w] of corners) {
      const val = arr[i];
      if (val == null || w === 0) continue;
      sum += val * w;
      weight += w;
    }
    return weight < 0.5 ? null : sum / weight;
  };
  const u = mix(f.u);
  const v = mix(f.v);
  return u === null || v === null ? null : [u, v];
}

/** Index into bands sorted by `from`, for a speed in m/s. */
export function bandOf(bands: readonly { from: number }[], ms: number): number {
  const kmh = ms * 3.6;
  let i = 0;
  while (i + 1 < bands.length && kmh >= bands[i + 1]!.from) i++;
  return i;
}
