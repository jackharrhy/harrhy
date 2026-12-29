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
  /** Where the hub's Orb inspector lives; defaults to the auth host. */
  INFRA_HUB_URL?: string;
  /** Dev only: session token to send to the hub when signed out locally. */
  INFRA_DEV_HUB_TOKEN?: string;
  /** Optional Nightmail API key for drastic cloud-spend alert emails. */
  NIGHTMAIL_API_KEY?: string;
  NIGHTMAIL_BASE_URL?: string;
  ALERT_EMAIL_TO?: string;
  ALERT_EMAIL_FROM?: string;
}

export function getInfraOrbStub(env: TelemetryEnv) {
  return env.INFRA_ORBS.get(env.INFRA_ORBS.idFromName("default"));
}
