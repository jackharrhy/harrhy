import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type SqlType = "text" | "integer" | "real";

interface IrColumnSpec {
  readonly name: string;
  readonly sqlType: SqlType;
  readonly notNull: boolean;
  readonly defaultVal: string | null;
  readonly tsType: string | null;
}

interface IrIndexSpec {
  readonly name: string;
  readonly columns: readonly string[];
}

interface IrTableSpec {
  readonly name: string;
  readonly tsIdent: string;
  readonly columns: readonly IrColumnSpec[];
  readonly pk: readonly string[];
  readonly uniqueCols: readonly string[];
  readonly indexes: readonly IrIndexSpec[];
}

interface IrTableRelSpec {
  readonly fromTable: string;
  readonly fromCol: string;
  readonly toTable: string;
  readonly toCol: string;
  readonly label: string;
  readonly cardinality: "oneToMany" | "oneToOne" | "manyToMany";
  readonly enforcedFk: boolean;
}

interface IrDomainSchema {
  readonly id: string;
  readonly sourceModule: string;
  readonly tables: readonly IrTableSpec[];
  readonly relations: readonly IrTableRelSpec[];
}

interface IrEntityAccessPolicy {
  readonly kind: string;
  readonly label: string;
  readonly editSelf: boolean;
  readonly directPublish: boolean;
  readonly manageJobs: boolean;
  readonly manageEvents: boolean;
  readonly manageNews: boolean;
  readonly manageAffiliations: boolean;
  readonly manageCompanies: boolean;
  readonly reviewMemberJobs: boolean;
  readonly manageTeam: boolean;
}

interface IrTransition {
  readonly fromState: string;
  readonly event: string;
  readonly toState: string;
}

interface IrMachineSpec {
  readonly name: string;
  readonly tsPrefix: string;
  readonly ownerOrb: string;
  readonly governsTable: string;
  readonly initialState: string;
  readonly states: readonly string[];
  readonly events: readonly string[];
  readonly transitions: readonly IrTransition[];
}

interface IrOwnerTupleSpec {
  readonly objectType: string;
  readonly relation: string;
  readonly subjectType: string;
  readonly subjectCol: string;
}

type IrArgRule =
  | { readonly kind: "nonEmptyString" }
  | { readonly kind: "trimmedDid" }
  | {
      readonly kind: "enumValues";
      readonly values: readonly string[];
      readonly optional?: boolean;
      readonly authError?: boolean;
    };

interface IrArgRuleEntry {
  readonly field: string;
  readonly rule: IrArgRule;
}

type IrReadPolicy =
  | { readonly kind: "public" }
  | { readonly kind: "authenticated" }
  | { readonly kind: "operator" }
  | {
      readonly kind: "capability";
      readonly objectType: string;
      readonly relation: string;
      readonly objectId?: string;
    };

interface IrViewPolicySpec {
  readonly name: string;
  readonly policy: IrReadPolicy;
}

interface IrReadPolicyCatalog {
  readonly id: string;
  readonly orbNodeId: string;
  readonly systemId: string;
  readonly viewPolicies: readonly IrViewPolicySpec[];
  readonly queryPolicies: readonly IrViewPolicySpec[];
}

interface IrMutationSpec {
  readonly name: string;
  readonly group: string;
  readonly description: string;
  readonly kind: "upsert" | "delete" | "custom";
  readonly table?: string;
  readonly pk?: string;
  readonly lockedCols?: readonly string[];
  readonly scopeCol?: string;
  readonly ownerTuple?: IrOwnerTupleSpec;
  readonly argRules?: readonly IrArgRuleEntry[];
  readonly guard: { readonly objectType: string; readonly relation: string };
  readonly writes: readonly string[];
  readonly invalidates: readonly string[];
  readonly audits: boolean;
}

interface IrMutationCatalog {
  readonly id: string;
  readonly orbNodeId: string;
  readonly title: string;
  readonly summary: string;
  readonly mutations: readonly IrMutationSpec[];
}

type IrOrbInstancing =
  | { readonly kind: "singleton"; readonly name: string }
  | {
      readonly kind: "keyed";
      readonly prefix: string;
      readonly param: string;
    }
  | { readonly kind: "custom" };

interface IrJobSpec {
  readonly name: string;
  readonly everyMs: number;
  readonly calls: string | null;
  readonly minIntervalMs: number;
}

interface IrOrbSpec {
  readonly nodeId: string;
  readonly label: string;
  readonly className: string;
  readonly binding: string;
  readonly worker: "hub" | "infra";
  readonly tsModule: string;
  readonly instancing: IrOrbInstancing;
  readonly stubFn: string | null;
  readonly sqliteScope: string;
  readonly telemetryId: string;
  readonly pluginId: string | null;
  readonly callable: boolean;
  readonly cliCommand: string | null;
  readonly cliAliases: readonly string[];
  readonly doc: string;
  readonly schedule: "none" | "custom" | "jobs";
  readonly watchdog: boolean;
  readonly tickMs: number;
  readonly tables: readonly IrTableSpec[];
  readonly relations: readonly IrTableRelSpec[];
  readonly jobs: readonly IrJobSpec[];
}

interface IrServiceNode {
  readonly id: string;
  readonly label: string;
  readonly tier: "edge" | "app" | "orb" | "storage" | "external";
  readonly sqliteScope: string | null;
}

interface IrServiceEdge {
  readonly from: string;
  readonly to: string;
  readonly protocol: string;
  readonly label: string;
}

interface IrCrossDbRef {
  readonly fromOrb: string;
  readonly fromTable: string;
  readonly fromCol: string;
  readonly toNodeId: string;
  readonly toDetail: string;
  readonly note: string;
}

interface IrBucketSpec {
  readonly binding: string;
  readonly bucketName: string;
  readonly nodeId: string;
  readonly tier: "vps" | "remote";
}

interface FormalIr {
  readonly schemas: readonly IrDomainSchema[];
  readonly tables: readonly IrTableSpec[];
  readonly relations: readonly IrTableRelSpec[];
  readonly orbs: readonly IrOrbSpec[];
  readonly rebacModels: {
    readonly models: Readonly<Record<string, unknown>>;
    readonly entityKinds: readonly string[];
    readonly entityAccessPolicies: readonly IrEntityAccessPolicy[];
  };
  readonly machines: readonly IrMachineSpec[];
  readonly operations: readonly IrMutationCatalog[];
  readonly readPolicies: readonly IrReadPolicyCatalog[];
  readonly topology: {
    readonly nodes: readonly IrServiceNode[];
    readonly edges: readonly IrServiceEdge[];
    readonly crossDbRefs: readonly IrCrossDbRef[];
    readonly hubBuckets: readonly IrBucketSpec[];
    readonly remoteDefaultS3Endpoint: string;
  };
  readonly drt: {
    readonly rebacScenarios: readonly { readonly model: string }[];
    readonly machineSuites: readonly { readonly machine: string }[];
    readonly rowTransitions: readonly unknown[];
    readonly parentMints: readonly unknown[];
  };
}

