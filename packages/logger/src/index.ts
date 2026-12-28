import { AsyncLocalStorage } from "node:async_hooks";
import { generateSpanId } from "./otlp.ts";
import { jsonSink, type LogOutcome } from "./sink.ts";

export { jsonSink, type LogOutcome };

export {
  createOtlpShipper,
  createOtlpSink,
  createTraceContext,
  formatTraceparent,
  generateSpanId,
  generateTraceId,
  getCachedTelemetryPolicy,
  parseTraceparent,
  recordToOtlpExport,
  setCachedTelemetryPolicy,
  shouldShipUnderPolicy,
  type OtlpAttributeValue,
  type OtlpExportLogsRequest,
  type OtlpKeyValue,
  type OtlpLogRecord,
  type OtlpShipper,
  type OtlpShipperOptions,
  type TelemetryGear,
  type TelemetryPolicy,
  type TraceContext,
} from "./otlp.ts";

const MAX_NOTES = 200;
const MAX_SPANS = 200;

export type LogKind = "request" | "cron" | "queue" | "job" | "alarm";
export type LogValue = string | number | boolean | null;
export type LogFields = Record<
  string,
  LogValue | undefined | Record<string, LogValue | undefined>
>;

export interface LogNote {
  at: number;
  level: "info" | "warn" | "error";
  name: string;
  [key: string]: LogValue | undefined;
}

export type LogSpanKind = "client" | "server" | "internal";

export interface LogSpan {
  span_id: string;
  parent_span_id?: string;
  operation: string;
  peer_service?: string;
  span_kind?: LogSpanKind;
  start_ms: number;
  duration_ms: number;
  outcome: LogOutcome;
  fields?: Record<string, LogValue>;
}

export interface SampleOptions {
  rate?: number;
  slowerThanMs?: number;
  keep?: (fields: Readonly<Record<string, LogValue>>) => boolean;
}

export interface LogOptions {
  kind: LogKind;
  service?: string;
  environment?: string;
  version?: string;
  sample?: SampleOptions;
  sink?: (
    record: Readonly<Record<string, unknown>>,
    outcome: LogOutcome,
  ) => void;
}

export interface LoggerOptions extends Omit<LogOptions, "kind" | "service"> {
  service: string;
}

export interface Log {
  readonly kind: LogKind;
  readonly outcome: LogOutcome;
  readonly parent: Log | undefined;
  set(fields: LogFields): Log;
  inc(field: string, by?: number): Log;
  time<T>(name: string, fn: () => T | Promise<T>): Promise<T>;
  span<T>(operation: string, fn: () => T | Promise<T>): Promise<T>;
  span<T>(
    operation: string,
    fields: LogFields,
    fn: () => T | Promise<T>,
  ): Promise<T>;
  note(name: string, fields?: Record<string, LogValue | undefined>): Log;
  warn(name: string, fields?: Record<string, LogValue | undefined>): Log;
  fail(error: unknown, fields?: LogFields): Log;
  child(kind: LogKind, fields?: LogFields): Log;
  run<T>(fn: (log: Log) => T | Promise<T>): Promise<T>;
  emit(): void;
}

export interface Logger {
  readonly options: Readonly<LoggerOptions>;
  open(kind: LogKind, fields?: LogFields): Log;
  request(
    request: Request,
    handle: (log: Log) => Response | Promise<Response>,
  ): Promise<Response>;
}

const storage = new AsyncLocalStorage<Log>();
const activeSpanStorage = new AsyncLocalStorage<string>();

export function createLogger(options: LoggerOptions): Logger {
  const logger: Logger = {
    options,
    open(kind, fields) {
      return createLog({ ...options, kind }, fields);
    },
    request(request, handle) {
      return logger
        .open("request", { http: { method: request.method } })
        .run(async (log) => {
          const response = await handle(log);
          log.set({ http: { status: response.status } });
          return response;
        });
    },
  };
  return logger;
}

export function currentLog(): Log | undefined {
  return storage.getStore();
}

