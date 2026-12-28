import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  lt,
  lte,
  sql,
} from "drizzle-orm";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import type { TelemetryEventRow } from "./otlp.ts";
import {
  errorIssueNotes,
  errorIssues,
  telemetryEvents,
  type telemetrySchema,
} from "./schema.gen.ts";

type ErrorIssueStatus = "open" | "acknowledged" | "resolved" | "ignored";
type ErrorIssueNoteKind = "note" | "status" | "regression" | "compact";

export interface ErrorIssueSampleTrace {
  trace_id: string;
  ts: number;
  route: string;
  http_status: number | null;
}

export interface ErrorIssueRow {
  fingerprint: string;
  status: ErrorIssueStatus;
  service: string;
  event_kind: string;
  operation: string;
  error_type: string;
  normalized_message: string;
  sample_message: string;
  sample_traces: ErrorIssueSampleTrace[];
  occurrence_count: number;
  regression_count: number;
  first_seen_at: number;
  last_seen_at: number;
  resolved_at: number | null;
  resolved_commit: string | null;
  updated_at: number;
}

export interface ErrorIssueNoteRow {
  id: string;
  fingerprint: string;
  kind: ErrorIssueNoteKind;
  body: string;
  commit_sha: string | null;
  author_did: string;
  created_at: number;
}

interface ErrorIssueCounts {
  open: number;
  acknowledged: number;
  resolved: number;
  ignored: number;
}

export interface ErrorIssueListFilters {
  status?: ErrorIssueStatus | "all";
  service?: string;
  q?: string;
  limit?: number;
}

export interface ErrorIssueListResult {
  issues: ErrorIssueRow[];
  counts: ErrorIssueCounts;
}

export interface ErrorIssueDetailResult {
  issue: ErrorIssueRow | null;
  notes: ErrorIssueNoteRow[];
}

export interface TriageIssueInput {
  fingerprint: string;
  status: ErrorIssueStatus;
  note?: string;
  commitSha?: string;
  authorDid?: string;
  compact?: boolean;
}

export interface TriageIssueResult {
  issue: ErrorIssueRow;
  compactedEvents: number;
  keptSampleEvents: number;
}

export interface BulkTriageIssuesInput {
  match?: string;
  service?: string;
  operation?: string;
  status: "acknowledged" | "resolved" | "ignored";
  note?: string;
  commitSha?: string;
  authorDid?: string;
  compact?: boolean;
}

export interface BulkTriageResult {
  matched: number;
  fingerprints: string[];
  compactedEvents: number;
  keptSampleEvents: number;
}

export interface AddIssueNoteInput {
  fingerprint: string;
  body: string;
  commitSha?: string;
  authorDid?: string;
}

export interface BackfillIssuesResult {
  scannedEvents: number;
  issuesTouched: number;
}

const MAX_SAMPLE_TRACES = 5;
const REGRESSION_GRACE_MS = 60_000;
const DEGRADED_SURGE_WINDOW_MS = 60 * 60 * 1000;
const DEGRADED_SURGE_THRESHOLD_DEFAULT = 10;
const DEGRADED_SURGE_THRESHOLD_NOT_FOUND = 50;
const COMPACT_KEEP_SAMPLES = 5;
const COMPACT_CANDIDATE_LIMIT = 10_000;
const BACKFILL_CHUNK_SIZE = 5_000;
const MAX_NOTE_LENGTH = 4_000;
const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const rowidCol = sql<number>`rowid`;

function normalizeCommitSha(raw: string | undefined): string | null {
  const clean = raw?.trim() || "";
  if (!clean) return null;
  if (!COMMIT_SHA_RE.test(clean)) {
    throw new Error(
      `Invalid commit SHA "${clean.slice(0, 64)}" (expected 7-40 hex characters)`,
    );
  }
  return clean;
}

function clampNoteText(raw: string): string {
  return raw.trim().slice(0, MAX_NOTE_LENGTH);
}

const UUID_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ISO_TS_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g;
const URL_QUERY_RE = /(https?:\/\/[^\s?]+)\?[^\s]+/g;
const LONG_HEX_RE = /\b[0-9a-f]{16,}\b/gi;
const NUM_RE = /\b\d+\b/g;

