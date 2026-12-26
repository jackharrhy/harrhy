import type { RangeTable } from "./table.ts";

/** What a layer does with a match. `log` counts it and lets the request through. */
export type FireMode = "off" | "log" | "block";
export type FireLayer = "feeds" | "tripwire";

export const FIRE_LAYERS: readonly FireLayer[] = ["feeds", "tripwire"];
export const FIRE_MODES: readonly FireMode[] = ["off", "log", "block"];

/** Compiled once by the FireOrb, cached by every hub isolate. */
export interface FireSnapshot {
  readonly version: number;
  readonly modes: Record<FireLayer, FireMode>;
  readonly allow: RangeTable;
  readonly feeds: RangeTable;
  /** Feed id for each rule index in `feeds`. */
  readonly feedIds: readonly string[];
  readonly banV4: readonly number[];
  /** IPv6 bans as the hex of their /64. */
  readonly banV6: readonly string[];
  /** Upstream OWASP CRS + CrowdSec probe paths refreshed by FireOrb. */
  readonly tripwirePaths?: readonly string[];
}

interface FireHit {
  readonly rule: string;
  readonly action: "block" | "log";
  readonly count: number;
}

export interface FireReport {
  readonly hits: readonly FireHit[];
  /** Blocked requests per banned address key. */
  readonly banHits: readonly { key: string; count: number }[];
}

export interface FireBanInput {
  readonly ip: string;
  readonly reason: string;
  readonly path?: string;
  readonly userAgent?: string;
  readonly ttlMs: number;
}
