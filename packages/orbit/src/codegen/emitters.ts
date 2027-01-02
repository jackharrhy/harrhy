import type {
  AccessMatrixConfig,
  IrColumnSpec,
  IrDomainSchema,
  IrMachineSpec,
  IrMutationCatalog,
  IrMutationSpec,
  IrOrbSpec,
  IrReadPolicy,
  IrReadPolicyCatalog,
  IrTableRelSpec,
  IrTableSpec,
  IrTransition,
  IrViewPolicySpec,
  OperationTarget,
  OrbitFormalIr,
  SchemaTarget,
} from "./types.ts";
import {
  renderErEntity,
  renderErRel,
  renderMachineMermaid,
} from "./markdown.ts";

export const DEFAULT_CODEGEN_HEADER = [
  "// AUTO-GENERATED from OrbitFormal IR (Lean 4 formal specs).",
  "// Do not hand-edit — edit the Lean 4 canonical definitions and regenerate.",
].join("\n");

const q = (s: string): string => JSON.stringify(s);

// ---------------------------------------------------------------------------
// 1. Drizzle SQLite Schemas
// ---------------------------------------------------------------------------

function renderDrizzleColumn(
  table: IrTableSpec,
  col: IrColumnSpec,
  tableByName: ReadonlyMap<string, IrTableSpec>,
  enforcedRels: readonly IrTableRelSpec[],
  storageColumnBrands?: ReadonlyMap<string, readonly string[]>,
): string {
  const isSinglePk = table.pk.length === 1 && table.pk[0] === col.name;
  const isUnique = table.uniqueCols.includes(col.name);
  const brandRules = storageColumnBrands?.get(`${table.name}.${col.name}`);
  const enumUnion =
    col.enumValues && col.enumValues.length > 0
      ? col.enumValues.map(q).join(" | ")
      : null;
  const tsMod = enumUnion
    ? `.$type<${enumUnion}>()`
    : brandRules && brandRules.length > 0
      ? `.$type<StorageDbValue<${brandRules.map(q).join(" | ")}>>()`
      : "";
  const pkMod = isSinglePk ? ".primaryKey()" : "";
  const nnMod = !isSinglePk && col.notNull ? ".notNull()" : "";
  const uniqMod = isUnique ? ".unique()" : "";
  const defMod = col.defaultVal !== null ? `.default(${col.defaultVal})` : "";
  const refMods = enforcedRels
    .filter((r) => r.fromTable === table.name && r.fromCol === col.name)
    .map((r) => {
      const targetIdent = tableByName.get(r.toTable)!.tsIdent;
      const opts = r.onDelete ? `, { onDelete: ${q(r.onDelete)} }` : "";
      return `.references((): AnySQLiteColumn => ${targetIdent}.${r.toCol}${opts})`;
    })
    .join("");
  return `  ${col.name}: ${col.sqlType}(${q(col.name)})${tsMod}${pkMod}${nnMod}${uniqMod}${defMod}${refMods},`;
}

