import { Host, Runtime, formatLocation, type Json } from "psychoscript";
import type { OrbManifest, OrbOperationDescriptor } from "./rpc.ts";

export { Host } from "psychoscript";

export interface OrbEvalTarget {
  /** JS identifier exposed on the `orbs` global (e.g. "catalog", "feedSource"). */
  readonly key: string;
  /** Canonical nodeId (e.g. "do:CatalogOrbObject"). */
  readonly nodeId: string;
  readonly label: string;
  readonly instancing: "singleton" | "multi";
  readonly defaultInstance?: string;
  readonly instances: readonly string[];
  readonly manifest: OrbManifest;
  invoke(instance: string, op: string, input: unknown): Promise<unknown>;
}

export interface OrbEvalBudget {
  /** Maximum total calls allowed across all tracked operations (e.g. `orbs.*` + `api.get()`). */
  readonly maxCalls?: number;
  /** Absolute wall-clock deadline (`Date.now() + timeoutMs`). */
  readonly deadlineMs?: number;
  /**
   * Called before each `orbs.*` invocation. Should enforce the shared call limit
   * and wall-clock deadline, throwing `Host.fail(...)` when exhausted.
   */
  consumeCall?(kind: "orb" | "api"): void;
}

export interface EvalBudget extends OrbEvalBudget {
  readonly maxCalls: number;
  readonly timeoutMs: number;
  readonly deadlineMs: number;
  readonly orbCalls: number;
  readonly apiCalls: number;
  readonly totalCalls: number;
  /** Remaining wall-clock milliseconds (>= 0). */
  remainingMs(): number;
  consumeCall(kind: "orb" | "api"): void;
  /**
   * Returns an `AbortSignal` that aborts when the remaining wall-clock budget
   * expires or when `abort()` is called (or throws `Host.fail("Timeout", ...)`
   * if already expired).
   */
  createAbortSignal(): AbortSignal;
  /** Cancels any in-flight subrequests tied to this execution budget. */
  abort(reason?: unknown): void;
}

export interface OrbEvalOptions {
  /** Allow mutating operations (`readOnly === false`). Defaults to `false`. */
  readonly allowWrite?: boolean;
  /** Optional JSON-serializable input bound as top-level `input`. */
  readonly input?: unknown;
  /** Wall-clock timeout in ms (clamped to 100..30_000, default 10_000). */
  readonly timeoutMs?: number;
  /** Max UTF-8 bytes for result + logs (clamped to 1024..4_000_000, default 1_000_000). */
  readonly maxOutputBytes?: number;
  /** Max total orb operation invocations allowed in one execution. */
  readonly maxOrbCalls?: number;
  /** Optional shared call & wall-clock deadline budget across `orbs.*` and extra globals. */
  readonly budget?: OrbEvalBudget;
  /** Additional sandbox globals exposed alongside `orbs` (e.g. `api` in Code Mode MCP). */
  readonly extraGlobals?: Readonly<Record<string, unknown>>;
}

export interface OrbEvalError {
  readonly kind: string;
  readonly message: string;
  readonly location?: string;
  readonly suggestions?: readonly string[];
}

export interface OrbEvalResult {
  readonly ok: boolean;
  readonly value?: unknown;
  readonly error?: OrbEvalError;
  readonly logs: readonly string[];
  readonly truncated?: boolean;
  readonly stats: {
    readonly durationMs: number;
    readonly orbCalls: number;
    readonly writeEnabled: boolean;
  };
}

const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 10_000;

const MIN_OUTPUT_BYTES = 1_024;
const MAX_OUTPUT_BYTES = 4_000_000;
const DEFAULT_OUTPUT_BYTES = 1_000_000;
const MAX_ERROR_MESSAGE_CHARS = 2_000;

