import { parseArgs } from "node:util";
import type { ScalarParam, SqlInspectResult } from "@harrhy/orbit/inspect";
import { formatBytes } from "@harrhy/orbit/std";
import {
  getAuthUrl,
  getSessionToken,
  loadConfig,
  type HarrhyAuthConfig,
} from "../config.ts";
import { truncate, wantsJson } from "../format.ts";
import { withHubOrbsRpc, withInfraOperatorRpc } from "../orb-rpc-client.ts";
import { ORB_CATALOG, type OrbCatalogEntry } from "@harrhy/spec/catalog";

export interface OrbIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const DEFAULT_IO: OrbIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

function topLevelCommandForCatalogOrb(entry: OrbCatalogEntry): string | null {
  if (entry.worker !== "hub" || !entry.callable) return null;
  if (entry.telemetryId === "fire") return null;
  if (entry.cliCommand) return entry.cliCommand;
  if (entry.instancing.kind === "singleton") return entry.telemetryId;
  return null;
}

const SHORTHAND_COMMANDS = ORB_CATALOG.map(topLevelCommandForCatalogOrb).filter(
  (name): name is string => name !== null,
);

interface OrbListEntry {
  nodeId: string;
  instances: string[];
  callable?: boolean;
}

interface OrbSummary {
  sizeBytes: number;
  alarmAt: number | null;
  tables: { name: string; rows: number }[];
  kv: { key: string; value: unknown }[];
}

interface TableRows {
  table: string;
  columns: string[];
  rows: unknown[][];
  total: number;
  offset: number;
  limit: number;
}

interface OrbOperationInfo {
  name: string;
  kind: "query" | "method" | "operation";
  readOnly: boolean;
  description: string;
  group?: string;
  inputSchema: Record<string, unknown>;
}

interface OrbOpsResponse {
  id: string;
  operations: OrbOperationInfo[];
}

