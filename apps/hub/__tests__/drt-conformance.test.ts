import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { ORB_CATALOG } from "@harrhy/spec/catalog";
import {
  assertOrbOperationSqlWrite,
  createNodeSqlStorage,
  OrbAuthError,
  OrbRuntime,
  type OrbOperationSpec,
  type SqlWriteInfo,
} from "@harrhy/orbit";
import {
  MACHINE_DRT_SUITES,
  PARENT_MINT_DRT_VECTORS,
  REBAC_DRT_SCENARIOS,
} from "@harrhy/spec/drt";
import {
  SiteOrb,
  TEACMS_OPERATIONS,
  transitionTeaCMSPage,
  type SiteOrbPrincipal,
} from "@harrhy/teacms/site-orb";
import { transitionErrorIssue } from "../../infra/src/error-issue.machine.gen.ts";
import { transitionTelemetryGear } from "../../infra/src/gear.machine.gen.ts";
import { transitionCamera } from "../src/orbs/camera.machine.gen.ts";
import { transitionHarbourJob } from "../src/orbs/harbour-job.machine.gen.ts";
import {
  HARBOUR_OPERATIONS,
  type HarbourOperationName,
} from "../src/orbs/harbour-ops.gen.ts";
import {
  createHarbourStore,
  type HarbourJobRow,
} from "../src/orbs/harbour/store/index.ts";
import { transitionPlowCampaign } from "../src/orbs/plow-campaign.machine.gen.ts";
import {
  PLOW_OPERATIONS,
  type PlowOperationName,
} from "../src/orbs/plow-ops.gen.ts";
import { transitionPlowSourceHealth } from "../src/orbs/plow-source-health.machine.gen.ts";
import { transitionPlowSubscriber } from "../src/orbs/plow-subscriber.machine.gen.ts";
import { transitionSluggersMatch } from "../src/orbs/sluggers-match.machine.gen.ts";
import { transitionSluggersSeason } from "../src/orbs/sluggers-season.machine.gen.ts";
import { transitionSluggersTrade } from "../src/orbs/sluggers-trade.machine.gen.ts";
import { createPlowStore, type PlowOrbEnv } from "../src/orbs/plow/store.ts";
import { createOutboxMailer } from "../src/plow/nightmail.ts";

const JACK = "did:plc:jack";
const ALICE = "did:plc:alice";
const BOB = "did:plc:bob";

const HARBOUR_DRT_TUPLES = REBAC_DRT_SCENARIOS.find(
  (s) => s.name === "harbour_multi_partner_delegation",
)!.tuples;

const MACHINE_TRANSITION_FNS: Record<
  (typeof MACHINE_DRT_SUITES)[number]["machine"],
  (state: never, event: never) => string | null
> = {
  HarbourJob: transitionHarbourJob,
  TeaCMSPage: transitionTeaCMSPage,
  TelemetryGear: transitionTelemetryGear,
  PlowSourceHealth: transitionPlowSourceHealth,
  PlowSubscriber: transitionPlowSubscriber,
  PlowCampaign: transitionPlowCampaign,
  Camera: transitionCamera,
  ErrorIssue: transitionErrorIssue,
  SluggersSeason: transitionSluggersSeason,
  SluggersMatch: transitionSluggersMatch,
  SluggersTrade: transitionSluggersTrade,
};

test("DRT conformance: all 11 generated transition* state machines match 100% of Lean 4 MACHINE_DRT_SUITES", () => {
  assert.equal(MACHINE_DRT_SUITES.length, 11);
  assert.equal(
    new Set(MACHINE_DRT_SUITES.map((s) => s.machine)).size,
    Object.keys(MACHINE_TRANSITION_FNS).length,
  );

  let totalVectors = 0;
  for (const suite of MACHINE_DRT_SUITES) {
    const transition = MACHINE_TRANSITION_FNS[suite.machine];
    assert.equal(
      typeof transition,
      "function",
      `Missing generated transition function for ${suite.machine}`,
    );
    assert.ok(
      suite.vectors.length > 0,
      `Empty DRT vector suite for ${suite.machine}`,
    );
    for (const v of suite.vectors) {
      const actual = transition(v.state as never, v.event as never);
      assert.equal(
        actual,
        v.expected,
        `DRT mismatch on ${suite.machine}(${v.state}, ${v.event}): expected ${String(v.expected)}, got ${String(actual)}`,
      );
      totalVectors += 1;
    }
  }
  assert.ok(totalVectors >= 100);
});