function clamp(
  n: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/**
 * Normalizes line endings to LF and guarantees a trailing newline when non-empty
 * so single-line scripts or trailing `// comment` lines without a newline never
 * break parsing or comment termination. Preserves 1-based line numbers.
 */
function normalizeEvalSource(code: string): string {
  if (code.length === 0) return code;
  const normalized = code.replace(/\r\n?/g, "\n");
  return normalized.endsWith("\n") ? normalized : `${normalized}\n`;
}

/**
 * Creates a unified call & wall-clock deadline budget shared across `orbs.*`
 * and caller-provided globals (such as `api.get()` in Code Mode MCP).
 */
export function createEvalBudget(options: {
  readonly maxCalls: number;
  readonly timeoutMs: number;
  readonly scopeLabel?: string;
}): EvalBudget {
  const maxCalls = Math.max(
    0,
    Number.isFinite(options.maxCalls) ? Math.floor(options.maxCalls) : 0,
  );
  const timeoutMs = clamp(
    options.timeoutMs,
    DEFAULT_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );
  const deadlineMs = Date.now() + timeoutMs;
  const scopeLabel = options.scopeLabel ?? "orbs + api.get";
  const controller = new AbortController();
  let orbCalls = 0;
  let apiCalls = 0;

  function remainingMs(): number {
    return Math.max(0, deadlineMs - Date.now());
  }

  function consumeCall(kind: "orb" | "api"): void {
    if (remainingMs() <= 0 || controller.signal.aborted) {
      throw Host.fail(
        "Timeout",
        `Timeout: execution deadline of ${timeoutMs}ms exceeded.`,
        ["Narrow the query or split work into smaller execute calls."],
      );
    }
    if (orbCalls + apiCalls >= maxCalls) {
      throw Host.fail(
        "CallLimitExceeded",
        `CallLimitExceeded: exceeded shared budget of ${maxCalls} calls (${scopeLabel})`,
        [
          "Reduce or batch orbs.* / api.get() calls to stay within the per-execution budget.",
        ],
      );
    }
    if (kind === "orb") {
      orbCalls += 1;
    } else {
      apiCalls += 1;
    }
  }

  function createAbortSignal(): AbortSignal {
    const remaining = remainingMs();
    if (remaining <= 0 || controller.signal.aborted) {
      throw Host.fail(
        "Timeout",
        `Timeout: execution deadline of ${timeoutMs}ms exceeded.`,
        ["Narrow the query or split work into smaller execute calls."],
      );
    }
    return AbortSignal.any([controller.signal, AbortSignal.timeout(remaining)]);
  }

  function abort(reason?: unknown): void {
    if (!controller.signal.aborted) {
      controller.abort(
        reason ?? new DOMException("Execution ended.", "TimeoutError"),
      );
    }
  }

  return {
    maxCalls,
    timeoutMs,
    deadlineMs,
    get orbCalls() {
      return orbCalls;
    },
    get apiCalls() {
      return apiCalls;
    },
    get totalCalls() {
      return orbCalls + apiCalls;
    },
    remainingMs,
    consumeCall,
    createAbortSignal,
    abort,
  };
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = Array.from({ length: n + 1 }, () => 0);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n]!;
}

function closestNames(
  needle: string,
  candidates: readonly string[],
  limit = 3,
): string[] {
  const lower = needle.toLowerCase();
  return candidates
    .map((name) => ({
      name,
      dist: levenshtein(lower, name.toLowerCase()),
      contains:
        name.toLowerCase().includes(lower) ||
        lower.includes(name.toLowerCase()),
    }))
    .filter(
      (entry) =>
        entry.contains ||
        entry.dist <= Math.max(3, Math.floor(needle.length / 2)),
    )
    .toSorted((a, b) =>
      a.contains === b.contains ? a.dist - b.dist : a.contains ? -1 : 1,
    )
    .slice(0, limit)
    .map((entry) => entry.name);
}

function describeOrbForHelp(target: OrbEvalTarget, instance?: string) {
  return {
    key: target.key,
    nodeId: target.nodeId,
    label: target.label,
    instancing: target.instancing,
    ...(instance ? { instance } : { instances: [...target.instances] }),
    operations: target.manifest.operations.map((op) => ({
      name: op.name,
      kind: op.kind,
      readOnly: op.readOnly,
      description: op.description,
      ...(op.group ? { group: op.group } : {}),
    })),
  };
}