function normalizeErrorMessage(raw: string | null | undefined): string {
  const firstLine = (raw ?? "").split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!firstLine) return "";
  return firstLine
    .replace(UUID_RE, "<uuid>")
    .replace(ISO_TS_RE, "<ts>")
    .replace(URL_QUERY_RE, "$1?<q>")
    .replace(LONG_HEX_RE, "<hex>")
    .replace(NUM_RE, "<n>")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

/** Deterministic 32-bit FNV-1a hex hash (`err_<8hex>`). */
function computeErrorFingerprint(input: {
  service: string;
  event_kind: string;
  operation: string;
  error_type: string;
  error_message: string | null | undefined;
}): { fingerprint: string; normalizedMessage: string } {
  const normalizedMessage = normalizeErrorMessage(input.error_message);
  const key = [
    input.service.trim(),
    input.event_kind.trim(),
    input.operation.trim(),
    input.error_type.trim(),
    normalizedMessage,
  ].join("|");

  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  return { fingerprint: `err_${hex}`, normalizedMessage };
}

function parseSampleTraces(raw: string): ErrorIssueSampleTrace[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ErrorIssueSampleTrace =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as ErrorIssueSampleTrace).trace_id === "string" &&
        typeof (item as ErrorIssueSampleTrace).ts === "number",
    );
  } catch {
    return [];
  }
}

function mergeSampleTraces(
  existing: ErrorIssueSampleTrace[],
  next: ErrorIssueSampleTrace,
): ErrorIssueSampleTrace[] {
  if (!next.trace_id) return existing;
  const byTrace = new Map<string, ErrorIssueSampleTrace>();
  for (const item of existing) byTrace.set(item.trace_id, item);
  const prev = byTrace.get(next.trace_id);
  if (!prev || next.ts > prev.ts) {
    byTrace.set(next.trace_id, next);
  }
  const sorted = [...byTrace.values()].toSorted((a, b) => a.ts - b.ts);
  if (sorted.length <= MAX_SAMPLE_TRACES) return sorted;
  // Keep oldest 1 + newest (MAX_SAMPLE_TRACES - 1)
  return [sorted[0]!, ...sorted.slice(-(MAX_SAMPLE_TRACES - 1))];
}

function toIssueRow(row: typeof errorIssues.$inferSelect): ErrorIssueRow {
  const status = (
    row.status === "acknowledged" ||
    row.status === "resolved" ||
    row.status === "ignored"
      ? row.status
      : "open"
  ) as ErrorIssueStatus;
  return {
    fingerprint: row.fingerprint,
    status,
    service: row.service,
    event_kind: row.event_kind,
    operation: row.operation,
    error_type: row.error_type,
    normalized_message: row.normalized_message,
    sample_message: row.sample_message,
    sample_traces: parseSampleTraces(row.sample_traces_json),
    occurrence_count: row.occurrence_count,
    regression_count: row.regression_count,
    first_seen_at: row.first_seen_at,
    last_seen_at: row.last_seen_at,
    resolved_at: row.resolved_at,
    resolved_commit: row.resolved_commit,
    updated_at: row.updated_at,
  };
}

function toNoteRow(
  row: typeof errorIssueNotes.$inferSelect,
): ErrorIssueNoteRow {
  const kind = (
    row.kind === "status" || row.kind === "regression" || row.kind === "compact"
      ? row.kind
      : "note"
  ) as ErrorIssueNoteKind;
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    kind,
    body: row.body,
    commit_sha: row.commit_sha,
    author_did: row.author_did,
    created_at: row.created_at,
  };
}

type InfraDb = DrizzleSqliteDODatabase<typeof telemetrySchema>;

function degradedSurgeThreshold(ev: TelemetryEventRow): number {
  if (ev.http_status === 404 || /\bnot found\b/i.test(ev.error_message)) {
    return DEGRADED_SURGE_THRESHOLD_NOT_FOUND;
  }
  return DEGRADED_SURGE_THRESHOLD_DEFAULT;
}

