import {
  defineOrb,
  OrbRuntime,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { HARBOUR_REBAC_MODEL } from "@harrhy/orbit/rebac";
import {
  HARBOUR_OPERATIONS,
  type HarbourOperationName,
} from "../../harbour-ops.gen.ts";
import { resolveAuditScopeEntityId, writeHarbourAudit } from "./helpers.ts";
import {
  recordImportRunMethod,
  upsertImportSourceHook,
} from "./imports.ts";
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

  return {
    runtime,
    rebac,
    ...mutations,
    ...queries,
  };
}

export * from "./types.ts";
