import { DurableObject } from "cloudflare:workers";
import type { TelemetryGear, TelemetryPolicy } from "@harrhy/logger/otlp";
import { OrbRuntime, type DurableSqlStorage } from "@harrhy/orbit";
import type { TelemetryEnv } from "./env.ts";
import type { SystemSnapshot } from "./system.ts";
import type { HostSample, HostSnapshot } from "./host.ts";
import {
  inspectStorage,
  type InspectQuery,
  type OrbSummary,
  type SqlInspectResult,
  type TableRows,
} from "@harrhy/orbit/inspect";
import type { AnomalyBandsSnapshot } from "./anomalies.ts";
import {
  cloudSpendKey,
  evaluateCloudSpendSpike,
  makeCloudErrorEvent,
  mergeCloudLiveChecks,
  runCloudLiveChecks,
  sendCloudSpendAlertEmail,
  shouldSendSpendAlertEmail,
  type CloudLiveCheckResult,
  type CloudSnapshot,
  type CloudSpendSample,
  type CloudSpendSpike,
  type CloudSpendState,
} from "./cloud.ts";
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
import {
  createTelemetryStore,
  TelemetryOrb,
  type SourcePolicyRow,
  type TelemetryAnalyticsSnapshot,
  type TelemetryArchiveRow,
  type TelemetryBubbleUpDimension,
  type TelemetryBudgetSnapshot,
  type TelemetryClientHealthSummary,
  type TelemetryFlushResult,
  type TelemetryGeoPulse,
  type VisitorPlace,
  type TelemetryHistogramBucket,
  type TelemetryQueryFilters,
  type TelemetryStatsSnapshot,
  type TelemetryTopologySnapshot,
  type TelemetryTraceDetail,
} from "./store.ts";

export class InfraOrbObject extends DurableObject<TelemetryEnv> {
  private readonly runtime: OrbRuntime<
    typeof TelemetryOrb.schema,
    typeof TelemetryOrb.views,
    typeof TelemetryOrb.methods,
    { role: string }
  >;
  private readonly store: ReturnType<typeof createTelemetryStore>;

  constructor(ctx: DurableObjectState, env: TelemetryEnv) {
    super(ctx, env);
    this.runtime = new OrbRuntime(
      ctx.storage.sql as unknown as DurableSqlStorage,
      TelemetryOrb,
      {
        waitUntil: (p) => ctx.waitUntil(p),
        authorize: () => true,
      },
    );
    this.store = createTelemetryStore(this.runtime, {
      bucket: env.TELEMETRY_BUCKET,
      geoBucket: env.TELEMETRY_BUCKET,
      defaultGear: env.INFRA_DEV_ALLOW_UNAUTH === "1" ? "sneeze" : "cruise",
      getDatabaseSize: () => ctx.storage.sql.databaseSize,
      scheduleAlarm: async (whenMs) => {
        const current = await ctx.storage.getAlarm();
        if (current === null || current > whenMs) {
          await ctx.storage.setAlarm(whenMs);
        }
      },
      onPulses: (pulses) => {
        // Push live globe/topology pulses to connected inspector tabs over Cap'n Web binary channel
        const encoded = new TextEncoder().encode(JSON.stringify(pulses));
        this.runtime.broadcastBinary("telemetry:pulses", encoded);
      },
    });
  }

  async ingestEvents(events: TelemetryEventRow[]): Promise<{
    accepted: number;
    policies: Record<string, TelemetryPolicy>;
  }> {
    const res = await this.store.ingestEvents(events);
    return { accepted: res.accepted, policies: res.policies };
  }

  async queryEvents(
    filters: TelemetryQueryFilters = {},
  ): Promise<TelemetryEventRow[]> {
    return this.store.queryEvents(filters);
  }

  async getHistogram(
    filters: TelemetryQueryFilters = {},
    bucketCount = 36,
  ): Promise<TelemetryHistogramBucket[]> {
    return this.store.getHistogram(filters, bucketCount);
  }

  async getBubbleUp(
    filters: TelemetryQueryFilters = {},
  ): Promise<TelemetryBubbleUpDimension[]> {
    return this.store.getBubbleUp(filters);
  }

  async getTrace(traceId: string): Promise<TelemetryTraceDetail> {
    return this.store.getTrace(traceId);
  }

  async getAnalytics(params?: {
    siteId?: string;
    days?: number;
  }): Promise<TelemetryAnalyticsSnapshot> {
    return this.store.getAnalytics(params);
  }