function topoSortTables(
  tables: readonly IrTableSpec[],
  enforcedRels: readonly IrTableRelSpec[],
): readonly IrTableSpec[] {
  if (enforcedRels.length === 0) return tables;
  const byName = new Map(tables.map((t) => [t.name, t]));
  const deps = new Map<string, Set<string>>();
  for (const t of tables) deps.set(t.name, new Set());
  for (const r of enforcedRels) {
    if (r.fromTable === r.toTable) continue;
    if (!byName.has(r.fromTable) || !byName.has(r.toTable)) continue;
    deps.get(r.fromTable)!.add(r.toTable);
  }
  const ordered: IrTableSpec[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (name: string) => {
    if (visited.has(name) || visiting.has(name)) return;
    visiting.add(name);
    for (const dep of deps.get(name) ?? []) {
      visit(dep);
    }
    visiting.delete(name);
    visited.add(name);
    const tbl = byName.get(name);
    if (tbl) ordered.push(tbl);
  };
  for (const t of tables) visit(t.name);
  return ordered;
}

function renderDrizzleTable(
  exportIndividual: boolean,
  table: IrTableSpec,
  tableByName: ReadonlyMap<string, IrTableSpec>,
  enforcedRels: readonly IrTableRelSpec[],
  storageColumnBrands?: ReadonlyMap<string, readonly string[]>,
): string {
  const body = table.columns
    .map((c) =>
      renderDrizzleColumn(table, c, tableByName, enforcedRels, storageColumnBrands),
    )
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
    const idxFn = idx.unique ? "uniqueIndex" : "index";
    extras.push(`${idxFn}(${q(idx.name)}).on(${idxCols})`);
  }
  for (const col of table.columns) {
    if (col.enumValues && col.enumValues.length > 0) {
      const literals = col.enumValues
        .map((v) => `'${v.replace(/'/g, "''")}'`)
        .join(", ");
      const chkName = `chk_${table.name}_${col.name}_enum`;
      extras.push(
        `check(${q(chkName)}, sql\`\${table.${col.name}} IN (${literals})\`)`,
      );
    }
    if (col.notBlank) {
      const chkName = `chk_${table.name}_${col.name}_not_blank`;
      extras.push(
        `check(${q(chkName)}, sql\`trim(\${table.${col.name}}, ' ' || char(9) || char(10) || char(13)) <> ''\`)`,
      );
    }
  }
  if (extras.length === 0) {
    return `${decl} = sqliteTable(${q(table.name)}, {\n${body}\n});`;
  }
  return `${decl} = sqliteTable(\n  ${q(table.name)},\n  {\n${body}\n  },\n  (table) => [\n    ${extras.join(",\n    ")},\n  ],\n);`;
}

export interface EmitDrizzleOptions {
  readonly sourceDir?: string;
  readonly commandHint?: string;
  readonly orbitPackage?: string;
  /** Optional map of `tableName.colName` → Lean bucket rule IDs for `StorageDbValue<...>` column branding. */
  readonly storageColumnBrands?: ReadonlyMap<string, readonly string[]>;
}

