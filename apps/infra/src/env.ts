import type { InfraOrbObject } from "./orb.ts";

export interface TelemetryEnv {
  INFRA_ORBS: DurableObjectNamespace<InfraOrbObject>;
  TELEMETRY_BUCKET: R2Bucket;
  ASSETS?: Fetcher;
  NODE_ENV?: string;
  /** Shared with the hub's exporter for /v1/* ingest only. */
  TELEMETRY_TOKEN?: string;
  /** Same values as the hub: people sign in with their harrhy.xyz session. */
  ORBIT_SESSION_SECRET?: string;
  ORBIT_HUB_OWNER_DID?: string;
  ORBIT_HANDLE_DOMAIN?: string;
  INFRA_DEV_ALLOW_UNAUTH?: string;
}

export function getInfraOrbStub(env: TelemetryEnv) {
  return env.INFRA_ORBS.get(env.INFRA_ORBS.idFromName("default"));
}
