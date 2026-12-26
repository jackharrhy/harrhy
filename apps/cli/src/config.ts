import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { BASE_DOMAIN, SITE_BRANDS } from "@harrhy/orbit/brand";

export interface HarrhyAuthConfig {
  token?: string;
  handle?: string;
  did?: string;
  capabilities?: string[];
  authUrl?: string;
  infraUrl?: string;
}

const DEFAULT_AUTH_URL = `https://${SITE_BRANDS["app:auth"].subdomain}.${BASE_DOMAIN}`;
const DEFAULT_INFRA_URL = `https://${SITE_BRANDS.infra.subdomain}.${BASE_DOMAIN}`;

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

export function getInfraUrl(cfg: HarrhyAuthConfig): string {
  return (
    process.env.HARRHY_INFRA_URL?.trim() ||
    cfg.infraUrl?.trim() ||
    DEFAULT_INFRA_URL
  ).replace(/\/+$/, "");
}

export function getSessionToken(cfg: HarrhyAuthConfig): string | undefined {
  return process.env.HARRHY_TOKEN?.trim() || cfg.token?.trim() || undefined;
}
