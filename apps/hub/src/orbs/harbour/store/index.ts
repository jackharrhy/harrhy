import {
  defineOrb,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { HARBOUR_REBAC_MODEL } from "@harrhy/orbit/rebac";
import type { HarbourJobState } from "../../harbour-job.machine.gen.ts";
import {
  HARBOUR_OPERATIONS,
  type HarbourOperationName,
} from "../../harbour-ops.gen.ts";
import { resolveAuditScopeEntityId, writeHarbourAudit } from "./helpers.ts";
import { recordImportRunMethod, upsertImportSourceHook } from "./imports.ts";
import {
  createHarbourMutations,
  harbourMutationHooks,
  harbourMutationMethods,
} from "./mutations.ts";
import { createHarbourQueries, harbourOrbViews } from "./queries.ts";
import {
  harbourOrbSchema,
  SYSTEM_ID,
  type HarbourStoreOptions,
} from "./types.ts";

/**
 * Canonical `HarbourOrb` defined via `@harrhy/orbit`'s `defineOrb(...)`.
 *
 * - All CRUD operations in `HARBOUR_OPERATIONS` are auto-synthesized with Lean-verified
 *   Zanzibar ReBAC guards, `lockedCols` enforcement (`jobs.job_status`), append-only audit
 *   logging, and view invalidation.
 * - Multi-table / state-machine / delegation operations (`setEntityRelation`,
 *   `removeEntityRelation`, `moderateJob`, `setEntityTags`, `recordImportRun`,
 *   `grantRole`, `revokeRole`, `grantCapability`, `revokeCapability`) are wrapped with
 *   the same Lean-verified Zanzibar guards automatically.
 */
const harbourOrb = defineOrb({
  id: "harbour",
  schema: harbourOrbSchema,
  rebac: HARBOUR_REBAC_MODEL,
  systemId: SYSTEM_ID,
  operations: HARBOUR_OPERATIONS,
  onAudit(ctx, event) {
    writeHarbourAudit(ctx.db, {
      actorDid: event.actorDid,
      action: event.action as HarbourOperationName,
      entityKind: event.entityKind,
      entityId: event.entityId,
      scopeEntityId: resolveAuditScopeEntityId(event),
      before: event.before,
      after: event.after,
    });
  },
  hooks: {
    ...harbourMutationHooks,
    upsertImportSource: upsertImportSourceHook,
  },
  views: harbourOrbViews,
  queries: {
    listEntities: orbQuery(
      z.object({
        kind: z.string().optional().describe("Entity kind filter"),
        affiliation: z.string().optional().describe("Affiliation slug filter"),
        tag: z.string().optional().describe("Tag slug filter"),
        q: z.string().optional().describe("Substring search query"),
        limit: z.number().int().min(1).max(500).optional().describe("Max rows"),
      }),
      (ctx, input) =>
        createHarbourQueries(ctx.db, ctx.rebac!).queryEntities(input),
      { public: true, description: "Query Silicon Harbour directory entities" },
    ),
    listJobs: orbQuery(
      z.object({
        entitySlug: z.string().optional().describe("Company slug filter"),
        affiliation: z.string().optional().describe("Affiliation slug filter"),
        tag: z.string().optional().describe("Job tag slug filter"),
        techBoard: z
          .boolean()
          .optional()
          .describe("Filter to tech board roles"),
        status: z
          .enum(["pending", "published", "hidden", "blocked", "all"])
          .optional()
          .describe("Job moderation status filter"),
        q: z.string().optional().describe("Substring search query"),
        limit: z.number().int().min(1).max(500).optional().describe("Max rows"),
      }),
      (ctx, input) =>
        createHarbourQueries(ctx.db, ctx.rebac!).queryJobs({
          ...input,
          status: input.status as HarbourJobState | "all" | undefined,
        }),
      { public: true, description: "Query Silicon Harbour job postings" },
    ),
    listEvents: orbQuery(
      z.object({
        entitySlug: z.string().optional().describe("Organizer slug filter"),
        affiliation: z.string().optional().describe("Affiliation slug filter"),
        tag: z.string().optional().describe("Tag slug filter"),
        upcomingOnly: z.boolean().optional().describe("Only future events"),
        limit: z.number().int().min(1).max(500).optional().describe("Max rows"),
      }),
      (ctx, input) =>
        createHarbourQueries(ctx.db, ctx.rebac!).queryEvents(input),
      { public: true, description: "Query Silicon Harbour community events" },
    ),
    listNews: orbQuery(
      z.object({
        entitySlug: z.string().optional().describe("Entity slug filter"),
        affiliation: z.string().optional().describe("Affiliation slug filter"),
        kind: z.string().optional().describe("News kind filter"),
        tag: z.string().optional().describe("Tag slug filter"),
        limit: z.number().int().min(1).max(500).optional().describe("Max rows"),
      }),
      (ctx, input) => createHarbourQueries(ctx.db, ctx.rebac!).queryNews(input),
      { public: true, description: "Query Silicon Harbour news items" },
    ),
    listImportSources: orbQuery(
      z.object({}),
      (ctx) => createHarbourQueries(ctx.db, ctx.rebac!).queryImportSources(),
      { description: "List configured ATS job import sources" },
    ),
    getCapabilities: orbQuery(
      z.object({
        actorDid: z
          .string()
          .optional()
          .describe("Target DID (defaults to caller)"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as { did?: string } | string | null;
        const fallbackDid =
          typeof principal === "string" ? principal : (principal?.did ?? "");
        return createHarbourQueries(ctx.db, ctx.rebac!).getActorCapabilities(
          input.actorDid ?? fallbackDid,
        );
      },
      { description: "Inspect ReBAC capabilities for an actor DID" },
    ),
  },
  methods: {
    ...harbourMutationMethods,
    recordImportRun: recordImportRunMethod,
  },
});

export async function createHarbourStore(
  storage: OrbStorageInput,
  options?: HarbourStoreOptions,
) {
  const runtime = new OrbRuntime(storage, harbourOrb, {
    aroundCall: options?.aroundCall,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const rebac = runtime.rebac!;

  for (const did of options?.bootstrapSuperadminDids ?? []) {
    if (!did.trim()) continue;
    rebac.grant(
      {
        objectType: "system",
        objectId: SYSTEM_ID,
        relation: "superadmin",
        subjectType: "did",
        subjectId: did.trim(),
      },
      "bootstrap",
    );
  }

  const queries = createHarbourQueries(db, rebac);
  const mutations = createHarbourMutations({
    db,
    rebac,
    callMethod: (actorDid, opName, payload) =>
      runtime.callMethod(actorDid, opName, payload),
  });

  function describe(): OrbManifest {
    return runtime.describe();
  }

  function invoke(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    const normalized =
      principal && typeof principal.did === "string"
        ? {
            ...principal,
            toString() {
              return principal.did.trim();
            },
          }
        : principal;
    return runtime.invoke(op, input, normalized);
  }

  return {
    runtime,
    rebac,
    describe,
    invoke,
    ...mutations,
    ...queries,
  };
}

export * from "./types.ts";
