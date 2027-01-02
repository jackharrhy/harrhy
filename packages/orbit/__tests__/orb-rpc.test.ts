import { z } from "zod";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  defineOrb,
  extractInputJsonSchema,
  OrbAuthError,
  orbMethod,
  orbQuery,
  OrbRuntime,
  OrbUnknownOperationError,
  OrbValidationError,
  runOrbRpcEnvelope,
  type OrbInvokePrincipal,
  type OrbOperationSpec,
} from "../src/index.ts";
import type { RebacModel } from "../src/rebac.ts";

const RPC_TEST_REBAC_MODEL: RebacModel = {
  system: {
    superadmin: { kind: "direct" },
    manage_jobs: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
  },
  entity: {
    admin: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "superadmin",
        },
      ],
    },
    moderator: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "admin" }],
    },
  },
  job: {
    moderate: {
      kind: "union",
      rules: [
        {
          kind: "tupleToUserset",
          tuplesetRelation: "entity",
          computedRelation: "moderator",
        },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "manage_jobs",
        },
      ],
    },
  },
};

const organizations = sqliteTable("organizations", {
  org_id: text("org_id").primaryKey(),
  org_name: text("org_name").notNull(),
});

const jobs = sqliteTable("jobs", {
  job_id: text("job_id").primaryKey(),
  org_id: text("org_id").notNull(),
  job_title: text("job_title").notNull(),
  job_status: text("job_status").notNull(),
});

const rpcTestSchema = { organizations, jobs };

const RPC_OPERATIONS: Record<string, OrbOperationSpec> = {
  upsertOrganization: {
    name: "upsertOrganization",
    group: "Organizations",
    description: "Create or update a partner organization",
    kind: "upsert",
    table: "organizations",
    pk: "org_id",
    scopeCol: "org_id",
    guard: { objectType: "entity", relation: "admin" },
    writes: ["organizations"],
    invalidates: ["organizations"],
    audits: true,
  },
  moderateJob: {
    name: "moderateJob",
    group: "Jobs",
    description: "Transition a job posting through moderation states",
    kind: "custom",
    scopeCol: "job_id",
    guard: { objectType: "job", relation: "moderate" },
    writes: ["jobs"],
    invalidates: ["jobs"],
    audits: true,
  },
  upsertJob: {
    name: "upsertJob",
    group: "Jobs",
    description: "Create or update a job posting",
    kind: "upsert",
    table: "jobs",
    pk: "job_id",
    lockedCols: ["job_status"],
    scopeCol: "org_id",
    guard: { objectType: "entity", relation: "moderator" },
    writes: ["jobs", "orbit_tuples"],
    invalidates: ["jobs"],
    audits: true,
  },
};