  async getClientHealthSummary(
    sinceMs?: number,
    siteId?: string,
  ): Promise<TelemetryClientHealthSummary> {
    return this.store.getClientHealthSummary(sinceMs, siteId);
  }

  async getTopology(params?: {
    sinceMs?: number;
  }): Promise<TelemetryTopologySnapshot> {
    return this.store.getTopology(params);
  }

  async inspect(
    q: InspectQuery,
  ): Promise<OrbSummary | TableRows | SqlInspectResult> {
    return inspectStorage(this.ctx, q);
  }

  async ingestHostSample(sample: HostSample): Promise<void> {
    await this.store.ingestHostSample(sample);
  }

  async getHost(host: string, sinceMs: number): Promise<HostSnapshot> {
    return this.store.getHost(host, sinceMs);
  }

  async getSystem(params?: { sinceMs?: number }): Promise<SystemSnapshot> {
    return this.store.getSystem(params);
  }

  async getRecentGeoPulses(limit = 60): Promise<TelemetryGeoPulse[]> {
    return this.store.getRecentGeoPulses(limit);
  }

  async getStats(): Promise<TelemetryStatsSnapshot> {
    return this.store.getStats();
  }

  async getBudget(): Promise<TelemetryBudgetSnapshot> {
    return this.store.getBudget();
  }

  async listPolicies(): Promise<SourcePolicyRow[]> {
    return this.store.listPolicies();
  }

  async getPoliciesMap(): Promise<Record<string, TelemetryPolicy>> {
    return this.store.getPoliciesMap();
  }

  async setSourcePolicy(input: {
    service: string;
    gear: TelemetryGear;
    sampleAssetRate?: number;
    slowMs?: number;
    autoBrake?: boolean;
  }): Promise<SourcePolicyRow> {
    return this.store.setSourcePolicy(input);
  }

  async listArchives(limit = 50): Promise<TelemetryArchiveRow[]> {
    return this.store.listArchives(limit);
  }

  async flushToR2(): Promise<TelemetryFlushResult> {
    return this.store.flushToR2();
  }

  async getVisitorPlaces(sinceMs: number): Promise<VisitorPlace[]> {
    return this.store.getVisitorPlaces(sinceMs);
  }

  async listIssues(
    filters?: ErrorIssueListFilters,
  ): Promise<ErrorIssueListResult> {
    return this.store.listIssues(filters);
  }

  async getIssue(fingerprint: string): Promise<ErrorIssueDetailResult> {
    return this.store.getIssue(fingerprint);
  }

  async triageIssue(input: TriageIssueInput): Promise<TriageIssueResult> {
    return this.store.triageIssue(input);
  }

  async bulkTriageIssues(
    input: BulkTriageIssuesInput,
  ): Promise<BulkTriageResult> {
    return this.store.bulkTriageIssues(input);
  }

  async addIssueNote(input: AddIssueNoteInput): Promise<ErrorIssueNoteRow> {
    return this.store.addIssueNote(input);
  }

  async backfillIssues(sinceMs?: number): Promise<BackfillIssuesResult> {
    return this.store.backfillIssues(sinceMs);
  }

  async getAnomalyBands(nowMs?: number): Promise<AnomalyBandsSnapshot> {
    return this.store.getAnomalyBands(nowMs);
  }

  async getCloudSnapshot(): Promise<CloudSnapshot> {
    const [checks, spend] = await Promise.all([
      this.ctx.storage.get<CloudLiveCheckResult>("cloud:checks:v1"),
      this.ctx.storage.get<CloudSpendState>("cloud:spend:v1"),
    ]);
    return {
      checks: checks ?? null,
      spend: spend ?? { samples: [], lastAlertAtByKey: {} },
    };
  }