export function createErrorIssuesStore(
  db: InfraDb,
  ensureMigrated: () => Promise<void>,
  getLastArchivedRowid: () => number,
) {
  function recordErrorEvent(ev: TelemetryEventRow, now = Date.now()): void {
    const isDegradedCandidate =
      ev.outcome === "degraded" && Boolean(ev.error_type || ev.error_message);
    if (ev.outcome !== "error" && !isDegradedCandidate) return;

    const { fingerprint, normalizedMessage } = computeErrorFingerprint({
      service: ev.service,
      event_kind: ev.event_kind,
      operation: ev.operation,
      error_type: ev.error_type,
      error_message: ev.error_message,
    });

    let promotedFromDegradedCount: number | null = null;
    if (isDegradedCandidate) {
      const threshold = degradedSurgeThreshold(ev);
      const windowStart = ev.ts - DEGRADED_SURGE_WINDOW_MS;
      const recent = db
        .select({
          error_message: telemetryEvents.error_message,
        })
        .from(telemetryEvents)
        .where(
          and(
            eq(telemetryEvents.outcome, "degraded"),
            eq(telemetryEvents.service, ev.service),
            eq(telemetryEvents.event_kind, ev.event_kind),
            eq(telemetryEvents.operation, ev.operation),
            eq(telemetryEvents.error_type, ev.error_type),
            gte(telemetryEvents.ts, windowStart),
          ),
        )
        .limit(threshold + 50)
        .all();
      let matchingCount = 0;
      for (const row of recent) {
        if (normalizeErrorMessage(row.error_message) === normalizedMessage) {
          matchingCount++;
        }
      }
      if (matchingCount < threshold) return;
      promotedFromDegradedCount = matchingCount;
    }

    const sampleMessage = (
      ev.error_message ||
      ev.error_type ||
      ev.operation ||
      ""
    )
      .split(/\r?\n/, 1)[0]!
      .trim()
      .slice(0, 300);
    const sampleTrace: ErrorIssueSampleTrace = {
      trace_id: ev.trace_id,
      ts: ev.ts,
      route: ev.http_route || ev.operation,
      http_status: ev.http_status,
    };

    const existing = db
      .select()
      .from(errorIssues)
      .where(eq(errorIssues.fingerprint, fingerprint))
      .get();

    if (!existing) {
      db.insert(errorIssues)
        .values({
          fingerprint,
          status: "open",
          service: ev.service,
          event_kind: ev.event_kind,
          operation: ev.operation,
          error_type: ev.error_type,
          normalized_message: normalizedMessage,
          sample_message: sampleMessage,
          sample_traces_json: JSON.stringify(
            sampleTrace.trace_id ? [sampleTrace] : [],
          ),
          occurrence_count: promotedFromDegradedCount ?? 1,
          regression_count: 0,
          first_seen_at: ev.ts,
          last_seen_at: ev.ts,
          resolved_at: null,
          resolved_commit: null,
          updated_at: now,
        })
        .onConflictDoNothing()
        .run();
      if (promotedFromDegradedCount !== null) {
        db.insert(errorIssueNotes)
          .values({
            id: crypto.randomUUID(),
            fingerprint,
            kind: "status",
            body: `Auto-promoted from degraded: ${promotedFromDegradedCount} occurrences in the last 1h.`,
            commit_sha: null,
            author_did: "system:infra",
            created_at: now,
          })
          .run();
      }
      return;
    }

    const mergedTraces = mergeSampleTraces(
      parseSampleTraces(existing.sample_traces_json),
      sampleTrace,
    );
    const regressed =
      existing.status === "resolved" &&
      ev.ts > (existing.resolved_at ?? 0) + REGRESSION_GRACE_MS;

    db.update(errorIssues)
      .set({
        status: regressed ? "open" : existing.status,
        sample_message: sampleMessage || existing.sample_message,
        sample_traces_json: JSON.stringify(mergedTraces),
        occurrence_count: existing.occurrence_count + 1,
        regression_count: regressed
          ? existing.regression_count + 1
          : existing.regression_count,
        first_seen_at: Math.min(existing.first_seen_at, ev.ts),
        last_seen_at: Math.max(existing.last_seen_at, ev.ts),
        resolved_at: regressed ? null : existing.resolved_at,
        updated_at: now,
      })
      .where(eq(errorIssues.fingerprint, fingerprint))
      .run();

    if (regressed) {
      const body = existing.resolved_commit
        ? `Regressed after resolution (commit ${existing.resolved_commit})`
        : "Regressed after resolution";
      db.insert(errorIssueNotes)
        .values({
          id: crypto.randomUUID(),
          fingerprint,
          kind: "regression",
          body,
          commit_sha: existing.resolved_commit,
          author_did: "system",
          created_at: now,
        })
        .run();
    }
  }

  function resolveFingerprint(input: string): string | null {
    const clean = input.trim();
    if (!clean) return null;
    const exact = db
      .select({ fingerprint: errorIssues.fingerprint })
      .from(errorIssues)
      .where(eq(errorIssues.fingerprint, clean))
      .get();
    if (exact) return exact.fingerprint;

    // Allow short prefix match (e.g. `4a8f12c9` or `err_4a8f`) via indexed range scan
    const prefix = clean.startsWith("err_") ? clean : `err_${clean}`;
    const candidates = db
      .select({ fingerprint: errorIssues.fingerprint })
      .from(errorIssues)
      .where(
        and(
          gte(errorIssues.fingerprint, prefix),
          lt(errorIssues.fingerprint, `${prefix}\uffff`),
        ),
      )
      .limit(50)
      .all();
    if (candidates.length === 1) return candidates[0]!.fingerprint;
    if (candidates.length > 1) {
      throw new Error(
        `Ambiguous fingerprint prefix "${clean}" (${candidates.length} matches)`,
      );
    }
    return null;
  }

  function compactIssueEventsSync(
    issue: typeof errorIssues.$inferSelect,
    keepCount = COMPACT_KEEP_SAMPLES,
    authorDid = "",
    now = Date.now(),
  ): { compactedEvents: number; keptSampleEvents: number } {
    const lastArchivedRowid = getLastArchivedRowid();
    const candidates = db
      .select({
        id: telemetryEvents.id,
        ts: telemetryEvents.ts,
        service: telemetryEvents.service,
        event_kind: telemetryEvents.event_kind,
        operation: telemetryEvents.operation,
        error_type: telemetryEvents.error_type,
        error_message: telemetryEvents.error_message,
      })
      .from(telemetryEvents)
      .where(
        and(
          eq(telemetryEvents.outcome, "error"),
          eq(telemetryEvents.service, issue.service),
          eq(telemetryEvents.event_kind, issue.event_kind),
          eq(telemetryEvents.operation, issue.operation),
          eq(telemetryEvents.error_type, issue.error_type),
          lte(rowidCol, lastArchivedRowid),
        ),
      )
      .orderBy(asc(telemetryEvents.ts))
      .limit(COMPACT_CANDIDATE_LIMIT)
      .all();

    const matchingIds: string[] = [];
    for (const row of candidates) {
      const { fingerprint } = computeErrorFingerprint(row);
      if (fingerprint === issue.fingerprint) {
        matchingIds.push(row.id);
      }
    }

    if (matchingIds.length <= keepCount) {
      return { compactedEvents: 0, keptSampleEvents: matchingIds.length };
    }

    // Keep oldest 1 + newest (keepCount - 1)
    const keepTail = Math.max(1, keepCount - 1);
    const keepSet = new Set<string>([
      matchingIds[0]!,
      ...matchingIds.slice(-keepTail),
    ]);
    const deleteIds = matchingIds.filter((id) => !keepSet.has(id));

    for (let i = 0; i < deleteIds.length; i += 90) {
      const chunk = deleteIds.slice(i, i + 90);
      db.delete(telemetryEvents)
        .where(inArray(telemetryEvents.id, chunk))
        .run();
    }

    if (deleteIds.length > 0) {
      db.insert(errorIssueNotes)
        .values({
          id: crypto.randomUUID(),
          fingerprint: issue.fingerprint,
          kind: "compact",
          body: `Compacted ${deleteIds.length} raw telemetry events -> kept ${keepSet.size} samples`,
          commit_sha: null,
          author_did: authorDid || "operator",
          created_at: now,
        })
        .run();
    }

    return {
      compactedEvents: deleteIds.length,
      keptSampleEvents: keepSet.size,
    };
  }

  async function listIssues(
    filters: ErrorIssueListFilters = {},
  ): Promise<ErrorIssueListResult> {
    await ensureMigrated();
    const limit = Math.max(1, Math.min(200, Math.trunc(filters.limit ?? 50)));
    const statusFilter = filters.status ?? "open";
    const serviceFilter = filters.service?.trim() || "";
    const q = filters.q?.trim().toLowerCase() || "";

    const countRows = db
      .select({
        status: errorIssues.status,
        count: sql<number>`COUNT(*)`,
      })
      .from(errorIssues)
      .groupBy(errorIssues.status)
      .all();

    const counts: ErrorIssueCounts = {
      open: 0,
      acknowledged: 0,
      resolved: 0,
      ignored: 0,
    };
    for (const r of countRows) {
      if (
        r.status === "open" ||
        r.status === "acknowledged" ||
        r.status === "resolved" ||
        r.status === "ignored"
      ) {
        counts[r.status] = r.count;
      }
    }

    const conds = [];
    if (statusFilter !== "all") {
      conds.push(eq(errorIssues.status, statusFilter));
    }
    if (serviceFilter) {
      conds.push(eq(errorIssues.service, serviceFilter));
    }

    const rawRows = db
      .select()
      .from(errorIssues)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(errorIssues.last_seen_at))
      .limit(q ? 500 : limit)
      .all();

    const mapped = rawRows.map(toIssueRow);
    const filtered = q
      ? mapped
          .filter((item) =>
            [
              item.fingerprint,
              item.service,
              item.operation,
              item.error_type,
              item.normalized_message,
              item.sample_message,
            ]
              .join(" ")
              .toLowerCase()
              .includes(q),
          )
          .slice(0, limit)
      : mapped;

    return { issues: filtered, counts };
  }

  async function getIssue(
    fingerprintInput: string,
  ): Promise<ErrorIssueDetailResult> {
    await ensureMigrated();
    const fp = resolveFingerprint(fingerprintInput);
    if (!fp) return { issue: null, notes: [] };

    const row = db
      .select()
      .from(errorIssues)
      .where(eq(errorIssues.fingerprint, fp))
      .get();
    if (!row) return { issue: null, notes: [] };

    const notes = db
      .select()
      .from(errorIssueNotes)
      .where(eq(errorIssueNotes.fingerprint, fp))
      .orderBy(asc(errorIssueNotes.created_at))
      .all()
      .map(toNoteRow);

    return { issue: toIssueRow(row), notes };
  }

  async function triageIssue(
    input: TriageIssueInput,
  ): Promise<TriageIssueResult> {
    await ensureMigrated();
    const fp = resolveFingerprint(input.fingerprint);
    if (!fp) {
      throw new Error(`Issue not found: ${input.fingerprint}`);
    }
    const existing = db
      .select()
      .from(errorIssues)
      .where(eq(errorIssues.fingerprint, fp))
      .get();
    if (!existing) {
      throw new Error(`Issue not found: ${input.fingerprint}`);
    }

    const now = Date.now();
    const commitSha = normalizeCommitSha(input.commitSha);
    const resolvedAt =
      input.status === "resolved"
        ? now
        : input.status === "open"
          ? null
          : existing.resolved_at;
    const resolvedCommit =
      input.status === "resolved"
        ? (commitSha ?? existing.resolved_commit)
        : input.status === "open"
          ? null
          : existing.resolved_commit;

    db.update(errorIssues)
      .set({
        status: input.status,
        resolved_at: resolvedAt,
        resolved_commit: resolvedCommit,
        updated_at: now,
      })
      .where(eq(errorIssues.fingerprint, fp))
      .run();

    const noteText =
      (input.note ? clampNoteText(input.note) : "") ||
      (commitSha
        ? `Status -> ${input.status} (commit ${commitSha})`
        : `Status -> ${input.status}`);

    db.insert(errorIssueNotes)
      .values({
        id: crypto.randomUUID(),
        fingerprint: fp,
        kind: "status",
        body: noteText,
        commit_sha: commitSha,
        author_did: input.authorDid?.trim() || "operator",
        created_at: now,
      })
      .run();

    let compactedEvents = 0;
    let keptSampleEvents = 0;
    if (
      input.compact &&
      (input.status === "resolved" || input.status === "ignored")
    ) {
      const res = compactIssueEventsSync(
        existing,
        COMPACT_KEEP_SAMPLES,
        input.authorDid,
        now,
      );
      compactedEvents = res.compactedEvents;
      keptSampleEvents = res.keptSampleEvents;
    }

    const updated = db
      .select()
      .from(errorIssues)
      .where(eq(errorIssues.fingerprint, fp))
      .get()!;

    return {
      issue: toIssueRow(updated),
      compactedEvents,
      keptSampleEvents,
    };
  }

  async function bulkTriageIssues(
    input: BulkTriageIssuesInput,
  ): Promise<BulkTriageResult> {
    await ensureMigrated();
    const matchLower = input.match?.trim().toLowerCase() || "";
    const serviceFilter = input.service?.trim() || "";
    const operationFilter = input.operation?.trim().toLowerCase() || "";
    if (!matchLower && !serviceFilter && !operationFilter) {
      throw new Error(
        "Bulk triage requires at least one filter (--match, --service, or --operation)",
      );
    }
    const validatedCommitSha = normalizeCommitSha(input.commitSha);

    const candidates = db
      .select()
      .from(errorIssues)
      .where(inArray(errorIssues.status, ["open", "acknowledged"]))
      .all();

    const matched = candidates.filter((row) => {
      if (serviceFilter && row.service !== serviceFilter) return false;
      if (
        operationFilter &&
        !row.operation.toLowerCase().includes(operationFilter)
      ) {
        return false;
      }
      if (matchLower) {
        const hay = [
          row.service,
          row.operation,
          row.error_type,
          row.normalized_message,
          row.sample_message,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(matchLower)) return false;
      }
      return true;
    });

    const fingerprints: string[] = [];
    let compactedEvents = 0;
    let keptSampleEvents = 0;
    for (const row of matched) {
      const res = await triageIssue({
        fingerprint: row.fingerprint,
        status: input.status,
        note: input.note,
        commitSha: validatedCommitSha ?? undefined,
        authorDid: input.authorDid,
        compact: input.compact,
      });
      fingerprints.push(res.issue.fingerprint);
      compactedEvents += res.compactedEvents;
      keptSampleEvents += res.keptSampleEvents;
    }

    return {
      matched: fingerprints.length,
      fingerprints,
      compactedEvents,
      keptSampleEvents,
    };
  }

  async function addIssueNote(
    input: AddIssueNoteInput,
  ): Promise<ErrorIssueNoteRow> {
    await ensureMigrated();
    const fp = resolveFingerprint(input.fingerprint);
    if (!fp) {
      throw new Error(`Issue not found: ${input.fingerprint}`);
    }
    const body = clampNoteText(input.body);
    if (!body) {
      throw new Error("Note body cannot be empty");
    }
    const now = Date.now();
    const id = crypto.randomUUID();
    const commitSha = normalizeCommitSha(input.commitSha);
    const authorDid = input.authorDid?.trim() || "operator";

    db.insert(errorIssueNotes)
      .values({
        id,
        fingerprint: fp,
        kind: "note",
        body,
        commit_sha: commitSha,
        author_did: authorDid,
        created_at: now,
      })
      .run();

    db.update(errorIssues)
      .set({ updated_at: now })
      .where(eq(errorIssues.fingerprint, fp))
      .run();

    return {
      id,
      fingerprint: fp,
      kind: "note",
      body,
      commit_sha: commitSha,
      author_did: authorDid,
      created_at: now,
    };
  }

  async function backfillIssues(
    sinceMs?: number,
  ): Promise<BackfillIssuesResult> {
    await ensureMigrated();

    interface GroupAcc {
      fingerprint: string;
      service: string;
      event_kind: string;
      operation: string;
      error_type: string;
      normalized_message: string;
      sample_message: string;
      sample_traces: ErrorIssueSampleTrace[];
      count: number;
      first_seen_at: number;
      last_seen_at: number;
    }

    const groups = new Map<string, GroupAcc>();
    let cursorRowid = 0;
    let scannedEvents = 0;

    while (true) {
      const conds = [
        eq(telemetryEvents.outcome, "error"),
        gt(rowidCol, cursorRowid),
      ];
      if (sinceMs !== undefined && Number.isFinite(sinceMs)) {
        conds.push(gte(telemetryEvents.ts, sinceMs));
      }
      const rows = db
        .select({
          rowid: rowidCol,
          ts: telemetryEvents.ts,
          service: telemetryEvents.service,
          event_kind: telemetryEvents.event_kind,
          operation: telemetryEvents.operation,
          error_type: telemetryEvents.error_type,
          error_message: telemetryEvents.error_message,
          trace_id: telemetryEvents.trace_id,
          http_route: telemetryEvents.http_route,
          http_status: telemetryEvents.http_status,
        })
        .from(telemetryEvents)
        .where(and(...conds))
        .orderBy(asc(rowidCol))
        .limit(BACKFILL_CHUNK_SIZE)
        .all();

      if (rows.length === 0) break;
      scannedEvents += rows.length;
      cursorRowid = rows[rows.length - 1]!.rowid;

      for (const row of rows) {
        const { fingerprint, normalizedMessage } = computeErrorFingerprint(row);
        const sampleMessage = (
          row.error_message ||
          row.error_type ||
          row.operation ||
          ""
        )
          .split(/\r?\n/, 1)[0]!
          .trim()
          .slice(0, 300);
        const trace: ErrorIssueSampleTrace = {
          trace_id: row.trace_id,
          ts: row.ts,
          route: row.http_route || row.operation,
          http_status: row.http_status,
        };
        const cur = groups.get(fingerprint);
        if (!cur) {
          groups.set(fingerprint, {
            fingerprint,
            service: row.service,
            event_kind: row.event_kind,
            operation: row.operation,
            error_type: row.error_type,
            normalized_message: normalizedMessage,
            sample_message: sampleMessage,
            sample_traces: trace.trace_id ? [trace] : [],
            count: 1,
            first_seen_at: row.ts,
            last_seen_at: row.ts,
          });
        } else {
          cur.count += 1;
          cur.first_seen_at = Math.min(cur.first_seen_at, row.ts);
          if (row.ts >= cur.last_seen_at) {
            cur.last_seen_at = row.ts;
            if (sampleMessage) cur.sample_message = sampleMessage;
          } else if (!cur.sample_message && sampleMessage) {
            cur.sample_message = sampleMessage;
          }
          cur.sample_traces = mergeSampleTraces(cur.sample_traces, trace);
        }
      }

      if (rows.length < BACKFILL_CHUNK_SIZE) break;
    }

    const now = Date.now();
    for (const g of groups.values()) {
      const existing = db
        .select()
        .from(errorIssues)
        .where(eq(errorIssues.fingerprint, g.fingerprint))
        .get();
      if (!existing) {
        db.insert(errorIssues)
          .values({
            fingerprint: g.fingerprint,
            status: "open",
            service: g.service,
            event_kind: g.event_kind,
            operation: g.operation,
            error_type: g.error_type,
            normalized_message: g.normalized_message,
            sample_message: g.sample_message,
            sample_traces_json: JSON.stringify(g.sample_traces),
            occurrence_count: g.count,
            regression_count: 0,
            first_seen_at: g.first_seen_at,
            last_seen_at: g.last_seen_at,
            resolved_at: null,
            resolved_commit: null,
            updated_at: now,
          })
          .onConflictDoNothing()
          .run();
      } else {
        let merged = parseSampleTraces(existing.sample_traces_json);
        for (const t of g.sample_traces) {
          merged = mergeSampleTraces(merged, t);
        }
        db.update(errorIssues)
          .set({
            sample_message: g.sample_message || existing.sample_message,
            sample_traces_json: JSON.stringify(merged),
            occurrence_count: Math.max(existing.occurrence_count, g.count),
            first_seen_at: Math.min(existing.first_seen_at, g.first_seen_at),
            last_seen_at: Math.max(existing.last_seen_at, g.last_seen_at),
            updated_at: now,
          })
          .where(eq(errorIssues.fingerprint, g.fingerprint))
          .run();
      }
    }

    return {
      scannedEvents,
      issuesTouched: groups.size,
    };
  }

  return {
    recordErrorEvent,
    listIssues,
    getIssue,
    triageIssue,
    bulkTriageIssues,
    addIssueNote,
    backfillIssues,
  };
}
