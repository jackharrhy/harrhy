import { entityValue, type BspEntity } from "@harrhy/worldview-renderer/core";
import { point } from "./mesh.ts";

function numbers(raw: string | undefined) {
  const values = raw?.trim().split(/\s+/).map(Number) ?? [];
  return values.every(Number.isFinite) ? values : [];
}
function scalar(raw: string | undefined, fallback: number) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}
const clamp = (value: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, value));

// GoldSrc intensity isn't photometric. Keep conversion policy at the import
// boundary. Both hosts use ordinary World lights, shadows and exposure.
export function lights(entities: readonly BspEntity[]) {
  const brushes: string[] = [];
  let sun = "sun_energy = 0";
  for (const e of entities) {
    const get = (k: string) => entityValue(e, k);
    const kind = get("classname");
    if (!["light", "light_spot", "light_environment"].includes(kind ?? ""))
      continue;
    if ((scalar(get("spawnflags"), 0) & 1) !== 0) continue;
    const raw = numbers(get("_light"));
    const rgb = raw.length >= 3 ? raw.slice(0, 3) : [255, 255, 255];
    const intensity =
      raw[3] ?? (raw.length === 1 ? raw[0]! : scalar(get("light"), 300));
    if (intensity <= 0) continue;
    const color =
      "color(" +
      rgb.map((x) => clamp(x / 255, 0, 1).toFixed(5)).join(",") +
      ",1)";
    const angles = numbers(get("angles"));
    const yaw = scalar(get("angle"), angles[1] ?? 0);
    const pitch = scalar(get("pitch"), angles[0] ?? -90);
    if (kind === "light_environment") {
      sun =
        "sun_energy = " +
        clamp(intensity / 255, 0, 16) +
        " sun_color = " +
        color +
        " sun_yaw = " +
        yaw +
        " sun_pitch = " +
        clamp(Math.abs(pitch) || 45, 4, 89);
      continue;
    }
    const origin = numbers(get("origin"));
    if (origin.length !== 3) continue;
    const pos = point([origin[0]!, origin[1]!, origin[2]!]);
    const spot = kind === "light_spot";
    const cone = clamp(scalar(get("_cone2"), scalar(get("_cone"), 30)), 1, 89);
    const direction = spot
      ? 'light_type = "spot" rot = vec3(' +
        [-pitch, yaw, 0].join(",") +
        ") spot_angle = " +
        cone
      : 'light_type = "omni"';
    const power = clamp(intensity / 25, 0.01, 256);
    const range = clamp(Math.sqrt(power) * 5, 3, 64);
    brushes.push(
      'kind = "light" pos = vec3(' +
        pos.join(",") +
        ") " +
        direction +
        " color = " +
        color +
        " energy = " +
        power +
        " range = " +
        range +
        " attenuation = 2 shadows = true",
    );
  }
  return { brushes, sun };
}