  async runCloudChecks(opts?: {
    zone?: string;
  }): Promise<CloudLiveCheckResult> {
    const prev = opts?.zone
      ? await this.ctx.storage.get<CloudLiveCheckResult>("cloud:checks:v1")
      : null;
    const result = await runCloudLiveChecks(opts);
    const merged = mergeCloudLiveChecks(prev, result, opts?.zone);
    await this.ctx.storage.put("cloud:checks:v1", merged);

    const events: TelemetryEventRow[] = [];
    const now = result.checkedAtMs;
    if (!result.canary.ok) {
      events.push(
        makeCloudErrorEvent({
          ts: now,
          siteId: "aws",
          operation: "cloud.aws.canary",
          peerService: "aws:jack-hello-world",
          durationMs: result.canary.latencyMs,
          httpMethod: "GET",
          httpRoute: "/?format=json",
          httpStatus: result.canary.status,
          errorType: "AwsCanaryError",
          errorMessage:
            result.canary.error ??
            `AWS canary returned HTTP ${result.canary.status ?? "unreachable"}`,
          raw: result.canary,
        }),
      );
    }
    if (result.dnsDriftCount > 0) {
      const drifted = result.dnsItems
        .filter((i) => i.status !== "ok")
        .slice(0, 5)
        .map((i) => `${i.name} (${i.type}: ${i.status})`)
        .join(", ");
      events.push(
        makeCloudErrorEvent({
          ts: now,
          siteId: "cloudflare",
          operation: "cloud.dns.drift",
          peerService: "cloudflare:dns",
          errorType: "DnsDriftError",
          errorMessage: `${result.dnsDriftCount} DNS record(s) drifted from dns.tf: ${drifted}`,
          raw: {
            dnsDriftCount: result.dnsDriftCount,
            drifted: result.dnsItems.filter((i) => i.status !== "ok"),
          },
        }),
      );
    }
    if (events.length > 0) {
      await this.store.ingestEvents(events);
    }
    return merged;
  }

  async recordCloudSpend(sample: CloudSpendSample): Promise<{
    accepted: true;
    spike: CloudSpendSpike;
    emailSent: boolean;
  }> {
    const nowMs = sample.recordedAtMs ?? Date.now();
    const normalized: CloudSpendSample = { ...sample, recordedAtMs: nowMs };
    const prev = (await this.ctx.storage.get<CloudSpendState>(
      "cloud:spend:v1",
    )) ?? { samples: [], lastAlertAtByKey: {} };

    const spike = evaluateCloudSpendSpike(normalized, prev.samples);
    const key = cloudSpendKey(normalized);

    // Upsert by (provider, accountId, date) and keep latest 90 samples
    const filtered = prev.samples.filter(
      (s) =>
        !(
          s.provider === normalized.provider &&
          s.accountId === normalized.accountId &&
          s.date === normalized.date
        ),
    );
    const nextSamples = [normalized, ...filtered]
      .toSorted((a, b) => b.date.localeCompare(a.date))
      .slice(0, 90);

    const lastAlertAtByKey = { ...prev.lastAlertAtByKey };
    let emailSent = false;
    let lastSpike = prev.lastSpike;

    if (spike.triggered && spike.reason) {
      await this.store.ingestEvents([
        makeCloudErrorEvent({
          ts: nowMs,
          siteId: normalized.provider,
          operation: "cloud.spend.spike",
          peerService: `${normalized.provider}:${normalized.accountId}`,
          errorType: "CloudSpendSpike",
          errorMessage: spike.reason,
          raw: { sample: normalized, spike },
        }),
      ]);

      if (shouldSendSpendAlertEmail(lastAlertAtByKey[key], nowMs)) {
        const res = await sendCloudSpendAlertEmail(this.env, normalized, spike);
        emailSent = res.sent;
        if (emailSent) {
          lastAlertAtByKey[key] = nowMs;
        }
      }
      lastSpike = {
        key,
        date: normalized.date,
        reason: spike.reason,
        dailyUsd: normalized.dailyUsd,
        monthToDateUsd: normalized.monthToDateUsd,
        alertedAtMs: nowMs,
        emailSent,
      };
    }

    await this.ctx.storage.put("cloud:spend:v1", {
      samples: nextSamples,
      lastAlertAtByKey,
      ...(lastSpike ? { lastSpike } : {}),
    } satisfies CloudSpendState);

    return { accepted: true, spike, emailSent };
  }

  async alarm(): Promise<void> {
    // Geo upkeep is best-effort and must never hold up the archive flush.
    await this.store.maintainGeo().catch((error: unknown) => {
      console.error("infra: geo upkeep failed", error);
    });
    await this.store.flushToR2();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/ws") {
      return new Response("Not found", { status: 404 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    server.accept();
    await this.runtime.acceptWebSocket(server, {
      id: url.searchParams.get("peerId") || crypto.randomUUID(),
      label: "inspector",
      principal: { role: "owner" },
    });
    return new Response(null, { status: 101, webSocket: client });
  }
}