test("DRT conformance: HarbourOrb setEntityRelation matches 100% of Lean 4 PARENT_MINT_DRT_VECTORS & no_unilateral_parent_escalation", async () => {
  assert.ok(PARENT_MINT_DRT_VECTORS.length >= 5);

  const baseEntityIds = ["technl", "acme", "genesis", "beta"] as const;

  for (const vec of PARENT_MINT_DRT_VECTORS) {
    const recordedWrites: SqlWriteInfo[] = [];
    let activeOp: OrbOperationSpec | null = null;
    const sql = createNodeSqlStorage(new DatabaseSync(":memory:"), {
      onSqlWrite(info) {
        if (activeOp) {
          assertOrbOperationSqlWrite(activeOp, info);
          recordedWrites.push(info);
        }
      },
    });
    const store = await createHarbourStore(sql, {
      bootstrapSuperadminDids: [JACK],
      aroundCall: async (info, next) => {
        const prev = activeOp;
        activeOp =
          HARBOUR_OPERATIONS[info.method as HarbourOperationName] ?? null;
        try {
          return await next();
        } finally {
          activeOp = prev;
        }
      },
    });

    for (const entityId of baseEntityIds) {
      const kind =
        entityId === vec.entityId
          ? vec.entityKind
          : entityId === vec.relatedEntityId
            ? vec.relatedEntityKind
            : "company";
      await store.mutate("upsertEntity", JACK, {
        entity_id: entityId,
        entity_slug: entityId,
        entity_name: entityId.toUpperCase(),
        entity_kind: kind,
      });
    }
    for (const tuple of HARBOUR_DRT_TUPLES) {
      store.rebac.grant(tuple);
    }

    const before = store.rebac.check(
      "did",
      vec.actorDid,
      vec.probeRel,
      "entity",
      vec.probeEntityId,
    );
    assert.equal(
      before,
      vec.probeBefore,
      `probeBefore mismatch on HarbourOrb [${vec.label}]`,
    );

    recordedWrites.length = 0;
    try {
      await store.mutate("setEntityRelation", vec.actorDid, {
        entity_id: vec.entityId,
        related_entity_id: vec.relatedEntityId,
        relation_kind: "parent",
      });
    } catch (err) {
      if (!(err instanceof OrbAuthError)) {
        throw err;
      }
    }

    const parentTupleMinted = recordedWrites.some(
      (w) => w.verb === "INSERT" && w.table === "orbit_tuples",
    );
    assert.equal(
      parentTupleMinted,
      vec.expectedAllowed,
      `HarbourOrb setEntityRelation parent-mint mismatch [${vec.label}]`,
    );

    const after = store.rebac.check(
      "did",
      vec.actorDid,
      vec.probeRel,
      "entity",
      vec.probeEntityId,
    );
    assert.equal(
      after,
      vec.probeAfter,
      `probeAfter mismatch on HarbourOrb [${vec.label}]`,
    );
  }

  // Exhaustive runtime verification of `no_unilateral_parent_escalation` on real HarbourOrb SQLite:
  // `did:plc:alice` (TechNL umbrella admin, also managing Acme) cannot flip ANY relation on
  // foreign entities `beta` or `genesis` from false to true across any (child, parent, relation_kind) call.
  const store = await createHarbourStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { bootstrapSuperadminDids: [JACK] },
  );
  const seededEntities = [
    { id: "technl", kind: "umbrella" },
    { id: "acme", kind: "company" },
    { id: "genesis", kind: "umbrella" },
    { id: "beta", kind: "company" },
  ] as const;
  for (const e of seededEntities) {
    await store.mutate("upsertEntity", JACK, {
      entity_id: e.id,
      entity_slug: e.id,
      entity_name: e.id.toUpperCase(),
      entity_kind: e.kind,
    });
  }
  for (const tuple of HARBOUR_DRT_TUPLES) {
    store.rebac.grant(tuple);
  }

  const entityRelations = [
    "admin",
    "can_grant_moderator",
    "moderator",
    "manage_entities",
    "manage_events",
    "manage_news",
    "manage_imports",
  ] as const;
  const parentKinds = ["parent", "member", "alumni"] as const;

  const beforeForeign = new Map<string, boolean>();
  for (const foreignId of ["beta", "genesis"] as const) {
    for (const rel of entityRelations) {
      beforeForeign.set(
        `${foreignId}#${rel}`,
        store.rebac.check("did", ALICE, rel, "entity", foreignId),
      );
    }
  }

  for (const child of seededEntities) {
    for (const parent of seededEntities) {
      for (const relKind of parentKinds) {
        try {
          await store.mutate("setEntityRelation", ALICE, {
            entity_id: child.id,
            related_entity_id: parent.id,
            relation_kind: relKind,
          });
        } catch (err) {
          if (!(err instanceof OrbAuthError)) {
            throw err;
          }
        }
      }
    }
  }

  for (const foreignId of ["beta", "genesis"] as const) {
    for (const rel of entityRelations) {
      const wasBefore = beforeForeign.get(`${foreignId}#${rel}`)!;
      const isAfter = store.rebac.check("did", ALICE, rel, "entity", foreignId);
      if (!wasBefore) {
        assert.equal(
          isAfter,
          false,
          `HarbourOrb unilateral parent escalation: ${ALICE} flipped entity:${foreignId}#${rel} from false to true`,
        );
      }
    }
  }
});

