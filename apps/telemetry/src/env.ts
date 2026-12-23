import type { TelemetryOrbObject } from "./orb.ts";

export interface TelemetryEnv {
  TELEMETRY_ORBS: DurableObjectNamespace<TelemetryOrbObject>;
  TELEMETRY_BUCKET: R2Bucket;
  ASSETS?: Fetcher;
  NODE_ENV?: string;
  TELEMETRY_TOKEN?: string;
  TELEMETRY_DEV_ALLOW_UNAUTH?: string;
}

export function getTelemetryOrbStub(env: TelemetryEnv) {
  return env.TELEMETRY_ORBS.get(env.TELEMETRY_ORBS.idFromName("default"));
}
