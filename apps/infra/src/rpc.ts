import type {
  BucketCopyResult,
  BucketDeleteResult,
  BucketDescriptor,
  BucketListResult,
  BucketMoveResult,
  BucketObjectInfo,
  BucketScanResult,
} from "@harrhy/orbit/buckets";
import type { InspectQuery } from "@harrhy/orbit/inspect";
import {
  newHttpBatchRpcSession,
  RpcTarget,
  type RpcStub,
} from "@harrhy/orbit/rpc";
import type { TelemetryGear } from "@harrhy/logger";
import type { TelemetryEventRow } from "./otlp.ts";
import type {
  AddIssueNoteInput,
  BackfillIssuesResult,
  BulkTriageIssuesInput,
  BulkTriageResult,
  ErrorIssueDetailResult,
  ErrorIssueListFilters,
  ErrorIssueListResult,
  ErrorIssueNoteRow,
  TriageIssueInput,
  TriageIssueResult,
} from "./issues.ts";
import type {
  SourcePolicyRow,
  TelemetryAnalyticsSnapshot,
  TelemetryArchiveRow,
  TelemetryBudgetSnapshot,
  TelemetryFlushResult,
  TelemetryQueryFilters,
  TelemetryTopologySnapshot,
  TelemetryTraceDetail,
} from "./store.ts";

interface InfraRpcTraceResult extends TelemetryTraceDetail {
  events: TelemetryTraceDetail["spans"];
}

interface InfraRpcPolicyInput {
  service: string;
  gear: TelemetryGear;
  sampleAssetRate?: number;
  slowMs?: number;
  autoBrake?: boolean;
}

/**
 * Canonical Cap'n Web RPC interface for `@harrhy/infra` (`POST /rpc`).
 * Multiple calls made in the same tick automatically batch into a single HTTP POST.
 */
export interface InfraRpcApi {
  queryEvents(filters?: TelemetryQueryFilters): Promise<TelemetryEventRow[]>;
  getTrace(traceId: string): Promise<InfraRpcTraceResult>;
  getAnalytics(params?: {
    siteId?: string;
    days?: number;
  }): Promise<TelemetryAnalyticsSnapshot>;
  getTopology(params?: { window?: string }): Promise<TelemetryTopologySnapshot>;
  getSystem(params?: { window?: string }): Promise<TelemetryTopologySnapshot>;
  getBudget(): Promise<TelemetryBudgetSnapshot>;
  setSourcePolicy(input: InfraRpcPolicyInput): Promise<SourcePolicyRow>;
  listArchives(limit?: number): Promise<TelemetryArchiveRow[]>;
  flushToR2(): Promise<TelemetryFlushResult>;
  simulateEvent(): Promise<{ ok: true; accepted: number }>;
  listIssues(filters?: ErrorIssueListFilters): Promise<ErrorIssueListResult>;
  getIssue(fingerprint: string): Promise<ErrorIssueDetailResult>;
  triageIssue(input: TriageIssueInput): Promise<TriageIssueResult>;
  bulkTriageIssues(input: BulkTriageIssuesInput): Promise<BulkTriageResult>;
  addIssueNote(input: AddIssueNoteInput): Promise<ErrorIssueNoteRow>;
  backfillIssues(sinceMs?: number): Promise<BackfillIssuesResult>;
  inspectOrb(q: InspectQuery): Promise<unknown>;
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

export interface InfraRpcTargetDeps {
  role: "operator" | "machine";
  isDev: boolean;
  queryEvents(filters?: TelemetryQueryFilters): Promise<TelemetryEventRow[]>;
  getTrace(traceId: string): Promise<TelemetryTraceDetail>;
  getAnalytics(params?: {
    siteId?: string;
    days?: number;
  }): Promise<TelemetryAnalyticsSnapshot>;
  getTopology(windowRaw?: string): Promise<TelemetryTopologySnapshot>;
  getSystem(windowRaw?: string): Promise<TelemetryTopologySnapshot>;
  getBudget(): Promise<TelemetryBudgetSnapshot>;
  setSourcePolicy(input: InfraRpcPolicyInput): Promise<SourcePolicyRow>;
  listArchives(limit?: number): Promise<TelemetryArchiveRow[]>;
  flushToR2(): Promise<TelemetryFlushResult>;
  simulateEvent(): Promise<{ ok: true; accepted: number }>;
  listIssues(filters?: ErrorIssueListFilters): Promise<ErrorIssueListResult>;
  getIssue(fingerprint: string): Promise<ErrorIssueDetailResult>;
  triageIssue(input: TriageIssueInput): Promise<TriageIssueResult>;
  bulkTriageIssues(input: BulkTriageIssuesInput): Promise<BulkTriageResult>;
  addIssueNote(input: AddIssueNoteInput): Promise<ErrorIssueNoteRow>;
  backfillIssues(sinceMs?: number): Promise<BackfillIssuesResult>;
  inspectOrb(q: InspectQuery): Promise<unknown>;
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

class InfraRpcTargetImpl extends RpcTarget implements InfraRpcApi {
  readonly #deps: InfraRpcTargetDeps;

  constructor(deps: InfraRpcTargetDeps) {
    super();
    this.#deps = deps;
  }

