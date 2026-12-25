import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface HarrhyAuthConfig {
  token?: string;
  handle?: string;
  did?: string;
  capabilities?: string[];
  authUrl?: string;
  telemetryUrl?: string;
  telemetryToken?: string;
}

export const DEFAULT_AUTH_URL = "https://auth.harrhy.xyz";
export const DEFAULT_TELEMETRY_URL = "https://telemetry.harrhy.xyz";

export function configPath(): string {
  const base =
    process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(base, "harrhy", "auth.json");
}

export function loadConfig(): HarrhyAuthConfig {
  const path = configPath();
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as HarrhyAuthConfig;
  } catch {
    return {};
  }
}

export function saveConfig(next: HarrhyAuthConfig): void {
  const path = configPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  chmodSync(path, 0o600);
}

export function getAuthUrl(cfg: HarrhyAuthConfig): string {
  return (
    process.env.HARRHY_AUTH_URL?.trim() ||
    cfg.authUrl?.trim() ||
    DEFAULT_AUTH_URL
  ).replace(/\/+$/, "");
}

export function getTelemetryUrl(cfg: HarrhyAuthConfig): string {
  return (
    process.env.HARRHY_TELEMETRY_URL?.trim() ||
    cfg.telemetryUrl?.trim() ||
    DEFAULT_TELEMETRY_URL
  ).replace(/\/+$/, "");
}

export function getSessionToken(cfg: HarrhyAuthConfig): string | undefined {
  return process.env.HARRHY_TOKEN?.trim() || cfg.token?.trim() || undefined;
}

export function getTelemetryToken(cfg: HarrhyAuthConfig): string | undefined {
  return (
    process.env.HARRHY_TELEMETRY_TOKEN?.trim() ||
    process.env.TELEMETRY_TOKEN?.trim() ||
    cfg.telemetryToken?.trim() ||
    undefined
  );
}
