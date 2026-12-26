import { and, eq } from "drizzle-orm";
import {
  transitionHarbourJob,
  type HarbourJobState,
} from "../../harbour-job.machine.gen.ts";
import { harbourSchema } from "../../harbour-schema.gen.ts";
import {
  sanitizeOptionalHttpUrl,
  strOrNull,
  writeHarbourAudit,
} from "./helpers.ts";
import {
  SYSTEM_ID,
  type HarbourImportRunInput,
  type HarbourImportRunResult,
  type HarbourOrbContext,
  type HarbourOrbHook,
} from "./types.ts";

const { harbourJobs, harbourImportSources, harbourImportedRecords } =
  harbourSchema;

export const upsertImportSourceHook: HarbourOrbHook = {
  prepare(_ctx, input) {
    return {
      source_id: input.source_id,
      adapter: input.adapter,
      entity_id: strOrNull(input.entity_id),
      config_json: input.config_json,
      enabled: typeof input.enabled === "number" ? input.enabled : 1,
      last_run_at:
        typeof input.last_run_at === "number" &&
        Number.isFinite(input.last_run_at)
          ? input.last_run_at
          : input.last_run_at === null
            ? null
            : undefined,
      last_status:
        "last_status" in input ? strOrNull(input.last_status) : undefined,
      last_error:
        "last_error" in input ? strOrNull(input.last_error) : undefined,
    };
  },
  before(_ctx, input, existing) {
    if (!existing) {
      return {
        source_id: input.source_id,
        adapter: input.adapter,
        entity_id: input.entity_id,
        config_json: input.config_json,
        enabled: input.enabled,
        last_run_at:
          typeof input.last_run_at === "number" ? input.last_run_at : null,
        last_status: strOrNull(input.last_status),
        last_error: strOrNull(input.last_error),
      };
    }
    return {
      source_id: input.source_id,
      adapter: input.adapter,
      entity_id: input.entity_id,
      config_json: input.config_json,
      enabled: input.enabled,
      last_run_at:
        input.last_run_at !== undefined
          ? input.last_run_at
          : (existing.last_run_at as number | null),
      last_status:
        input.last_status !== undefined
          ? input.last_status
          : (existing.last_status as string | null),
      last_error:
        input.last_error !== undefined
          ? input.last_error
          : (existing.last_error as string | null),
    };
  },
};

export const recordImportRunMethod = {
  run(
    ctx: HarbourOrbContext,
    input: HarbourImportRunInput,
  ): HarbourImportRunResult {
    const actorDid = String(ctx.principal);
    const now = Date.now();
    ctx.db
      .update(harbourImportSources)
      .set({
        last_run_at: now,
        last_status: input.status,
        last_error: input.error ?? null,
      })
      .where(eq(harbourImportSources.source_id, input.source_id))
      .run();

    let inserted = 0;
    let updated = 0;
    let skippedBlockedOrRejected = 0;

    for (const item of input.jobs ?? []) {
      const rec = ctx.db
        .select()
        .from(harbourImportedRecords)
        .where(
          and(
            eq(harbourImportedRecords.source_id, input.source_id),
            eq(harbourImportedRecords.external_id, item.external_id),
          ),
        )
        .get();
      if (
        rec &&
        (rec.import_state === "blocked" || rec.import_state === "rejected")
      ) {
        ctx.db
          .update(harbourImportedRecords)
          .set({ last_seen_at: now })
          .where(
            and(
              eq(harbourImportedRecords.source_id, input.source_id),
              eq(harbourImportedRecords.external_id, item.external_id),
            ),
          )
          .run();
        skippedBlockedOrRejected += 1;
        continue;
      }

      if (rec) {
        const existingJob = ctx.db
          .select()
          .from(harbourJobs)
          .where(eq(harbourJobs.job_id, rec.entity_id))
          .get();
        if (existingJob) {
          const nextState = transitionHarbourJob(
            existingJob.job_status as HarbourJobState,
            "scraper_seen",
          );
          const incomingUrl =
            item.job_url !== undefined
              ? sanitizeOptionalHttpUrl(item.job_url)
              : undefined;
          const existingSafeUrl = sanitizeOptionalHttpUrl(existingJob.job_url);
          ctx.db
            .update(harbourJobs)
            .set({
              job_title: item.job_title.trim(),
              job_url: incomingUrl ?? existingSafeUrl,
              workplace_type: item.workplace_type ?? existingJob.workplace_type,
              department: item.department ?? existingJob.department,
              job_status: nextState ?? existingJob.job_status,
            })
            .where(eq(harbourJobs.job_id, existingJob.job_id))
            .run();
          updated += 1;
        }
        ctx.db
          .update(harbourImportedRecords)
          .set({
            content_hash: item.content_hash ?? rec.content_hash,
            last_seen_at: now,
          })
          .where(
            and(
              eq(harbourImportedRecords.source_id, input.source_id),
              eq(harbourImportedRecords.external_id, item.external_id),
            ),
          )
          .run();
      } else {
        const initialStatus: HarbourJobState = "published";
        const jobId = crypto.randomUUID();
        ctx.db
          .insert(harbourJobs)
          .values({
            job_id: jobId,
            entity_id: item.entity_id,
            job_title: item.job_title.trim(),
            job_url: sanitizeOptionalHttpUrl(item.job_url),
            job_description: null,
            job_location: null,
            apply_instructions: null,
            workplace_type: item.workplace_type ?? null,
            department: item.department ?? null,
            pdf_r2_key: null,
            job_status: initialStatus,
            posted_at: now,
            expires_at: null,
            archived_at: null,
          })
          .run();
        ctx.rebac?.grant(
          {
            objectType: "job",
            objectId: jobId,
            relation: "entity",
            subjectType: "entity",
            subjectId: item.entity_id,
          },
          actorDid,
        );
        ctx.rebac?.grant(
          {
            objectType: "job",
            objectId: jobId,
            relation: "system",
            subjectType: "system",
            subjectId: SYSTEM_ID,
          },
          actorDid,
        );
        ctx.db
          .insert(harbourImportedRecords)
          .values({
            source_id: input.source_id,
            external_id: item.external_id,
            entity_kind: "job",
            entity_id: jobId,
            import_state: "active",
            content_hash: item.content_hash ?? null,
            last_seen_at: now,
          })
          .run();
        inserted += 1;
      }
    }

    const result = { inserted, updated, skippedBlockedOrRejected };
    writeHarbourAudit(ctx.db, {
      actorDid,
      action: "recordImportRun",
      entityKind: "import_source",
      entityId: input.source_id,
      after: { status: input.status, ...result },
    });
    return result;
  },
};
