import {
  copyBucketObject,
  deleteBucketObjects,
  headBucketObject,
  listBucketObjects,
  moveBucketObject,
  scanBucketObjects,
  type BucketCopyResult,
  type BucketDeleteResult,
  type BucketDescriptor,
  type BucketLike,
  type BucketListResult,
  type BucketMoveResult,
  type BucketObjectInfo,
  type BucketScanResult,
} from "@harrhy/orbit/buckets";
import type { InspectQuery, SqlInspectResult } from "@harrhy/orbit/inspect";
import {
  newHttpBatchRpcSession,
  type OrbManifest,
  type RpcStub,
} from "@harrhy/orbit/rpc";
import { authOrigin, resolveSessionToken } from "./auth.ts";
import { getInfraOrbStub, type TelemetryEnv } from "./env.ts";
import type { OrbCatalogEntry } from "@harrhy/spec/catalog";

/**
 * Reads Orb storage and R2 buckets for infra.harrhy.xyz. Hub Orbs & hub buckets
 * go through the hub's operator-only Cap'n Web RPC (`/api/orbs/rpc`) with the
 * viewer's own session; infra's own Orb & `TELEMETRY_BUCKET` are read in place.
 */

export type InspectResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

interface HubOrbsRpcClientApi {
  list(): Promise<{ nodeId: string; instances: string[] }[]>;
  inspect(
    orbRef: string,
    instance: string | undefined,
    query: InspectQuery,
  ): Promise<unknown>;
  describe(orbRef: string, instance?: string): Promise<OrbManifest>;
  bucketsList(): Promise<BucketDescriptor[]>;
  bucketObjects(
    bucket: string,
    options?: {
      prefix?: string;
      delimiter?: string;
      limit?: number;
      cursor?: string;
    },
  ): Promise<BucketListResult>;
  bucketScan(
    bucket: string,
    options: {
      match: string;
      prefix?: string;
      cursor?: string;
      limit?: number;
    },
  ): Promise<BucketScanResult>;
  bucketHead(bucket: string, key: string): Promise<BucketObjectInfo | null>;
  bucketCopy(
    bucket: string,
    options: { from: string; to: string; overwrite?: boolean },
  ): Promise<BucketCopyResult>;
  bucketMove(
    bucket: string,
    options: { from: string; to: string; overwrite?: boolean },
  ): Promise<BucketMoveResult>;
  bucketDelete(
    bucket: string,
    keys: readonly string[],
  ): Promise<BucketDeleteResult>;
}

export const INFRA_TELEMETRY_BUCKET_DESCRIPTOR: BucketDescriptor = {
  bucketName: "harrhy-telemetry",
  binding: "TELEMETRY_BUCKET",
  tier: "vps",
  nodeId: "r2:telemetry_archives",
  worker: "infra",
  bound: true,
};

export function isInfraTelemetryBucket(bucketRef: string): boolean {
  const lower = bucketRef.trim().toLowerCase();
  return lower === "harrhy-telemetry" || lower === "telemetry_bucket";
}

export function hubBase(url: URL, env: TelemetryEnv): string {
  return env.INFRA_HUB_URL?.trim() || authOrigin(url, env);
}

