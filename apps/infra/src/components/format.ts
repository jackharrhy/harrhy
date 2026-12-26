export { formatBytes, formatDuration, formatIsoShort } from "@harrhy/orbit/std";

export type TelemetryViewId =
  | "system"
  | "orbs"
  | "host"
  | "stream"
  | "analytics"
  | "budget";

export type TelemetryWindowId = "15m" | "1h" | "24h" | "7d" | "14d";

export const WINDOW_IDS: readonly TelemetryWindowId[] = [
  "15m",
  "1h",
  "24h",
  "7d",
  "14d",
];

export const WINDOW_MS: Record<TelemetryWindowId, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "14d": 14 * 24 * 60 * 60 * 1000,
};

export function parseWindowId(raw: string | null): TelemetryWindowId {
  if (
    raw === "15m" ||
    raw === "1h" ||
    raw === "24h" ||
    raw === "7d" ||
    raw === "14d"
  ) {
    return raw;
  }
  return "24h";
}

export function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