export function bindLogContext<Args extends unknown[], Result>(
  handler: (...args: Args) => Result,
): (...args: Args) => Result {
  return AsyncLocalStorage.bind(handler);
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

function errorFields(error: unknown) {
  if (typeof error !== "object" || error === null) return {};
  const code: unknown = Reflect.get(error, "code");
  const retriable: unknown = Reflect.get(error, "retriable");
  return {
    code:
      typeof code === "string" || typeof code === "number" ? code : undefined,
    retriable: typeof retriable === "boolean" ? retriable : undefined,
  };
}

function writeToConsole(
  record: Readonly<Record<string, unknown>>,
  outcome: LogOutcome,
): void {
  if (outcome === "error") console.error(record);
  else if (outcome === "degraded") console.warn(record);
  else console.log(record);
}

function shouldKeep(
  options: SampleOptions | undefined,
  outcome: LogOutcome,
  fields: Readonly<Record<string, LogValue>>,
  durationMs: number,
): boolean {
  if (outcome !== "ok" || options === undefined) return true;
  if (options.keep?.(fields) === true) return true;
  if (options.slowerThanMs !== undefined && durationMs >= options.slowerThanMs)
    return true;
  return options.rate === undefined || Math.random() < options.rate;
}

export function createLog(options: LogOptions, fields?: LogFields): Log {
  return openLog(options, fields);
}

function flattenLogFields(values: LogFields): Record<string, LogValue> {
  const out: Record<string, LogValue> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    if (typeof value === "object" && value !== null) {
      for (const [nested, inner] of Object.entries(value)) {
        if (inner !== undefined) out[`${key}.${nested}`] = inner;
      }
    } else {
      out[key] = value;
    }
  }
  return out;
}

