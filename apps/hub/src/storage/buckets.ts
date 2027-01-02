import {
  BucketAccessError,
  type BucketDescriptor,
  type BucketLike,
} from "@harrhy/orbit/buckets";
import { HUB_BUCKETS } from "../buckets.gen.ts";
import { createPlowColdBucket, type HubEnv } from "../env.ts";

const BUCKET_ALIASES: Record<string, readonly string[]> = {
  "andrew-media": ["harrhy-media-andrew"],
  "luke-media": ["harrhy-media-luke"],
};

export function listHubBuckets(env: HubEnv): BucketDescriptor[] {
  const envMap = env as unknown as Record<string, unknown>;
  const out: BucketDescriptor[] = HUB_BUCKETS.map((spec) => ({
    bucketName: spec.bucketName,
    binding: spec.binding,
    tier: spec.tier,
    nodeId: spec.nodeId,
    worker: "hub",
    bound: Boolean(envMap[spec.binding]),
    aliases: BUCKET_ALIASES[spec.bucketName],
  }));
  const coldPlow = createPlowColdBucket(env);
  if (coldPlow) {
    out.push({
      bucketName: "harrhy-plow-cold",
      binding: "PLOW_COLD_BUCKET",
      tier: "remote",
      nodeId: "r2:plow_archives",
      worker: "hub",
      bound: true,
    });
  }
  return out;
}

export function resolveHubBucket(
  env: HubEnv,
  bucketRef: string,
): { descriptor: BucketDescriptor; bucket: BucketLike } {
  const needle = bucketRef.trim().toLowerCase();
  if (!needle) {
    throw new BucketAccessError(400, "Bucket name is required");
  }
  if (needle === "harrhy-plow-cold" || needle === "plow_cold_bucket") {
    const cold = createPlowColdBucket(env);
    if (!cold) {
      throw new BucketAccessError(404, `Bucket not configured: ${bucketRef}`);
    }
    return {
      descriptor: {
        bucketName: "harrhy-plow-cold",
        binding: "PLOW_COLD_BUCKET",
        tier: "remote",
        nodeId: "r2:plow_archives",
        worker: "hub",
        bound: true,
      },
      bucket: cold as unknown as BucketLike,
    };
  }

  const envMap = env as unknown as Record<string, unknown>;
  for (const spec of HUB_BUCKETS) {
    const aliases = BUCKET_ALIASES[spec.bucketName] ?? [];
    if (
      spec.bucketName.toLowerCase() === needle ||
      spec.binding.toLowerCase() === needle ||
      aliases.some((a) => a.toLowerCase() === needle)
    ) {
      const bound = envMap[spec.binding] as BucketLike | undefined;
      if (!bound) {
        throw new BucketAccessError(
          503,
          `Bucket '${spec.bucketName}' (${spec.binding}) is not bound on this host`,
        );
      }
      return {
        descriptor: {
          bucketName: spec.bucketName,
          binding: spec.binding,
          tier: spec.tier,
          nodeId: spec.nodeId,
          worker: "hub",
          bound: true,
          aliases: BUCKET_ALIASES[spec.bucketName],
        },
        bucket: bound,
      };
    }
  }
  throw new BucketAccessError(404, `Unknown hub bucket: ${bucketRef}`);
}
