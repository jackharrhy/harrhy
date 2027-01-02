import type { BucketLike } from "@harrhy/orbit/buckets";
import { createStorageContract } from "@harrhy/orbit/storage";
import {
  BUCKET_PREFIX_SPECS,
  type BucketKeyInputByRule,
} from "@harrhy/spec/bucket-layout";

/**
 * Infra-side Orbit Storage Contract for `TELEMETRY_BUCKET` (`logs/` and `geo/` archive writes).
 */
export function openInfraTelemetryLogsScope(bucket: BucketLike) {
  const contract = createStorageContract<never, BucketKeyInputByRule>({
    specs: BUCKET_PREFIX_SPECS,
    resolveBucket: (name) => (name === "harrhy-telemetry" ? bucket : null),
  });
  return contract.openInternalScope("telemetry-logs");
}

export function openInfraTelemetryGeoScope(bucket: BucketLike) {
  const contract = createStorageContract<never, BucketKeyInputByRule>({
    specs: BUCKET_PREFIX_SPECS,
    resolveBucket: (name) => (name === "harrhy-telemetry" ? bucket : null),
  });
  return contract.openInternalScope("telemetry-geo");
}