function createRpcTestOrb() {
  return defineOrb({
    id: "orbit.test.rpc-directory",
    schema: rpcTestSchema,
    rebac: RPC_TEST_REBAC_MODEL,
    systemId: "directory",
    operations: RPC_OPERATIONS,
    hooks: {
      upsertJob: {
        after(ctx, input) {
          const actorDid =
            ctx.principal &&
            typeof ctx.principal === "object" &&
            "did" in ctx.principal
              ? (ctx.principal as OrbInvokePrincipal).did
              : "system";
          ctx.rebac?.grant(
            {
              objectType: "job",
              objectId: String(input.job_id),
              relation: "entity",
              subjectType: "entity",
              subjectId: String(input.org_id),
            },
            actorDid,
          );
        },
      },
    },
    views: {
      organizations: (db) => db.select().from(organizations).all(),
      jobs: (db) => db.select().from(jobs).all(),
    },
    queries: {
      findJob: orbQuery(
        z.object({
          job_id: z.string().min(1).describe("Job identifier"),
        }),
        (ctx, input) =>
          ctx.db
            .select()
            .from(jobs)
            .where(eq(jobs.job_id, input.job_id))
            .get() ?? null,
        { public: true, description: "Look up a job by ID" },
      ),
      whoami: orbQuery(
        z.object({}),
        (ctx) => {
          const principal = ctx.principal as OrbInvokePrincipal | null;
          return { did: principal?.did ?? null };
        },
        { public: true },
      ),
    },
    methods: {
      pingNote: orbMethod(
        z.object({
          org_id: z.string().min(1),
          org_name: z.string().min(1),
        }),
        (ctx, input) => {
          const principal = ctx.principal as OrbInvokePrincipal;
          return {
            actor: principal.did,
            channel: principal.channel ?? "rpc",
            org_id: input.org_id,
            org_name: input.org_name,
          };
        },
        { description: "Echo an authenticated note without mutating ReBAC" },
      ),
      moderateJob: orbMethod(
        z.object({
          job_id: z.string().min(1),
          next_status: z.enum(["pending", "published", "hidden", "blocked"]),
        }),
        (ctx, input) => {
          const existing = ctx.db
            .select()
            .from(jobs)
            .where(eq(jobs.job_id, input.job_id))
            .get();
          if (!existing) {
            throw new Error(`Unknown job: ${input.job_id}`);
          }
          ctx.db
            .update(jobs)
            .set({ job_status: input.next_status })
            .where(eq(jobs.job_id, input.job_id))
            .run();
          return { job_id: input.job_id, job_status: input.next_status };
        },
      ),
    },
  });
}

async function createSeededRpcRuntime() {
  const sqlite = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(sqlite, createRpcTestOrb(), {
    pollIntervalMs: 0,
  });
  await runtime.ensureMigrated();
  const rebac = runtime.rebac!;

  rebac.grant({
    objectType: "system",
    objectId: "directory",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:jack",
  });
  for (const orgId of ["org-a", "genesis"]) {
    rebac.grant({
      objectType: "entity",
      objectId: orgId,
      relation: "system",
      subjectType: "system",
      subjectId: "directory",
    });
  }
  rebac.grant({
    objectType: "entity",
    objectId: "org-a",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:alice",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "org-a",
    relation: "moderator",
    subjectType: "did",
    subjectId: "did:plc:bob",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "genesis",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:carol",
  });

  return { runtime, rebac };
}

test("describe() projects canonical manifest & JSON Schemas for queries, methods, and Lean operations", async () => {
  const { runtime } = await createSeededRpcRuntime();
  const manifest = runtime.describe();

  assert.equal(manifest.id, "orbit.test.rpc-directory");

  const byName = new Map(manifest.operations.map((op) => [op.name, op]));
  assert.deepEqual(
    manifest.operations.map((op) => op.name),
    [
      "findJob",
      "whoami",
      "pingNote",
      "moderateJob",
      "upsertOrganization",
      "upsertJob",
    ],
  );

  // Query descriptor with Zod JSON Schema & explicit description
  const findJob = byName.get("findJob")!;
  assert.equal(findJob.kind, "query");
  assert.equal(findJob.readOnly, true);
  assert.equal(findJob.description, "Look up a job by ID");
  assert.equal(findJob.group, undefined);
  assert.equal("$schema" in findJob.inputSchema, false);
  assert.equal(findJob.inputSchema.type, "object");
  assert.deepEqual(findJob.inputSchema.required, ["job_id"]);
  assert.equal(
    (findJob.inputSchema.properties as Record<string, { description?: string }>)
      ?.job_id?.description,
    "Job identifier",
  );

  // Query descriptor with fallback description
  const whoami = byName.get("whoami")!;
  assert.equal(whoami.kind, "query");
  assert.equal(whoami.readOnly, true);
  assert.equal(whoami.description, "Query whoami on orbit.test.rpc-directory");

  // Regular method descriptor
  const pingNote = byName.get("pingNote")!;
  assert.equal(pingNote.kind, "method");
  assert.equal(pingNote.readOnly, false);
  assert.equal(
    pingNote.description,
    "Echo an authenticated note without mutating ReBAC",
  );
  assert.equal(pingNote.group, undefined);
  assert.equal("$schema" in pingNote.inputSchema, false);
  assert.deepEqual(pingNote.inputSchema.required, ["org_id", "org_name"]);

  // Custom Lean-compiled operation with Zod schema + group & description from spec
  const moderateJob = byName.get("moderateJob")!;
  assert.equal(moderateJob.kind, "operation");
  assert.equal(moderateJob.readOnly, false);
  assert.equal(
    moderateJob.description,
    "Transition a job posting through moderation states",
  );
  assert.equal(moderateJob.group, "Jobs");
  assert.equal("$schema" in moderateJob.inputSchema, false);
  assert.deepEqual(moderateJob.inputSchema.required, ["job_id", "next_status"]);

  // Synthesized Lean upsert operation without explicit Zod schema falls back cleanly
  const upsertOrg = byName.get("upsertOrganization")!;
  assert.equal(upsertOrg.kind, "operation");
  assert.equal(upsertOrg.readOnly, false);
  assert.equal(
    upsertOrg.description,
    "Create or update a partner organization",
  );
  assert.equal(upsertOrg.group, "Organizations");
  assert.deepEqual(upsertOrg.inputSchema, { type: "object", properties: {} });

  // Direct extractInputJsonSchema fallback checks
  assert.deepEqual(extractInputJsonSchema(undefined), {
    type: "object",
    properties: {},
  });
  assert.deepEqual(extractInputJsonSchema(null), {
    type: "object",
    properties: {},
  });
  assert.deepEqual(extractInputJsonSchema({ notAStandardSchema: true }), {
    type: "object",
    properties: {},
  });
});

