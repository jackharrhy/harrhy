import { DurableObject } from "cloudflare:workers";
import {
  getImporter,
  type FetchedJob,
  type JobSourceType,
} from "@harrhy/harbour-importers/jobs";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  computeFailureBackoff,
  computeNextAlarmTimestamp,
  pickNextDueSource,
  type SchedulableImportSource,
  type SourceBackoffState,
} from "./scheduler.ts";
import {
  buildJobTechEvidenceJson,
  scanJobForTechnologies,
  shouldUpdateTechEvidence,
} from "./tech-scanner.ts";
import {
  createHarbourStore,
  type EnrichedHarbourEntity,
  type EnrichedHarbourEvent,
  type EnrichedHarbourJob,
  type EnrichedHarbourNews,
  type HarbourActorCapabilities,
  type HarbourAuditRow,
  type HarbourEntityQuery,
  type HarbourEntityRelationRow,
  type HarbourEventQuery,
  type HarbourImportSourceRow,
  type HarbourJobQuery,
  type HarbourJobRow,
  type HarbourManageSnapshot,
  type HarbourNewsQuery,
  type HarbourPublicJobSubmission,
  type HarbourStore,
} from "./store/index.ts";

const SYSTEM_HARBOUR_ALARM_DID = "system:harbour-alarm";

function normalizeJobUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const normalized = url.trim().toLowerCase().replace(/\/+$/, "");
  return normalized.length > 0 ? normalized : null;
}

function normalizeJobTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

