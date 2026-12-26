import type { TelemetryGearState } from "./gear.machine.gen.ts";

export interface TelemetryGearSpec {
  readonly id: TelemetryGearState;
  readonly num: string;
  readonly short: string;
  readonly label: string;
  readonly desc: string;
}

/** Single canonical metadata table for Lean's `TelemetryGearState` machine. */
export const GEAR_SPECS: readonly TelemetryGearSpec[] = [
  {
    id: "sneeze",
    num: "1",
    short: "1·SNZ",
    label: "Sneeze",
    desc: "All requests, asset hits, and child spans. For dev and debugging.",
  },
  {
    id: "cruise",
    num: "2",
    short: "2·CRS",
    label: "Cruise",
    desc: "All errors, slow (>250ms), writes, and pageviews; 5% static assets.",
  },
  {
    id: "eco",
    num: "3",
    short: "3·ECO",
    label: "Eco",
    desc: "Errors, slow requests, and pageview/vitals analytics. Drops routine 200s.",
  },
  {
    id: "shed",
    num: "4",
    short: "4·SHD",
    label: "Shed",
    desc: "Budget brake: 5xx errors, analytics rollups, and 1% trace sample.",
  },
] as const;

const GEAR_SPEC_BY_ID = new Map<string, TelemetryGearSpec>(
  GEAR_SPECS.map((g) => [g.id, g]),
);

export function gearShortLabel(gear: string): string {
  return GEAR_SPEC_BY_ID.get(gear)?.short ?? gear.toUpperCase();
}

export function parseTelemetryGear(raw: unknown): TelemetryGearState | null {
  if (typeof raw !== "string") return null;
  return GEAR_SPEC_BY_ID.get(raw)?.id ?? null;
}