test("invoke() strictly rejects unknown operations and prototype property names with OrbUnknownOperationError", async () => {
  const { runtime } = await createSeededRpcRuntime();
  const alice: OrbInvokePrincipal = {
    did: "did:plc:alice",
    handle: "alice.test",
    channel: "rpc",
  };

  const forbiddenNames = [
    "doesNotExist",
    "",
    "constructor",
    "__proto__",
    "prototype",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__defineGetter__",
  ];

  for (const badOp of forbiddenNames) {
    await assert.rejects(
      () => runtime.invoke(badOp, {}, alice),
      (err: unknown) => {
        assert.ok(
          err instanceof OrbUnknownOperationError,
          `Expected OrbUnknownOperationError for '${badOp}'`,
        );
        assert.equal(err.op, badOp);
        return true;
      },
    );
  }

  const envelope = await runOrbRpcEnvelope(() =>
    runtime.invoke("constructor", {}, alice),
  );
  assert.equal(envelope.ok, false);
  if (!envelope.ok) {
    assert.equal(envelope.status, 404);
    assert.equal(envelope.code, "unknown_operation");
  }
});

test("invoke() default-denies missing, null, or blank-DID principals on all mutations while allowing public queries", async () => {
  const { runtime } = await createSeededRpcRuntime();

  // Public query succeeds with null principal
  const anonWhoami = await runtime.invoke("whoami", {}, null);
  assert.deepEqual(anonWhoami, { did: null });

  const unauthenticatedPrincipals: Array<OrbInvokePrincipal | null> = [
    null,
    { did: "" },
    { did: "   " },
    {} as unknown as OrbInvokePrincipal,
    { did: 123 as unknown as string },
  ];

  for (const badPrincipal of unauthenticatedPrincipals) {
    await assert.rejects(
      () =>
        runtime.invoke(
          "pingNote",
          { org_id: "org-a", org_name: "Org A" },
          badPrincipal,
        ),
      (err: unknown) => {
        assert.ok(err instanceof OrbAuthError);
        assert.match(err.message, /authentication required/i);
        return true;
      },
    );

    await assert.rejects(
      () =>
        runtime.invoke(
          "upsertOrganization",
          { org_id: "org-a", org_name: "Org A" },
          badPrincipal,
        ),
      OrbAuthError,
    );
  }
});