function invokeWithSignal(
  target: OrbEvalTarget,
  instance: string,
  op: string,
  rawInput: unknown,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<unknown> {
  if (signal.aborted) {
    return Promise.reject(
      Host.fail(
        "Timeout",
        `Timeout: execution deadline of ${timeoutMs}ms exceeded.`,
        ["Narrow the query or split work into smaller execute calls."],
      ),
    );
  }
  return new Promise<unknown>((resolve, reject) => {
    const onAbort = () => {
      reject(
        Host.fail(
          "Timeout",
          `Timeout: ${target.key}.${op}() exceeded the remaining execution deadline.`,
          ["Narrow the query or split work into smaller execute calls."],
        ),
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });
    target.invoke(instance, op, rawInput).then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function buildOpFn(
  target: OrbEvalTarget,
  instance: string,
  op: OrbOperationDescriptor,
  allowWrite: boolean,
  consumeOrbCall: () => void,
  getSignal: () => AbortSignal,
  timeoutMs: number,
) {
  return Host.fn(
    async (args) => {
      if (!allowWrite && !op.readOnly) {
        throw Host.fail(
          "WriteBlocked",
          `Operation "${target.key}.${op.name}" is mutating and blocked in read-only mode.`,
          ["Re-run with --write to allow mutating operations."],
        );
      }
      consumeOrbCall();
      const rawInput = args.length > 0 && args[0] !== undefined ? args[0] : {};
      return await invokeWithSignal(
        target,
        instance,
        op.name,
        rawInput,
        getSignal(),
        timeoutMs,
      );
    },
    { type: "async" },
  );
}

function buildInstanceObject(
  target: OrbEvalTarget,
  instance: string,
  allowWrite: boolean,
  consumeOrbCall: () => void,
  getSignal: () => AbortSignal,
  timeoutMs: number,
): Record<string, unknown> {
  const handle: Record<string, unknown> = {
    help: Host.fn(() => describeOrbForHelp(target, instance), {
      type: "sync",
    }),
  };
  for (const op of target.manifest.operations) {
    handle[op.name] = buildOpFn(
      target,
      instance,
      op,
      allowWrite,
      consumeOrbCall,
      getSignal,
      timeoutMs,
    );
  }
  return handle;
}

function buildInstanceNamespace(
  target: OrbEvalTarget,
  instance: string,
  allowWrite: boolean,
  consumeOrbCall: () => void,
  getSignal: () => AbortSignal,
  timeoutMs: number,
) {
  const opsByName = new Map<string, OrbOperationDescriptor>();
  for (const op of target.manifest.operations) {
    opsByName.set(op.name, op);
  }
  const opNames = [...opsByName.keys()];

  return Host.namespace({
    keys: (path) => (path.length === 0 ? ["help", ...opNames] : []),
    resolve: (path) => {
      if (path.length !== 1) {
        return Host.missing(`Unknown path "${target.key}.${path.join(".")}"`, [
          `Run 'harrhy eval --types ${target.key}' to see available operations.`,
        ]);
      }
      const opName = path[0]!;
      if (opName === "help") {
        return Host.fn(() => describeOrbForHelp(target, instance), {
          type: "sync",
        });
      }
      const op = opsByName.get(opName);
      if (!op) {
        const matches = closestNames(opName, opNames);
        const suggestions = [
          ...(matches.length > 0
            ? [`Did you mean: ${matches.join(", ")}?`]
            : []),
          `Run 'harrhy eval --types ${target.key}' or call orbs.${target.key}.help() to inspect operations.`,
        ];
        return Host.missing(
          `Unknown operation "${opName}" on orb "${target.key}"`,
          suggestions,
        );
      }

      return buildOpFn(
        target,
        instance,
        op,
        allowWrite,
        consumeOrbCall,
        getSignal,
        timeoutMs,
      );
    },
  });
}

function toJsonSafe(value: unknown): Json {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value)) as Json;
  } catch {
    return null;
  }
}

/**
 * Executes a sandboxed JavaScript / erasable TypeScript program against a set
 * of Orb targets using Psychoscript.
 *
 * Security guarantees:
 * - Zero ambient I/O (no `fetch`, `fs`, `process`, `eval`, or timers).
 * - Read-only by default: operations with `readOnly: false` are rejected before
 *   reaching the Orb unless `options.allowWrite === true`.
 * - Bounded by `timeoutMs` and `maxOutputBytes`.
 */
export async function evalOrbsScript(
  code: string,
  targets: readonly OrbEvalTarget[],
  options: OrbEvalOptions = {},
): Promise<OrbEvalResult> {
  const allowWrite = options.allowWrite === true;
  const timeoutMs = clamp(
    options.timeoutMs,
    DEFAULT_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );
  const maxOutputBytes = clamp(
    options.maxOutputBytes,
    DEFAULT_OUTPUT_BYTES,
    MIN_OUTPUT_BYTES,
    MAX_OUTPUT_BYTES,
  );

  const startedAt = Date.now();
  let orbCalls = 0;
  const maxOrbCalls =
    typeof options.maxOrbCalls === "number" &&
    Number.isFinite(options.maxOrbCalls) &&
    options.maxOrbCalls >= 0
      ? Math.floor(options.maxOrbCalls)
      : undefined;
  const budget = options.budget;
  const consumeOrbCall = () => {
    if (budget?.consumeCall) {
      budget.consumeCall("orb");
      orbCalls += 1;
      return;
    }
    if (budget?.deadlineMs !== undefined && Date.now() >= budget.deadlineMs) {
      throw Host.fail(
        "Timeout",
        `Timeout: execution deadline of ${timeoutMs}ms exceeded.`,
        ["Narrow the query or split work into smaller execute calls."],
      );
    }
    const effectiveMax = budget?.maxCalls ?? maxOrbCalls;
    if (effectiveMax !== undefined && orbCalls >= effectiveMax) {
      throw Host.fail(
        "CallLimitExceeded",
        `CallLimitExceeded: exceeded max ${effectiveMax} orb calls in one execution.`,
        [
          "Reduce or batch orbs.* calls to stay within the per-execution budget.",
        ],
      );
    }
    orbCalls += 1;
  };

  const runtimeTimeoutMs =
    budget?.deadlineMs !== undefined
      ? Math.max(1, Math.min(timeoutMs, budget.deadlineMs - startedAt))
      : timeoutMs;

  const hasBudgetSignal =
    budget !== undefined &&
    "createAbortSignal" in budget &&
    typeof (budget as Partial<EvalBudget>).createAbortSignal === "function";
  const localController = new AbortController();
  const localTimer = setTimeout(() => {
    localController.abort(
      new DOMException(
        `Timeout: execution deadline of ${timeoutMs}ms exceeded.`,
        "TimeoutError",
      ),
    );
  }, runtimeTimeoutMs);
  localTimer.unref?.();

  const getSignal = (): AbortSignal => {
    if (hasBudgetSignal) {
      return (budget as EvalBudget).createAbortSignal();
    }
    return localController.signal;
  };

  const orbsGlobal: Record<string, unknown> = {
    help: Host.fn(() => targets.map((t) => describeOrbForHelp(t)), {
      type: "sync",
    }),
  };

  for (const target of targets) {
    if (target.instancing === "singleton") {
      const instance = target.defaultInstance ?? target.instances[0];
      if (!instance) continue;
      orbsGlobal[target.key] = buildInstanceNamespace(
        target,
        instance,
        allowWrite,
        consumeOrbCall,
        getSignal,
        timeoutMs,
      );
    } else {
      const allowed = new Set(target.instances);
      orbsGlobal[target.key] = Host.fn(
        (args) => {
          const requested =
            typeof args[0] === "string" && args[0].trim().length > 0
              ? args[0].trim()
              : target.instances.length === 1
                ? target.instances[0]
                : undefined;
          if (!requested) {
            throw Host.fail(
              "MissingInstance",
              `Orb "${target.key}" requires an instance name.`,
              target.instances.length > 0
                ? [`Available instances: ${target.instances.join(", ")}`]
                : [`No active instances found for "${target.key}".`],
            );
          }
          if (!allowed.has(requested)) {
            const matches = closestNames(requested, target.instances);
            throw Host.fail(
              "UnknownInstance",
              `Unknown instance "${requested}" for orb "${target.key}".`,
              [
                ...(matches.length > 0
                  ? [`Did you mean: ${matches.join(", ")}?`]
                  : []),
                ...(target.instances.length > 0
                  ? [`Available instances: ${target.instances.join(", ")}`]
                  : []),
              ],
            );
          }
          return buildInstanceObject(
            target,
            requested,
            allowWrite,
            consumeOrbCall,
            getSignal,
            timeoutMs,
          );
        },
        {
          type: "sync",
          properties: {
            instances: [...target.instances],
            help: Host.fn(() => describeOrbForHelp(target), { type: "sync" }),
          },
        },
      );
    }
  }

  const runtime = Runtime.make({
    typescript: true,
    limits: {
      timeoutMs: runtimeTimeoutMs,
      maxOutputBytes,
    },
    globals: () => ({
      ...(targets.length > 0 || !options.extraGlobals
        ? { orbs: orbsGlobal }
        : {}),
      ...options.extraGlobals,
    }),
  });

  const bindings: Record<string, Json> = {
    input: toJsonSafe(options.input),
  };

  let result: Awaited<ReturnType<typeof runtime.execute>>;
  let runSignal: AbortSignal;
  try {
    runSignal = getSignal();
  } catch {
    clearTimeout(localTimer);
    return {
      ok: false,
      error: {
        kind: "Timeout",
        message: `Timeout: execution deadline of ${timeoutMs}ms exceeded.`,
        suggestions: [
          "Narrow the query or split work into smaller execute calls.",
        ],
      },
      logs: [],
      stats: {
        durationMs: Date.now() - startedAt,
        orbCalls,
        writeEnabled: allowWrite,
      },
    };
  }
  try {
    result = await runtime.execute(normalizeEvalSource(code), {
      bindings,
      signal: runSignal,
    });
  } catch (err) {
    if (
      runSignal.aborted ||
      (err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError"))
    ) {
      return {
        ok: false,
        error: {
          kind: "Timeout",
          message: `Timeout: execution deadline of ${timeoutMs}ms exceeded.`,
          suggestions: [
            "Narrow the query or split work into smaller execute calls.",
          ],
        },
        logs: [],
        stats: {
          durationMs: Date.now() - startedAt,
          orbCalls,
          writeEnabled: allowWrite,
        },
      };
    }
    throw err;
  } finally {
    clearTimeout(localTimer);
  }
  const durationMs = Date.now() - startedAt;
  const logs = result.logs ? [...result.logs] : [];

  if (result.ok) {
    return {
      ok: true,
      value: result.value,
      logs,
      ...(result.truncated ? { truncated: true } : {}),
      stats: {
        durationMs,
        orbCalls,
        writeEnabled: allowWrite,
      },
    };
  }

  const location = result.error.location
    ? formatLocation(result.error.location).trim()
    : undefined;
  const rawMessage = result.error.message.trim();
  const message =
    rawMessage.length > MAX_ERROR_MESSAGE_CHARS
      ? `${rawMessage.slice(0, MAX_ERROR_MESSAGE_CHARS - 3)}...`
      : rawMessage;

  return {
    ok: false,
    error: {
      kind: result.error.kind,
      message,
      ...(location ? { location } : {}),
      ...(result.error.suggestions && result.error.suggestions.length > 0
        ? { suggestions: [...result.error.suggestions] }
        : {}),
    },
    logs,
    ...(result.truncated ? { truncated: true } : {}),
    stats: {
      durationMs,
      orbCalls,
      writeEnabled: allowWrite,
    },
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function formatTsKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

/**
 * Converts a Draft 2020-12 JSON Schema into a concise TypeScript type string
 * for `harrhy eval --types` and MCP Code Mode discovery.
 */
export function jsonSchemaToTsType(schema: unknown, indent = 0): string {
  if (!isRecord(schema)) return "unknown";

  if ("const" in schema) {
    return JSON.stringify(schema.const);
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((v) => JSON.stringify(v)).join(" | ");
  }

  for (const unionKey of ["anyOf", "oneOf"] as const) {
    const branches = schema[unionKey];
    if (Array.isArray(branches) && branches.length > 0) {
      const parts = [
        ...new Set(branches.map((b) => jsonSchemaToTsType(b, indent))),
      ];
      return parts.join(" | ");
    }
  }

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const parts = schema.allOf.map((b) => jsonSchemaToTsType(b, indent));
    return parts.join(" & ");
  }

  const rawType = schema.type;
  if (Array.isArray(rawType)) {
    const parts = rawType.map((t) =>
      jsonSchemaToTsType({ ...schema, type: t }, indent),
    );
    return [...new Set(parts)].join(" | ");
  }

  if (rawType === "null") return "null";
  if (rawType === "boolean") return "boolean";
  if (rawType === "string") return "string";
  if (rawType === "number" || rawType === "integer") return "number";

  if (rawType === "array" || "items" in schema) {
    const itemType =
      "items" in schema ? jsonSchemaToTsType(schema.items, indent) : "unknown";
    const wrapped =
      itemType.includes(" | ") || itemType.includes(" & ")
        ? `(${itemType})`
        : itemType;
    return `${wrapped}[]`;
  }

  if (rawType === "object" || isRecord(schema.properties)) {
    const props = isRecord(schema.properties) ? schema.properties : {};
    const entries = Object.entries(props);
    if (entries.length === 0) {
      if (isRecord(schema.additionalProperties)) {
        return `Record<string, ${jsonSchemaToTsType(schema.additionalProperties, indent)}>`;
      }
      return "Record<string, unknown>";
    }
    const required = new Set(
      Array.isArray(schema.required)
        ? schema.required.filter((r): r is string => typeof r === "string")
        : [],
    );
    const pad = " ".repeat(indent + 2);
    const closePad = " ".repeat(indent);
    const lines = entries.map(([propName, propSchema]) => {
      const opt = required.has(propName) ? "" : "?";
      const tsType = jsonSchemaToTsType(propSchema, indent + 2);
      const desc =
        isRecord(propSchema) && typeof propSchema.description === "string"
          ? propSchema.description.trim()
          : "";
      const comment = desc
        ? `${pad}/** ${desc.replace(/\*\//g, "* /")} */\n`
        : "";
      return `${comment}${pad}${formatTsKey(propName)}${opt}: ${tsType};`;
    });
    return `{\n${lines.join("\n")}\n${closePad}}`;
  }

  return "unknown";
}

function hasRequiredInput(schema: Record<string, unknown>): boolean {
  return (
    Array.isArray(schema.required) &&
    schema.required.some((r) => typeof r === "string")
  );
}

function hasAnyInputProps(schema: Record<string, unknown>): boolean {
  return (
    isRecord(schema.properties) && Object.keys(schema.properties).length > 0
  );
}

function renderOrbMethodsDts(
  operations: readonly OrbOperationDescriptor[],
  indent: number,
): string[] {
  const pad = " ".repeat(indent);
  const lines: string[] = [
    `${pad}/** Inspect this orb's operations and metadata at runtime. */`,
    `${pad}help(): Record<string, unknown>;`,
  ];

  for (const op of operations) {
    const modeTag = op.readOnly ? "read-only" : "mutating (requires --write)";
    const desc = op.description
      ? `${op.description.trim()} [${modeTag}]`
      : `[${modeTag}]`;
    lines.push(`${pad}/** ${desc.replace(/\*\//g, "* /")} */`);

    const hasProps = hasAnyInputProps(op.inputSchema);
    if (!hasProps) {
      lines.push(`${pad}${formatTsKey(op.name)}(): Promise<any>;`);
    } else {
      const opt = hasRequiredInput(op.inputSchema) ? "" : "?";
      const paramType = jsonSchemaToTsType(op.inputSchema, indent);
      lines.push(
        `${pad}${formatTsKey(op.name)}(input${opt}: ${paramType}): Promise<any>;`,
      );
    }
  }
  return lines;
}

/**
 * Generates TypeScript `.d.ts` declarations for the `orbs` and `input` globals
 * exposed inside `harrhy eval` / MCP Code Mode.
 */
export function renderOrbsDts(
  targets: readonly Pick<
    OrbEvalTarget,
    "key" | "label" | "instancing" | "instances" | "manifest"
  >[],
): string {
  const lines: string[] = [
    "// Auto-generated from live Orb manifests (Lean catalog + Standard Schemas).",
    "// Run scripts with: harrhy eval '<code>'  (add --write for mutating ops)",
    "",
    "/** Optional JSON piped via stdin or passed with --input. */",
    "declare const input: any;",
    "",
    "declare const orbs: {",
    "  /** List all available orbs and their operations at runtime. */",
    "  help(): Array<Record<string, unknown>>;",
  ];

  for (const target of targets) {
    lines.push("");
    lines.push(`  /** ${target.label} */`);
    if (target.instancing === "singleton") {
      lines.push(`  ${formatTsKey(target.key)}: {`);
      lines.push(...renderOrbMethodsDts(target.manifest.operations, 4));
      lines.push("  };");
    } else {
      const instUnion =
        target.instances.length > 0
          ? target.instances.map((i) => JSON.stringify(i)).join(" | ")
          : "string";
      const opt = target.instances.length === 1 ? "?" : "";
      lines.push(`  ${formatTsKey(target.key)}: {`);
      lines.push(`    (instance${opt}: ${instUnion}): {`);
      lines.push(...renderOrbMethodsDts(target.manifest.operations, 6));
      lines.push("    };");
      lines.push(`    readonly instances: readonly (${instUnion})[];`);
      lines.push("    help(): Record<string, unknown>;");
      lines.push("  };");
    }
  }

  lines.push("};");
  lines.push("");
  return lines.join("\n");
}
