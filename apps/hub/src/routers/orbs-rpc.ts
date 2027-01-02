import {
  newHttpBatchRpcResponse,
  OrbAuthError,
  OrbUnknownOperationError,
  OrbValidationError,
  RpcTarget,
  type OrbInvokePrincipal,
  type OrbManifest,
} from "@harrhy/orbit";
import type { BucketAuditReport } from "@harrhy/orbit/bucket-audit";
import {
  BucketAccessError,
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
import { auditHubBuckets } from "../storage/audit.ts";
import {
  evalOrbsScript,
  renderOrbsDts,
  type OrbEvalOptions,
  type OrbEvalResult,
  type OrbEvalTarget,
} from "@harrhy/orbit/eval";
import {
  redactSqlLiterals,
  type InspectQuery,
  type SqlInspectResult,
} from "@harrhy/orbit/inspect";
import { HUB_BUCKETS } from "../buckets.gen.ts";
import type { HubContext } from "../context.ts";
import { createPlowColdBucket, type HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import { getSluggersDirectoryOrbStub } from "../orb-bindings.gen.ts";
import { ORB_CATALOG, type OrbCatalogEntry } from "@harrhy/spec/catalog";
import { PLOW_SOURCES } from "../plow/sources.ts";
import { KNOWN_SITE_IDS } from "../shared/sites.ts";

const DEFAULT_RPC_EVAL_MAX_ORB_CALLS = 100;

export interface OrbApiStub {
  inspect(q: InspectQuery): Promise<unknown>;
  describeOrb?(instance?: string): Promise<OrbManifest>;
  invokeOrb?(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
    instance?: string,
  ): Promise<unknown>;
}

export interface HubOrbListItem {
  readonly nodeId: string;
  readonly key: string;
  readonly label: string;
  readonly telemetryId: string;
  readonly instancing: OrbCatalogEntry["instancing"]["kind"];
  readonly instances: readonly string[];
  readonly callable: boolean;
}

function orbEvalKey(entry: OrbCatalogEntry): string {
  const base = entry.telemetryId.startsWith("plugin.")
    ? entry.telemetryId.slice("plugin.".length)
    : entry.telemetryId;
  return base.replace(/[-_]([a-zA-Z0-9])/g, (_, ch: string) =>
    ch.toUpperCase(),
  );
}

export function hubCatalogOrbs(): readonly OrbCatalogEntry[] {
  return ORB_CATALOG.filter((o) => o.worker === "hub");
}

function resolveHubOrbEntry(orbRef: string): OrbCatalogEntry | null {
  const trimmed = orbRef.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const normalized = lower.replace(/[-_]/g, "");
  for (const entry of hubCatalogOrbs()) {
    if (
      entry.nodeId === trimmed ||
      entry.nodeId.toLowerCase() === lower ||
      entry.telemetryId.toLowerCase() === lower ||
      entry.className.toLowerCase() === lower ||
      orbEvalKey(entry).toLowerCase() === lower ||
      orbEvalKey(entry).toLowerCase() === normalized ||
      entry.telemetryId.toLowerCase().replace(/[-_.]/g, "") === normalized
    ) {
      return entry;
    }
  }
  return null;
}

export async function instancesOf(
  entry: OrbCatalogEntry,
  hub: HubContext,
): Promise<string[]> {
  const inst = entry.instancing;
  switch (inst.kind) {
    case "singleton":
      return [inst.name];
    case "keyed":
      if (entry.className === "PlowSourceOrbObject") {
        return PLOW_SOURCES.map((s) => `${inst.prefix}${s.id}`);
      }
      if (
        entry.className === "SluggersOrbObject" &&
        hub.env.SLUGGERS_DIRECTORY_ORBS
      ) {
        const leagues = await getSluggersDirectoryOrbStub(
          hub.env,
        ).listAllLeagues();
        return leagues.map((l) => `${inst.prefix}${l.slug}`);
      }
      return [];
    case "custom": {
      if (entry.className === "SiteOrbObject") {
        return KNOWN_SITE_IDS.map((id) => `site:${id}`);
      }
      const pluginId = entry.pluginId;
      if (!pluginId) return [];
      const out: string[] = [];
      for (const siteId of KNOWN_SITE_IDS) {
        const enabled = await hub.plugins.getEnabled(siteId);
        if (enabled.some((p) => p.id === pluginId)) {
          out.push(`site:${siteId}:plugin:${pluginId}`);
        }
      }
      return out;
    }
  }
}

export async function resolveAllowedInstance(
  entry: OrbCatalogEntry,
  requested: string | undefined,
  hub: HubContext,
): Promise<string | null> {
  const allowed = await instancesOf(entry, hub);
  if (!requested) {
    if (entry.instancing.kind === "singleton") return entry.instancing.name;
    return allowed.length === 1 ? (allowed[0] ?? null) : null;
  }
  if (allowed.includes(requested)) return requested;
  if (entry.instancing.kind === "singleton") {
    const canonical = entry.instancing.name;
    if (
      requested === `${entry.telemetryId}:default` ||
      requested === `${canonical}:default`
    ) {
      return canonical;
    }
  }
  return null;
}

export function stubFor(
  entry: OrbCatalogEntry,
  instance: string,
  env: HubContext["env"],
): OrbApiStub | null {
  const ns = (env as unknown as Record<string, unknown>)[entry.binding] as
    | DurableObjectNamespace
    | undefined;
  if (!ns) return null;
  return ns.getByName(instance) as unknown as OrbApiStub;
}

export function isErrorNamed(
  error: unknown,
  ctor: abstract new (...args: never[]) => Error,
  name: string,
): boolean {
  if (error instanceof ctor) return true;
  if (typeof error !== "object" || error === null) return false;
  if ("name" in error && (error as { name?: unknown }).name === name) {
    return true;
  }
  // Cloudflare workerd DO RPC serializes custom Error subclasses as plain
  // Error instances with "<ClassName>: <message>" in error.message.
  const msg =
    "message" in error ? (error as { message?: unknown }).message : undefined;
  return (
    typeof msg === "string" && (msg === name || msg.startsWith(`${name}:`))
  );
}

export function isMissingRpcMethodError(
  error: unknown,
  methodName: string,
): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message.includes("does not implement the method") &&
    error.message.includes(methodName)
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function matchesFilter(
  entry: OrbCatalogEntry,
  filterOrbs?: readonly string[],
): boolean {
  if (!filterOrbs || filterOrbs.length === 0) return true;
  const key = orbEvalKey(entry).toLowerCase();
  const telemetry = entry.telemetryId.toLowerCase();
  const nodeId = entry.nodeId.toLowerCase();
  const className = entry.className.toLowerCase();
  return filterOrbs.some((raw) => {
    const q = raw.trim().toLowerCase();
    const norm = q.replace(/[-_]/g, "");
    return (
      q === key ||
      q === telemetry ||
      q === nodeId ||
      q === className ||
      norm === key ||
      norm === telemetry.replace(/[-_.]/g, "")
    );
  });
}

export async function buildHubOrbEvalTargets(
  hub: HubContext,
  principal: OrbInvokePrincipal,
  filterOrbs?: readonly string[],
): Promise<OrbEvalTarget[]> {
  const entries = hubCatalogOrbs().filter(
    (entry) => entry.callable && matchesFilter(entry, filterOrbs),
  );

  const built = await Promise.all(
    entries.map(async (entry): Promise<OrbEvalTarget | null> => {
      const instances = await instancesOf(entry, hub);
      const sampleInstance =
        entry.instancing.kind === "singleton"
          ? entry.instancing.name
          : instances[0];
      if (!sampleInstance) return null;

      const sampleStub = stubFor(entry, sampleInstance, hub.env);
      if (!sampleStub || typeof sampleStub.describeOrb !== "function") {
        return null;
      }

      let manifest: OrbManifest;
      try {
        manifest = await sampleStub.describeOrb(sampleInstance);
      } catch (error) {
        if (isMissingRpcMethodError(error, "describeOrb")) return null;
        throw error;
      }

      return {
        key: orbEvalKey(entry),
        nodeId: entry.nodeId,
        label: entry.label,
        instancing:
          entry.instancing.kind === "singleton" ? "singleton" : "multi",
        ...(entry.instancing.kind === "singleton"
          ? { defaultInstance: entry.instancing.name }
          : {}),
        instances,
        manifest,
        async invoke(instance: string, op: string, input: unknown) {
          const canonical = await resolveAllowedInstance(entry, instance, hub);
          if (!canonical) {
            throw new OrbValidationError([
              {
                message: `Unknown instance "${instance}" for orb "${orbEvalKey(entry)}"`,
              },
            ]);
          }
          const stub = stubFor(entry, canonical, hub.env);
          if (!stub || typeof stub.invokeOrb !== "function") {
            throw new OrbUnknownOperationError(op);
          }
          return await stub.invokeOrb(op, input, principal, canonical);
        },
      };
    }),
  );

  return built.filter((t): t is OrbEvalTarget => t !== null);
}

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

/**
 * Cap'n Web RPC target for operator-authenticated Hub Orb inspection, direct
 * operation calls, bucket management, `.d.ts` type discovery, and sandboxed
 * Psychoscript eval.
 */
export class HubOrbsRpcTarget extends RpcTarget {
  readonly #hub: HubContext;
  readonly #principal: OrbInvokePrincipal;
  readonly #waitUntil?: (promise: Promise<unknown>) => void;

  constructor(
    hub: HubContext,
    principal: OrbInvokePrincipal,
    waitUntil?: (promise: Promise<unknown>) => void,
  ) {
    super();
    this.#hub = hub;
    this.#principal = principal;
    this.#waitUntil = waitUntil;
  }

  async list(): Promise<HubOrbListItem[]> {
    return await Promise.all(
      hubCatalogOrbs().map(async (o) => ({
        nodeId: o.nodeId,
        key: orbEvalKey(o),
        label: o.label,
        telemetryId: o.telemetryId,
        instancing: o.instancing.kind,
        instances: await instancesOf(o, this.#hub),
        callable: o.callable,
      })),
    );
  }

  async describe(orbRef: string, instance?: string): Promise<OrbManifest> {
    const entry = resolveHubOrbEntry(orbRef);
    if (!entry) throw new Error(`Unknown orb: ${orbRef}`);
    const canonical = await resolveAllowedInstance(entry, instance, this.#hub);
    if (!canonical) {
      throw new Error(
        `Unknown or missing instance for orb "${orbRef}"${instance ? `: ${instance}` : ""}`,
      );
    }
    const stub = stubFor(entry, canonical, this.#hub.env);
    if (!stub || typeof stub.describeOrb !== "function") {
      throw new Error(`Orb "${orbRef}" does not expose RPC operations`);
    }
    return await stub.describeOrb(canonical);
  }

  async inspect(
    orbRef: string,
    instance: string | undefined,
    query: InspectQuery,
  ): Promise<unknown> {
    const entry = resolveHubOrbEntry(orbRef);
    if (!entry) throw new Error(`Unknown orb: ${orbRef}`);
    if (entry.nodeId === "do:AuthStoreOrbObject") {
      throw new OrbAuthError("secret store tables are not inspectable via RPC");
    }
    const canonical = await resolveAllowedInstance(entry, instance, this.#hub);
    if (!canonical) {
      throw new Error(
        `Unknown or missing instance for orb "${orbRef}"${instance ? `: ${instance}` : ""}`,
      );
    }
    const stub = stubFor(entry, canonical, this.#hub.env);
    if (!stub) throw new Error(`No binding for orb "${orbRef}"`);

    if (query.kind === "sql") {
      return await runHubOrbOperationLog(
        this.#hub.env,
        this.#waitUntil,
        {
          orb: entry.nodeId as Parameters<
            typeof runHubOrbOperationLog
          >[2]["orb"],
          op: "inspect.sql",
          "actor.did": this.#principal.did,
          "orb.instance": canonical,
          "sql.write": query.allowWrite === true,
          "sql.dry_run": query.dryRun === true,
          "sql.template": redactSqlLiterals(query.sql),
        },
        async (log) => {
          const result = (await stub.inspect(query)) as SqlInspectResult;
          log.set({
            "sql.rows_read": result.rowsRead,
            "sql.rows_written": result.rowsWritten,
            "sql.truncated": result.truncated,
          });
          return result;
        },
      );
    }

    return await stub.inspect(query);
  }

  async bucketsList(): Promise<BucketDescriptor[]> {
    return listHubBuckets(this.#hub.env);
  }

  async bucketObjects(
    bucketRef: string,
    options?: {
      prefix?: string;
      delimiter?: string;
      limit?: number;
      cursor?: string;
    },
  ): Promise<BucketListResult> {
    const { descriptor, bucket } = resolveHubBucket(this.#hub.env, bucketRef);
    return await listBucketObjects(bucket, descriptor.bucketName, options);
  }

  async bucketScan(
    bucketRef: string,
    options: {
      match: string;
      prefix?: string;
      cursor?: string;
      limit?: number;
    },
  ): Promise<BucketScanResult> {
    const { descriptor, bucket } = resolveHubBucket(this.#hub.env, bucketRef);
    return await scanBucketObjects(bucket, descriptor.bucketName, options);
  }

  async bucketHead(
    bucketRef: string,
    key: string,
  ): Promise<BucketObjectInfo | null> {
    const { bucket } = resolveHubBucket(this.#hub.env, bucketRef);
    return await headBucketObject(bucket, key);
  }

  async bucketCopy(
    bucketRef: string,
    options: { from: string; to: string; overwrite?: boolean },
  ): Promise<BucketCopyResult> {
    const { descriptor, bucket } = resolveHubBucket(this.#hub.env, bucketRef);
    return await runHubOrbOperationLog(
      this.#hub.env,
      this.#waitUntil,
      {
        orb: "do:SiteOrbObject",
        op: "bucket.copy",
        "actor.did": this.#principal.did,
        "bucket.name": descriptor.bucketName,
        "bucket.from": options.from,
        "bucket.to": options.to,
      },
      async () =>
        await copyBucketObject(bucket, descriptor.bucketName, options),
    );
  }

  async bucketMove(
    bucketRef: string,
    options: { from: string; to: string; overwrite?: boolean },
  ): Promise<BucketMoveResult> {
    const { descriptor, bucket } = resolveHubBucket(this.#hub.env, bucketRef);
    return await runHubOrbOperationLog(
      this.#hub.env,
      this.#waitUntil,
      {
        orb: "do:SiteOrbObject",
        op: "bucket.move",
        "actor.did": this.#principal.did,
        "bucket.name": descriptor.bucketName,
        "bucket.from": options.from,
        "bucket.to": options.to,
      },
      async () =>
        await moveBucketObject(bucket, descriptor.bucketName, options),
    );
  }

  async bucketDelete(
    bucketRef: string,
    keys: readonly string[],
  ): Promise<BucketDeleteResult> {
    const { descriptor, bucket } = resolveHubBucket(this.#hub.env, bucketRef);
    return await runHubOrbOperationLog(
      this.#hub.env,
      this.#waitUntil,
      {
        orb: "do:SiteOrbObject",
        op: "bucket.delete",
        "actor.did": this.#principal.did,
        "bucket.name": descriptor.bucketName,
        "bucket.count": keys.length,
      },
      async () =>
        await deleteBucketObjects(bucket, descriptor.bucketName, keys),
    );
  }

  async bucketAudit(options?: {
    bucket?: string;
    graceHoursOverride?: number;
  }): Promise<BucketAuditReport> {
    return await runHubOrbOperationLog(
      this.#hub.env,
      this.#waitUntil,
      {
        orb: "do:StorageOrbObject",
        op: "bucket.audit",
        "actor.did": this.#principal.did,
        "bucket.name": options?.bucket ?? "daily",
      },
      async () =>
        await auditHubBuckets(this.#hub.env, {
          bucket: options?.bucket,
          graceHoursOverride: options?.graceHoursOverride,
        }),
    );
  }

  async call(
    orbRef: string,
    op: string,
    input: unknown = {},
    instance?: string,
  ): Promise<unknown> {
    const entry = resolveHubOrbEntry(orbRef);
    if (!entry) throw new OrbUnknownOperationError(op);
    const canonical = await resolveAllowedInstance(entry, instance, this.#hub);
    if (!canonical) {
      throw new OrbValidationError([
        {
          message: `Unknown or missing instance for orb "${orbRef}"${instance ? `: ${instance}` : ""}`,
        },
      ]);
    }
    const stub = stubFor(entry, canonical, this.#hub.env);
    if (!stub || typeof stub.invokeOrb !== "function") {
      throw new Error(`Orb "${orbRef}" does not expose RPC operations`);
    }
    try {
      return await stub.invokeOrb(op, input, this.#principal, canonical);
    } catch (error) {
      if (isErrorNamed(error, OrbAuthError, "OrbAuthError")) {
        throw new OrbAuthError(errorMessage(error));
      }
      if (isErrorNamed(error, OrbValidationError, "OrbValidationError")) {
        throw new OrbValidationError([{ message: errorMessage(error) }]);
      }
      if (
        isErrorNamed(
          error,
          OrbUnknownOperationError,
          "OrbUnknownOperationError",
        )
      ) {
        throw new OrbUnknownOperationError(op);
      }
      throw error;
    }
  }

  async types(filterOrbs?: readonly string[]): Promise<string> {
    const targets = await buildHubOrbEvalTargets(
      this.#hub,
      this.#principal,
      filterOrbs,
    );
    return renderOrbsDts(targets);
  }

  async eval(code: string, options?: OrbEvalOptions): Promise<OrbEvalResult> {
    const targets = await buildHubOrbEvalTargets(this.#hub, this.#principal);
    const allowWrite = options?.allowWrite === true;
    const bucketsGlobal = {
      list: () => this.bucketsList(),
      ls: (
        bucket: string,
        opts?: {
          prefix?: string;
          delimiter?: string;
          limit?: number;
          cursor?: string;
        },
      ) => this.bucketObjects(bucket, opts),
      scan: (
        bucket: string,
        opts: {
          match: string;
          prefix?: string;
          cursor?: string;
          limit?: number;
        },
      ) => this.bucketScan(bucket, opts),
      head: (bucket: string, key: string) => this.bucketHead(bucket, key),
      audit: (opts?: { bucket?: string; graceHoursOverride?: number }) =>
        this.bucketAudit(opts),
      copy: (
        bucket: string,
        opts: { from: string; to: string; overwrite?: boolean },
      ) => {
        if (!allowWrite) {
          throw new Error("buckets.copy requires --write");
        }
        return this.bucketCopy(bucket, opts);
      },
      move: (
        bucket: string,
        opts: { from: string; to: string; overwrite?: boolean },
      ) => {
        if (!allowWrite) {
          throw new Error("buckets.move requires --write");
        }
        return this.bucketMove(bucket, opts);
      },
      delete: (bucket: string, keys: readonly string[]) => {
        if (!allowWrite) {
          throw new Error("buckets.delete requires --write");
        }
        return this.bucketDelete(bucket, keys);
      },
    };
    const effectiveOptions: OrbEvalOptions = {
      ...options,
      maxOrbCalls: options?.maxOrbCalls ?? DEFAULT_RPC_EVAL_MAX_ORB_CALLS,
      extraGlobals: {
        ...(options?.extraGlobals ?? {}),
        buckets: bucketsGlobal,
      },
    };
    return await evalOrbsScript(code, targets, effectiveOptions);
  }
}

export function handleOrbsRpc(
  request: Request,
  hub: HubContext,
  principal: OrbInvokePrincipal,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<Response> {
  return newHttpBatchRpcResponse(
    request,
    new HubOrbsRpcTarget(hub, principal, waitUntil),
  );
}
