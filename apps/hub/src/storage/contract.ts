/**
 * Hub-side Orbit Storage Contract adapter.
 *
 * Binds Lean-generated `BUCKET_PREFIX_SPECS` (`@harrhy/spec/bucket-layout`) to
 * Hub R2 buckets and operator/actor authorization checks. Every R2 write in
 * `apps/hub/src` (except the operator raw-upload escape hatch in `orbs-api.ts`)
 * goes through this contract.
 */

import {
  createStorageContract,
  ORB_INTERNAL,
  type BucketLike,
  type StorageContract,
} from "@harrhy/orbit/storage";
import {
  BUCKET_PREFIX_SPECS,
  type BucketKeyInputByRule,
  type InternalBucketRuleId,
  type PublicBucketRuleId,
  type UserBucketRuleId,
} from "@harrhy/spec/bucket-layout";
import type { SiteId } from "@harrhy/teacms";
import { getOperatorDid, type HubEnv } from "../env.ts";
import { resolveHubBucket } from "../routers/orbs-rpc.ts";

export interface HubStoragePrincipal {
  readonly did: string;
  readonly isOperator?: boolean;
  /** Sanitized actor folder segment (e.g. 4orm username) for `scopedToActor` rules. */
  readonly actorSegment?: string;
  /** Pre-verified capability flag when caller already checked site/harbour ReBAC. */
  readonly hasCapability?: boolean;
}

export type HubStorageContract = StorageContract<
  HubStoragePrincipal,
  BucketKeyInputByRule,
  UserBucketRuleId,
  InternalBucketRuleId,
  PublicBucketRuleId
>;

export type SiteMediaRuleId =
  | "site-media-jack"
  | "site-media-steve"
  | "site-media-rotund"
  | "site-media-camera"
  | "andrew-media"
  | "luke-media";

export function siteMediaRuleId(siteId: SiteId): SiteMediaRuleId {
  if (siteId === "andrew") return "andrew-media";
  if (siteId === "luke") return "luke-media";
  return `site-media-${siteId}` as SiteMediaRuleId;
}

export function createHubStorageContract(
  env: HubEnv,
  overrides?: {
    readonly bucketOverrides?: Readonly<Record<string, BucketLike | undefined>>;
  },
): HubStorageContract {
  const operatorDid = getOperatorDid(env);
  return createStorageContract<
    HubStoragePrincipal,
    BucketKeyInputByRule,
    UserBucketRuleId,
    InternalBucketRuleId,
    PublicBucketRuleId
  >({
    specs: BUCKET_PREFIX_SPECS,
    operatorDid,
    resolveBucket(bucketName) {
      const overridden = overrides?.bucketOverrides?.[bucketName];
      if (overridden) return overridden;
      try {
        return resolveHubBucket(env, bucketName).bucket;
      } catch {
        return null;
      }
    },
    resolveActorDid: (p) => p.did?.trim() || null,
    isOperator: (p, actorDid) =>
      p.isOperator === true || Boolean(operatorDid && actorDid === operatorDid),
    resolveActorSegment: (p) => p.actorSegment ?? null,
    checkCapability: (check) => check.principal.hasCapability === true,
  });
}

/**
 * Helper for standalone Orb stores that only receive an injected `BucketLike`
 * (e.g. `CameraOrb`, `WeatherOrb`, `MarineOrb`, `TransitOrb`, `PlowSourceOrb`)
 * rather than full `HubEnv`. Enforces the exact same Lean `orbInternal` scope!
 */
export function createSingleBucketInternalScope<R extends InternalBucketRuleId>(
  ruleId: R,
  bucket: BucketLike,
) {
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
  return contract.scope(ruleId, ORB_INTERNAL);
}