function extractEmailToken(body: string, path: string): string {
  const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(body);
  assert.ok(match, `Expected ${path}?token=... in outbox message`);
  return match[1]!;
}

test("SQL write-table conformance: all .custom operations in HarbourOrb, PlowOrb, and SiteOrb strictly obey op.writes and append-only audit logs", async () => {
  // 1. HarbourOrb: all 9 .custom operations + MCP audit_reason upserts
  {
    let activeOp: OrbOperationSpec | null = null;
    const executedCustomOps = new Set<string>();
    const allWrites: SqlWriteInfo[] = [];

    const sql = createNodeSqlStorage(new DatabaseSync(":memory:"), {
      onSqlWrite(info) {
        allWrites.push(info);
        assert.ok(
          !(
            (info.table === "audit_log" || info.table === "orbit_audit_log") &&
            info.verb !== "INSERT"
          ),
          `Audit log must never be ${info.verb}d (${info.table})`,
        );
        if (activeOp) {
          assertOrbOperationSqlWrite(activeOp, info);
        }
      },
    });

    const store = await createHarbourStore(sql, {
      bootstrapSuperadminDids: [JACK],
      aroundCall: async (info, next) => {
        const prev = activeOp;
        const spec =
          HARBOUR_OPERATIONS[info.method as HarbourOperationName] ?? null;
        activeOp = spec;
        if (spec?.kind === "custom") {
          executedCustomOps.add(spec.name);
        }
        try {
          return await next();
        } finally {
          activeOp = prev;
        }
      },
    });

    await store.mutate("upsertEntity", JACK, {
      entity_id: "technl",
      entity_slug: "technl",
      entity_name: "TechNL",
      entity_kind: "umbrella",
      audit_reason: "mcp:seed-umbrella",
    });
    await store.mutate("upsertEntity", JACK, {
      entity_id: "colab",
      entity_slug: "colab",
      entity_name: "CoLab Software",
      entity_kind: "company",
      audit_reason: "mcp:seed-company",
    });
    await store.mutate("upsertImportSource", JACK, {
      source_id: "src-colab",
      adapter: "ashby",
      entity_id: "colab",
      config_json: JSON.stringify({ board: "colab" }),
      enabled: 1,
    });

    await store.mutate("setEntityRelation", JACK, {
      entity_id: "colab",
      related_entity_id: "technl",
      relation_kind: "member",
      audit_reason: "mcp:link",
    });
    await store.mutate("grantRole", JACK, {
      entity_id: "technl",
      relation: "admin",
      subject_did: ALICE,
    });
    await store.mutate("grantRole", ALICE, {
      entity_id: "technl",
      relation: "moderator",
      subject_did: BOB,
    });
    await store.mutate("grantCapability", JACK, {
      capability: "manage_events",
      subject_type: "entity",
      subject_id: "technl",
      subject_relation: "admin",
    });
    await store.mutate("recordImportRun", JACK, {
      source_id: "src-colab",
      status: "ok",
      jobs: [
        {
          external_id: "ext-write-1",
          entity_id: "colab",
          job_title: "Systems Engineer",
        },
      ],
    });
    const importedJob = store.queryJobs({
      entitySlug: "colab",
      status: "pending",
    })[0] as HarbourJobRow;
    assert.ok(importedJob);

    await store.mutate("setEntityTags", BOB, {
      entityKind: "job",
      entityId: importedJob.job_id,
      scopeEntityId: "colab",
      tagSlugs: ["rust", "distributed-systems"],
    });
    await store.mutate("moderateJob", BOB, {
      job_id: importedJob.job_id,
      event: "block",
      reason: "spam check",
    });
    await store.mutate("revokeRole", ALICE, {
      entity_id: "technl",
      relation: "moderator",
      subject_did: BOB,
    });
    await store.mutate("revokeCapability", JACK, {
      capability: "manage_events",
      subject_type: "entity",
      subject_id: "technl",
      subject_relation: "admin",
    });
    await store.mutate("removeEntityRelation", JACK, {
      entity_id: "colab",
      related_entity_id: "technl",
      relation_kind: "member",
    });

    const expectedHarbourCustom = Object.values(HARBOUR_OPERATIONS)
      .filter((op) => op.kind === "custom")
      .map((op) => op.name)
      .toSorted();
    assert.deepEqual([...executedCustomOps].toSorted(), expectedHarbourCustom);

    const mcpAudits = store
      .queryAuditLog({ actorDid: JACK })
      .filter((a) => a.reason === "mcp:seed-company");
    assert.equal(mcpAudits.length, 1);
    assert.ok(allWrites.some((w) => w.table === "audit_log"));
  }

  // 2. PlowOrb: all 8 .custom operations (including unaudited ingestLiveSnapshot)
  {
    let activeOp: OrbOperationSpec | null = null;
    const executedCustomOps = new Set<string>();
    const sql = createNodeSqlStorage(new DatabaseSync(":memory:"), {
      onSqlWrite(info) {
        if (activeOp) {
          assertOrbOperationSqlWrite(activeOp, info);
        }
      },
    });

    let now = Date.UTC(2026, 11, 26, 12, 0, 0);
    const mailer = createOutboxMailer(() => now);
    const store = await createPlowStore(sql, {
      bootstrapSuperadminDids: [JACK],
      aroundCall: async (info, next) => {
        const prev = activeOp;
        const spec = PLOW_OPERATIONS[info.method as PlowOperationName] ?? null;
        activeOp = spec;
        if (spec?.kind === "custom") {
          executedCustomOps.add(spec.name);
        }
        try {
          return await next();
        } finally {
          activeOp = prev;
        }
      },
    });
    const env: PlowOrbEnv = {
      mailer,
      origin: "https://plow.harrhy.xyz",
      now: () => now,
      requestContext: { ip: "203.0.113.10", userAgent: "drt-conformance" },
    };

    await store.ingestLive(
      "st_johns",
      [
        {
          vehicleId: "v-1",
          description: "Truck 1",
          vehicleType: "SA PLOW",
          lng: -52.71,
          lat: 47.56,
          bearing: 180,
          speed: 30,
          observedAt: now,
        },
      ],
      now,
    );
    await store.subscribe({ email: "reader@example.com", name: "Reader" }, env);
    const confirmEmail = mailer.messages.at(-1)!;
    const confirmToken = extractEmailToken(confirmEmail.body, "/confirm");
    const unsubscribeToken = extractEmailToken(
      confirmEmail.body,
      "/unsubscribe",
    );
    await store.confirm(confirmToken, env);
    await store.unsubscribe(unsubscribeToken, env);
    await store.mutate(
      JACK,
      "importSubscribers",
      {
        source: "Legacy Where the Plow double opt-in export",
        subscribers: [{ email: "legacy@example.com", name: "Legacy" }],
      },
      env,
    );
    const draft = (await store.mutate(
      JACK,
      "draftCampaign",
      {
        campaign_subject: "Storm Update",
        campaign_body: "Plows are rolling across St. John's.",
      },
      env,
    )) as { campaign_id: string };
    await store.mutate(
      JACK,
      "sendCampaign",
      {
        campaignId: draft.campaign_id,
        consentSource: "Confirmed double opt-in subscribers",
      },
      env,
    );
    await store.mutate(
      JACK,
      "grantPlowRole",
      { did: ALICE, relation: "manage_subscribers" },
      env,
    );
    await store.mutate(
      JACK,
      "revokePlowRole",
      { did: ALICE, relation: "manage_subscribers" },
      env,
    );

    const expectedPlowCustom = Object.values(PLOW_OPERATIONS)
      .filter((op) => op.kind === "custom")
      .map((op) => op.name)
      .toSorted();
    assert.deepEqual([...executedCustomOps].toSorted(), expectedPlowCustom);
  }

  // 3. SiteOrb (TeaCMS): all 11 .custom operations
  {
    let activeOp: OrbOperationSpec | null = null;
    const executedCustomOps = new Set<string>();
    const sql = createNodeSqlStorage(new DatabaseSync(":memory:"), {
      onSqlWrite(info) {
        if (activeOp) {
          assertOrbOperationSqlWrite(activeOp, info);
        }
      },
    });

    const runtime = new OrbRuntime(sql, SiteOrb, {
      aroundCall: async (info, next) => {
        const prev = activeOp;
        const spec =
          TEACMS_OPERATIONS[info.method as keyof typeof TEACMS_OPERATIONS] ??
          null;
        activeOp = spec;
        if (spec?.kind === "custom") {
          executedCustomOps.add(spec.name);
        }
        try {
          return await next();
        } finally {
          activeOp = prev;
        }
      },
    });
    await runtime.ensureMigrated();
    runtime.rebac!.grant({
      objectType: "site",
      objectId: "default",
      relation: "system",
      subjectType: "system",
      subjectId: "teacms",
    });
    runtime.rebac!.grant({
      objectType: "system",
      objectId: "teacms",
      relation: "superadmin",
      subjectType: "did",
      subjectId: JACK,
    });

    const operator: SiteOrbPrincipal = {
      did: JACK,
      handle: "jack.harrhy.xyz",
      role: "owner",
      isOperator: true,
    };
    const siteEnv = { siteId: "jack" };

    await runtime.callMethod(
      operator,
      "savePage",
      {
        path: "notes/hello",
        title: "Hello",
        content: "![Diagram](/media/diagram.png)",
        visibility: "public",
      },
      siteEnv,
    );
    await runtime.callMethod(
      operator,
      "movePage",
      { fromRkey: "notes-hello", toPath: "notes/welcome" },
      siteEnv,
    );
    await runtime.callMethod(
      operator,
      "setSetting",
      {
        key: "chrome_json",
        value: JSON.stringify({ logo: "/media/diagram.png" }),
      },
      siteEnv,
    );
    await runtime.callMethod(
      operator,
      "registerAsset",
      {
        name: "diagram.png",
        mimeType: "image/png",
        sizeBytes: 1024,
        r2Key: "sites/jack/diagram.png",
        uploadedAt: "2026-12-26T00:00:00.000Z",
      },
      siteEnv,
    );
    await runtime.callMethod(
      operator,
      "renameAsset",
      {
        fromName: "diagram.png",
        toName: "architecture.png",
        toR2Key: "sites/jack/architecture.png",
        oldUrl: "/media/diagram.png",
        newUrl: "/media/architecture.png",
      },
      siteEnv,
    );
    await runtime.callMethod(
      operator,
      "registerAsset",
      {
        name: "temp.png",
        mimeType: "image/png",
        sizeBytes: 512,
        r2Key: "sites/jack/temp.png",
        uploadedAt: "2026-12-26T00:00:00.000Z",
      },
      siteEnv,
    );
    await runtime.callMethod(
      operator,
      "deleteAsset",
      { name: "temp.png" },
      siteEnv,
    );
    await runtime.callMethod(operator, "clearAssets", {}, siteEnv);
    await runtime.callMethod(
      operator,
      "upsertMember",
      { did: ALICE, handle: "alice.harrhy.xyz", role: "editor" },
      siteEnv,
    );
    await runtime.callMethod(operator, "removeMember", { did: ALICE }, siteEnv);
    await runtime.callMethod(
      operator,
      "deletePage",
      { rkey: "notes-welcome" },
      siteEnv,
    );
    await runtime.callMethod(operator, "clearPages", {}, siteEnv);

    const expectedTeaCmsCustom = Object.values(TEACMS_OPERATIONS)
      .filter((op) => op.kind === "custom")
      .map((op) => op.name)
      .toSorted();
    assert.deepEqual([...executedCustomOps].toSorted(), expectedTeaCmsCustom);
  }

  // 4. Emitted AOT validateInput & ownerTuple metadata on HARBOUR_OPERATIONS / PLOW_OPERATIONS
  assert.deepEqual(HARBOUR_OPERATIONS.upsertJob.ownerTuple, {
    objectType: "job",
    relation: "entity",
    subjectType: "entity",
    subjectCol: "entity_id",
  });
  assert.deepEqual(HARBOUR_OPERATIONS.deleteJob.ownerTuple, {
    objectType: "job",
    relation: "entity",
    subjectType: "entity",
    subjectCol: "entity_id",
  });
  assert.equal(typeof HARBOUR_OPERATIONS.grantRole.validateInput, "function");
  assert.equal(typeof HARBOUR_OPERATIONS.revokeRole.validateInput, "function");
  assert.equal(typeof HARBOUR_OPERATIONS.upsertJob.validateInput, "function");
  assert.equal(typeof PLOW_OPERATIONS.grantPlowRole.validateInput, "function");
  assert.equal(typeof PLOW_OPERATIONS.revokePlowRole.validateInput, "function");
  assert.deepEqual(
    HARBOUR_OPERATIONS.grantRole.validateInput({
      entity_id: "  technl  ",
      relation: "moderator",
      subject_did: "  did:plc:alice  ",
    }),
    {
      entity_id: "technl",
      relation: "moderator",
      subject_did: "did:plc:alice",
    },
  );
});