const USAGE = `Usage: harrhy orb <command> [options]

Commands:
  list    [--json]                                                    List all Orbs and instances
  inspect <orb> [instance] [table] [--offset N] [--limit N] [--json]  Inspect Orb SQLite/KV summary or table rows
  sql     <orb> "<query>" [--instance I] [--param V...] [--limit N] [--write] [--dry-run] [--json]
  ops     <orb> [--instance <inst>] [--json]                          List callable operations & JSON Schema flags
  call    <orb> <op> [--instance <inst>] [--input '<json>' | --flags] Invoke an Orb operation

Shorthands:
  harrhy orb <orb> --help            Show operations & typed flags for <orb>
  harrhy orb <orb> <op> [--flags]    Invoke <op> on <orb>
  harrhy <${SHORTHAND_COMMANDS.join("|")}> <op> [--flags]

Compositional Code Mode (1 round-trip across multiple Orbs):
  harrhy eval --types [orb ...]      Print TypeScript definitions for \`orbs\`
  harrhy eval '<code>'               Run sandboxed JS/TS (read-only; add --write to mutate)
`;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function toCamelCase(flag: string): string {
  return flag.replace(/-([a-zA-Z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function toSnakeCase(flag: string): string {
  return flag.replace(/-/g, "_");
}

function toKebabCase(prop: string): string {
  return prop
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

function normalizeKey(key: string): string {
  return key.replace(/[-_]/g, "").toLowerCase();
}

type JsonSchemaPrimType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "array"
  | "object";

function resolveSchemaType(
  schema: Record<string, unknown> | undefined,
): JsonSchemaPrimType | undefined {
  if (!schema) return undefined;
  const rawType = schema.type;
  if (typeof rawType === "string" && rawType !== "null") {
    return rawType as JsonSchemaPrimType;
  }
  if (Array.isArray(rawType)) {
    const nonNull = rawType.find(
      (t): t is string => typeof t === "string" && t !== "null",
    );
    if (nonNull) return nonNull as JsonSchemaPrimType;
  }
  for (const key of ["anyOf", "oneOf"] as const) {
    const branches = schema[key];
    if (Array.isArray(branches)) {
      for (const b of branches) {
        if (isRecord(b)) {
          const resolved = resolveSchemaType(b);
          if (resolved) return resolved;
        }
      }
    }
  }
  if (Array.isArray(schema.enum)) {
    const sample = schema.enum.find((v) => v !== null && v !== undefined);
    if (typeof sample === "number") {
      return Number.isInteger(sample) ? "integer" : "number";
    }
    if (typeof sample === "boolean") return "boolean";
    if (typeof sample === "string") return "string";
  }
  if (isRecord(schema.properties)) return "object";
  if (isRecord(schema.items)) return "array";
  return undefined;
}

function matchPropertyKey(
  rawFlag: string,
  properties: Record<string, unknown>,
): string | undefined {
  if (Object.hasOwn(properties, rawFlag)) return rawFlag;
  const camel = toCamelCase(rawFlag);
  if (Object.hasOwn(properties, camel)) return camel;
  const snake = toSnakeCase(rawFlag);
  if (Object.hasOwn(properties, snake)) return snake;
  const targetNorm = normalizeKey(rawFlag);
  for (const key of Object.keys(properties)) {
    if (normalizeKey(key) === targetNorm) return key;
  }
  return undefined;
}

function coerceScalarValue(
  rawVal: string,
  flagLabel: string,
  schemaType: JsonSchemaPrimType | undefined,
): unknown {
  if (schemaType === "number" || schemaType === "integer") {
    if (rawVal.trim() === "") {
      throw new Error(`Invalid ${schemaType} for --${flagLabel}: "${rawVal}"`);
    }
    const n = Number(rawVal);
    if (!Number.isFinite(n)) {
      throw new Error(`Invalid ${schemaType} for --${flagLabel}: "${rawVal}"`);
    }
    if (schemaType === "integer" && !Number.isInteger(n)) {
      throw new Error(`Invalid integer for --${flagLabel}: "${rawVal}"`);
    }
    return n;
  }
  if (schemaType === "boolean") {
    const lower = rawVal.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
    throw new Error(`Invalid boolean for --${flagLabel}: "${rawVal}"`);
  }
  if (schemaType === "object") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawVal);
    } catch (err) {
      throw new Error(
        `Invalid JSON object for --${flagLabel}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
    if (!isRecord(parsed)) {
      throw new Error(`Expected JSON object for --${flagLabel}`);
    }
    return parsed;
  }
  return rawVal;
}

function parseArrayToken(
  rawVal: string,
  flagLabel: string,
  propSchema: Record<string, unknown> | undefined,
): unknown[] {
  const itemsSchema = isRecord(propSchema?.items)
    ? propSchema.items
    : undefined;
  const itemType = resolveSchemaType(itemsSchema);
  const trimmed = rawVal.trim();
  if (trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(
        `Invalid JSON array for --${flagLabel}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`Expected JSON array for --${flagLabel}`);
    }
    return parsed;
  }
  if (rawVal === "") return [];
  return rawVal
    .split(",")
    .map((part) => coerceScalarValue(part, flagLabel, itemType));
}

function looksLikeFlagToken(token: string): boolean {
  if (!token.startsWith("--")) return false;
  return token.length > 2;
}

export function parseArgsForSchema(
  argv: readonly string[],
  inputSchema: Record<string, unknown> = {},
): Record<string, unknown> {
  const properties = isRecord(inputSchema.properties)
    ? inputSchema.properties
    : {};
  const result: Record<string, unknown> = {};

  let i = 0;
  while (i < argv.length) {
    const token = argv[i]!;
    if (!token.startsWith("--") || token === "--") {
      throw new Error(`Unexpected argument: "${token}"`);
    }

    const eqIdx = token.indexOf("=");
    const rawName =
      eqIdx === -1 ? token.slice(2) : token.slice(2, Math.max(2, eqIdx));
    const inlineVal = eqIdx === -1 ? undefined : token.slice(eqIdx + 1);

    if (!rawName) {
      throw new Error(`Invalid flag: "${token}"`);
    }

    if (rawName === "input") {
      const jsonText = inlineVal ?? argv[++i];
      if (jsonText === undefined) {
        throw new Error("Missing JSON payload for --input");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch (err) {
        throw new Error(
          `Invalid JSON for --input: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        );
      }
      if (!isRecord(parsed)) {
        throw new Error("--input payload must be a JSON object");
      }
      Object.assign(result, parsed);
      i++;
      continue;
    }

    let matchedKey = matchPropertyKey(rawName, properties);
    let negatedBoolean = false;

    if (!matchedKey && rawName.startsWith("no-") && rawName.length > 3) {
      const stripped = rawName.slice(3);
      const candidateKey = matchPropertyKey(stripped, properties);
      if (candidateKey) {
        const candidateRaw = properties[candidateKey];
        const candidateSchema = isRecord(candidateRaw)
          ? candidateRaw
          : undefined;
        const candidateType = resolveSchemaType(candidateSchema);
        if (!candidateType || candidateType === "boolean") {
          matchedKey = candidateKey;
          negatedBoolean = true;
        }
      } else if (
        Object.keys(properties).length === 0 &&
        inlineVal === undefined
      ) {
        matchedKey = toCamelCase(stripped);
        negatedBoolean = true;
      }
    }

    const targetKey = matchedKey ?? rawName;
    const matchedRaw = matchedKey ? properties[matchedKey] : undefined;
    const propSchema = isRecord(matchedRaw) ? matchedRaw : undefined;
    const schemaType = negatedBoolean
      ? "boolean"
      : resolveSchemaType(propSchema);

    if (negatedBoolean) {
      if (inlineVal !== undefined) {
        throw new Error(`--${rawName} does not take a value`);
      }
      result[targetKey] = false;
      i++;
      continue;
    }

    if (schemaType === "boolean") {
      if (inlineVal !== undefined) {
        result[targetKey] = coerceScalarValue(inlineVal, rawName, "boolean");
        i++;
        continue;
      }
      const next = argv[i + 1];
      if (next === "true" || next === "false") {
        result[targetKey] = next === "true";
        i += 2;
        continue;
      }
      result[targetKey] = true;
      i++;
      continue;
    }

    if (schemaType === undefined && inlineVal === undefined) {
      const next = argv[i + 1];
      if (next === undefined || looksLikeFlagToken(next)) {
        result[targetKey] = true;
        i++;
        continue;
      }
    }

    let rawVal: string | undefined = inlineVal;
    if (rawVal === undefined) {
      const next = argv[i + 1];
      if (next === undefined || looksLikeFlagToken(next)) {
        throw new Error(`Missing value for --${rawName}`);
      }
      rawVal = next;
      i++;
    }

    if (schemaType === "array") {
      const items = parseArrayToken(rawVal, rawName, propSchema);
      const prev = Array.isArray(result[targetKey])
        ? (result[targetKey] as unknown[])
        : [];
      result[targetKey] = [...prev, ...items];
    } else {
      result[targetKey] = coerceScalarValue(rawVal, rawName, schemaType);
    }

    i++;
  }

  return result;
}

export function resolveCatalogOrb(input: string): OrbCatalogEntry | undefined {
  const q = input.trim().toLowerCase();
  if (!q) return undefined;

  const byCli = ORB_CATALOG.find(
    (o) =>
      o.cliCommand?.toLowerCase() === q ||
      o.cliAliases.some((a) => a.toLowerCase() === q),
  );
  if (byCli) return byCli;

  const exact =
    ORB_CATALOG.find((o) => o.telemetryId.toLowerCase() === q) ??
    ORB_CATALOG.find(
      (o) => o.pluginId !== null && o.pluginId.toLowerCase() === q,
    ) ??
    ORB_CATALOG.find((o) => o.nodeId.toLowerCase() === q) ??
    ORB_CATALOG.find(
      (o) => o.nodeId.replace(/^do:/i, "").toLowerCase() === q,
    ) ??
    ORB_CATALOG.find((o) => o.className.toLowerCase() === q);
  if (exact) return exact;

  const qNorm = normalizeKey(q);
  if (!qNorm) return undefined;

  const normalized = ORB_CATALOG.find((o) => {
    if (normalizeKey(o.telemetryId) === qNorm) return true;
    if (o.pluginId !== null && normalizeKey(o.pluginId) === qNorm) return true;
    const bareNode = o.nodeId.replace(/^do:/i, "");
    const withOrb = bareNode.replace(/Object$/i, "");
    const stem = bareNode.replace(/OrbObject$/i, "").replace(/Orb$/i, "");
    return (
      withOrb.toLowerCase() === q ||
      normalizeKey(withOrb) === qNorm ||
      stem.toLowerCase() === q ||
      normalizeKey(stem) === qNorm
    );
  });
  if (normalized) return normalized;

  if (q.length >= 3) {
    const prefixMatches = ORB_CATALOG.filter((o) => {
      const bareNode = o.nodeId.replace(/^do:/i, "");
      const stem = bareNode.replace(/OrbObject$/i, "").replace(/Orb$/i, "");
      return (
        o.telemetryId.toLowerCase().startsWith(q) ||
        (o.pluginId !== null && o.pluginId.toLowerCase().startsWith(q)) ||
        o.nodeId.toLowerCase().startsWith(q) ||
        bareNode.toLowerCase().startsWith(q) ||
        o.className.toLowerCase().startsWith(q) ||
        normalizeKey(stem).startsWith(qNorm)
      );
    });
    if (prefixMatches.length === 1) return prefixMatches[0];
  }

  return undefined;
}

async function orbFetch(
  cfg: HarrhyAuthConfig,
  io: OrbIo,
  path: string,
  body?: unknown,
): Promise<
  | { ok: boolean; status: number; data: unknown }
  | { authMissing: true }
  | { networkError: string }
> {
  const token = getSessionToken(cfg);
  if (!token) {
    io.stderr("Not signed in. Run `harrhy login`.\n");
    return { authMissing: true };
  }
  const hasBody = body !== undefined;
  try {
    const res = await fetch(`${getAuthUrl(cfg)}${path}`, {
      method: hasBody ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    let data: unknown = text;
    if (text.length > 0) {
      try {
        data = JSON.parse(text);
      } catch {
        // preserve raw text
      }
    } else {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return {
      networkError: err instanceof Error ? err.message : String(err),
    };
  }
}

function formatApiError(status: number, data: unknown): string {
  if (isRecord(data) && typeof data.error === "string" && data.error.trim()) {
    return `Orb API error (${status}): ${data.error}\n`;
  }
  const raw =
    typeof data === "string" && data.trim()
      ? data.trim().slice(0, 200)
      : `HTTP ${status}`;
  return `Orb API error (${status}): ${raw}\n`;
}

function normalizeOrbList(data: unknown): OrbListEntry[] {
  if (Array.isArray(data)) return data as OrbListEntry[];
  if (isRecord(data) && Array.isArray(data.orbs)) {
    return data.orbs as OrbListEntry[];
  }
  return [];
}

async function resolveOrbTarget(
  cfg: HarrhyAuthConfig,
  io: OrbIo,
  orbInput: string,
  explicitInstance?: string,
): Promise<{ nodeId: string; instance: string } | { exitCode: number }> {
  const entry = resolveCatalogOrb(orbInput);
  if (!entry) {
    io.stderr(`Unknown orb: ${orbInput}\n`);
    return { exitCode: 2 };
  }

  if (explicitInstance) {
    return { nodeId: entry.nodeId, instance: explicitInstance };
  }

  if (entry.instancing.kind === "singleton") {
    return { nodeId: entry.nodeId, instance: entry.instancing.name };
  }

  const res = await orbFetch(cfg, io, "/api/orbs");
  if ("authMissing" in res) return { exitCode: 3 };
  if ("networkError" in res) {
    io.stderr(`Orb network error: ${res.networkError}\n`);
    return { exitCode: 1 };
  }
  if (!res.ok) {
    io.stderr(formatApiError(res.status, res.data));
    return { exitCode: 1 };
  }

  const orbs = normalizeOrbList(res.data);
  const live = orbs.find((o) => o.nodeId === entry.nodeId);
  const firstInstance = live?.instances[0];
  if (!firstInstance) {
    io.stderr(
      `No live instances found for ${entry.nodeId}; specify --instance <inst>.\n`,
    );
    return { exitCode: 2 };
  }
  return {
    nodeId: entry.nodeId,
    instance: firstInstance,
  };
}

function formatTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const fmt = (cols: readonly string[]) =>
    cols
      .map((c, i) => (c ?? "").padEnd(widths[i] ?? 0))
      .join("  ")
      .trimEnd();
  const lines = [
    fmt(headers),
    widths.map((w) => "-".repeat(w)).join("  "),
    ...rows.map((r) => fmt(r)),
  ];
  return `${lines.join("\n")}\n`;
}

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "string") return truncate(v.replace(/\s+/g, " "), 48);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return truncate(JSON.stringify(v), 48);
}

function describeSchemaFlag(
  propName: string,
  propSchema: Record<string, unknown>,
  requiredSet: ReadonlySet<string>,
): { spec: string; detail: string } {
  const kebab = toKebabCase(propName);
  const schemaType = resolveSchemaType(propSchema) ?? "string";
  let valueHint = `<${schemaType}>`;
  if (Array.isArray(propSchema.enum) && propSchema.enum.length > 0) {
    valueHint = `<${propSchema.enum.map(String).join("|")}>`;
  } else if (schemaType === "boolean") {
    valueHint = `[--no-${kebab}]`;
  } else if (schemaType === "array") {
    const itemType =
      resolveSchemaType(
        isRecord(propSchema.items) ? propSchema.items : undefined,
      ) ?? "value";
    valueHint = `<${itemType},...>`;
  } else if (schemaType === "object") {
    valueHint = "<json>";
  }
  const spec =
    schemaType === "boolean"
      ? `--${kebab} ${valueHint}`
      : `--${kebab} ${valueHint}`;
  const parts: string[] = [];
  if (requiredSet.has(propName)) parts.push("(required)");
  if (typeof propSchema.description === "string" && propSchema.description) {
    parts.push(propSchema.description);
  }
  if (kebab !== propName) {
    parts.push(`[${propName}]`);
  }
  return { spec, detail: parts.join(" ") };
}

function renderOrbOpsHelp(
  orbLabel: string,
  nodeId: string,
  instance: string,
  opsData: OrbOpsResponse,
  filterOp?: string,
): string {
  const entry =
    resolveCatalogOrb(orbLabel) ?? ORB_CATALOG.find((o) => o.nodeId === nodeId);
  const shorthand = entry ? topLevelCommandForCatalogOrb(entry) : null;
  const invokePrefix = shorthand
    ? `harrhy ${shorthand}`
    : `harrhy orb ${orbLabel}`;
  const operations = (opsData.operations ?? []).filter((op) =>
    filterOp ? op.name === filterOp : true,
  );

  const lines: string[] = [
    `Usage: ${invokePrefix} <operation> [--instance <inst>] [--input '<json>' | --flags...] [--json]`,
    "",
    `Orb: ${opsData.id || nodeId} (instance: ${instance})`,
    "",
  ];

  if (operations.length === 0) {
    lines.push(
      filterOp
        ? `No operation named "${filterOp}" exposed on ${nodeId}.`
        : "No callable operations exposed on this Orb.",
    );
    return `${lines.join("\n")}\n`;
  }

  lines.push("Operations:");
  for (const op of operations) {
    const tags = [
      op.kind,
      op.readOnly ? "read-only" : "mutating",
      ...(op.group ? [op.group] : []),
    ].join(", ");
    const desc = op.description ? ` — ${op.description}` : "";
    lines.push(`  ${op.name} [${tags}]${desc}`);

    const schema = isRecord(op.inputSchema) ? op.inputSchema : {};
    const props = isRecord(schema.properties) ? schema.properties : {};
    const requiredSet = new Set(
      Array.isArray(schema.required)
        ? schema.required.filter((r): r is string => typeof r === "string")
        : [],
    );
    const propEntries = Object.entries(props);
    if (propEntries.length > 0) {
      const renderedFlags = propEntries.map(([name, rawProp]) =>
        describeSchemaFlag(name, isRecord(rawProp) ? rawProp : {}, requiredSet),
      );
      const pad = Math.max(24, ...renderedFlags.map((f) => f.spec.length + 2));
      for (const f of renderedFlags) {
        lines.push(
          f.detail ? `    ${f.spec.padEnd(pad)} ${f.detail}` : `    ${f.spec}`,
        );
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

interface ExtractedCallArgs {
  orbName?: string;
  opName?: string;
  instance?: string;
  json: boolean;
  help: boolean;
  schemaArgv: string[];
}

function extractCallArgs(
  args: readonly string[],
): ExtractedCallArgs | { error: string } {
  let orbName: string | undefined;
  let opName: string | undefined;
  let instance: string | undefined;
  let json = false;
  let help = false;
  const schemaArgv: string[] = [];

  let i = 0;
  while (i < args.length) {
    const token = args[i]!;
    if (token === "--json") {
      json = true;
      i++;
      continue;
    }
    if (token === "--help" || token === "-h") {
      help = true;
      i++;
      continue;
    }
    if (token === "--instance" || token === "-i") {
      const val = args[i + 1];
      if (!val) return { error: `Missing value for ${token}` };
      instance = val;
      i += 2;
      continue;
    }
    if (token.startsWith("--instance=")) {
      instance = token.slice("--instance=".length);
      i++;
      continue;
    }
    if (token.startsWith("-i=")) {
      instance = token.slice("-i=".length);
      i++;
      continue;
    }
    if (token === "--input" && opName !== undefined) {
      schemaArgv.push(token);
      if (i + 1 < args.length) {
        schemaArgv.push(args[i + 1]!);
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (!token.startsWith("-") && orbName === undefined) {
      orbName = token;
      i++;
      continue;
    }
    if (
      !token.startsWith("-") &&
      opName === undefined &&
      schemaArgv.length === 0
    ) {
      opName = token;
      i++;
      continue;
    }
    schemaArgv.push(token);
    i++;
  }

  return { orbName, opName, instance, json, help, schemaArgv };
}

function usesOnlyDirectInput(schemaArgv: readonly string[]): boolean {
  if (schemaArgv.length === 0) return true;
  if (schemaArgv.length === 1 && schemaArgv[0]!.startsWith("--input=")) {
    return true;
  }
  if (schemaArgv.length === 2 && schemaArgv[0] === "--input") {
    return true;
  }
  return false;
}

async function executeOrbCall(
  cfg: HarrhyAuthConfig,
  io: OrbIo,
  extracted: ExtractedCallArgs,
  requireOp: boolean,
): Promise<number> {
  if (!extracted.orbName) {
    io.stderr(`Missing <orb>.\n\n${USAGE}`);
    return 2;
  }
  if (requireOp && !extracted.opName && !extracted.help) {
    io.stderr(
      "Missing <op>. Usage: harrhy orb call <orb> <op> [--instance <inst>] [--input '<json>' | --flag val ...] [--json]\n",
    );
    return 2;
  }

  const target = await resolveOrbTarget(
    cfg,
    io,
    extracted.orbName,
    extracted.instance,
  );
  if ("exitCode" in target) return target.exitCode;
  const { nodeId, instance } = target;
  const basePath = `/api/orbs/${encodeURIComponent(nodeId)}/${encodeURIComponent(instance)}`;

  if (extracted.help || !extracted.opName) {
    const opsRes = await orbFetch(cfg, io, `${basePath}/ops`);
    if ("authMissing" in opsRes) return 3;
    if ("networkError" in opsRes) {
      io.stderr(`Orb network error: ${opsRes.networkError}\n`);
      return 1;
    }
    if (!opsRes.ok) {
      io.stderr(formatApiError(opsRes.status, opsRes.data));
      return 1;
    }
    if (wantsJson(extracted.json) && !extracted.help) {
      io.stdout(`${JSON.stringify(opsRes.data, null, 2)}\n`);
    } else {
      io.stdout(
        renderOrbOpsHelp(
          extracted.orbName,
          nodeId,
          instance,
          (isRecord(opsRes.data)
            ? opsRes.data
            : { id: nodeId, operations: [] }) as unknown as OrbOpsResponse,
          extracted.opName,
        ),
      );
    }
    return 0;
  }

  let opSchema: Record<string, unknown> = {};
  if (!usesOnlyDirectInput(extracted.schemaArgv)) {
    const opsRes = await orbFetch(cfg, io, `${basePath}/ops`);
    if ("authMissing" in opsRes) return 3;
    if ("networkError" in opsRes) {
      io.stderr(`Orb network error: ${opsRes.networkError}\n`);
      return 1;
    }
    if (!opsRes.ok) {
      io.stderr(formatApiError(opsRes.status, opsRes.data));
      return 1;
    }
    const operations =
      isRecord(opsRes.data) && Array.isArray(opsRes.data.operations)
        ? (opsRes.data.operations as OrbOperationInfo[])
        : [];
    const found = operations.find((o) => o.name === extracted.opName);
    if (found && isRecord(found.inputSchema)) {
      opSchema = found.inputSchema;
    }
  }

  let payload: Record<string, unknown>;
  try {
    payload = parseArgsForSchema(extracted.schemaArgv, opSchema);
  } catch (err) {
    io.stderr(
      `Invalid arguments: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 2;
  }

  const callRes = await orbFetch(
    cfg,
    io,
    `${basePath}/call/${encodeURIComponent(extracted.opName)}`,
    payload,
  );
  if ("authMissing" in callRes) return 3;
  if ("networkError" in callRes) {
    io.stderr(`Orb network error: ${callRes.networkError}\n`);
    return 1;
  }
  if (!callRes.ok) {
    io.stderr(formatApiError(callRes.status, callRes.data));
    return 1;
  }
  if (isRecord(callRes.data) && callRes.data.ok === false) {
    const errMsg =
      typeof callRes.data.error === "string"
        ? callRes.data.error
        : "operation failed";
    io.stderr(`Orb error: ${errMsg}\n`);
    return 1;
  }

  const callData = callRes.data;
  const resultValue =
    isRecord(callData) && callData.ok === true
      ? "result" in callData
        ? callData.result
        : undefined
      : callData;

  if (wantsJson(extracted.json)) {
    io.stdout(
      `${JSON.stringify(resultValue === undefined ? { ok: true } : resultValue, null, 2)}\n`,
    );
    return 0;
  }

  if (resultValue === undefined) {
    io.stdout("OK\n");
  } else if (typeof resultValue === "string") {
    io.stdout(resultValue.endsWith("\n") ? resultValue : `${resultValue}\n`);
  } else {
    io.stdout(`${JSON.stringify(resultValue, null, 2)}\n`);
  }
  return 0;
}

export async function runOrb(
  argv: string[],
  options?: { cfg?: HarrhyAuthConfig; io?: OrbIo },
): Promise<number> {
  const cfg = options?.cfg ?? loadConfig();
  const io = options?.io ?? DEFAULT_IO;

  const [sub, ...rest] = argv;
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    io.stdout(USAGE);
    return 0;
  }

  if (sub === "list" || sub === "ls") {
    let json = false;
    try {
      const parsed = parseArgs({
        args: rest,
        options: {
          json: { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.stdout(USAGE);
        return 0;
      }
      json = parsed.values.json;
    } catch (err) {
      io.stderr(
        `${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`,
      );
      return 2;
    }

    const res = await orbFetch(cfg, io, "/api/orbs");
    if ("authMissing" in res) return 3;
    if ("networkError" in res) {
      io.stderr(`Orb network error: ${res.networkError}\n`);
      return 1;
    }
    if (!res.ok) {
      io.stderr(formatApiError(res.status, res.data));
      return 1;
    }

    const orbs = normalizeOrbList(res.data);
    if (wantsJson(json)) {
      io.stdout(`${JSON.stringify({ orbs }, null, 2)}\n`);
      return 0;
    }

    if (orbs.length === 0) {
      io.stdout("No orbs found.\n");
      return 0;
    }
    io.stdout(
      formatTable(
        ["NODE ID", "CALLABLE", "INSTANCES"],
        orbs.map((o) => [
          o.nodeId,
          o.callable === undefined ? "-" : o.callable ? "yes" : "no",
          o.instances.join(", ") || "(none)",
        ]),
      ),
    );
    return 0;
  }

  if (sub === "inspect") {
    let values: {
      instance?: string;
      offset?: string;
      limit?: string;
      json?: boolean;
      help?: boolean;
    };
    let positionals: string[];
    try {
      const parsed = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          instance: { type: "string", short: "i" },
          offset: { type: "string" },
          limit: { type: "string" },
          json: { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      values = parsed.values;
      positionals = parsed.positionals;
    } catch (err) {
      io.stderr(
        `${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`,
      );
      return 2;
    }

    if (values.help) {
      io.stdout(USAGE);
      return 0;
    }

    const orbInput = positionals[0];
    if (!orbInput) {
      io.stderr(
        "Missing <orb>. Usage: harrhy orb inspect <orb> [instance] [table] [--offset N] [--limit N] [--json]\n",
      );
      return 2;
    }

    const explicitInstance = values.instance ?? positionals[1];
    const table = values.instance ? positionals[1] : positionals[2];

    const offset = values.offset !== undefined ? Number(values.offset) : 0;
    const limit = values.limit !== undefined ? Number(values.limit) : 50;
    if (!Number.isInteger(offset) || offset < 0) {
      io.stderr(`Invalid --offset: ${values.offset}\n`);
      return 2;
    }
    if (!Number.isInteger(limit) || limit < 1) {
      io.stderr(`Invalid --limit: ${values.limit}\n`);
      return 2;
    }

    const target = await resolveOrbTarget(cfg, io, orbInput, explicitInstance);
    if ("exitCode" in target) return target.exitCode;
    const { nodeId, instance } = target;

    const base = `/api/orbs/${encodeURIComponent(nodeId)}/${encodeURIComponent(instance)}`;
    const path = table
      ? `${base}/tables/${encodeURIComponent(table)}?offset=${offset}&limit=${limit}`
      : base;

    const res = await orbFetch(cfg, io, path);
    if ("authMissing" in res) return 3;
    if ("networkError" in res) {
      io.stderr(`Orb network error: ${res.networkError}\n`);
      return 1;
    }
    if (!res.ok) {
      io.stderr(formatApiError(res.status, res.data));
      return 1;
    }

    if (wantsJson(values.json)) {
      io.stdout(`${JSON.stringify(res.data, null, 2)}\n`);
      return 0;
    }

    if (!table) {
      const summary = res.data as OrbSummary;
      const alarmStr = summary.alarmAt
        ? new Date(summary.alarmAt).toISOString()
        : "none";
      io.stdout(
        `Orb: ${nodeId} (${instance})   Size: ${formatBytes(summary.sizeBytes)}   Alarm: ${alarmStr}\n`,
      );
      if (summary.tables?.length) {
        io.stdout("\n");
        io.stdout(
          formatTable(
            ["TABLE", "ROWS"],
            summary.tables.map((t) => [t.name, String(t.rows)]),
          ),
        );
      } else {
        io.stdout("\nNo SQLite tables.\n");
      }
      if (summary.kv?.length) {
        io.stdout("\nKV:\n");
        io.stdout(
          formatTable(
            ["KEY", "VALUE"],
            summary.kv.map((entry) => [entry.key, formatCell(entry.value)]),
          ),
        );
      }
      return 0;
    }

    const tableRows = res.data as TableRows;
    io.stdout(
      `Table: ${tableRows.table} (${tableRows.rows.length} of ${tableRows.total} rows, offset ${tableRows.offset})\n\n`,
    );
    if (!tableRows.columns.length || !tableRows.rows.length) {
      io.stdout("No rows.\n");
      return 0;
    }
    io.stdout(
      formatTable(
        tableRows.columns,
        tableRows.rows.map((r) => r.map((cell) => formatCell(cell))),
      ),
    );
    return 0;
  }

  if (sub === "ops") {
    let values: { instance?: string; json?: boolean; help?: boolean };
    let positionals: string[];
    try {
      const parsed = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          instance: { type: "string", short: "i" },
          json: { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      values = parsed.values;
      positionals = parsed.positionals;
    } catch (err) {
      io.stderr(
        `${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`,
      );
      return 2;
    }

    if (values.help && !positionals[0]) {
      io.stdout(USAGE);
      return 0;
    }

    const orbInput = positionals[0];
    if (!orbInput) {
      io.stderr(
        "Missing <orb>. Usage: harrhy orb ops <orb> [--instance <inst>] [--json]\n",
      );
      return 2;
    }

    const explicitInstance = values.instance ?? positionals[1];
    const target = await resolveOrbTarget(cfg, io, orbInput, explicitInstance);
    if ("exitCode" in target) return target.exitCode;
    const { nodeId, instance } = target;

    const res = await orbFetch(
      cfg,
      io,
      `/api/orbs/${encodeURIComponent(nodeId)}/${encodeURIComponent(instance)}/ops`,
    );
    if ("authMissing" in res) return 3;
    if ("networkError" in res) {
      io.stderr(`Orb network error: ${res.networkError}\n`);
      return 1;
    }
    if (!res.ok) {
      io.stderr(formatApiError(res.status, res.data));
      return 1;
    }

    if (wantsJson(values.json) && !values.help) {
      io.stdout(`${JSON.stringify(res.data, null, 2)}\n`);
      return 0;
    }

    io.stdout(
      renderOrbOpsHelp(
        orbInput,
        nodeId,
        instance,
        (isRecord(res.data)
          ? res.data
          : { id: nodeId, operations: [] }) as unknown as OrbOpsResponse,
      ),
    );
    return 0;
  }

  if (sub === "sql") {
    let values: {
      instance?: string;
      param?: string[];
      limit?: string;
      write: boolean;
      "dry-run": boolean;
      json: boolean;
      help: boolean;
    };
    let positionals: string[];
    try {
      const parsed = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          instance: { type: "string", short: "i" },
          param: { type: "string", short: "p", multiple: true },
          limit: { type: "string", short: "l" },
          write: { type: "boolean", default: false },
          "dry-run": { type: "boolean", default: false },
          json: { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      values = parsed.values;
      positionals = parsed.positionals;
    } catch (err) {
      io.stderr(
        `${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`,
      );
      return 2;
    }

    if (values.help || positionals.length < 2) {
      io.stderr(
        'Usage: harrhy orb sql <orb> "<query>" [--instance <inst>] [--param <v>...] [--limit N] [--write] [--dry-run] [--json]\n',
      );
      return values.help ? 0 : 2;
    }

    const [orbInput, querySql] = positionals;
    const params: ScalarParam[] = (values.param ?? []).map((raw) => {
      if (raw === "null") return null;
      if (raw === "true") return true;
      if (raw === "false") return false;
      if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
      return raw;
    });
    const limit = values.limit ? Number(values.limit) : undefined;
    const query = {
      kind: "sql" as const,
      sql: querySql!,
      params: params.length > 0 ? params : undefined,
      limit: Number.isFinite(limit) ? limit : undefined,
      allowWrite: values.write || values["dry-run"],
      dryRun: values["dry-run"],
    };

    const lowerOrb = orbInput!.trim().toLowerCase();
    const isInfraTarget =
      lowerOrb === "infra" ||
      lowerOrb === "do:infraorbobject" ||
      lowerOrb === "infraorbobject" ||
      lowerOrb === "telemetry";

    try {
      let result: SqlInspectResult;
      if (isInfraTarget) {
        result = (await withInfraOperatorRpc(cfg, (rpc) =>
          rpc.inspectOrb(query),
        )) as SqlInspectResult;
      } else {
        const target = await resolveOrbTarget(
          cfg,
          io,
          orbInput!,
          values.instance,
        );
        if ("exitCode" in target) return target.exitCode;
        result = (await withHubOrbsRpc(cfg, (rpc) =>
          rpc.inspect(target.nodeId, target.instance, query),
        )) as SqlInspectResult;
      }

      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify(result, null, 2)}\n`);
        return 0;
      }

      if (result.columns.length > 0) {
        const widths = result.columns.map((c, idx) =>
          Math.min(
            48,
            Math.max(
              c.length,
              ...result.rows.map((r) => String(r[idx] ?? "NULL").length),
            ),
          ),
        );
        const header = result.columns
          .map((c, idx) => c.padEnd(widths[idx]!))
          .join("  ");
        io.stdout(`${header}\n`);
        io.stdout(`${widths.map((w) => "-".repeat(w)).join("  ")}\n`);
        for (const row of result.rows) {
          const line = row
            .map((cell, idx) =>
              truncate(
                cell === null ? "NULL" : String(cell),
                widths[idx]!,
              ).padEnd(widths[idx]!),
            )
            .join("  ");
          io.stdout(`${line}\n`);
        }
      }
      const meta = [
        `${result.rows.length} row(s)`,
        result.rowsWritten > 0 ? `${result.rowsWritten} written` : null,
        result.dryRun ? "DRY RUN (rolled back)" : null,
        result.truncated ? "truncated" : null,
        `${result.durationMs}ms`,
      ]
        .filter(Boolean)
        .join(", ");
      io.stderr(`(${meta})\n`);
      return 0;
    } catch (err) {
      io.stderr(
        `SQL query failed: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "call") {
    const extracted = extractCallArgs(rest);
    if ("error" in extracted) {
      io.stderr(`${extracted.error}\n`);
      return 2;
    }
    if (extracted.help && !extracted.orbName) {
      io.stdout(USAGE);
      return 0;
    }
    return executeOrbCall(cfg, io, extracted, true);
  }

  // Shorthand: `harrhy orb <orb> --help` / `harrhy orb <orb> <op> ...` / `harrhy <alias> ...`
  const extracted = extractCallArgs(argv);
  if ("error" in extracted) {
    io.stderr(`${extracted.error}\n`);
    return 2;
  }
  return executeOrbCall(cfg, io, extracted, false);
}