export function emitDrizzleModule(
  schema: IrDomainSchema,
  target: SchemaTarget,
  options?: EmitDrizzleOptions,
): string {
  const tableByName = new Map(schema.tables.map((t) => [t.name, t]));
  const enforcedRels = schema.relations.filter(
    (r) => r.enforcedFk && tableByName.has(r.fromTable) && tableByName.has(r.toTable),
  );
  const tables = topoSortTables(schema.tables, enforcedRels);
  const exportIndividual = target.exportIndividual ?? true;
  const storageColumnBrands = options?.storageColumnBrands;
  const usesStorageBrand =
    storageColumnBrands !== undefined &&
    tables.some((t) =>
      t.columns.some(
        (c) =>
          (!c.enumValues || c.enumValues.length === 0) &&
          (storageColumnBrands.get(`${t.name}.${c.name}`)?.length ?? 0) > 0,
      ),
    );
  const orbitPkg = options?.orbitPackage ?? "@harrhy/orbit";
  const hasChecks = tables.some((t) =>
    t.columns.some(
      (c) => (c.enumValues && c.enumValues.length > 0) || c.notBlank === true,
    ),
  );
  const drizzleImports: string[] = [];
  if (enforcedRels.length > 0) drizzleImports.push("type AnySQLiteColumn");
  if (hasChecks) drizzleImports.push("check");
  if (tables.some((t) => t.indexes.some((idx) => !idx.unique))) {
    drizzleImports.push("index");
  }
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
  if (tables.some((t) => t.indexes.some((idx) => idx.unique === true))) {
    drizzleImports.push("uniqueIndex");
  }

  const cmd = options?.commandHint ?? "mise run formal";
  const srcPath =
    target.sourcePath ??
    `${options?.sourceDir ?? "formal"}/${schema.sourceModule}.lean`;

  const lines = [
    `// AUTO-GENERATED by \`${cmd}\` from \`${srcPath}\`.`,
    `// Do not hand-edit — edit the Lean 4 canonical schema and run \`${cmd}\`.`,
    ...(hasChecks ? ['import { sql } from "drizzle-orm";'] : []),
    `import { ${drizzleImports.join(", ")} } from "drizzle-orm/sqlite-core";`,
    ...(usesStorageBrand
      ? [`import type { StorageDbValue } from ${q(`${orbitPkg}/storage`)};`]
      : []),
    "",
    tables
      .map((t) =>
        renderDrizzleTable(
          exportIndividual,
          t,
          tableByName,
          enforcedRels,
          storageColumnBrands,
        ),
      )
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
// 2. Zanzibar ReBAC Models & Optional Entity-Kind Access Matrix
// ---------------------------------------------------------------------------

function emitAccessMatrixBlock(cfg: AccessMatrixConfig): string[] {
  const kindUnion = cfg.kinds.map(q).join(" | ");
  const policiesObj = Object.fromEntries(
    cfg.policies.map((p) => [String(p.kind), p]),
  );
  const nonDefaultKinds = cfg.kinds.filter((k) => k !== cfg.defaultKind);
  const firstPolicy = cfg.policies[0] ?? {};
  const boolFields = Object.keys(firstPolicy).filter(
    (k) => k !== "kind" && k !== "label",
  );

  return [
    `export type ${cfg.kindTypeName} = ${kindUnion};`,
    "",
    `export interface ${cfg.policyInterfaceName} {`,
    `  readonly kind: ${cfg.kindTypeName};`,
    "  readonly label: string;",
    ...boolFields.map((f) => `  readonly ${f}: boolean;`),
    "}",
    "",
    `export const ${cfg.policiesConstName}: Readonly<Record<${cfg.kindTypeName}, ${cfg.policyInterfaceName}>> = ${JSON.stringify(policiesObj, null, 2)};`,
    "",
    `export function ${cfg.normalizeFnName}(kind: string): ${cfg.kindTypeName} {`,
    "  const normalized = kind.trim().toLowerCase();",
    "  switch (normalized) {",
    ...nonDefaultKinds.map((k) => `    case ${q(k)}:`),
    "      return normalized;",
    "    default:",
    `      return ${q(cfg.defaultKind)};`,
    "  }",
    "}",
    "",
    `export function ${cfg.getterFnName}(kind: string): ${cfg.policyInterfaceName} {`,
    `  return ${cfg.policiesConstName}[${cfg.normalizeFnName}(kind)];`,
    "}",
    "",
  ];
}

export interface EmitRebacModelsOptions {
  readonly header?: string;
  readonly orbitPackage?: string;
  readonly accessMatrix?: AccessMatrixConfig;
}

export function emitRebacModelsTs(
  ir: OrbitFormalIr,
  options?: EmitRebacModelsOptions,
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
  const orbitPkg = options?.orbitPackage ?? "@harrhy/orbit";
  const modelExports = Object.entries(ir.rebacModels.models).map(
    ([name, spec]) =>
      `export const ${name.toUpperCase()}_REBAC_MODEL: RebacModel = ${JSON.stringify(spec, null, 2)};`,
  );

  const lines: string[] = [
    header,
    `import type { RebacModel } from ${q(`${orbitPkg}/rebac`)};`,
    "",
    ...modelExports.flatMap((m) => [m, ""]),
  ];

  if (options?.accessMatrix) {
    lines.push(...emitAccessMatrixBlock(options.accessMatrix));
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 3. DRT Oracle Vectors
// ---------------------------------------------------------------------------

export interface EmitDrtVectorsOptions {
  readonly header?: string;
  readonly orbitPackage?: string;
}

export function emitDrtVectorsTs(
  ir: OrbitFormalIr,
  options?: EmitDrtVectorsOptions,
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
  const orbitPkg = options?.orbitPackage ?? "@harrhy/orbit";
  const modelUnion =
    [...new Set(ir.drt.rebacScenarios.map((s) => q(s.model)))].join(" | ") ||
    "string";
  const machineUnion =
    ir.machines.map((m) => q(m.tsPrefix)).join(" | ") || "string";

  return [
    header,
    "import type {",
    "  MachineDrtSuite,",
    "  ParentMintDrtVector,",
    "  RebacDrtScenario,",
    "  RowTransitionDrtVector,",
    `} from ${q(`${orbitPkg}/rebac`)};`,
    `import type { IrStorageDrtVectors } from ${q(`${orbitPkg}/codegen`)};`,
    "",
    "export type {",
    "  IrStorageDrtVectors,",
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
    `export const STORAGE_DRT_VECTORS: IrStorageDrtVectors = ${JSON.stringify(
      ir.drt.storageVectors ?? {
        matchPrefixCases: [],
        transformCases: [],
        activeAssetCases: [],
      },
      null,
      2,
    )};`,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 4. Canonical Orb Catalog & Worker Orb Wiring
// ---------------------------------------------------------------------------

export function emitOrbCatalogTs(
  ir: OrbitFormalIr,
  options?: { readonly header?: string },
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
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

  const workerUnion =
    [...new Set(ir.orbs.map((o) => q(o.worker)))].join(" | ") || "string";
  const nodeUnion = ir.orbs.map((o) => `  | ${q(o.nodeId)}`).join("\n");

  return [
    header,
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
    `  readonly worker: ${workerUnion};`,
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

function uniqueWorkerOrbClasses(
  orbs: readonly IrOrbSpec[],
  worker: string,
): IrOrbSpec[] {
  const seen = new Set<string>();
  const out: IrOrbSpec[] = [];
  for (const o of orbs) {
    if (o.worker !== worker || seen.has(o.className)) continue;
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

export interface EmitWorkerBindingsOptions {
  readonly header?: string;
  readonly worker: string;
  readonly bindingsInterfaceName: string;
  readonly watchdogFnName?: string;
}

export function emitWorkerOrbBindingsTs(
  ir: OrbitFormalIr,
  options: EmitWorkerBindingsOptions,
): string {
  const header = options.header ?? DEFAULT_CODEGEN_HEADER;
  const classes = uniqueWorkerOrbClasses(ir.orbs, options.worker);
  const iface = options.bindingsInterfaceName;
  const watchdogFn = options.watchdogFnName ?? "armWatchdogOrbs";

  const stubs: string[] = [];
  for (const o of classes) {
    if (!o.stubFn) continue;
    if (o.instancing.kind === "singleton") {
      stubs.push(
        [
          `export function ${o.stubFn}(env: ${iface}): DurableObjectStub<${o.className}> {`,
          `  return env.${o.binding}.getByName(${q(o.instancing.name)});`,
          "}",
        ].join("\n"),
      );
    } else if (o.instancing.kind === "keyed") {
      const { prefix, param } = o.instancing;
      stubs.push(
        [
          `export function ${o.stubFn}(env: ${iface}, ${param}: string): DurableObjectStub<${o.className}> {`,
          `  return env.${o.binding}.getByName(\`${prefix}\${${param}}\`);`,
          "}",
        ].join("\n"),
      );
    }
  }

  const watchCalls = ir.orbs
    .filter(
      (o) =>
        o.worker === options.worker &&
        o.watchdog &&
        o.instancing.kind === "singleton" &&
        o.stubFn !== null,
    )
    .map((o) => `    ${o.stubFn}(env).start(),`);

  return [
    header,
    ...groupImportsByModule(classes, true),
    "",
    `/** Every \`${options.worker}\` worker Durable Object binding. */`,
    `export interface ${iface} {`,
    ...classes.map(
      (o) => `  ${o.binding}: DurableObjectNamespace<${o.className}>;`,
    ),
    "}",
    "",
    ...stubs.flatMap((s) => [s, ""]),
    "/** Watchdog helper: arms every singleton Orb marked `watchdog` (keyed ones are armed per key). */",
    `export function ${watchdogFn}(env: ${iface}): Promise<void>[] {`,
    "  return [",
    ...watchCalls,
    "  ];",
    "}",
    "",
  ].join("\n");
}

export interface EmitWorkerExportsOptions {
  readonly header?: string;
  readonly worker: string;
  readonly classesConstName: string;
}

export function emitWorkerOrbExportsTs(
  ir: OrbitFormalIr,
  options: EmitWorkerExportsOptions,
): string {
  const header = options.header ?? DEFAULT_CODEGEN_HEADER;
  const classes = uniqueWorkerOrbClasses(ir.orbs, options.worker);
  const names = classes.map((o) => o.className);
  return [
    header,
    ...groupImportsByModule(classes, false),
    "",
    `export { ${names.join(", ")} };`,
    "",
    `/** Every \`${options.worker}\` Durable Object class, for \`installInspect(${options.classesConstName})\`. */`,
    `export const ${options.classesConstName} = [`,
    ...names.map((n) => `  ${n},`),
    "] as const;",
    "",
  ].join("\n");
}

export interface EmitWorkerOrbSpecsOptions {
  readonly header?: string;
  readonly worker: string;
  readonly classesConstName: string;
}

export function emitWorkerOrbSpecsTs(
  ir: OrbitFormalIr,
  options: EmitWorkerOrbSpecsOptions,
): string {
  const header = options.header ?? DEFAULT_CODEGEN_HEADER;
  const classes = uniqueWorkerOrbClasses(ir.orbs, options.worker);
  const scheduled = ir.orbs.filter(
    (o) => o.worker === options.worker && o.schedule === "jobs",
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
    header,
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
    "/** Worker DO classes and their bindings, checked against `wrangler.jsonc`. */",
    `export const ${options.classesConstName} = ${JSON.stringify(classPairs, null, 2)} as const;`,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 5. Specialized AOT Finite State Machines, Operation Catalogs & Read Policies
// ---------------------------------------------------------------------------

export function emitStateMachineTs(
  m: IrMachineSpec,
  options?: { readonly header?: string },
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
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
    header,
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
export function emitAotValidatorFn(
  op: IrMutationSpec,
  usedValueImports: Set<string>,
  fieldLabels?: Readonly<Record<string, string>>,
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
      const label = fieldLabels?.[field] ?? field;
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

export interface EmitOperationsOptions {
  readonly header?: string;
  readonly orbitPackage?: string;
}

export function emitOperationsTs(
  catalog: IrMutationCatalog,
  readCatalog: IrReadPolicyCatalog | undefined,
  target: Pick<
    OperationTarget,
    "exportName" | "nameTypeExport" | "fieldLabels"
  >,
  options?: EmitOperationsOptions,
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
  const orbitPkg = options?.orbitPackage ?? "@harrhy/orbit";
  const usedValueImports = new Set<string>();
  const validatorBlocks: string[] = [];
  const fnByOpName = new Map<string, string>();

  for (const op of catalog.mutations) {
    if (op.argRules && op.argRules.length > 0) {
      const { fnName, code } = emitAotValidatorFn(
        op,
        usedValueImports,
        target.fieldLabels,
      );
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

  const lines: string[] = [header];
  if (usedValueImports.size > 0) {
    const sortedVals = [...usedValueImports].toSorted();
    lines.push(
      `import { ${sortedVals.join(", ")}, type ${typeImports.join(", type ")} } from ${q(orbitPkg)};`,
    );
  } else {
    lines.push(
      `import type { ${typeImports.join(", ")} } from ${q(orbitPkg)};`,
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

export interface EmitReadPoliciesOptions {
  readonly header?: string;
  readonly orbitPackage?: string;
}

export function emitReadPoliciesTs(
  ir: OrbitFormalIr,
  options?: EmitReadPoliciesOptions,
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
  const orbitPkg = options?.orbitPackage ?? "@harrhy/orbit";
  const lines: string[] = [
    header,
    `import type { OrbReadPolicy } from ${q(orbitPkg)};`,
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
// 6. Distributed Topology, Worker R2 Buckets & Domain Mermaid Diagrams
// ---------------------------------------------------------------------------

export function emitTopologySpecTs(
  ir: OrbitFormalIr,
  options?: { readonly header?: string },
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
  const nodes = ir.topology.nodes.map((n) => ({
    id: n.id,
    label: n.label,
    tier: n.tier,
  }));
  return [
    header,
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

export function emitTopologyIdsTs(
  ir: OrbitFormalIr,
  options?: { readonly header?: string },
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
  const ids = ir.topology.nodes.map((n) => n.id);
  return [
    header,
    "",
    `export const TOPOLOGY_NODE_IDS = ${JSON.stringify(ids, null, 2)} as const;`,
    "",
    "export type TopologyNodeId = (typeof TOPOLOGY_NODE_IDS)[number];",
    "",
  ].join("\n");
}

export interface EmitWorkerBucketsOptions {
  readonly header?: string;
  readonly bindingsInterfaceName: string;
  readonly specInterfaceName: string;
  readonly bucketsConstName: string;
  readonly requiredNodeIds?: readonly string[];
}

export function emitWorkerBucketsTs(
  ir: OrbitFormalIr,
  options: EmitWorkerBucketsOptions,
): string {
  const header = options.header ?? DEFAULT_CODEGEN_HEADER;
  const { buckets, remoteDefaultS3Endpoint } = ir.topology;
  const requiredSet = new Set(options.requiredNodeIds ?? []);
  const bindingFields = buckets.map((b) => {
    const opt = requiredSet.has(b.nodeId) ? "" : "?";
    return `  ${b.binding}${opt}: R2Bucket;`;
  });
  const remoteBacked = Object.fromEntries(
    buckets
      .filter((b) => b.tier === "remote")
      .map((b) => [b.binding, b.bucketName]),
  );

  return [
    header,
    "",
    'export type BucketTier = "vps" | "remote";',
    "",
    "/** Worker R2 bucket bindings. */",
    `export interface ${options.bindingsInterfaceName} {`,
    ...bindingFields,
    "}",
    "",
    `export interface ${options.specInterfaceName} {`,
    "  readonly binding: string;",
    "  readonly bucketName: string;",
    "  readonly nodeId: string;",
    "  readonly tier: BucketTier;",
    "}",
    "",
    `export const ${options.bucketsConstName}: readonly ${options.specInterfaceName}[] = ${JSON.stringify(buckets, null, 2)};`,
    "",
    `export const REMOTE_BACKED_BUCKETS = ${JSON.stringify(remoteBacked, null, 2)} as const satisfies Readonly<Record<string, string>>;`,
    "",
    "export type RemoteBackedBucketBinding = keyof typeof REMOTE_BACKED_BUCKETS;",
    "",
    `export const REMOTE_DEFAULT_S3_ENDPOINT = ${q(remoteDefaultS3Endpoint)};`,
    "",
  ].join("\n");
}

export function emitBucketLayoutTs(
  ir: OrbitFormalIr,
  options?: { readonly header?: string },
): string {
  const header = options?.header ?? DEFAULT_CODEGEN_HEADER;
  const infraBuckets = ir.topology.infraBuckets ?? [];
  const allBuckets = [...ir.topology.buckets, ...infraBuckets];
  const bucketPrefixes = ir.topology.bucketPrefixes ?? [];

  const ruleIdUnion =
    bucketPrefixes.length > 0
      ? bucketPrefixes.map((s) => q(s.id)).join(" | ")
      : "never";
  const internalRuleIds = bucketPrefixes
    .filter((s) => s.writePolicy?.kind === "orbInternal")
    .map((s) => q(s.id));
  const userRuleIds = bucketPrefixes
    .filter((s) => s.writePolicy?.kind !== "orbInternal")
    .map((s) => q(s.id));
  const publicRuleIds = bucketPrefixes
    .filter((s) => s.readPolicy === "public" || s.publicUrlPrefix != null)
    .map((s) => q(s.id));
  const internalRuleUnion =
    internalRuleIds.length > 0 ? internalRuleIds.join(" | ") : "never";
  const userRuleUnion =
    userRuleIds.length > 0 ? userRuleIds.join(" | ") : "never";
  const publicRuleUnion =
    publicRuleIds.length > 0 ? publicRuleIds.join(" | ") : "never";

  const keyInputLines = bucketPrefixes.map((s) => {
    const shape = s.keyShape ?? { kind: "nestedPath" as const };
    let tsType: string;
    if (shape.kind === "flatFile") {
      tsType = "{ readonly name: string }";
    } else if (shape.kind === "scopedSegment") {
      tsType = `{ readonly segment: string; readonly path: string }`;
    } else if (shape.kind === "timePartitioned") {
      tsType = shape.scopeSegment
        ? `{ readonly scope: string; readonly partition: string; readonly leaf?: string }`
        : `{ readonly partition: string; readonly leaf?: string }`;
    } else {
      tsType = "{ readonly path: string }";
    }
    return `  readonly ${q(s.id)}: ${tsType};`;
  });

  return [
    header,
    `import type { IrBucketPrefixSpec, IrBucketSpec } from "@harrhy/orbit/codegen";`,
    "",
    `export type BucketPrefixSpec = IrBucketPrefixSpec;`,
    `export type DeclaredBucketSpec = IrBucketSpec;`,
    `export type BucketRuleId = ${ruleIdUnion};`,
    `export type InternalBucketRuleId = ${internalRuleUnion};`,
    `export type UserBucketRuleId = ${userRuleUnion};`,
    `export type PublicBucketRuleId = ${publicRuleUnion};`,
    "",
    `export interface BucketKeyInputByRule {`,
    ...keyInputLines,
    `}`,
    "",
    `export const ALL_DECLARED_BUCKETS: readonly DeclaredBucketSpec[] = ${JSON.stringify(allBuckets, null, 2)};`,
    "",
    `export const BUCKET_PREFIX_SPECS: readonly BucketPrefixSpec[] = ${JSON.stringify(bucketPrefixes, null, 2)};`,
    "",
    `export const DAILY_AUDIT_BUCKETS: readonly string[] = ${JSON.stringify(
      [...new Set(bucketPrefixes.filter((s) => s.auditSchedule === "daily").map((s) => s.bucketName))],
      null,
      2,
    )};`,
    "",
  ].join("\n");
}

export interface EmitDomainDiagramsOptions {
  readonly header?: string;
  readonly schemaId: string;
  readonly operationsId: string;
  readonly machinePrefix: string;
  readonly statsConstName: string;
  readonly erConstName: string;
  readonly machineConstName: string;
  readonly stateCountField?: string;
  readonly transitionCountField?: string;
}

export function emitDomainDiagramsTs(
  ir: OrbitFormalIr,
  options: EmitDomainDiagramsOptions,
): string {
  const header = options.header ?? DEFAULT_CODEGEN_HEADER;
  const schema = ir.schemas.find((s) => s.id === options.schemaId);
  const ops = ir.operations.find((o) => o.id === options.operationsId);
  const machine = ir.machines.find((m) => m.tsPrefix === options.machinePrefix);
  if (!schema || !ops || !machine) {
    throw new Error(
      `Missing schema '${options.schemaId}', operations '${options.operationsId}', or machine '${options.machinePrefix}' in IR`,
    );
  }

  const erMermaid = `erDiagram\n${[
    ...schema.tables.map(renderErEntity),
    ...schema.relations.map(renderErRel),
  ].join("\n")}`;
  const smMermaid = renderMachineMermaid(machine);

  const stateField = options.stateCountField ?? "stateCount";
  const transField = options.transitionCountField ?? "transitionCount";
  const stats = {
    tableCount: schema.tables.length,
    relationCount: schema.relations.length,
    mutationCount: ops.mutations.length,
    [stateField]: machine.states.length,
    [transField]: machine.transitions.length,
  };

  return [
    header,
    "",
    `export const ${options.statsConstName} = ${JSON.stringify(stats, null, 2)} as const;`,
    "",
    `export const ${options.erConstName} = ${q(erMermaid)};`,
    "",
    `export const ${options.machineConstName} = ${q(smMermaid)};`,
    "",
  ].join("\n");
}