function openLog(
  options: LogOptions,
  initialFields?: LogFields,
  parent?: Log,
  degradeParent?: () => void,
): Log {
  const startedEpochMs = Date.now();
  const started = performance.now();
  const fields = new Map<string, LogValue>();
  const notes: LogNote[] = [];
  const spans: LogSpan[] = [];
  let droppedNotes = 0;
  let outcome: LogOutcome = "ok";
  let emitted = false;

  function addNote(
    level: LogNote["level"],
    name: string,
    values?: Record<string, LogValue | undefined>,
  ): void {
    if (notes.length >= MAX_NOTES) {
      droppedNotes++;
      return;
    }
    notes.push({
      ...values,
      at: round(performance.now() - started),
      level,
      name,
    });
  }

  const log: Log = {
    kind: options.kind,
    get outcome() {
      return outcome;
    },
    get parent() {
      return parent;
    },
    set(values) {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) continue;
        if (typeof value === "object" && value !== null) {
          for (const [nested, inner] of Object.entries(value)) {
            if (inner !== undefined) fields.set(`${key}.${nested}`, inner);
          }
        } else {
          fields.set(key, value);
        }
      }
      return log;
    },
    inc(field, by = 1) {
      const current = fields.get(field);
      fields.set(field, (typeof current === "number" ? current : 0) + by);
      return log;
    },
    async time(name, fn) {
      const start = performance.now();
      try {
        return await fn();
      } finally {
        log.inc(`${name}.count`);
        log.inc(`${name}.duration_ms`, round(performance.now() - start));
      }
    },
    async span<T>(
      operation: string,
      fieldsOrFn: LogFields | (() => T | Promise<T>),
      maybeFn?: () => T | Promise<T>,
    ): Promise<T> {
      const fn = typeof fieldsOrFn === "function" ? fieldsOrFn : maybeFn!;
      const flat =
        typeof fieldsOrFn === "function" ? {} : flattenLogFields(fieldsOrFn);
      const spanId = generateSpanId();
      const rootSpanId = fields.get("span_id");
      const parentSpanId =
        activeSpanStorage.getStore() ??
        (typeof rootSpanId === "string" && rootSpanId.length > 0
          ? rootSpanId
          : undefined);
      const peerService =
        typeof flat["peer.service"] === "string"
          ? flat["peer.service"]
          : typeof flat.peer_service === "string"
            ? flat.peer_service
            : undefined;
      const rawKind = flat["span.kind"] ?? flat.span_kind;
      const spanKind: LogSpanKind =
        rawKind === "client" || rawKind === "server" || rawKind === "internal"
          ? rawKind
          : peerService
            ? "client"
            : "internal";
      const spanStartMs = Date.now();
      const spanStartPerf = performance.now();
      let spanOutcome: LogOutcome = "ok";
      try {
        return await activeSpanStorage.run(spanId, () => fn());
      } catch (err) {
        spanOutcome = "error";
        flat["error.type"] = err instanceof Error ? err.name : "UnknownError";
        throw err;
      } finally {
        const spanDuration = round(performance.now() - spanStartPerf);
        if (spans.length < MAX_SPANS) {
          spans.push({
            span_id: spanId,
            parent_span_id: parentSpanId,
            operation,
            peer_service: peerService,
            span_kind: spanKind,
            start_ms: spanStartMs,
            duration_ms: spanDuration,
            outcome: spanOutcome,
            fields: Object.keys(flat).length > 0 ? flat : undefined,
          });
        }
      }
    },
    note(name, values) {
      addNote("info", name, values);
      return log;
    },
    warn(name, values) {
      addNote("warn", name, values);
      if (outcome === "ok") outcome = "degraded";
      return log;
    },
    fail(error, values) {
      const errStatus =
        error && typeof error === "object" && "status" in error
          ? Number((error as { status?: unknown }).status)
          : NaN;
      const valStatus =
        values && typeof values["http.status_code"] === "number"
          ? values["http.status_code"]
          : NaN;
      const status = Number.isFinite(errStatus) ? errStatus : valStatus;
      const errName = error instanceof Error ? error.name : "";
      const isClientFault =
        (status >= 400 && status < 500) ||
        errName === "OrbValidationError" ||
        errName === "OrbAuthError" ||
        errName === "OrbUnknownOperationError" ||
        errName === "OrbLockedColumnError";
      if (isClientFault) {
        if (outcome === "ok") outcome = "degraded";
      } else {
        outcome = "error";
      }
      // Exception messages and stacks can contain request data or credentials.
      log.set({
        error: {
          type: error instanceof Error ? error.name : "UnknownError",
          ...errorFields(error),
        },
      });
      if (values !== undefined) log.set(values);
      return log;
    },
    child(kind, values) {
      return openLog({ ...options, kind }, values, log, () => {
        if (outcome === "ok") outcome = "degraded";
      });
    },
    run(fn) {
      return storage.run(log, async () => {
        try {
          return await fn(log);
        } catch (error) {
          try {
            log.fail(error);
          } catch {
            outcome = "error";
          }
          throw error;
        } finally {
          log.emit();
        }
      });
    },
    emit() {
      if (emitted) return;
      emitted = true;

      const duration = round(performance.now() - started);
      const values = Object.fromEntries(fields) as Record<string, LogValue>;
      values.kind = log.kind;
      parent?.inc(`${log.kind}.count`);
      if (outcome !== "ok") degradeParent?.();
      try {
        if (!shouldKeep(options.sample, outcome, values, duration)) return;
      } catch {
        // A broken sampling predicate must not discard the operation.
      }

      const record: Record<string, unknown> = Object.fromEntries(fields);
      record.timestamp = new Date(startedEpochMs).toISOString();
      record.start_ms = startedEpochMs;
      record.kind = log.kind;
      record.outcome = outcome;
      record.duration_ms = duration;
      if (options.service !== undefined) record.service = options.service;
      if (options.environment !== undefined)
        record.environment = options.environment;
      if (options.version !== undefined) record.version = options.version;
      if (notes.length > 0) record.notes = notes;
      if (droppedNotes > 0) record["notes.dropped"] = droppedNotes;
      if (spans.length > 0) record.spans = spans;
      try {
        (options.sink ?? writeToConsole)(record, outcome);
      } catch {
        // Logging must not replace the application result or exception.
      }
    },
  };

  if (initialFields !== undefined) log.set(initialFields);
  return log;
}
