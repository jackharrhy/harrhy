import type { HostSample } from "@harrhy/host";
import { HOSTS } from "./hosts.gen.ts";

export { hostSampleSchema, type HostSample } from "@harrhy/host";

export interface HostSnapshot {
  latest: HostSample | null;
  /** Oldest first, for sparklines. */
  series: HostSample[];
}

/** Which host serves a public hostname, by the hosts' `proxiedHosts` in Lean. */
const HOST_BY_NAME = new Map(
  HOSTS.flatMap((h) => h.proxiedHosts.map((name) => [name, h] as const)),
);

export function proxiedTo(hostname: string) {
  return HOST_BY_NAME.get(hostname) ?? null;
}