const HEADER = [
  "// AUTO-GENERATED by `mise run formal` from `formal/ir.gen.json` (Lean 4 formal specs).",
  "// Do not hand-edit — edit `formal/HarrhyFormal/Data/` and run `mise run formal`.",
].join("\n");

const q = (s: string): string => JSON.stringify(s);

interface SchemaTarget {
  readonly outPath: string;
  readonly schemaExportName: string;
  readonly exportIndividual: boolean;
  readonly extraImports?: readonly string[];
}

const SCHEMA_TARGETS: Readonly<Record<string, SchemaTarget>> = {
  orbit: {
    outPath: "packages/orbit/src/rebac-schema.gen.ts",
    schemaExportName: "orbitRebacSchema",
    exportIndividual: true,
  },
  teacms_site: {
    outPath: "packages/teacms/src/site-schema.gen.ts",
    schemaExportName: "siteSchema",
    exportIndividual: true,
    extraImports: ['import type { OrbRole } from "@harrhy/orbit";'],
  },
  teacms_contact_form: {
    outPath: "apps/hub/src/plugins/contact-form/schema.gen.ts",
    schemaExportName: "contactFormSchema",
    exportIndividual: true,
  },
  teacms_guestbook: {
    outPath: "apps/hub/src/plugins/guestbook/schema.gen.ts",
    schemaExportName: "guestbookSchema",
    exportIndividual: true,
  },
  teacms_ref: {
    outPath: "apps/hub/src/plugins/ref/schema.gen.ts",
    schemaExportName: "refSchema",
    exportIndividual: true,
  },
  telemetry: {
    outPath: "apps/infra/src/schema.gen.ts",
    schemaExportName: "telemetrySchema",
    exportIndividual: true,
  },
  harbour: {
    outPath: "apps/hub/src/orbs/harbour-schema.gen.ts",
    schemaExportName: "harbourSchema",
    exportIndividual: false,
  },
  plow: {
    outPath: "apps/hub/src/orbs/plow-schema.gen.ts",
    schemaExportName: "plowSchema",
    exportIndividual: true,
    extraImports: [
      'import type { PlowSubscriberState } from "./plow-subscriber.machine.gen.ts";',
      'import type { PlowCampaignState } from "./plow-campaign.machine.gen.ts";',
    ],
  },
  plow_source: {
    outPath: "apps/hub/src/orbs/plow-source-schema.gen.ts",
    schemaExportName: "plowSourceSchema",
    exportIndividual: true,
    extraImports: [
      'import type { PlowSourceHealthState } from "./plow-source-health.machine.gen.ts";',
    ],
  },
  cameras: {
    outPath: "apps/hub/src/orbs/camera-schema.gen.ts",
    schemaExportName: "cameraSchema",
    exportIndividual: true,
    extraImports: [
      'import type { CameraState } from "./camera.machine.gen.ts";',
    ],
  },
  weather: {
    outPath: "apps/hub/src/orbs/weather-schema.gen.ts",
    schemaExportName: "weatherSchema",
    exportIndividual: true,
  },
  streets: {
    outPath: "apps/hub/src/orbs/streets-schema.gen.ts",
    schemaExportName: "streetsSchema",
    exportIndividual: true,
  },
  power: {
    outPath: "apps/hub/src/orbs/power-schema.gen.ts",
    schemaExportName: "powerSchema",
    exportIndividual: true,
  },
  closures: {
    outPath: "apps/hub/src/orbs/closures-schema.gen.ts",
    schemaExportName: "closuresSchema",
    exportIndividual: true,
  },
  transit: {
    outPath: "apps/hub/src/orbs/transit-schema.gen.ts",
    schemaExportName: "transitSchema",
    exportIndividual: true,
  },
  fire: {
    outPath: "apps/hub/src/orbs/fire-schema.gen.ts",
    schemaExportName: "fireSchema",
    exportIndividual: true,
  },
  fourm: {
    outPath: "apps/hub/src/orbs/fourm-schema.gen.ts",
    schemaExportName: "fourmSchema",
    exportIndividual: true,
  },
  lists: {
    outPath: "apps/hub/src/orbs/lists-schema.gen.ts",
    schemaExportName: "listsSchema",
    exportIndividual: true,
  },
  artbin: {
    outPath: "apps/hub/src/orbs/artbin-schema.gen.ts",
    schemaExportName: "artbinSchema",
    exportIndividual: true,
  },
};

const MACHINE_TARGETS: Readonly<Record<string, string>> = {
  HarbourJob: "apps/hub/src/orbs/harbour-job.machine.gen.ts",
  TeaCMSPage: "packages/teacms/src/page-visibility.machine.gen.ts",
  TelemetryGear: "apps/infra/src/gear.machine.gen.ts",
  PlowSourceHealth: "apps/hub/src/orbs/plow-source-health.machine.gen.ts",
  PlowSubscriber: "apps/hub/src/orbs/plow-subscriber.machine.gen.ts",
  PlowCampaign: "apps/hub/src/orbs/plow-campaign.machine.gen.ts",
  Camera: "apps/hub/src/orbs/camera.machine.gen.ts",
};

const OPERATION_TARGETS: Readonly<
  Record<
    string,
    { outPath: string; exportName: string; nameTypeExport?: string }
  >
> = {
  harbour: {
    outPath: "apps/hub/src/orbs/harbour-ops.gen.ts",
    exportName: "HARBOUR_OPERATIONS",
    nameTypeExport: "HarbourOperationName",
  },
  teacms: {
    outPath: "packages/teacms/src/site-ops.gen.ts",
    exportName: "TEACMS_OPERATIONS",
    nameTypeExport: "TeaCmsOperationName",
  },
  plow: {
    outPath: "apps/hub/src/orbs/plow-ops.gen.ts",
    exportName: "PLOW_OPERATIONS",
    nameTypeExport: "PlowOperationName",
  },
};

// ---------------------------------------------------------------------------
// 1. Drizzle SQLite Schemas
// ---------------------------------------------------------------------------

function renderDrizzleColumn(table: IrTableSpec, col: IrColumnSpec): string {
  const isSinglePk = table.pk.length === 1 && table.pk[0] === col.name;
  const isUnique = table.uniqueCols.includes(col.name);
  const tsMod = col.tsType ? `.$type<${col.tsType}>()` : "";
  const pkMod = isSinglePk ? ".primaryKey()" : "";
  const nnMod = !isSinglePk && col.notNull ? ".notNull()" : "";
  const uniqMod = isUnique ? ".unique()" : "";
  const defMod = col.defaultVal !== null ? `.default(${col.defaultVal})` : "";
  return `  ${col.name}: ${col.sqlType}(${q(col.name)})${tsMod}${pkMod}${nnMod}${uniqMod}${defMod},`;
}