test("invoke() enforces Zanzibar ReBAC authorization and rejects unauthorized principals with OrbAuthError", async () => {
  const { runtime } = await createSeededRpcRuntime();

  const mallory: OrbInvokePrincipal = {
    did: "did:plc:mallory",
    channel: "rpc",
  };
  const carol: OrbInvokePrincipal = {
    did: "did:plc:carol",
    channel: "ui",
  };
  const bob: OrbInvokePrincipal = {
    did: "did:plc:bob",
    channel: "cli",
  };

  // Outsider Mallory cannot upsert an organization or job
  await assert.rejects(
    () =>
      runtime.invoke(
        "upsertOrganization",
        { org_id: "org-a", org_name: "Hijacked" },
        mallory,
      ),
    OrbAuthError,
  );

  // Cross-tenant isolation: Genesis admin Carol cannot mutate Org A
  await assert.rejects(
    () =>
      runtime.invoke(
        "upsertOrganization",
        { org_id: "org-a", org_name: "Cross-tenant" },
        carol,
      ),
    OrbAuthError,
  );

  // Moderator Bob lacks entity#admin required for upsertOrganization
  await assert.rejects(
    () =>
      runtime.invoke(
        "upsertOrganization",
        { org_id: "org-a", org_name: "Escalation" },
        bob,
      ),
    OrbAuthError,
  );
});

test("invoke() validates Zod inputs and executes authorized mutations & queries end-to-end", async () => {
  const { runtime } = await createSeededRpcRuntime();

  const alice: OrbInvokePrincipal = {
    did: "did:plc:alice",
    handle: "alice.org-a.ca",
    channel: "ui",
  };
  const bob: OrbInvokePrincipal = {
    did: "did:plc:bob",
    handle: "bob.org-a.ca",
    channel: "cli",
  };

  // Invalid input on query throws OrbValidationError
  await assert.rejects(
    () => runtime.invoke("findJob", { job_id: "" }, null),
    OrbValidationError,
  );

  // Invalid input on regular method throws OrbValidationError
  await assert.rejects(
    () => runtime.invoke("pingNote", { org_id: "org-a" }, alice),
    OrbValidationError,
  );

  // Valid regular method succeeds and forwards principal metadata
  const note = await runtime.invoke(
    "pingNote",
    { org_id: "org-a", org_name: "Org A" },
    alice,
  );
  assert.deepEqual(note, {
    actor: "did:plc:alice",
    channel: "ui",
    org_id: "org-a",
    org_name: "Org A",
  });

  // Authorized admin Alice upserts organization & job
  const org = await runtime.invoke(
    "upsertOrganization",
    { org_id: "org-a", org_name: "Org A" },
    alice,
  );
  assert.deepEqual(org, { org_id: "org-a", org_name: "Org A" });

  const job = await runtime.invoke(
    "upsertJob",
    {
      job_id: "job-42",
      org_id: "org-a",
      job_title: "Distributed Systems Engineer",
      job_status: "pending",
    },
    bob,
  );
  assert.deepEqual(job, {
    job_id: "job-42",
    org_id: "org-a",
    job_title: "Distributed Systems Engineer",
    job_status: "pending",
  });

  // Invalid enum input on custom Lean operation throws OrbValidationError
  await assert.rejects(
    () =>
      runtime.invoke(
        "moderateJob",
        { job_id: "job-42", next_status: "bogus" },
        bob,
      ),
    OrbValidationError,
  );

  // Authorized moderator Bob transitions job status via custom Lean operation
  const moderated = await runtime.invoke(
    "moderateJob",
    { job_id: "job-42", next_status: "published" },
    bob,
  );
  assert.deepEqual(moderated, {
    job_id: "job-42",
    job_status: "published",
  });

  // Query reflects persisted mutation
  const fetched = await runtime.invoke("findJob", { job_id: "job-42" }, null);
  assert.deepEqual(fetched, {
    job_id: "job-42",
    org_id: "org-a",
    job_title: "Distributed Systems Engineer",
    job_status: "published",
  });
});
