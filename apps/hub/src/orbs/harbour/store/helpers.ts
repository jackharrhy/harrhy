import { asc } from "drizzle-orm";
import type { OrbOperationAuditEvent } from "@harrhy/orbit";
import type { HarbourOperationName } from "../../harbour-ops.gen.ts";
import { harbourSchema } from "../../harbour-schema.gen.ts";
import {
  HARBOUR_CAPABILITIES,
  type HarbourAuditRow,
  type HarbourCapability,
  type HarbourEntityRow,
  type HarbourOrbDb,
} from "./types.ts";

const { harbourAuditLog, harbourEntities, harbourEntityRelations } =
  harbourSchema;

export function clampLimit(limit: number | undefined, fallback = 100): number {
  return Math.max(1, Math.min(2000, Math.trunc(limit ?? fallback)));
}

export function matchesSearch(
  q: string | undefined,
  fields: Array<string | null>,
): boolean {
  const needle = q?.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => (f ?? "").toLowerCase().includes(needle));
}

export function strOrNull(val: unknown): string | null {
  return typeof val === "string" ? val : null;
}

export function trimStr(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

export function slugifyCompanyName(companyName: string): string {
  return (
    companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "company"
  );
}

export function isCapability(value: string): value is HarbourCapability {
  return (HARBOUR_CAPABILITIES as readonly string[]).includes(value);
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function validateOptionalHttpUrl(
  raw: string | null | undefined,
  label: string,
): string | null {
  const val = trimStr(raw);
  if (!val) return null;
  if (val.length > 2000 || hasControlChars(val)) {
    throw new Error(`${label} is invalid or too long.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error(`${label} must be a valid http(s) URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} must start with http:// or https://.`);
  }
  return parsed.toString();
}

export function sanitizeOptionalHttpUrl(
  raw: string | null | undefined,
): string | null {
  try {
    return validateOptionalHttpUrl(raw, "URL");
  } catch {
    return null;
  }
}

export function sanitizeOptionalMediaSrc(
  raw: string | null | undefined,
): string | null {
  const val = trimStr(raw);
  if (!val || val.length > 2000 || hasControlChars(val) || val.includes("\\")) {
    return null;
  }
  if (val.startsWith("/")) {
    if (val.startsWith("//")) return null;
    const pathOnly = val.split("?")[0] ?? val;
    if (pathOnly.split("/").some((seg) => seg === "..")) return null;
    return val;
  }
  return sanitizeOptionalHttpUrl(val);
}

export function loadEntityMaps(db: HarbourOrbDb): {
  entities: HarbourEntityRow[];
  entityById: Map<string, HarbourEntityRow>;
  entityBySlug: Map<string, HarbourEntityRow>;
  affSlugsByEntityId: Map<string, string[]>;
} {
  const entities = db
    .select()
    .from(harbourEntities)
    .orderBy(asc(harbourEntities.entity_name))
    .all();
  const entityById = new Map(entities.map((e) => [e.entity_id, e]));
  const entityBySlug = new Map(entities.map((e) => [e.entity_slug, e]));
  const relations = db.select().from(harbourEntityRelations).all();
  const affSlugsByEntityId = new Map<string, string[]>();
  for (const r of relations) {
    if (r.relation_kind === "uses_technology") continue;
    const target = entityById.get(r.related_entity_id);
    if (!target || target.entity_kind === "technology") continue;
    const list = affSlugsByEntityId.get(r.entity_id) ?? [];
    if (!list.includes(target.entity_slug)) list.push(target.entity_slug);
    affSlugsByEntityId.set(r.entity_id, list);
  }
  return { entities, entityById, entityBySlug, affSlugsByEntityId };
}

export function writeHarbourAudit(
  db: HarbourOrbDb,
  params: {
    actorDid: string;
    action: HarbourOperationName | "submitPublicJob";
    entityKind: string;
    entityId: string;
    scopeEntityId?: string | null;
    reason?: string | null;
    before?: unknown;
    after?: unknown;
  },
): HarbourAuditRow {
  const row: HarbourAuditRow = {
    audit_id: crypto.randomUUID(),
    actor_did: params.actorDid,
    action: params.action,
    entity_kind: params.entityKind,
    entity_id: params.entityId,
    scope_entity_id: params.scopeEntityId ?? null,
    reason: params.reason ?? null,
    before_json:
      params.before !== undefined ? JSON.stringify(params.before) : null,
    after_json:
      params.after !== undefined ? JSON.stringify(params.after) : null,
    created_at: Date.now(),
  };
  db.insert(harbourAuditLog).values(row).run();
  return row;
}

export function resolveAuditScopeEntityId(
  event: OrbOperationAuditEvent,
): string | null {
  if (event.scopeType === "entity" && event.scopeId) {
    return event.scopeId;
  }
  const source = event.after ?? event.before;
  if (!source) return null;
  const candidate = source.entity_id ?? source.organizer_entity_id;
  return typeof candidate === "string" && candidate.length > 0
    ? candidate
    : null;
}