export class HarbourOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<HarbourStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    const operatorDid = getOperatorDid(env);
    this.storePromise = createHarbourStore(sql, {
      bootstrapSuperadminDids: [
        SYSTEM_HARBOUR_ALARM_DID,
        ...(operatorDid ? [operatorDid] : []),
      ],
      aroundCall: (info, next) => {
        const actorDid =
          typeof info.principal === "string"
            ? info.principal
            : (info.principal as { did?: string } | null)?.did;
        return runHubOrbOperationLog(
          this.env,
          (p) => this.ctx.waitUntil(p),
          {
            orb: "do:HarbourOrbObject",
            op: info.method,
            "orb.transport": info.via,
            "site.id": "siliconharbour",
            ...(actorDid ? { "actor.did": actorDid } : {}),
          },
          next,
        );
      },
    });
    this.ctx.waitUntil(this.ensureImportSchedule().catch(() => {}));
  }

  async queryEntities(
    filters: HarbourEntityQuery = {},
  ): Promise<EnrichedHarbourEntity[]> {
    return (await this.storePromise).queryEntities(filters);
  }

  async queryEntityRelations(): Promise<HarbourEntityRelationRow[]> {
    return (await this.storePromise).queryEntityRelations();
  }

  async queryJobs(
    filters: HarbourJobQuery = {},
  ): Promise<EnrichedHarbourJob[]> {
    return (await this.storePromise).queryJobs(filters);
  }

  async queryEvents(
    filters: HarbourEventQuery = {},
  ): Promise<EnrichedHarbourEvent[]> {
    return (await this.storePromise).queryEvents(filters);
  }

  async queryNews(
    filters: HarbourNewsQuery = {},
  ): Promise<EnrichedHarbourNews[]> {
    return (await this.storePromise).queryNews(filters);
  }

  async queryAuditLog(params: {
    actorDid: string;
    limit?: number;
  }): Promise<HarbourAuditRow[]> {
    return (await this.storePromise).queryAuditLog(params);
  }

  async getActorCapabilities(
    actorDid: string,
  ): Promise<HarbourActorCapabilities> {
    return (await this.storePromise).getActorCapabilities(actorDid);
  }

  async queryImportSources(): Promise<HarbourImportSourceRow[]> {
    return (await this.storePromise).queryImportSources();
  }

  async queryManageSnapshot(actorDid: string): Promise<HarbourManageSnapshot> {
    return (await this.storePromise).queryManageSnapshot(actorDid);
  }

  async queryViewAsAccounts(actorDid: string) {
    return (await this.storePromise).queryViewAsAccounts(actorDid);
  }

  async mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    return (await this.storePromise).mutate(opName, actorDid, payload);
  }

  async submitPublicJob(
    input: HarbourPublicJobSubmission,
  ): Promise<{ job: HarbourJobRow; entityCreated: boolean }> {
    return (await this.storePromise).submitPublicJob(input);
  }

  async describeOrb(): Promise<OrbManifest> {
    return (await this.storePromise).describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return (await this.storePromise).invoke(op, input, principal);
  }

  private async loadBackoffs(): Promise<Map<string, SourceBackoffState>> {
    const entries = await this.ctx.storage.list<SourceBackoffState>({
      prefix: "harbour-sched:backoff:",
    });
    const map = new Map<string, SourceBackoffState>();
    for (const [key, val] of entries) {
      const sourceId = key.slice("harbour-sched:backoff:".length);
      if (sourceId && val) map.set(sourceId, val);
    }
    return map;
  }

  private toSchedulableSources(
    rows: readonly HarbourImportSourceRow[],
  ): SchedulableImportSource[] {
    return rows.map((r) => {
      let cfg: { sourceIdentifier?: string; sourceUrl?: string } = {};
      try {
        cfg = JSON.parse(r.config_json) as {
          sourceIdentifier?: string;
          sourceUrl?: string;
        };
      } catch {
        // Invalid JSON config
      }
      return {
        source_id: r.source_id,
        source_kind: r.adapter,
        entity_id: r.entity_id,
        source_identifier: cfg.sourceIdentifier ?? "",
        source_url: cfg.sourceUrl ?? "",
        enabled: r.enabled,
        last_synced_at: r.last_run_at,
      };
    });
  }

  /**
   * Ensures a Durable Object alarm is armed for staggered morning + daytime
   * job scraping. Safe to call repeatedly; leaves an existing future alarm intact.
   */
  async ensureImportSchedule(): Promise<{ scheduledFor: number }> {
    const existing = await this.ctx.storage.getAlarm();
    const nowMs = Date.now();
    if (existing !== null && existing > nowMs) {
      return { scheduledFor: existing };
    }
    const store = await this.storePromise;
    const sources = this.toSchedulableSources(store.queryImportSources());
    const backoffs = await this.loadBackoffs();
    const nextMs = computeNextAlarmTimestamp(sources, backoffs, nowMs);
    await this.ctx.storage.setAlarm(nextMs);
    return { scheduledFor: nextMs };
  }

  /**
   * Executes one ATS import source immediately (used by both `alarm()` and
   * manual `/manage` triggers), updating jobs and backoff state.
   */
  async runImportSourceNow(
    sourceId: string,
    actorDid?: string,
  ): Promise<{
    ok: boolean;
    sourceId: string;
    fetchedCount: number;
    archivedCount?: number;
    error?: string;
  }> {
    const store = await this.storePromise;
    const source = store
      .queryImportSources()
      .find((s) => s.source_id === sourceId);
    if (!source) {
      return {
        ok: false,
        sourceId,
        fetchedCount: 0,
        error: "Import source not found",
      };
    }

    let cfg: { sourceIdentifier?: string; sourceUrl?: string } = {};
    try {
      cfg = JSON.parse(source.config_json) as {
        sourceIdentifier?: string;
        sourceUrl?: string;
      };
    } catch {
      // Fall back to empty config
    }

    const principal =
      actorDid || getOperatorDid(this.env) || SYSTEM_HARBOUR_ALARM_DID;
    const nowMs = Date.now();
    const backoffKey = `harbour-sched:backoff:${source.source_id}`;

    try {
      const importer = getImporter(source.adapter as JobSourceType);
      const fetched: FetchedJob[] = await importer.fetchJobs({
        id: 0,
        companyId: 0,
        sourceType: source.adapter as JobSourceType,
        sourceIdentifier: cfg.sourceIdentifier ?? "",
        sourceUrl: cfg.sourceUrl ?? "",
      });

      const entityId = source.entity_id;
      let archivedCount = 0;
      if (entityId) {
        const entityJobs = store
          .queryJobs({ status: "all", limit: 2000 })
          .filter((j) => j.entity_id === entityId);
        const existingJobsById = new Map(entityJobs.map((j) => [j.job_id, j]));
        const existingJobsByUrlAndTitle = new Map<
          string,
          (typeof entityJobs)[number]
        >();
        const urlCounts = new Map<string, number>();
        for (const existing of entityJobs) {
          const normUrl = normalizeJobUrl(existing.job_url);
          if (!normUrl) continue;
          urlCounts.set(normUrl, (urlCounts.get(normUrl) ?? 0) + 1);
          existingJobsByUrlAndTitle.set(
            `${normUrl}\0${normalizeJobTitle(existing.job_title)}`,
            existing,
          );
        }
        const existingJobsByUniqueUrl = new Map<
          string,
          (typeof entityJobs)[number]
        >();
        for (const existing of entityJobs) {
          const normUrl = normalizeJobUrl(existing.job_url);
          if (normUrl && urlCounts.get(normUrl) === 1) {
            existingJobsByUniqueUrl.set(normUrl, existing);
          }
        }
        const allTechs = store.queryEntities({
          kind: "technology",
          limit: 500,
        });
        const existingRelByKey = new Map(
          store
            .queryEntityRelations()
            .filter(
              (r) =>
                r.entity_id === entityId &&
                r.relation_kind === "uses_technology",
            )
            .map((r) => [r.related_entity_id, r]),
        );

        const sourcePrefix = `job-${source.source_id.slice(0, 16)}-`;
        const seenJobIds = new Set<string>();
        const seenNormalizedUrls = new Set<string>();

        for (const job of fetched) {
          const safeExt = job.externalId
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .slice(0, 48);
          const defaultJobId = `${sourcePrefix}${safeExt}`;
          const normUrl = normalizeJobUrl(job.url);
          const normTitle = normalizeJobTitle(job.title);
          const existingJob =
            existingJobsById.get(defaultJobId) ??
            (normUrl
              ? (existingJobsByUrlAndTitle.get(`${normUrl}\0${normTitle}`) ??
                existingJobsByUniqueUrl.get(normUrl))
              : undefined);
          const targetJobId = existingJob?.job_id ?? defaultJobId;
          seenJobIds.add(targetJobId);
          if (normUrl) seenNormalizedUrls.add(normUrl);

          // Respect HarbourJob terminal blocked / rejected moderation (no-resurrection)
          if (
            existingJob &&
            (existingJob.job_status === "blocked" ||
              existingJob.job_status === "rejected")
          ) {
            continue;
          }
          const postedAtMs = job.postedAt
            ? job.postedAt.getTime()
            : (existingJob?.posted_at ?? nowMs);
          await store.mutate("upsertJob", principal, {
            job_id: targetJobId,
            entity_id: entityId,
            job_title: job.title,
            job_url: job.url ?? null,
            job_description: job.descriptionText ?? null,
            job_location: job.location ?? null,
            workplace_type: job.workplaceType ?? null,
            department: job.department ?? null,
            ...(existingJob ? {} : { job_status: "pending" }),
            posted_at: postedAtMs,
          });
          if (existingJob?.job_status === "archived") {
            await store.mutate("moderateJob", principal, {
              job_id: targetJobId,
              event: "scraper_seen",
              reason: "[scraper] seen active on ATS",
            });
          }

          // Automatically extract and refresh company technology evidence from the job description
          if (allTechs.length > 0 && job.descriptionText) {
            const scannable = {
              job_id: targetJobId,
              entity_id: entityId,
              job_title: job.title,
              job_description: job.descriptionText,
              job_url: job.url ?? null,
              posted_at: postedAtMs,
            };
            const matches = scanJobForTechnologies(scannable, allTechs);
            for (const match of matches) {
              const existing = existingRelByKey.get(match.technologyId);
              if (!shouldUpdateTechEvidence(existing, postedAtMs)) continue;
              const evidenceJson = buildJobTechEvidenceJson(scannable);
              await store.mutate("setEntityRelation", principal, {
                entity_id: entityId,
                related_entity_id: match.technologyId,
                relation_kind: "uses_technology",
                verified_at: postedAtMs,
                evidence_json: evidenceJson,
              });
              existingRelByKey.set(match.technologyId, {
                entity_id: entityId,
                related_entity_id: match.technologyId,
                relation_kind: "uses_technology",
                verified_at: postedAtMs,
                verified_by: principal,
                evidence_json: evidenceJson,
              });
            }
          }
        }

        // Archive published ATS jobs that disappeared from a non-empty fetch.
        // Guard on fetched.length > 0 so a transient empty ATS response never wipes live jobs.
        if (fetched.length > 0) {
          const enabledEntitySources = store
            .queryImportSources()
            .filter((s) => s.entity_id === entityId && s.enabled === 1);
          const multiSourceEntity = enabledEntitySources.length > 1;
          for (const existing of entityJobs) {
            if (existing.job_status !== "published") continue;
            // Never auto-archive hosted-only / manual jobs without an external URL
            const existingNormUrl = normalizeJobUrl(existing.job_url);
            if (!existingNormUrl) continue;
            if (
              multiSourceEntity &&
              !existing.job_id.startsWith(sourcePrefix)
            ) {
              continue;
            }
            if (seenJobIds.has(existing.job_id)) continue;
            if (
              urlCounts.get(existingNormUrl) === 1 &&
              seenNormalizedUrls.has(existingNormUrl)
            ) {
              continue;
            }
            await store.mutate("moderateJob", principal, {
              job_id: existing.job_id,
              event: "scraper_missing",
              reason: "[scraper] no longer listed on ATS",
            });
            archivedCount += 1;
          }
        }
      }

      await store.mutate("upsertImportSource", principal, {
        source_id: source.source_id,
        adapter: source.adapter,
        entity_id: source.entity_id,
        config_json: source.config_json,
        enabled: source.enabled,
        last_run_at: nowMs,
        last_status: "success",
        last_error: null,
      });
      await this.ctx.storage.delete(backoffKey);

      return {
        ok: true,
        sourceId: source.source_id,
        fetchedCount: fetched.length,
        archivedCount,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const prev = await this.ctx.storage.get<SourceBackoffState>(backoffKey);
      const nextBackoff = computeFailureBackoff(prev, msg, nowMs);
      await this.ctx.storage.put(backoffKey, nextBackoff);
      await store
        .mutate("upsertImportSource", principal, {
          source_id: source.source_id,
          adapter: source.adapter,
          entity_id: source.entity_id,
          config_json: source.config_json,
          enabled: source.enabled,
          last_run_at: nowMs,
          last_status: "error",
          last_error: msg.slice(0, 300),
        })
        .catch(() => {
          // Non-fatal if store mutation fails
        });
      return {
        ok: false,
        sourceId: source.source_id,
        fetchedCount: 0,
        error: msg,
      };
    }
  }

  /**
   * Cloudflare Durable Object alarm handler: runs at most ONE due ATS source
   * per tick, then dynamically schedules the next alarm slot.
   */
  async alarm(): Promise<void> {
    await runHubOrbOperationLog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      {
        orb: "do:HarbourOrbObject",
        op: "alarm",
        "orb.transport": "alarm",
        "site.id": "siliconharbour",
        "actor.did": "system:harbour-alarm",
      },
      async () => {
        const store = await this.storePromise;
        const nowMs = Date.now();
        const sources = this.toSchedulableSources(store.queryImportSources());
        const backoffs = await this.loadBackoffs();
        const due = pickNextDueSource(sources, backoffs, nowMs);

        if (due) {
          await this.runImportSourceNow(due.source_id);
        }

        const updatedSources = this.toSchedulableSources(
          store.queryImportSources(),
        );
        const updatedBackoffs = await this.loadBackoffs();
        const nextMs = computeNextAlarmTimestamp(
          updatedSources,
          updatedBackoffs,
          Date.now(),
        );
        await this.ctx.storage.setAlarm(nextMs);
      },
    );
  }
}