async function withHubRpc<T>(
  request: Request,
  env: TelemetryEnv,
  fn: (rpc: RpcStub<HubOrbsRpcClientApi>) => Promise<T>,
): Promise<InspectResult<T>> {
  const url = new URL(request.url);
  const token = await resolveSessionToken(request, env);
  if (!token) return { ok: false, error: "no session to send to the hub" };
  let stub: RpcStub<HubOrbsRpcClientApi> | undefined;
  try {
    const req = new Request(`${hubBase(url, env)}/api/orbs/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    stub = newHttpBatchRpcSession<HubOrbsRpcClientApi>(req);
    const data = await fn(stub);
    return { ok: true, data };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    stub?.[Symbol.dispose]?.();
  }
}

export async function listInstances(
  request: Request,
  env: TelemetryEnv,
  entry: OrbCatalogEntry,
): Promise<InspectResult<string[]>> {
  if (entry.worker === "infra") return { ok: true, data: ["default"] };
  const res = await withHubRpc(request, env, (rpc) => rpc.list());
  if (!res.ok) return res;
  return {
    ok: true,
    data: res.data.find((o) => o.nodeId === entry.nodeId)?.instances ?? [],
  };
}

export async function inspectOrb<T>(
  request: Request,
  env: TelemetryEnv,
  entry: OrbCatalogEntry,
  instance: string,
  q: InspectQuery,
): Promise<InspectResult<T>> {
  // Browser UI queries are always forced read-only regardless of caller input.
  const safeQuery: InspectQuery =
    q.kind === "sql" ? { ...q, allowWrite: false, dryRun: false } : q;

  if (entry.worker === "infra") {
    try {
      return {
        ok: true,
        data: (await Promise.resolve(
          getInfraOrbStub(env).inspect(safeQuery),
        )) as T,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return withHubRpc(
    request,
    env,
    (rpc) => rpc.inspect(entry.nodeId, instance, safeQuery) as Promise<T>,
  );
}

export async function inspectOrbSql(
  request: Request,
  env: TelemetryEnv,
  entry: OrbCatalogEntry,
  instance: string,
  sql: string,
  limit = 200,
): Promise<InspectResult<SqlInspectResult>> {
  return inspectOrb<SqlInspectResult>(request, env, entry, instance, {
    kind: "sql",
    sql,
    limit,
    allowWrite: false,
    dryRun: false,
  });
}

export async function inspectOrbOps(
  request: Request,
  env: TelemetryEnv,
  entry: OrbCatalogEntry,
  instance: string,
): Promise<InspectResult<OrbManifest> | null> {
  if (!entry.callable || entry.worker !== "hub") return null;
  return withHubRpc(request, env, (rpc) =>
    rpc.describe(entry.nodeId, instance),
  );
}

export async function listAllBuckets(
  request: Request,
  env: TelemetryEnv,
): Promise<InspectResult<BucketDescriptor[]>> {
  const local: BucketDescriptor = {
    ...INFRA_TELEMETRY_BUCKET_DESCRIPTOR,
    bound: Boolean(env.TELEMETRY_BUCKET),
  };
  const hubRes = await withHubRpc(request, env, (rpc) => rpc.bucketsList());
  if (!hubRes.ok) {
    return { ok: true, data: [local] };
  }
  return { ok: true, data: [...hubRes.data, local] };
}

export async function listBucket(
  request: Request,
  env: TelemetryEnv,
  bucketRef: string,
  options?: {
    prefix?: string;
    delimiter?: string;
    limit?: number;
    cursor?: string;
  },
): Promise<InspectResult<BucketListResult>> {
  if (isInfraTelemetryBucket(bucketRef)) {
    try {
      const data = await listBucketObjects(
        env.TELEMETRY_BUCKET as unknown as BucketLike,
        "harrhy-telemetry",
        options,
      );
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return withHubRpc(request, env, (rpc) =>
    rpc.bucketObjects(bucketRef, options),
  );
}

export async function scanBucket(
  request: Request,
  env: TelemetryEnv,
  bucketRef: string,
  options: {
    match: string;
    prefix?: string;
    cursor?: string;
    limit?: number;
  },
): Promise<InspectResult<BucketScanResult>> {
  if (isInfraTelemetryBucket(bucketRef)) {
    try {
      const data = await scanBucketObjects(
        env.TELEMETRY_BUCKET as unknown as BucketLike,
        "harrhy-telemetry",
        options,
      );
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return withHubRpc(request, env, (rpc) => rpc.bucketScan(bucketRef, options));
}

export async function headBucket(
  request: Request,
  env: TelemetryEnv,
  bucketRef: string,
  key: string,
): Promise<InspectResult<BucketObjectInfo | null>> {
  if (isInfraTelemetryBucket(bucketRef)) {
    try {
      const data = await headBucketObject(
        env.TELEMETRY_BUCKET as unknown as BucketLike,
        key,
      );
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return withHubRpc(request, env, (rpc) => rpc.bucketHead(bucketRef, key));
}

export async function moveBucket(
  request: Request,
  env: TelemetryEnv,
  bucketRef: string,
  options: { from: string; to: string; overwrite?: boolean },
): Promise<InspectResult<BucketMoveResult>> {
  if (isInfraTelemetryBucket(bucketRef)) {
    try {
      const data = await moveBucketObject(
        env.TELEMETRY_BUCKET as unknown as BucketLike,
        "harrhy-telemetry",
        options,
      );
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return withHubRpc(request, env, (rpc) => rpc.bucketMove(bucketRef, options));
}

export async function copyBucket(
  request: Request,
  env: TelemetryEnv,
  bucketRef: string,
  options: { from: string; to: string; overwrite?: boolean },
): Promise<InspectResult<BucketCopyResult>> {
  if (isInfraTelemetryBucket(bucketRef)) {
    try {
      const data = await copyBucketObject(
        env.TELEMETRY_BUCKET as unknown as BucketLike,
        "harrhy-telemetry",
        options,
      );
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return withHubRpc(request, env, (rpc) => rpc.bucketCopy(bucketRef, options));
}

export async function deleteBucket(
  request: Request,
  env: TelemetryEnv,
  bucketRef: string,
  keys: readonly string[],
): Promise<InspectResult<BucketDeleteResult>> {
  if (isInfraTelemetryBucket(bucketRef)) {
    try {
      const data = await deleteBucketObjects(
        env.TELEMETRY_BUCKET as unknown as BucketLike,
        "harrhy-telemetry",
        keys,
      );
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return withHubRpc(request, env, (rpc) => rpc.bucketDelete(bucketRef, keys));
}