function renderDrizzleTable(
  exportIndividual: boolean,
  table: IrTableSpec,
): string {
  const body = table.columns
    .map((c) => renderDrizzleColumn(table, c))
    .join("\n");
  const decl = exportIndividual
    ? `export const ${table.tsIdent}`
    : `const ${table.tsIdent}`;
  const extras: string[] = [];
  if (table.pk.length > 1) {
    const pkCols = table.pk.map((c) => `table.${c}`).join(", ");
    extras.push(`primaryKey({ columns: [${pkCols}] })`);
  }
  for (const idx of table.indexes) {
    const idxCols = idx.columns.map((c) => `table.${c}`).join(", ");
    extras.push(`index(${q(idx.name)}).on(${idxCols})`);
  }
  if (extras.length === 0) {
    return `${decl} = sqliteTable(${q(table.name)}, {\n${body}\n});`;
  }
  return `${decl} = sqliteTable(\n  ${q(table.name)},\n  {\n${body}\n  },\n  (table) => [\n    ${extras.join(",\n    ")},\n  ],\n);`;
}

function emitDrizzleModule(
  schema: IrDomainSchema,
  target: SchemaTarget,
): string {
  const { tables } = schema;
  const drizzleImports: string[] = [];
  if (tables.some((t) => t.indexes.length > 0)) drizzleImports.push("index");
  if (tables.some((t) => t.columns.some((c) => c.sqlType === "integer"))) {
    drizzleImports.push("integer");
  }
  if (tables.some((t) => t.pk.length > 1)) drizzleImports.push("primaryKey");
  if (tables.some((t) => t.columns.some((c) => c.sqlType === "real"))) {
    drizzleImports.push("real");
  }
  drizzleImports.push("sqliteTable");
  if (tables.some((t) => t.columns.some((c) => c.sqlType === "text"))) {
    drizzleImports.push("text");
  }

  const lines = [
    `// AUTO-GENERATED by \`mise run formal\` from \`formal/HarrhyFormal/Data/${schema.sourceModule}.lean\`.`,
    "// Do not hand-edit — edit the Lean 4 canonical schema and run `mise run formal`.",
    `import { ${drizzleImports.join(", ")} } from "drizzle-orm/sqlite-core";`,
    ...(target.extraImports ?? []),
    "",
    tables
      .map((t) => renderDrizzleTable(target.exportIndividual, t))
      .join("\n\n"),
    "",
    `export const ${target.schemaExportName} = {`,
    ...tables.map((t) => `  ${t.tsIdent},`),
    "};",
    "",
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 2. Zanzibar ReBAC Models & Harbour Entity-Kind Access Matrix
// ---------------------------------------------------------------------------

function emitRebacModelsTs(ir: FormalIr): string {
  const { models, entityKinds, entityAccessPolicies } = ir.rebacModels;
  const kindUnion = entityKinds.map(q).join(" | ");
  const policiesObj = Object.fromEntries(
    entityAccessPolicies.map((p) => [p.kind, p]),
  );
  const nonDefaultKinds = entityKinds.filter((k) => k !== "company");

  const modelExports = Object.entries(models).map(
    ([name, spec]) =>
      `export const ${name.toUpperCase()}_REBAC_MODEL: RebacModel = ${JSON.stringify(spec, null, 2)};`,
  );

  return [
    HEADER,
    'import type { RebacModel } from "./rebac.ts";',
    "",
    ...modelExports.flatMap((m) => [m, ""]),
    `export type HarbourEntityKind = ${kindUnion};`,
    "",
    "export interface HarbourEntityAccessPolicy {",
    "  readonly kind: HarbourEntityKind;",
    "  readonly label: string;",
    "  readonly editSelf: boolean;",
    "  readonly directPublish: boolean;",
    "  readonly manageJobs: boolean;",
    "  readonly manageEvents: boolean;",
    "  readonly manageNews: boolean;",
    "  readonly manageAffiliations: boolean;",
    "  readonly manageCompanies: boolean;",
    "  readonly reviewMemberJobs: boolean;",
    "  readonly manageTeam: boolean;",
    "}",
    "",
    `export const HARBOUR_ENTITY_ACCESS_POLICIES: Readonly<Record<HarbourEntityKind, HarbourEntityAccessPolicy>> = ${JSON.stringify(policiesObj, null, 2)};`,
    "",
    "export function normalizeHarbourEntityKind(kind: string): HarbourEntityKind {",
    "  const normalized = kind.trim().toLowerCase();",
    "  switch (normalized) {",
    ...nonDefaultKinds.map((k) => `    case ${q(k)}:`),
    `      return normalized;`,
    "    default:",
    '      return "company";',
    "  }",
    "}",
    "",
    "export function getHarbourEntityAccessPolicy(kind: string): HarbourEntityAccessPolicy {",
    "  return HARBOUR_ENTITY_ACCESS_POLICIES[normalizeHarbourEntityKind(kind)];",
    "}",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 3. DRT Oracle Vectors
// ---------------------------------------------------------------------------

function emitDrtVectorsTs(ir: FormalIr): string {
  const modelUnion = [
    ...new Set(ir.drt.rebacScenarios.map((s) => q(s.model))),
  ].join(" | ");
  const machineUnion = ir.machines.map((m) => q(m.tsPrefix)).join(" | ");

  return [
    HEADER,
    "import type {",
    "  MachineDrtSuite,",
    "  ParentMintDrtVector,",
    "  RebacDrtScenario,",
    "  RowTransitionDrtVector,",
    '} from "./rebac.ts";',
    "",
    "export type {",
    "  MachineDrtSuite,",
    "  ParentMintDrtVector,",
    "  RebacDrtScenario,",
    "  RowTransitionDrtVector,",
    "};",
    "",
    `export const REBAC_DRT_SCENARIOS: readonly RebacDrtScenario<${modelUnion}>[] = ${JSON.stringify(ir.drt.rebacScenarios, null, 2)};`,
    "",
    `export const MACHINE_DRT_SUITES: readonly MachineDrtSuite<${machineUnion}>[] = ${JSON.stringify(ir.drt.machineSuites, null, 2)};`,
    "",
    `export const ROW_TRANSITION_DRT_VECTORS: readonly RowTransitionDrtVector[] = ${JSON.stringify(ir.drt.rowTransitions, null, 2)};`,
    "",
    `export const PARENT_MINT_DRT_VECTORS: readonly ParentMintDrtVector[] = ${JSON.stringify(ir.drt.parentMints, null, 2)};`,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 4. Canonical Orb Catalog & Hub Orb Wiring
// ---------------------------------------------------------------------------

function emitOrbCatalogTs(ir: FormalIr): string {
  const entries = ir.orbs.map((o) => ({
    nodeId: o.nodeId,
    label: o.label,
    className: o.className,
    binding: o.binding,
    worker: o.worker,
    instancing: o.instancing,
    sqliteScope: o.sqliteScope,
    telemetryId: o.telemetryId,
    pluginId: o.pluginId,
    callable: o.callable,
    cliCommand: o.cliCommand,
    cliAliases: o.cliAliases,
    doc: o.doc,
    schedule: o.schedule,
    tables: o.tables.map((t) => ({
      name: t.name,
      columns: t.columns.map((c) => ({
        name: c.name,
        type: c.sqlType,
        pk: t.pk.includes(c.name),
      })),
    })),
    jobs: o.jobs.map((j) => ({
      name: j.name,
      everyMs: j.everyMs,
      calls: j.calls,
    })),
  }));

  const nodeUnion = ir.orbs.map((o) => `  | ${q(o.nodeId)}`).join("\n");

  return [
    HEADER,
    "",
    "export interface OrbCatalogColumn {",
    "  readonly name: string;",
    '  readonly type: "text" | "integer" | "real";',
    "  readonly pk: boolean;",
    "}",
    "",
    "export interface OrbCatalogEntry {",
    "  readonly nodeId: string;",
    "  readonly label: string;",
    "  readonly className: string;",
    "  readonly binding: string;",
    '  readonly worker: "hub" | "infra";',
    "  readonly instancing:",
    '    | { readonly kind: "singleton"; readonly name: string }',
    '    | { readonly kind: "keyed"; readonly prefix: string; readonly param: string }',
    '    | { readonly kind: "custom" };',
    "  readonly sqliteScope: string;",
    "  readonly telemetryId: string;",
    "  readonly pluginId: string | null;",
    "  readonly callable: boolean;",
    "  readonly cliCommand: string | null;",
    "  readonly cliAliases: readonly string[];",
    "  readonly doc: string;",
    '  readonly schedule: "none" | "custom" | "jobs";',
    "  readonly tables: readonly {",
    "    readonly name: string;",
    "    readonly columns: readonly OrbCatalogColumn[];",
    "  }[];",
    "  readonly jobs: readonly {",
    "    readonly name: string;",
    "    readonly everyMs: number;",
    "    readonly calls: string | null;",
    "  }[];",
    "}",
    "",
    `export const ORB_CATALOG: readonly OrbCatalogEntry[] = ${JSON.stringify(entries, null, 2)};`,
    "",
    "export type OrbNodeId =",
    `${nodeUnion};`,
    "",
  ].join("\n");
}

function uniqueHubOrbClasses(orbs: readonly IrOrbSpec[]): IrOrbSpec[] {
  const seen = new Set<string>();
  const out: IrOrbSpec[] = [];
  for (const o of orbs) {
    if (o.worker !== "hub" || seen.has(o.className)) continue;
    seen.add(o.className);
    out.push(o);
  }
  return out;
}

function groupImportsByModule(
  classes: readonly IrOrbSpec[],
  typeOnly: boolean,
): string[] {
  const byMod = new Map<string, string[]>();
  for (const o of classes) {
    const list = byMod.get(o.tsModule) ?? [];
    list.push(o.className);
    byMod.set(o.tsModule, list);
  }
  const kw = typeOnly ? "import type" : "import";
  return [...byMod.entries()].map(
    ([mod, names]) => `${kw} { ${names.join(", ")} } from ${q(mod)};`,
  );
}

function emitHubBindingsTs(ir: FormalIr): string {
  const classes = uniqueHubOrbClasses(ir.orbs);
  const stubs: string[] = [];
  for (const o of classes) {
    if (!o.stubFn) continue;
    if (o.instancing.kind === "singleton") {
      stubs.push(
        [
          `export function ${o.stubFn}(env: HubOrbBindings): DurableObjectStub<${o.className}> {`,
          `  return env.${o.binding}.getByName(${q(o.instancing.name)});`,
          "}",
        ].join("\n"),
      );
    } else if (o.instancing.kind === "keyed") {
      const { prefix, param } = o.instancing;
      stubs.push(
        [
          `export function ${o.stubFn}(env: HubOrbBindings, ${param}: string): DurableObjectStub<${o.className}> {`,
          `  return env.${o.binding}.getByName(\`${prefix}\${${param}}\`);`,
          "}",
        ].join("\n"),
      );
    }
  }

  const watchCalls = ir.orbs
    .filter(
      (o) =>
        o.watchdog && o.instancing.kind === "singleton" && o.stubFn !== null,
    )
    .map((o) => `    ${o.stubFn}(env).start(),`);

  return [
    HEADER,
    ...groupImportsByModule(classes, true),
    "",
    "/** Every hub Durable Object binding; `HubEnv` extends this. */",
    "export interface HubOrbBindings {",
    ...classes.map(
      (o) => `  ${o.binding}: DurableObjectNamespace<${o.className}>;`,
    ),
    "}",
    "",
    ...stubs.flatMap((s) => [s, ""]),
    "/** `PlowOrb`'s watchdog: arms every singleton Orb marked `watchdog` (keyed ones are armed per key). */",
    "export function armWatchdogOrbs(env: HubOrbBindings): Promise<void>[] {",
    "  return [",
    ...watchCalls,
    "  ];",
    "}",
    "",
  ].join("\n");
}

function emitHubExportsTs(ir: FormalIr): string {
  const classes = uniqueHubOrbClasses(ir.orbs);
  const names = classes.map((o) => o.className);
  return [
    HEADER,
    ...groupImportsByModule(classes, false),
    "",
    `export { ${names.join(", ")} };`,
    "",
    "/** Every Hub Durable Object class, for `installInspect(HUB_DO_CLASSES)` in `worker.ts`. */",
    "export const HUB_DO_CLASSES = [",
    ...names.map((n) => `  ${n},`),
    "] as const;",
    "",
  ].join("\n");
}

function emitHubOrbSpecsTs(ir: FormalIr): string {
  const classes = uniqueHubOrbClasses(ir.orbs);
  const scheduled = ir.orbs.filter(
    (o) => o.worker === "hub" && o.schedule === "jobs",
  );

  const schedulesObj = Object.fromEntries(
    scheduled.map((o) => [
      o.className,
      {
        tickMs: o.tickMs,
        jobs: Object.fromEntries(o.jobs.map((j) => [j.name, j.everyMs])),
      },
    ]),
  );

  const classPairs = classes.map((o) => ({
    className: o.className,
    binding: o.binding,
  }));

  return [
    HEADER,
    "",
    "/** Each scheduled Orb's jobs (cadence in ms) and alarm tick (its fastest job). */",
    `export const ORB_SCHEDULES = ${JSON.stringify(schedulesObj, null, 2)} as const;`,
    "",
    "export type ScheduledOrbClass = keyof typeof ORB_SCHEDULES;",
    "export type OrbJobName<C extends ScheduledOrbClass> = Extract<",
    '  keyof (typeof ORB_SCHEDULES)[C]["jobs"],',
    "  string",
    ">;",
    "",
    "/** Hub DO classes and their bindings, checked against `wrangler.jsonc`. */",
    `export const HUB_ORB_CLASSES = ${JSON.stringify(classPairs, null, 2)} as const;`,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 5. Specialized AOT Finite State Machines & Operation Catalogs
// ---------------------------------------------------------------------------

function emitStateMachineTs(m: IrMachineSpec): string {
  const stateType = `${m.tsPrefix}State`;
  const eventType = `${m.tsPrefix}Event`;
  const stateUnion = m.states.map(q).join(" | ");
  const eventUnion = m.events.map(q).join(" | ");

  const byFromState = new Map<string, IrTransition[]>();
  for (const t of m.transitions) {
    const list = byFromState.get(t.fromState) ?? [];
    list.push(t);
    byFromState.set(t.fromState, list);
  }

  const stateCases: string[] = [];
  for (const st of m.states) {
    const outgoing = byFromState.get(st) ?? [];
    if (outgoing.length === 0) {
      stateCases.push(`    case ${q(st)}:\n      return null;`);
    } else {
      const eventCases = outgoing.map(
        (t) => `        case ${q(t.event)}:\n          return ${q(t.toState)};`,
      );
      stateCases.push(
        [
          `    case ${q(st)}:`,
          "      switch (event) {",
          ...eventCases,
          "        default:",
          "          return null;",
          "      }",
        ].join("\n"),
      );
    }
  }

  return [
    HEADER,
    "",
    `export type ${stateType} = ${stateUnion};`,
    `export type ${eventType} = ${eventUnion};`,
    "",
    `export const ${m.tsPrefix.toUpperCase()}_INITIAL_STATE: ${stateType} = ${q(m.initialState)};`,
    "",
    `export function transition${m.tsPrefix}(`,
    `  state: ${stateType},`,
    `  event: ${eventType},`,
    `): ${stateType} | null {`,
    "  switch (state) {",
    ...stateCases,
    "    default:",
    "      return null;",
    "  }",
    "}",
    "",
  ].join("\n");
}

function pascalCase(ident: string): string {
  return ident
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join("");
}

function isValidJsIdentifier(name: string): boolean {
  return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name);
}

function propAccess(obj: string, field: string): string {
  return isValidJsIdentifier(field) ? `${obj}.${field}` : `${obj}[${q(field)}]`;
}

/**
 * AOT-compiles Lean `argRules` into a flat, zero-overhead TypeScript `validateInput`
 * function (pure `if`/`switch` checks + `.trim()` normalization, zero `eval`/`new Function`,
 * 100% `workerd`-safe).
 */
function emitAotValidatorFn(
  op: IrMutationSpec,
  usedValueImports: Set<string>,
): { fnName: string; code: string } {
  const fnName = `validate${pascalCase(op.name)}Input`;
  usedValueImports.add("OrbValidationError");
  const lines: string[] = [
    `function ${fnName}(input: Record<string, unknown>): Record<string, unknown> {`,
    '  if (!input || typeof input !== "object" || Array.isArray(input)) {',
    `    throw new OrbValidationError([{ message: ${q(`Expected object input for '${op.name}'`)} }]);`,
    "  }",
    "  let out = input;",
  ];

  const rules = op.argRules ?? [];
  for (let idx = 0; idx < rules.length; idx += 1) {
    const { field, rule } = rules[idx]!;
    const vVar = `v${idx}`;
    const tVar = `t${idx}`;
    const access = propAccess("out", field);
    lines.push(`  const ${vVar} = ${access};`);

    if (rule.kind === "nonEmptyString") {
      lines.push(
        `  if (typeof ${vVar} !== "string") {`,
        `    throw new OrbValidationError([{ path: [${q(field)}], message: "Expected non-empty string" }]);`,
        "  }",
        `  const ${tVar} = ${vVar}.trim();`,
        `  if (${tVar}.length === 0) {`,
        `    throw new OrbValidationError([{ path: [${q(field)}], message: "Expected non-empty string" }]);`,
        "  }",
        `  if (${tVar} !== ${vVar}) {`,
        "    if (out === input) out = { ...input };",
        `    ${access} = ${tVar};`,
        "  }",
      );
    } else if (rule.kind === "trimmedDid") {
      usedValueImports.add("isValidOrbDid");
      lines.push(
        `  if (typeof ${vVar} !== "string") {`,
        `    throw new OrbValidationError([{ path: [${q(field)}], message: "Expected valid DID string" }]);`,
        "  }",
        `  const ${tVar} = ${vVar}.trim();`,
        `  if (!isValidOrbDid(${tVar})) {`,
        `    throw new OrbValidationError([{ path: [${q(field)}], message: \`Invalid DID '\${${tVar}}'\` }]);`,
        "  }",
        `  if (${tVar} !== ${vVar}) {`,
        "    if (out === input) out = { ...input };",
        `    ${access} = ${tVar};`,
        "  }",
      );
    } else if (rule.kind === "enumValues") {
      const label = field === "job_status" ? "HarbourJob status" : field;
      const expectedList = rule.values.join(", ");
      const cases = rule.values
        .map((val) => `      case ${q(val)}:`)
        .join("\n");
      if (rule.authError) {
        usedValueImports.add("OrbAuthError");
      }
      if (rule.optional) {
        const failStmt = rule.authError
          ? `throw new OrbAuthError(\`Forbidden: unsupported ${field} '\${String(${vVar})}' for '${op.name}'\`);`
          : `throw new OrbValidationError([{ path: [${q(field)}], message: ${q(`Invalid ${label}: expected one of ${expectedList}`)} }]);`;
        const defaultStmt = rule.authError
          ? `throw new OrbAuthError(\`Forbidden: unsupported ${field} '\${${tVar}}' for '${op.name}'\`);`
          : `throw new OrbValidationError([{ path: [${q(field)}], message: \`Invalid ${label} '\${${tVar}}': expected one of ${expectedList}\` }]);`;
        lines.push(
          `  if (${vVar} !== undefined && ${vVar} !== null) {`,
          `    if (typeof ${vVar} !== "string") {`,
          `      ${failStmt}`,
          "    }",
          `    const ${tVar} = ${vVar}.trim();`,
          `    switch (${tVar}) {`,
          cases,
          `        if (${tVar} !== ${vVar}) {`,
          "          if (out === input) out = { ...input };",
          `          ${access} = ${tVar};`,
          "        }",
          "        break;",
          "      default:",
          `        ${defaultStmt}`,
          "    }",
          "  }",
        );
      } else {
        const defaultStmt = rule.authError
          ? `      throw new OrbAuthError(\`Forbidden: unsupported ${field} '\${String(${vVar})}' for '${op.name}'\`);`
          : `      throw new OrbValidationError([{ path: [${q(field)}], message: \`Invalid ${label} '\${String(${vVar})}': expected one of ${expectedList}\` }]);`;
        lines.push(
          `  switch (${vVar}) {`,
          ...rule.values.map((val) => `    case ${q(val)}:`),
          "      break;",
          "    default:",
          defaultStmt,
          "  }",
        );
      }
    }
  }

  lines.push("  return out;", "}");
  return { fnName, code: lines.join("\n") };
}

function renderPolicyMapObject(
  specs: readonly IrViewPolicySpec[],
): Record<string, IrReadPolicy> {
  return Object.fromEntries(specs.map((vp) => [vp.name, vp.policy]));
}

function emitOperationsTs(
  catalog: IrMutationCatalog,
  readCatalog: IrReadPolicyCatalog | undefined,
  target: { exportName: string; nameTypeExport?: string },
): string {
  const usedValueImports = new Set<string>();
  const validatorBlocks: string[] = [];
  const fnByOpName = new Map<string, string>();

  for (const op of catalog.mutations) {
    if (op.argRules && op.argRules.length > 0) {
      const { fnName, code } = emitAotValidatorFn(op, usedValueImports);
      validatorBlocks.push(code);
      fnByOpName.set(op.name, fnName);
    }
  }

  const opEntries = catalog.mutations.map((op) => {
    const fnName = fnByOpName.get(op.name);
    const jsonLines = JSON.stringify(op, null, 2).split("\n");
    if (!fnName) {
      return `  ${op.name}: ${jsonLines.join("\n  ")},`;
    }
    const inner = jsonLines.slice(1, -1).map((line) => `  ${line}`);
    if (inner.length > 0 && !inner[inner.length - 1]!.endsWith(",")) {
      inner[inner.length - 1] = `${inner[inner.length - 1]},`;
    }
    return [
      `  ${op.name}: {`,
      ...inner,
      `    validateInput: ${fnName},`,
      "  },",
    ].join("\n");
  });

  const typeImports = ["OrbOperationSpec"];
  if (
    readCatalog &&
    (readCatalog.viewPolicies.length > 0 ||
      readCatalog.queryPolicies.length > 0)
  ) {
    typeImports.push("OrbReadPolicy");
  }

  const lines: string[] = [HEADER];
  if (usedValueImports.size > 0) {
    const sortedVals = [...usedValueImports].toSorted();
    lines.push(
      `import { ${sortedVals.join(", ")}, type ${typeImports.join(", type ")} } from "@harrhy/orbit";`,
    );
  } else {
    lines.push(
      `import type { ${typeImports.join(", ")} } from "@harrhy/orbit";`,
    );
  }

  for (const block of validatorBlocks) {
    lines.push("", block);
  }

  lines.push(
    "",
    `export const ${target.exportName} = {`,
    ...opEntries,
    "} as const satisfies Record<string, OrbOperationSpec>;",
  );
  if (target.nameTypeExport) {
    lines.push(
      "",
      `export type ${target.nameTypeExport} = keyof typeof ${target.exportName};`,
    );
  }

  if (readCatalog) {
    const prefix = catalog.id.toUpperCase();
    if (readCatalog.viewPolicies.length > 0) {
      lines.push(
        "",
        `export const ${prefix}_VIEW_POLICIES: Readonly<Record<string, OrbReadPolicy>> = ${JSON.stringify(renderPolicyMapObject(readCatalog.viewPolicies), null, 2)};`,
      );
    }
    if (readCatalog.queryPolicies.length > 0) {
      lines.push(
        "",
        `export const ${prefix}_QUERY_POLICIES: Readonly<Record<string, OrbReadPolicy>> = ${JSON.stringify(renderPolicyMapObject(readCatalog.queryPolicies), null, 2)};`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

function emitReadPoliciesTs(ir: FormalIr): string {
  const lines: string[] = [
    HEADER,
    'import type { OrbReadPolicy } from "./orb.ts";',
  ];

  for (const cat of ir.readPolicies) {
    const prefix = cat.id.toUpperCase();
    lines.push(
      "",
      `export const ${prefix}_VIEW_POLICIES: Readonly<Record<string, OrbReadPolicy>> = ${JSON.stringify(renderPolicyMapObject(cat.viewPolicies), null, 2)};`,
    );
    if (cat.queryPolicies.length > 0) {
      lines.push(
        "",
        `export const ${prefix}_QUERY_POLICIES: Readonly<Record<string, OrbReadPolicy>> = ${JSON.stringify(renderPolicyMapObject(cat.queryPolicies), null, 2)};`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 6. Topology, Hub R2 Buckets, Harbour Diagrams & Derived TOPOLOGY.md
// ---------------------------------------------------------------------------

function emitTopologySpecTs(ir: FormalIr): string {
  const nodes = ir.topology.nodes.map((n) => ({
    id: n.id,
    label: n.label,
    tier: n.tier,
  }));
  return [
    HEADER,
    "",
    'type CanonicalNodeTier = "edge" | "app" | "orb" | "storage" | "external";',
    "",
    "export interface CanonicalTopologyNode {",
    "  readonly id: string;",
    "  readonly label: string;",
    "  readonly tier: CanonicalNodeTier;",
    "}",
    "",
    "export interface CanonicalTopologyEdge {",
    "  readonly from: string;",
    "  readonly to: string;",
    "  readonly protocol: string;",
    "  readonly label: string;",
    "}",
    "",
    `export const CANONICAL_TOPOLOGY_NODES: readonly CanonicalTopologyNode[] = ${JSON.stringify(nodes, null, 2)};`,
    "",
    `export const CANONICAL_TOPOLOGY_EDGES: readonly CanonicalTopologyEdge[] = ${JSON.stringify(ir.topology.edges, null, 2)};`,
    "",
  ].join("\n");
}

function emitTopologyIdsTs(ir: FormalIr): string {
  const ids = ir.topology.nodes.map((n) => n.id);
  return [
    HEADER,
    "",
    `export const TOPOLOGY_NODE_IDS = ${JSON.stringify(ids, null, 2)} as const;`,
    "",
    "export type TopologyNodeId = (typeof TOPOLOGY_NODE_IDS)[number];",
    "",
  ].join("\n");
}

function emitHubBucketsTs(ir: FormalIr): string {
  const { hubBuckets, remoteDefaultS3Endpoint } = ir.topology;
  const bindingFields = hubBuckets.map((b) => {
    const opt = b.nodeId === "r2:site_media" ? "" : "?";
    return `  ${b.binding}${opt}: R2Bucket;`;
  });
  const remoteBacked = Object.fromEntries(
    hubBuckets
      .filter((b) => b.tier === "remote")
      .map((b) => [b.binding, b.bucketName]),
  );

  return [
    HEADER,
    "",
    'export type BucketTier = "vps" | "remote";',
    "",
    "/** Every hub R2 bucket binding; `HubEnv` extends this. */",
    "export interface HubBucketBindings {",
    ...bindingFields,
    "}",
    "",
    "export interface HubBucketSpec {",
    "  readonly binding: string;",
    "  readonly bucketName: string;",
    "  readonly nodeId: string;",
    "  readonly tier: BucketTier;",
    "}",
    "",
    `export const HUB_BUCKETS: readonly HubBucketSpec[] = ${JSON.stringify(hubBuckets, null, 2)};`,
    "",
    `export const REMOTE_BACKED_BUCKETS = ${JSON.stringify(remoteBacked, null, 2)} as const satisfies Readonly<Record<string, string>>;`,
    "",
    "export type RemoteBackedBucketBinding = keyof typeof REMOTE_BACKED_BUCKETS;",
    "",
    `export const REMOTE_DEFAULT_S3_ENDPOINT = ${q(remoteDefaultS3Endpoint)};`,
    "",
  ].join("\n");
}

function sqlTypeLabel(t: SqlType): string {
  return t.toUpperCase();
}

function renderErEntity(table: IrTableSpec): string {
  const cols = table.columns.map((c) => {
    const tag = table.pk.includes(c.name)
      ? " PK"
      : table.uniqueCols.includes(c.name)
        ? " UK"
        : "";
    return `        ${sqlTypeLabel(c.sqlType)} ${c.name}${tag}`;
  });
  return `    ${table.name.toUpperCase()} {\n${cols.join("\n")}\n    }`;
}

function renderErRel(r: IrTableRelSpec): string {
  const arrow =
    r.cardinality === "oneToMany"
      ? "||--o{"
      : r.cardinality === "oneToOne"
        ? "||--o|"
        : "}o--o{";
  return `    ${r.toTable.toUpperCase()} ${arrow} ${r.fromTable.toUpperCase()} : ${q(r.label)}`;
}

function renderMachineMermaid(m: IrMachineSpec): string {
  const lines = [
    `    [*] --> ${m.initialState}`,
    ...m.transitions.map(
      (t) => `    ${t.fromState} --> ${t.toState}: ${t.event}`,
    ),
  ];
  return `stateDiagram-v2\n${lines.join("\n")}`;
}

function emitHarbourDiagramsTs(ir: FormalIr): string {
  const harbourSchema = ir.schemas.find((s) => s.id === "harbour");
  const harbourOps = ir.operations.find((o) => o.id === "harbour");
  const harbourJob = ir.machines.find((m) => m.tsPrefix === "HarbourJob");
  if (!harbourSchema || !harbourOps || !harbourJob) {
    throw new Error("Missing harbour schema, operations, or machine in IR");
  }

  const erMermaid = `erDiagram\n${[
    ...harbourSchema.tables.map(renderErEntity),
    ...harbourSchema.relations.map(renderErRel),
  ].join("\n")}`;
  const smMermaid = renderMachineMermaid(harbourJob);

  const stats = {
    tableCount: harbourSchema.tables.length,
    relationCount: harbourSchema.relations.length,
    mutationCount: harbourOps.mutations.length,
    jobStateCount: harbourJob.states.length,
    jobTransitionCount: harbourJob.transitions.length,
  };

  return [
    HEADER,
    "",
    `export const HARBOUR_FORMAL_STATS = ${JSON.stringify(stats, null, 2)} as const;`,
    "",
    `export const HARBOUR_ER_MERMAID = ${q(erMermaid)};`,
    "",
    `export const HARBOUR_JOB_MACHINE_MERMAID = ${q(smMermaid)};`,
    "",
  ].join("\n");
}

function mermaidId(id: string): string {
  return id.replaceAll(/[:.-]/g, "_");
}

function yn(v: boolean): string {
  return v ? "Yes" : "No";
}

function renderTableDetail(table: IrTableSpec): string {
  const rows = table.columns.map((col) => {
    const isPk = table.pk.includes(col.name);
    const isUk = table.uniqueCols.includes(col.name);
    const flags: string[] = [];
    if (isPk) flags.push("PK");
    if (isUk) flags.push("UNIQUE");
    if (!isPk && col.notNull) flags.push("NOT NULL");
    const flagStr = flags.length === 0 ? "nullable" : flags.join(", ");
    const defStr = col.defaultVal !== null ? `\`${col.defaultVal}\`` : "—";
    const tsStr = col.tsType ? ` (\`${col.tsType}\`)` : "";
    return `| \`${col.name}\` | \`${sqlTypeLabel(col.sqlType)}\`${tsStr} | ${flagStr} | ${defStr} |`;
  });
  const pkLine = table.pk.map((c) => `\`${c}\``).join(", ");
  const idxLine =
    table.indexes.length === 0
      ? ""
      : `  \nIndexes: ${table.indexes.map((idx) => `\`${idx.name}\` (${idx.columns.join(", ")})`).join("; ")}`;
  return `#### \`${table.name}\` (PK: ${pkLine})${idxLine}\n\n| Column | Type | Constraints | Default |\n|---|---|---|---|\n${rows.join("\n")}`;
}

function renderDomainSection(
  heading: string,
  tables: readonly IrTableSpec[],
  relations: readonly IrTableRelSpec[],
): string {
  const erBody = [
    ...tables.map(renderErEntity),
    ...relations.map(renderErRel),
  ].join("\n");
  const details = tables.map(renderTableDetail).join("\n\n");
  return `### ${heading} (${tables.length} tables — BCNF verified)\n\n\`\`\`mermaid\nerDiagram\n${erBody}\n\`\`\`\n\n${details}`;
}

function emitTopologyMarkdown(ir: FormalIr): string {
  const tiers: ReadonlyArray<readonly [IrServiceNode["tier"], string]> = [
    ["edge", "Edge"],
    ["app", "Workers"],
    ["orb", "Durable_Object_Orbs"],
    ["storage", "Object_Storage"],
    ["external", "External"],
  ];
  const tierSubgraphs = tiers.map(([tier, title]) => {
    const lines = ir.topology.nodes
      .filter((n) => n.tier === tier)
      .map((n) => `    ${mermaidId(n.id)}[${q(n.label)}]`);
    return `  subgraph ${title}\n${lines.join("\n")}\n  end`;
  });
  const edgeLines = ir.topology.edges.map(
    (e) =>
      `  ${mermaidId(e.from)} -->|${q(`${e.protocol}: ${e.label}`)}| ${mermaidId(e.to)}`,
  );
  const crossGraphLines = ir.topology.crossDbRefs.map(
    (r) =>
      `  ${mermaidId(r.fromOrb)} -.->|${q(`${r.fromTable}.${r.fromCol}`)}| ${mermaidId(r.toNodeId)}`,
  );
  const crossRows = ir.topology.crossDbRefs.map(
    (r) =>
      `| \`${r.fromOrb}\` | \`${r.fromTable}.${r.fromCol}\` | \`${r.toNodeId}\` | ${r.toDetail} | ${r.note} |`,
  );

  // Dynamically derive every schema section from Orbit + ir.orbs (zero manual lists!)
  const domainSections: string[] = [];
  const seenTables = new Set<string>();
  const orbitSchema = ir.schemas.find((s) => s.id === "orbit");
  if (orbitSchema) {
    for (const t of orbitSchema.tables) seenTables.add(t.name);
    domainSections.push(
      renderDomainSection(
        "Orbit ReBAC (`packages/orbit`)",
        orbitSchema.tables,
        orbitSchema.relations,
      ),
    );
  }
  for (const orb of ir.orbs) {
    const ownTables = orb.tables.filter((t) => !seenTables.has(t.name));
    if (ownTables.length === 0) continue;
    for (const t of ownTables) seenTables.add(t.name);
    const ownNames = new Set(ownTables.map((t) => t.name));
    const ownRels = orb.relations.filter(
      (r) => ownNames.has(r.fromTable) && ownNames.has(r.toTable),
    );
    domainSections.push(
      renderDomainSection(
        `${orb.label} (\`${orb.nodeId}\`)`,
        ownTables,
        ownRels,
      ),
    );
  }

  const machineSections = ir.machines.map(
    (m) =>
      `### ${m.name}\n\n- **Owning Orb:** \`${m.ownerOrb}\`\n- **Governs:** \`${m.governsTable}\`\n- **Initial State:** \`${m.initialState}\`\n\n\`\`\`mermaid\n${renderMachineMermaid(m)}\n\`\`\``,
  );

  const operationSections = ir.operations.map((cat, idx) => {
    const rows = cat.mutations.map((op) => {
      const tables = [...new Set(op.writes)].map((w) => `\`${w}\``).join(", ");
      return `| \`${op.name}\` | ${op.group} | \`${op.guard.objectType}#${op.guard.relation}\` | ${tables} | ${op.audits} |`;
    });
    return [
      `### 5.${idx + 1}. \`${cat.title}\` (\`${cat.orbNodeId}\` — ${cat.mutations.length} Operations)`,
      cat.summary,
      `| Operation | Group | Zanzibar Guard | Tables Written | Audited |\n|---|---|---|---|---|\n${rows.join("\n")}`,
    ].join("\n\n");
  });

  const policyRows = ir.rebacModels.entityAccessPolicies.map(
    (p) =>
      `| \`${p.kind}\` (${p.label}) | ${yn(p.editSelf)} | ${yn(p.directPublish)} | ${yn(p.manageJobs)} | ${yn(p.manageEvents)} | ${yn(p.manageNews)} | ${yn(p.manageAffiliations)} | ${yn(p.manageCompanies)} | ${yn(p.reviewMemberJobs)} | ${yn(p.manageTeam)} |`,
  );

  const totalOps = ir.operations.reduce((n, c) => n + c.mutations.length, 0);

  return `${[
    "# Harrhy System Topology & Canonical Schema Catalog",
    `> **AUTO-GENERATED** by \`mise run formal\` from pure Lean 4 Core (\`formal/ir.gen.json\`). All ${ir.tables.length} SQLite tables (BCNF), ${ir.relations.length} typed intra-Orb relationships (\`SqlType\`-matched), ${ir.topology.edges.length} runtime edges, ${ir.topology.crossDbRefs.length} ownership-checked cross-DB refs, transitive zero-telemetry-loop, universal \`∀ tuples\` Zanzibar ReBAC proofs, ${ir.machines.length} domain state machines, and ${totalOps} verified Orb mutations are machine-checked with zero \`sorry\`s.`,
    "## 1. Runtime Service & Durable Object Topology",
    `\`\`\`mermaid\nflowchart LR\n${tierSubgraphs.join("\n")}\n${edgeLines.join("\n")}\n\`\`\``,
    "## 2. Cross-SQLite & Cross-Boundary Logical Foreign Keys",
    "Each Durable Object Orb owns its own isolated SQLite database. Every reference below is verified against explicit Orb → Table ownership:",
    `\`\`\`mermaid\nflowchart LR\n${crossGraphLines.join("\n")}\n\`\`\``,
    `| Source Orb | Table.Column | Target Node | Target Reference | Purpose |\n|---|---|---|---|---|\n${crossRows.join("\n")}`,
    `## 3. All ${ir.tables.length} BCNF-Verified SQLite Tables (Full Schemas & Derived ER Diagrams)`,
    ...domainSections,
    "## 4. Verified Domain State Machines",
    "Every high-value lifecycle state machine is declared in `Data/Machines.lean`, proved in `Proofs/StateMachines.lean`, and emitted to TypeScript (`*.machine.gen.ts`).",
    ...machineSections,
    `## 5. Verified Orb Mutation Catalogs (${totalOps} Operations Across ${ir.operations.length} Orbs)`,
    ...operationSections,
    "## 6. Verified Silicon Harbour Entity-Kind Access Matrix",
    "Granting access to an entity implies a fixed capability profile determined by its kind (proven in `Proofs/Zanzibar.lean`; affiliation edges never escalate edit rights).",
    `| Entity Kind | Edit Self | Direct Publish | Jobs | Events | News | Affiliations | Manage Companies | Review Member Jobs | Team |\n|---|---|---|---|---|---|---|---|---|---|\n${policyRows.join("\n")}`,
  ].join("\n\n")}\n`;
}

// ---------------------------------------------------------------------------
// Main Driver
// ---------------------------------------------------------------------------

const repoRoot = resolve(import.meta.dirname, "..");
const irPath = resolve(repoRoot, process.argv[2] ?? "formal/ir.gen.json");
const ir = JSON.parse(readFileSync(irPath, "utf8")) as FormalIr;

const outputs: Array<[string, string]> = [];

for (const schema of ir.schemas) {
  const target = SCHEMA_TARGETS[schema.id];
  if (!target) {
    throw new Error(`Unmapped schema '${schema.id}' in scripts/emit-formal.ts`);
  }
  outputs.push([target.outPath, emitDrizzleModule(schema, target)]);
}

for (const machine of ir.machines) {
  const outPath = MACHINE_TARGETS[machine.tsPrefix];
  if (!outPath) {
    throw new Error(
      `Unmapped machine '${machine.tsPrefix}' in scripts/emit-formal.ts`,
    );
  }
  outputs.push([outPath, emitStateMachineTs(machine)]);
}

const readPoliciesById = new Map<string, IrReadPolicyCatalog>();
for (const rp of ir.readPolicies) {
  readPoliciesById.set(rp.id, rp);
  if (rp.id === "site") {
    readPoliciesById.set("teacms", rp);
  }
}

for (const catalog of ir.operations) {
  const target = OPERATION_TARGETS[catalog.id];
  if (!target) {
    throw new Error(
      `Unmapped mutation catalog '${catalog.id}' in scripts/emit-formal.ts`,
    );
  }
  outputs.push([
    target.outPath,
    emitOperationsTs(catalog, readPoliciesById.get(catalog.id), target),
  ]);
}

outputs.push(["packages/orbit/src/rebac-models.gen.ts", emitRebacModelsTs(ir)]);
outputs.push([
  "packages/orbit/src/read-policies.gen.ts",
  emitReadPoliciesTs(ir),
]);
outputs.push(["packages/orbit/src/drt-vectors.gen.ts", emitDrtVectorsTs(ir)]);
outputs.push(["packages/orbit/src/orb-catalog.gen.ts", emitOrbCatalogTs(ir)]);
outputs.push(["apps/hub/src/orb-bindings.gen.ts", emitHubBindingsTs(ir)]);
outputs.push(["apps/hub/src/orb-exports.gen.ts", emitHubExportsTs(ir)]);
outputs.push(["apps/hub/src/orbs/orb-specs.gen.ts", emitHubOrbSpecsTs(ir)]);
outputs.push(["apps/hub/src/buckets.gen.ts", emitHubBucketsTs(ir)]);
outputs.push(["apps/hub/src/topology-ids.gen.ts", emitTopologyIdsTs(ir)]);
outputs.push(["apps/infra/src/topology-spec.gen.ts", emitTopologySpecTs(ir)]);
outputs.push([
  "apps/hub/src/orbs/harbour-diagrams.gen.ts",
  emitHarbourDiagramsTs(ir),
]);
outputs.push(["formal/TOPOLOGY.md", emitTopologyMarkdown(ir)]);

for (const [relPath, content] of outputs) {
  writeFileSync(resolve(repoRoot, relPath), content, "utf8");
}

console.log(
  `Emitted ${outputs.length} formal artifacts from ${irPath} (${ir.tables.length} tables, ${ir.orbs.length} orbs, ${ir.machines.length} machines).`,
);