function parseWranglerBindings(
  wranglerPath: string,
): Array<{ name: string; class_name: string }> {
  const raw = readFileSync(wranglerPath, "utf8");
  // Strip // line comments (not inside strings) and trailing commas for JSONC parsing
  const stripped = raw
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/,(\s*[}\]])/g, "$1");
  const parsed = JSON.parse(stripped) as {
    durable_objects?: {
      bindings?: Array<{ name: string; class_name: string }>;
    };
  };
  return parsed.durable_objects?.bindings ?? [];
}

test("Lean Orb conformance: every Orb in wrangler.jsonc, worker.ts, and apps/hub/src/orbs/ is declared in Lean ORB_CATALOG (and vice versa)", () => {
  const repoRoot = resolve(import.meta.dirname, "../../..");

  // 1. Bidirectional check: wrangler.jsonc durable_objects.bindings <-> ORB_CATALOG
  for (const worker of ["hub", "infra"] as const) {
    const wranglerPath = resolve(repoRoot, `apps/${worker}/wrangler.jsonc`);
    const actualBindings = parseWranglerBindings(wranglerPath)
      .map((b) => `${b.name}:${b.class_name}`)
      .toSorted();

    const expectedBindings = [
      ...new Set(
        ORB_CATALOG.filter((o) => o.worker === worker).map(
          (o) => `${o.binding}:${o.className}`,
        ),
      ),
    ].toSorted();

    assert.deepEqual(
      actualBindings,
      expectedBindings,
      `apps/${worker}/wrangler.jsonc durable_objects.bindings drifted from Lean ORB_CATALOG (add new Orbs to formal/HarrhyFormal/Data/Orbs.lean and run \`mise run formal\`)`,
    );
  }

  // 2. Every subdirectory under apps/hub/src/orbs/ with an orb.ts exporting a *OrbObject class must be declared in Lean ORB_CATALOG
  const orbsDir = resolve(repoRoot, "apps/hub/src/orbs");
  const hubClassesInLean = new Set(
    ORB_CATALOG.filter((o) => o.worker === "hub").map((o) => o.className),
  );
  for (const entry of readdirSync(orbsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const orbFile = resolve(orbsDir, entry.name, "orb.ts");
    if (!existsSync(orbFile)) continue;
    const orbSrc = readFileSync(orbFile, "utf8");
    const classMatches = [
      ...orbSrc.matchAll(/export\s+class\s+([A-Za-z0-9_]+OrbObject)\b/g),
    ].map((m) => m[1]!);
    assert.ok(
      classMatches.length > 0,
      `Expected apps/hub/src/orbs/${entry.name}/orb.ts to export a *OrbObject class`,
    );
    for (const cls of classMatches) {
      assert.ok(
        hubClassesInLean.has(cls),
        `Unregistered Orb in code: ${cls} in apps/hub/src/orbs/${entry.name}/orb.ts is not declared in formal/HarrhyFormal/Data/Orbs.lean`,
      );
    }
  }

  // 3. worker.ts must not manually export extra *OrbObject classes outside Lean-generated orb-exports.gen.ts
  const workerSource = readFileSync(
    resolve(repoRoot, "apps/hub/src/worker.ts"),
    "utf8",
  );
  const manualOrbExports = [
    ...workerSource.matchAll(/export\s*\{[^}]*\b([A-Za-z0-9_]+OrbObject)\b/g),
  ].map((m) => m[1]);
  assert.deepEqual(
    manualOrbExports,
    [],
    `apps/hub/src/worker.ts manually exports Orb classes (${manualOrbExports.join(", ")}) instead of getting them from Lean-generated orb-exports.gen.ts`,
  );
});
