/** Pure helpers for the weather layer: the "right now" line and radar frame picking. */

export interface Conditions {
  readonly observed_at: number;
  readonly temp_c: number | null;
  readonly wind_kmh: number | null;
  readonly gust_kmh: number | null;
  readonly visibility_km: number | null;
  readonly snow_depth_cm: number | null;
  readonly precip_24h_mm: number | null;
}

const round = (n: number) => Math.round(n);
/** A typographic minus, so "-1°" doesn't read as a dash. */
const degrees = (c: number) =>
  `${round(c) < 0 ? "−" : ""}${Math.abs(round(c))}°`;

/** "−2°, wind 14 km/h gusting 26, visibility 2.4 km, 9 cm on the ground, 3.3 mm in 24 hrs". */
export function conditionsText(c: Conditions): string {
  const parts: string[] = [];
  if (c.temp_c !== null) parts.push(degrees(c.temp_c));
  if (c.wind_kmh !== null) {
    const gust =
      c.gust_kmh !== null && c.gust_kmh >= c.wind_kmh + 10
        ? ` gusting ${round(c.gust_kmh)}`
        : "";
    parts.push(`wind ${round(c.wind_kmh)} km/h${gust}`);
  }
  if (c.visibility_km !== null && c.visibility_km < 10)
    parts.push(`visibility ${c.visibility_km.toFixed(1)} km`);
  if (c.snow_depth_cm !== null && c.snow_depth_cm > 0)
    parts.push(`${round(c.snow_depth_cm)} cm on the ground`);
  if (c.precip_24h_mm !== null && c.precip_24h_mm > 0)
    parts.push(`${c.precip_24h_mm.toFixed(1)} mm in 24 hrs`);
  return parts.join(", ");
}

export interface RadarFrame {
  readonly at: number;
  readonly rate: string | null;
  readonly type: string | null;
}

/** The most recent `limit` frames that have the chosen product, oldest first. */
export function radarFrames(
  frames: readonly RadarFrame[],
  kind: "rate" | "type",
  limit: number,
): { at: number; url: string }[] {
  return frames
    .flatMap((f) => (f[kind] ? [{ at: f.at, url: f[kind] }] : []))
    .toSorted((a, b) => a.at - b.at)
    .slice(-limit);
}
