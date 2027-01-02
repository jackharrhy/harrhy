import {
  createStorageContract,
  ORB_INTERNAL,
  type BucketLike,
} from "@harrhy/orbit/storage";
import {
  BUCKET_PREFIX_SPECS,
  type BucketKeyInputByRule,
  type InternalBucketRuleId,
} from "@harrhy/spec/bucket-layout";

/**
 * Infra-side Orbit Storage Contract for `TELEMETRY_BUCKET` (`logs/` and `geo/` archive writes).
 */
export function openInfraTelemetryLogsScope(bucket: BucketLike) {
  const contract = createStorageContract<
    never,
    BucketKeyInputByRule,
    never,
    InternalBucketRuleId,
    never
  >({
    specs: BUCKET_PREFIX_SPECS,
    resolveBucket: bucket,
  });
  return contract.scope("telemetry-logs", ORB_INTERNAL);
}

export function openInfraTelemetryGeoScope(bucket: BucketLike) {
  const contract = createStorageContract<
    never,
    BucketKeyInputByRule,
    never,
    InternalBucketRuleId,
    never
  >({
    specs: BUCKET_PREFIX_SPECS,
    resolveBucket: bucket,
  });
  return contract.scope("telemetry-geo", ORB_INTERNAL);
}
