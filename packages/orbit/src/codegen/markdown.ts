import type {
  IrMachineSpec,
  IrNodeTier,
  IrTableRelSpec,
  IrTableSpec,
  OrbitFormalIr,
  SqlType,
} from "./types.ts";

const q = (s: string): string => JSON.stringify(s);

function sqlTypeLabel(t: SqlType): string {
  return t.toUpperCase();
}

export function renderErEntity(table: IrTableSpec): string {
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

export function renderErRel(r: IrTableRelSpec): string {
  const arrow =
    r.cardinality === "oneToMany"
      ? "||--o{"
      : r.cardinality === "oneToOne"
        ? "||--o|"
        : "}o--o{";
  return `    ${r.toTable.toUpperCase()} ${arrow} ${r.fromTable.toUpperCase()} : ${q(r.label)}`;
}

export function renderMachineMermaid(m: IrMachineSpec): string {
  const lines = [
    `    [*] --> ${m.initialState}`,
    ...m.transitions.map(
      (t) => `    ${t.fromState} --> ${t.toState}: ${t.event}`,
    ),
  ];
  return `stateDiagram-v2\n${lines.join("\n")}`;
}

function mermaidId(id: string): string {
  return id.replaceAll(/[:.-]/g, "_");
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
    const tsStr =
      col.enumValues && col.enumValues.length > 0
        ? ` (${col.enumValues.map((v) => `\`${v}\``).join(" | ")})`
        : "";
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

export interface AccessMatrixMarkdownConfig {
  readonly heading: string;
  readonly description: string;
  readonly kindColumnHeader: string;
  readonly columns: readonly {
    readonly field: string;
    readonly header: string;
  }[];
  readonly policies: readonly Readonly<Record<string, string | boolean>>[];
}

function yn(v: unknown): string {
  return v ? "Yes" : "No";
}

export function renderAccessMatrixMarkdownSection(
  cfg: AccessMatrixMarkdownConfig,
): string {
  const headerCells = [
    cfg.kindColumnHeader,
    ...cfg.columns.map((c) => c.header),
  ];
  const sepCells = headerCells.map(() => "---");
  const rows = cfg.policies.map((p) => {
    const cells = [
      `\`${String(p.kind)}\` (${String(p.label)})`,
      ...cfg.columns.map((c) => yn(p[c.field])),
    ];
    return `| ${cells.join(" | ")} |`;
  });
  return [
    cfg.heading,
    cfg.description,
    `| ${headerCells.join(" | ")} |\n|${sepCells.join("|")}|\n${rows.join("\n")}`,
  ].join("\n\n");
}

export interface EmitTopologyMarkdownOptions {
  readonly title?: string;
  readonly irDisplayPath?: string;
  readonly commandHint?: string;
  readonly orbitSectionHeading?: string;
  readonly extraSections?: readonly string[];
}

export function emitTopologyMarkdown(
  ir: OrbitFormalIr,
  options?: EmitTopologyMarkdownOptions,
): string {
  const title =
    options?.title ?? "# System Topology & Canonical Schema Catalog";
  const irPath = options?.irDisplayPath ?? "formal/ir.gen.json";
  const cmd = options?.commandHint ?? "mise run formal";
  const orbitHeading =
    options?.orbitSectionHeading ?? "Orbit ReBAC (`packages/orbit`)";

  const tiers: ReadonlyArray<readonly [IrNodeTier, string]> = [
    ["edge", "Edge"],
    ["app", "Workers"],
    ["orb", "Durable_Object_Orbs"],
    ["storage", "Object_Storage"],
    ["external", "External"],
  ];
  const tierSubgraphs = tiers.map(([tier, groupTitle]) => {
    const lines = ir.topology.nodes
      .filter((n) => n.tier === tier)
      .map((n) => `    ${mermaidId(n.id)}[${q(n.label)}]`);
    return `  subgraph ${groupTitle}\n${lines.join("\n")}\n  end`;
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

  const domainSections: string[] = [];
  const seenTables = new Set<string>();
  const orbitSchema = ir.schemas.find((s) => s.id === "orbit");
  if (orbitSchema) {
    for (const t of orbitSchema.tables) seenTables.add(t.name);
    domainSections.push(
      renderDomainSection(
        orbitHeading,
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

  const machineSections = ir.machines.map((m) => {
    const governsStr =
      m.governs.length > 0
        ? m.governs.map((g) => `\`${g.table}.${g.column}\``).join(", ")
        : "_logical lifecycle_";
    return `### ${m.name}\n\n- **Owning Orb:** \`${m.ownerOrb}\`\n- **Governs:** ${governsStr}\n- **Initial State:** \`${m.initialState}\`\n\n\`\`\`mermaid\n${renderMachineMermaid(m)}\n\`\`\``;
  });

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

  const totalOps = ir.operations.reduce((n, c) => n + c.mutations.length, 0);

  return `${[
    title,
    `> **AUTO-GENERATED** by \`${cmd}\` from pure Lean 4 Core (\`${irPath}\`). All ${ir.tables.length} SQLite tables (BCNF), ${ir.relations.length} typed intra-Orb relationships (\`SqlType\`-matched), ${ir.topology.edges.length} runtime edges, ${ir.topology.crossDbRefs.length} ownership-checked cross-DB refs, transitive zero-telemetry-loop, universal \`∀ tuples\` Zanzibar ReBAC proofs, ${ir.machines.length} domain state machines, and ${totalOps} verified Orb mutations are machine-checked with zero \`sorry\`s.`,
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
    ...(options?.extraSections ?? []),
  ].join("\n\n")}\n`;
}
