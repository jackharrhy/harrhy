import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import type {
  OrbContext,
  OrbOperationHook,
  OrbRuntimeOptions,
} from "@harrhy/orbit";
import { orbitRebacSchema } from "@harrhy/orbit/rebac";
import type { HarbourJobState } from "../../harbour-job.machine.gen.ts";
import { harbourSchema } from "../../harbour-schema.gen.ts";
import type { createHarbourStore } from "./index.ts";

export const SYSTEM_ID = "harbour";

export const harbourOrbSchema = {
  ...harbourSchema,
  ...orbitRebacSchema,
};

export type HarbourOrbDb = DrizzleSqliteDODatabase<typeof harbourOrbSchema>;

export type HarbourOrbViewName =
  | "entities"
  | "directory"
  | "jobs"
  | "events"
  | "news"
  | "tags"
  | "imports"
  | "roles";

export type HarbourOrbContext = OrbContext<
  unknown,
  HarbourOrbViewName,
  unknown,
  typeof harbourOrbSchema
>;

export type HarbourOrbHook = OrbOperationHook<
  unknown,
  HarbourOrbViewName,
  unknown,
  typeof harbourOrbSchema
>;

export const HARBOUR_ENTITY_KINDS = [
  "company",
  "group",
  "education",
  "person",
  "product",
  "project",
  "technology",
] as const;

export const HARBOUR_CAPABILITIES = [
  "manage_entities",
  "manage_jobs",
  "manage_events",
  "manage_news",
  "manage_imports",
  "read_analytics",
] as const;

export type HarbourCapability = (typeof HARBOUR_CAPABILITIES)[number];

export type HarbourEntityRow =
  typeof harbourSchema.harbourEntities.$inferSelect;
export type HarbourEntityRelationRow =
  typeof harbourSchema.harbourEntityRelations.$inferSelect;
export type HarbourJobRow = typeof harbourSchema.harbourJobs.$inferSelect;
export type HarbourEventRow = typeof harbourSchema.harbourEvents.$inferSelect;
export type HarbourNewsRow = typeof harbourSchema.harbourNewsItems.$inferSelect;
export type HarbourAuditRow = typeof harbourSchema.harbourAuditLog.$inferSelect;
export type HarbourImportSourceRow =
  typeof harbourSchema.harbourImportSources.$inferSelect;

export interface HarbourActorCapabilities {
  isSuperadmin: boolean;
  systemCapabilities: HarbourCapability[];
  canManageEntities: boolean;
  canManageJobs: boolean;
  canManageEvents: boolean;
  canManageNews: boolean;
  canManageImports: boolean;
  canReadAnalytics: boolean;
  adminEntityIds: string[];
  moderatorEntityIds: string[];
  managedEntityIds: string[];
}

export interface HarbourRoleTuple {
  entity_id: string;
  relation: "admin" | "moderator";
  subject_did: string;
}

export interface HarbourCapabilityTuple {
  capability: HarbourCapability;
  subject_type: "did" | "entity";
  subject_id: string;
  subject_relation: string | null;
}

export interface HarbourManageSnapshot {
  capabilities: HarbourActorCapabilities;
  entities: EnrichedHarbourEntity[];
  publicCompanies: EnrichedHarbourEntity[];
  relations: HarbourEntityRelationRow[];
  jobs: EnrichedHarbourJob[];
  events: EnrichedHarbourEvent[];
  news: EnrichedHarbourNews[];
  importSources: HarbourImportSourceRow[];
  roleTuples: HarbourRoleTuple[];
  capabilityTuples: HarbourCapabilityTuple[];
  auditLog: HarbourAuditRow[];
}

export type HarbourTagTargetKind = "entity" | "job" | "event" | "news";

export interface EnrichedHarbourEntity extends HarbourEntityRow {
  affiliations: string[];
  tags: string[];
}

export interface EnrichedHarbourJob extends HarbourJobRow {
  entity_slug: string;
  entity_name: string;
  entity_logo_r2_key: string | null;
  affiliations: string[];
  entity_tags: string[];
  tags: string[];
}

export interface EnrichedHarbourEvent extends HarbourEventRow {
  organizer_slug: string | null;
  organizer_name: string | null;
  tags: string[];
}

export interface EnrichedHarbourNews extends HarbourNewsRow {
  entity_slug: string | null;
  entity_name: string | null;
  tags: string[];
}

export interface HarbourEntityQuery {
  kind?: string;
  kinds?: readonly string[];
  affiliation?: string;
  relatedSlug?: string;
  tag?: string;
  q?: string;
  limit?: number;
}

export interface HarbourJobQuery {
  affiliation?: string;
  entitySlug?: string;
  entityTag?: string;
  tag?: string;
  /** When true, includes technical roles at any company plus all roles from companies tagged `tech-company`. */
  techBoard?: boolean;
  status?: HarbourJobState | "all";
  q?: string;
  limit?: number;
}

export interface HarbourPublicJobSubmission {
  entity_id?: string | null;
  company_name?: string | null;
  company_website?: string | null;
  job_title: string;
  job_url?: string | null;
  job_description?: string | null;
  job_location?: string | null;
  apply_instructions?: string | null;
  workplace_type?: string | null;
  department?: string | null;
  is_non_technical?: boolean;
  submitter_contact?: string | null;
  via?: string | null;
  actor_did?: string | null;
}

export interface HarbourEventQuery {
  entitySlug?: string;
  affiliation?: string;
  tag?: string;
  upcomingOnly?: boolean;
  limit?: number;
}

export interface HarbourNewsQuery {
  entitySlug?: string;
  affiliation?: string;
  kind?: string;
  tag?: string;
  limit?: number;
}

export interface HarbourImportJobItem {
  external_id: string;
  entity_id: string;
  job_title: string;
  job_url?: string | null;
  workplace_type?: string | null;
  department?: string | null;
  content_hash?: string | null;
}

export interface HarbourImportRunInput {
  source_id: string;
  status: string;
  error?: string | null;
  jobs?: HarbourImportJobItem[];
}

export interface HarbourImportRunResult {
  inserted: number;
  updated: number;
  skippedBlockedOrRejected: number;
}

export interface HarbourViewAsAccounts {
  roleTuples: HarbourRoleTuple[];
  capabilityTuples: HarbourCapabilityTuple[];
  entityNames: Record<string, { name: string; slug: string }>;
}

export interface HarbourStoreOptions {
  bootstrapSuperadminDids?: readonly string[];
  aroundCall?: OrbRuntimeOptions<string>["aroundCall"];
}

export type HarbourStore = Awaited<ReturnType<typeof createHarbourStore>>;
