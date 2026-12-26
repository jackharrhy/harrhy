import {
  defineOrb,
  OrbAuthError,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { HARBOUR_REBAC_MODEL, type RebacStore } from "@harrhy/orbit/rebac";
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

function extractPrincipalDid(principal: unknown): string {
  if (typeof principal === "string") return principal.trim();
  if (
    principal &&
    typeof principal === "object" &&
    "did" in principal &&
    typeof (principal as { did?: unknown }).did === "string"
  ) {
    return ((principal as { did: string }).did ?? "").trim();
  }
  return "";
}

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
      reason: event.reason ?? null,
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
        createHarbourQueries(ctx.db, ctx.rebac!).queryEntities({
          ...input,
          q: input.q?.trim().slice(0, 120) || undefined,
        }),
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
          .enum([
            "pending",
            "published",
            "hidden",
            "rejected",
            "blocked",
            "archived",
            "all",
          ])
          .optional()
          .describe("Job moderation status filter"),
        q: z.string().optional().describe("Substring search query"),
        limit: z.number().int().min(1).max(500).optional().describe("Max rows"),
      }),
      (ctx, input) => {
        const queries = createHarbourQueries(ctx.db, ctx.rebac!);
        const requestedStatus = (input.status ?? "published") as
          | HarbourJobState
          | "all";
        const cappedQ = input.q?.trim().slice(0, 120) || undefined;
        if (requestedStatus !== "published") {
          const callerDid = extractPrincipalDid(ctx.principal);
          if (!callerDid) {
            throw new OrbAuthError(
              "Forbidden: authentication required to query non-published jobs",
            );
          }
          const caps = queries.getActorCapabilities(callerDid);
          if (
            !caps.isSuperadmin &&
            !caps.canManageJobs &&
            caps.managedEntityIds.length === 0
          ) {
            throw new OrbAuthError(
              "Forbidden: job moderation access required to query non-published jobs",
            );
          }
          const rows = queries.queryJobs({
            ...input,
            q: cappedQ,
            status: requestedStatus,
          });
          if (caps.isSuperadmin || caps.canManageJobs) {
            return rows;
          }
          const managedSet = new Set(caps.managedEntityIds);
          return rows.filter((j) => managedSet.has(j.entity_id));
        }
        return queries.queryJobs({
          ...input,
          q: cappedQ,
          status: "published",
        });
      },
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
      (ctx) => {
        const callerDid = extractPrincipalDid(ctx.principal);
        if (!callerDid) {
          throw new OrbAuthError("Forbidden: authentication required");
        }
        const queries = createHarbourQueries(ctx.db, ctx.rebac!);
        const caps = queries.getActorCapabilities(callerDid);
        if (!caps.isSuperadmin && !caps.canManageImports) {
          throw new OrbAuthError("Forbidden: manage_imports access required");
        }
        return queries.queryImportSources();
      },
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
        const callerDid = extractPrincipalDid(ctx.principal);
        if (!callerDid) {
          throw new OrbAuthError("Forbidden: authentication required");
        }
        const queries = createHarbourQueries(ctx.db, ctx.rebac!);
        const targetDid = input.actorDid?.trim() || callerDid;
        if (targetDid !== callerDid) {
          const callerCaps = queries.getActorCapabilities(callerDid);
          if (!callerCaps.isSuperadmin) {
            throw new OrbAuthError(
              "Forbidden: only superadmin can inspect another actor's capabilities",
            );
          }
        }
        return queries.getActorCapabilities(targetDid);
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
  let rebacRef: RebacStore | undefined;
  const runtime = new OrbRuntime(storage, harbourOrb, {
    aroundCall: options?.aroundCall,
    authorize: (principal, action): boolean => {
      if (action.kind === "connect") return true;
      const did = extractPrincipalDid(principal);
      const hasDid = did.length > 0;
      if (action.kind === "query" || action.kind === "method") {
        return action.isPublic || hasDid;
      }
      if (action.kind === "view") {
        if (
          action.name === "entities" ||
          action.name === "directory" ||
          action.name === "jobs" ||
          action.name === "events" ||
          action.name === "news" ||
          action.name === "tags"
        ) {
          return true;
        }
        if (!hasDid || !rebacRef) return false;
        if (action.name === "imports") {
          return (
            rebacRef.check("did", did, "manage_imports", "system", SYSTEM_ID) ||
            rebacRef.check("did", did, "superadmin", "system", SYSTEM_ID)
          );
        }
        return rebacRef.check("did", did, "superadmin", "system", SYSTEM_ID);
      }
      return Boolean(
        hasDid &&
        rebacRef?.check("did", did, "superadmin", "system", SYSTEM_ID),
      );
    },
  });
  rebacRef = runtime.rebac;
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