  #requireOperator(): void {
    if (this.#deps.role !== "operator") {
      throw new Error("Forbidden: operator access required");
    }
  }

  queryEvents(filters?: TelemetryQueryFilters): Promise<TelemetryEventRow[]> {
    this.#requireOperator();
    return this.#deps.queryEvents(filters);
  }

  async getTrace(traceId: string): Promise<InfraRpcTraceResult> {
    this.#requireOperator();
    const detail = await this.#deps.getTrace(traceId);
    return { ...detail, events: detail.spans };
  }

  getAnalytics(params?: {
    siteId?: string;
    days?: number;
  }): Promise<TelemetryAnalyticsSnapshot> {
    return this.#deps.getAnalytics(params);
  }

  getTopology(params?: {
    window?: string;
  }): Promise<TelemetryTopologySnapshot> {
    this.#requireOperator();
    return this.#deps.getTopology(params?.window);
  }

  getSystem(params?: { window?: string }): Promise<TelemetryTopologySnapshot> {
    this.#requireOperator();
    return this.#deps.getSystem(params?.window);
  }

  getBudget(): Promise<TelemetryBudgetSnapshot> {
    this.#requireOperator();
    return this.#deps.getBudget();
  }

  setSourcePolicy(input: InfraRpcPolicyInput): Promise<SourcePolicyRow> {
    this.#requireOperator();
    return this.#deps.setSourcePolicy(input);
  }

  listArchives(limit?: number): Promise<TelemetryArchiveRow[]> {
    this.#requireOperator();
    return this.#deps.listArchives(limit);
  }

  flushToR2(): Promise<TelemetryFlushResult> {
    this.#requireOperator();
    return this.#deps.flushToR2();
  }

  simulateEvent(): Promise<{ ok: true; accepted: number }> {
    if (!this.#deps.isDev) {
      throw new Error("Simulate is only available in local dev mode");
    }
    this.#requireOperator();
    return this.#deps.simulateEvent();
  }

  listIssues(filters?: ErrorIssueListFilters): Promise<ErrorIssueListResult> {
    this.#requireOperator();
    return this.#deps.listIssues(filters);
  }

  getIssue(fingerprint: string): Promise<ErrorIssueDetailResult> {
    this.#requireOperator();
    return this.#deps.getIssue(fingerprint);
  }

  triageIssue(input: TriageIssueInput): Promise<TriageIssueResult> {
    this.#requireOperator();
    return this.#deps.triageIssue(input);
  }

  bulkTriageIssues(input: BulkTriageIssuesInput): Promise<BulkTriageResult> {
    this.#requireOperator();
    return this.#deps.bulkTriageIssues(input);
  }

  addIssueNote(input: AddIssueNoteInput): Promise<ErrorIssueNoteRow> {
    this.#requireOperator();
    return this.#deps.addIssueNote(input);
  }

  backfillIssues(sinceMs?: number): Promise<BackfillIssuesResult> {
    this.#requireOperator();
    return this.#deps.backfillIssues(sinceMs);
  }

  inspectOrb(q: InspectQuery): Promise<unknown> {
    this.#requireOperator();
    return this.#deps.inspectOrb(q);
  }

  bucketsList(): Promise<BucketDescriptor[]> {
    this.#requireOperator();
    return this.#deps.bucketsList();
  }

  bucketObjects(
    bucket: string,
    options?: {
      prefix?: string;
      delimiter?: string;
      limit?: number;
      cursor?: string;
    },
  ): Promise<BucketListResult> {
    this.#requireOperator();
    return this.#deps.bucketObjects(bucket, options);
  }

  bucketScan(
    bucket: string,
    options: {
      match: string;
      prefix?: string;
      cursor?: string;
      limit?: number;
    },
  ): Promise<BucketScanResult> {
    this.#requireOperator();
    return this.#deps.bucketScan(bucket, options);
  }

  bucketHead(bucket: string, key: string): Promise<BucketObjectInfo | null> {
    this.#requireOperator();
    return this.#deps.bucketHead(bucket, key);
  }

  bucketCopy(
    bucket: string,
    options: { from: string; to: string; overwrite?: boolean },
  ): Promise<BucketCopyResult> {
    this.#requireOperator();
    return this.#deps.bucketCopy(bucket, options);
  }

  bucketMove(
    bucket: string,
    options: { from: string; to: string; overwrite?: boolean },
  ): Promise<BucketMoveResult> {
    this.#requireOperator();
    return this.#deps.bucketMove(bucket, options);
  }

  bucketDelete(
    bucket: string,
    keys: readonly string[],
  ): Promise<BucketDeleteResult> {
    this.#requireOperator();
    return this.#deps.bucketDelete(bucket, keys);
  }
}

export function createInfraRpcTarget(deps: InfraRpcTargetDeps): RpcTarget {
  return new InfraRpcTargetImpl(deps);
}

/**
 * Opens a Cap'n Web HTTP batch session against `POST /rpc` (same-origin browser
 * cookies by default, or explicit URL + Bearer token for CLI / server callers).
 */
export function openInfraRpc(
  urlOrRequest: string | Request = "/rpc",
): RpcStub<InfraRpcApi> {
  return newHttpBatchRpcSession<InfraRpcApi>(urlOrRequest);
}
