import { createCookie } from "remix/cookie";
import { createCookieSessionStorage } from "remix/session-storage/cookie";
import { OrbAuthError, OrbLockedColumnError } from "@harrhy/orbit";
import { createStorageContract } from "@harrhy/orbit/storage";
import {
  BUCKET_PREFIX_SPECS,
  type BucketKeyInputByRule,
} from "@harrhy/spec/bucket-layout";
import type { HubEnv } from "../../env.ts";
import type { HarbourJobState } from "../../orbs/harbour-job.machine.gen.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourJob,
  HarbourManageSnapshot,
  HarbourMediaAsset,
} from "../../orbs/harbour/store/types.ts";
import { formatAccountLabel } from "../../views/harbour-manage/helpers.ts";
import {
  HARBOUR_MEDIA_PREFIX,
  HARBOUR_PUBLIC_ORIGIN,
  MAX_SEARCH_QUERY_LEN,
  type HarbourAuthDeps,
  type HarbourManageClient,
  type HarbourManageSessionTools,
  type HarbourMediaDeps,
  type HarbourMemberDirectory,
  type HarbourViewAsAccounts,
  type HarbourViewAsState,
} from "./types.ts";

export function capSearchQuery(
  raw: string | null | undefined,
): string | undefined {
  const trimmed = raw?.trim().slice(0, MAX_SEARCH_QUERY_LEN);
  return trimmed ? trimmed : undefined;
}

export function extForMime(mime: string): string {
  switch (mime) {
    case "image/webp":
      return "webp";
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/avif":
      return "avif";
    default:
      return "webp";
  }
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeHarbourAssetPath(raw: string): string {
  if (hasControlChars(raw)) return "";
  const parts = raw
    .replaceAll("\\", "/")
    .split("/")
    .map((seg) =>
      seg
        .trim()
        .replace(/[^a-zA-Z0-9._ -]+/g, "-")
        .replace(/\s+/g, "_"),
    )
    .filter((seg) => seg && seg !== "." && seg !== "..");
  return parts.join("/").slice(0, 180);
}

export function normalizeHarbourMediaKey(raw: string): string | null {
  if (hasControlChars(raw)) return null;
  const trimmed = raw.trim().replace(/^\/+/, "");
  const stripped = trimmed.startsWith("media/")
    ? trimmed.slice("media/".length)
    : trimmed;
  const withoutPrefix = stripped.startsWith(HARBOUR_MEDIA_PREFIX)
    ? stripped.slice(HARBOUR_MEDIA_PREFIX.length)
    : stripped;
  const safe = sanitizeHarbourAssetPath(withoutPrefix);
  if (!safe || safe.includes("..")) return null;
  return `${HARBOUR_MEDIA_PREFIX}${safe}`;
}

export function harbourMediaUrlForKey(key: string): string {
  const rel = key.startsWith(HARBOUR_MEDIA_PREFIX)
    ? key.slice(HARBOUR_MEDIA_PREFIX.length)
    : key;
  return `/media/${rel}`;
}

export function collectUsedMediaUrls(
  snapshot: HarbourManageSnapshot,
): Set<string> {
  const used = new Set<string>();
  for (const e of snapshot.entities) {
    if (e.entity_logo_r2_key) used.add(e.entity_logo_r2_key);
  }
  for (const ev of snapshot.events) {
    if (ev.cover_r2_key) used.add(ev.cover_r2_key);
    if (ev.icon_r2_key) used.add(ev.icon_r2_key);
  }
  for (const n of snapshot.news) {
    if (n.cover_r2_key) used.add(n.cover_r2_key);
  }
  return used;
}

export function createR2HarbourMediaDeps(
  bucket: NonNullable<HubEnv["MEDIA_BUCKET"]>,
): HarbourMediaDeps {
  const contract = createStorageContract<
    { did: string; hasCapability: boolean },
    BucketKeyInputByRule
  >({
    specs: BUCKET_PREFIX_SPECS,
    resolveBucket: (name) => (name === "harrhy-media" ? bucket : null),
    resolveActorDid: (p) => p.did,
    checkCapability: (c) => c.principal.hasCapability,
  });
  const mediaScope = contract.openScope("harbour-media", {
    did: "did:harbour:router",
    hasCapability: true,
  });
  const publicMediaScope = contract.openPublicReadScope("harbour-media");
  return {
    async get(key) {
      let obj;
      try {
        obj = await publicMediaScope.get(key);
      } catch {
        return null;
      }
      if (!obj) return null;
      return {
        body: obj.body,
        contentType:
          obj.httpMetadata?.contentType ?? "application/octet-stream",
      };
    },
    async put(key, body, contentType) {
      await mediaScope.putExistingKey(key, body, {
        httpMetadata: { contentType },
      });
    },
    async list() {
      const assets: HarbourMediaAsset[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const listed = await mediaScope.list({
          cursor,
          limit: 500,
        });
        for (const obj of listed.objects) {
          assets.push({
            key: obj.key,
            url: harbourMediaUrlForKey(obj.key),
            size: obj.size,
            uploadedAt: obj.uploaded.getTime(),
            contentType:
              obj.httpMetadata?.contentType ?? "application/octet-stream",
          });
        }
        if (!listed.truncated || !listed.cursor) break;
        cursor = listed.cursor;
      }
      return assets.toSorted((a, b) => b.uploadedAt - a.uploadedAt);
    },
    async delete(key) {
      await mediaScope.delete(key);
    },
  };
}

export class InvalidManageInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidManageInputError";
  }
}

export function isAuthError(err: unknown): err is Error {
  if (err instanceof OrbAuthError || err instanceof OrbLockedColumnError) {
    return true;
  }
  if (err instanceof Error) {
    return (
      err.name === "OrbAuthError" ||
      err.name === "OrbLockedColumnError" ||
      err.message.startsWith("Forbidden:") ||
      err.message.includes("OrbAuthError") ||
      err.message.includes("Cannot overwrite locked column")
    );
  }
  return false;
}

export function isBadRequestError(err: unknown): err is Error {
  if (err instanceof InvalidManageInputError) return true;
  if (err instanceof Error) {
    return (
      err.message.includes("Invalid HarbourJob transition") ||
      err.message.includes("Unknown HarbourOrb operation") ||
      err.message.startsWith("Job not found:")
    );
  }
  return false;
}

export function formStr(form: FormData, key: string): string {
  const val = form.get(key);
  return typeof val === "string" ? val.trim() : "";
}

export function formOptStr(form: FormData, key: string): string | null {
  const val = formStr(form, key);
  return val ? val : null;
}

export function parseTimestampInput(raw: string, fieldName: string): number {
  if (!raw) {
    throw new InvalidManageInputError(`Missing required field: ${fieldName}`);
  }
  if (/^\d+$/.test(raw)) {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n)) return n;
  }
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) {
    throw new InvalidManageInputError(`Invalid timestamp for ${fieldName}`);
  }
  return parsed;
}

const VALID_JOB_STATUSES = new Set<string>([
  "pending",
  "published",
  "hidden",
  "rejected",
  "blocked",
  "archived",
]);

export function parseJobStatusFilter(raw: string | null): HarbourJobState {
  const val = raw?.trim().toLowerCase() ?? "pending";
  return VALID_JOB_STATUSES.has(val) ? (val as HarbourJobState) : "pending";
}

export function parseMemberFilter(
  raw: string | null,
): "members" | "non-members" | "all" {
  const val = raw?.trim().toLowerCase();
  if (val === "non-members" || val === "all") return val;
  return "members";
}

export function parsePaginationParams(
  sp: URLSearchParams,
  defaultLimit: number,
  maxLimit: number,
): { limit: number; offset: number } {
  const rawLimit = sp.get("limit");
  let limit = rawLimit ? Number.parseInt(rawLimit, 10) : defaultLimit;
  if (!Number.isFinite(limit) || limit < 1) limit = defaultLimit;
  if (limit > maxLimit) limit = maxLimit;

  const rawOffset = sp.get("offset");
  const rawPage = sp.get("page");
  let offset = 0;
  if (rawOffset !== null && rawOffset !== "") {
    const parsed = Number.parseInt(rawOffset, 10);
    if (Number.isFinite(parsed) && parsed > 0) offset = parsed;
  } else if (rawPage !== null && rawPage !== "") {
    const parsed = Number.parseInt(rawPage, 10);
    if (Number.isFinite(parsed) && parsed > 1) offset = (parsed - 1) * limit;
  }
  return { limit, offset };
}

export function paginateItems<T>(
  all: readonly T[],
  params: { limit: number; offset: number },
): {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
} {
  const total = all.length;
  const clampedOffset =
    params.offset >= total && total > 0
      ? Math.max(0, Math.floor((total - 1) / params.limit) * params.limit)
      : params.offset;
  const items = all.slice(clampedOffset, clampedOffset + params.limit);
  return {
    items,
    total,
    limit: params.limit,
    offset: clampedOffset,
    hasMore: clampedOffset + items.length < total,
  };
}

export function parseLimit(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

export function parseBoolParam(raw: string | null): boolean {
  if (!raw) return false;
  const lower = raw.trim().toLowerCase();
  return lower === "1" || lower === "true" || lower === "yes";
}

/**
 * Resolves `?affiliation=<slug>` uniformly for any affiliated organization entity.
 */
export function resolveAffiliationParam(
  sp: URLSearchParams,
): string | undefined {
  const explicit = sp.get("affiliation")?.trim();
  if (explicit) return explicit;
  return undefined;
}

export function selectHomeSpotlights(
  allEntities: readonly EnrichedHarbourEntity[],
  allJobs: readonly EnrichedHarbourJob[],
  now = new Date(),
): {
  featuredCompanies: EnrichedHarbourEntity[];
  featuredProjects: EnrichedHarbourEntity[];
  spotlightJobs: EnrichedHarbourJob[];
} {
  const dailySeed = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/St_Johns",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const hashDaily = (key: string): number => {
    let h = 2166136261;
    const s = `${dailySeed}:${key}`;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const shuffleDaily = <T>(items: readonly T[], keyOf: (x: T) => string): T[] =>
    items
      .map((item) => ({ item, score: hashDaily(keyOf(item)) }))
      .toSorted((a, b) => a.score - b.score)
      .map((x) => x.item);

  const companiesWithLogos = shuffleDaily(
    allEntities.filter(
      (e) => e.entity_kind === "company" && Boolean(e.entity_logo_r2_key),
    ),
    (e) => e.entity_id,
  );
  const companiesWithoutLogos = shuffleDaily(
    allEntities.filter(
      (e) => e.entity_kind === "company" && !e.entity_logo_r2_key,
    ),
    (e) => e.entity_id,
  );
  const featuredCompanies = companiesWithLogos
    .concat(companiesWithoutLogos)
    .slice(0, 8);

  const featuredProjects = shuffleDaily(
    allEntities.filter((e) => e.entity_kind === "project"),
    (e) => e.entity_id,
  ).slice(0, 4);

  const techJobs = allJobs.filter((j) => !j.tags.includes("non-technical"));
  const jobPool = shuffleDaily(
    techJobs.length >= 4 ? techJobs : allJobs,
    (j) => j.job_id,
  );
  const spotlightJobs: EnrichedHarbourJob[] = [];
  const seenCompanies = new Set<string>();
  for (const job of jobPool) {
    if (spotlightJobs.length >= 8) break;
    if (!seenCompanies.has(job.entity_id)) {
      seenCompanies.add(job.entity_id);
      spotlightJobs.push(job);
    }
  }
  for (const job of jobPool) {
    if (spotlightJobs.length >= 8) break;
    if (!spotlightJobs.includes(job)) {
      spotlightJobs.push(job);
    }
  }

  return {
    featuredCompanies,
    featuredProjects,
    spotlightJobs,
  };
}

export async function loadManageSnapshot(
  client: HarbourManageClient,
  actorDid: string,
): Promise<HarbourManageSnapshot> {
  if (client.queryManageSnapshot) {
    return client.queryManageSnapshot(actorDid);
  }
  const capabilities = await client.getActorCapabilities(actorDid);
  const hasAnyAccess =
    capabilities.isSuperadmin ||
    capabilities.systemCapabilities.length > 0 ||
    capabilities.managedEntityIds.length > 0;
  if (!hasAnyAccess) {
    return {
      capabilities,
      entities: [],
      publicCompanies: [],
      relations: [],
      jobs: [],
      events: [],
      news: [],
      importSources: [],
      roleTuples: [],
      capabilityTuples: [],
      auditLog: [],
    };
  }
  const managedSet = new Set(capabilities.managedEntityIds);
  const adminSet = new Set(capabilities.adminEntityIds);
  const [
    allEntities,
    allJobs,
    allEvents,
    allNews,
    importSources,
    allRelations,
    auditLog,
  ] = await Promise.all([
    client.queryEntities({ limit: 2000 }),
    client.queryJobs({ status: "all", limit: 2000 }),
    client.queryEvents({ limit: 500 }),
    client.queryNews({ limit: 500 }),
    capabilities.canManageImports ? client.queryImportSources() : [],
    client.queryEntityRelations ? client.queryEntityRelations() : [],
    client.queryAuditLog({ actorDid, limit: 100 }),
  ]);
  return {
    capabilities,
    entities: capabilities.canManageEntities
      ? allEntities
      : allEntities.filter((e) => managedSet.has(e.entity_id)),
    publicCompanies: allEntities.filter((e) => e.entity_kind === "company"),
    relations: capabilities.canManageEntities
      ? allRelations
      : allRelations.filter(
          (r) =>
            managedSet.has(r.entity_id) || adminSet.has(r.related_entity_id),
        ),
    jobs: capabilities.canManageJobs
      ? allJobs
      : allJobs.filter((j) => managedSet.has(j.entity_id)),
    events: capabilities.canManageEvents
      ? allEvents
      : allEvents.filter(
          (ev) =>
            ev.organizer_entity_id !== null &&
            managedSet.has(ev.organizer_entity_id),
        ),
    news: capabilities.canManageNews
      ? allNews
      : allNews.filter(
          (n) => n.entity_id !== null && managedSet.has(n.entity_id),
        ),
    importSources,
    roleTuples: [],
    capabilityTuples: [],
    auditLog,
  };
}

export function buildMemberDirectory(session: {
  did: string;
  handle?: string;
}): HarbourMemberDirectory {
  const dir: HarbourMemberDirectory = {};
  if (session.handle) {
    dir[session.did] = {
      name: formatAccountLabel(session.handle).primary,
      contact: session.handle.startsWith("@")
        ? session.handle
        : `@${session.handle}`,
    };
  }
  return dir;
}

export function buildViewAsState(
  accounts: HarbourViewAsAccounts,
  selfDid: string,
  activeDid: string | null,
  returnTo: string,
  memberDirectory?: HarbourMemberDirectory,
): HarbourViewAsState {
  const rolesByDid = new Map<string, string[]>();
  const portalByDid = new Map<string, string>();
  for (const r of accounts.roleTuples) {
    if (r.subject_did === selfDid) continue;
    const ent = accounts.entityNames[r.entity_id];
    const entName = ent?.name ?? r.entity_id;
    const roleLabel = r.relation === "admin" ? "Admin" : "Mod";
    const list = rolesByDid.get(r.subject_did) ?? [];
    list.push(`${entName} ${roleLabel}`);
    rolesByDid.set(r.subject_did, list);
    if (ent?.slug && !portalByDid.has(r.subject_did)) {
      portalByDid.set(r.subject_did, ent.slug);
    }
  }
  for (const c of accounts.capabilityTuples) {
    if (c.subject_type !== "did" || c.subject_id === selfDid) continue;
    const list = rolesByDid.get(c.subject_id) ?? [];
    if (!list.includes(c.capability)) list.push(c.capability);
    rolesByDid.set(c.subject_id, list);
  }
  if (activeDid && activeDid !== selfDid && !rolesByDid.has(activeDid)) {
    rolesByDid.set(activeDid, ["Member"]);
  }
  const options = Array.from(rolesByDid.entries())
    .map(([did, roles]) => {
      const displayName = formatAccountLabel(did, memberDirectory).primary;
      return {
        did,
        label: `${displayName} (${roles.slice(0, 2).join(", ")})`,
        portalSlug: portalByDid.get(did),
      };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label));
  const activeOpt = activeDid
    ? options.find((o) => o.did === activeDid)
    : undefined;
  return {
    activeDid: activeDid && activeDid !== selfDid ? activeDid : null,
    activeLabel:
      activeOpt?.label ??
      (activeDid
        ? formatAccountLabel(activeDid, memberDirectory).primary
        : null),
    returnTo,
    options,
  };
}

export async function loadViewAsAccountsForSuperadmin(
  manageClient: HarbourManageClient,
  actorDid: string,
): Promise<HarbourViewAsAccounts> {
  if (manageClient.queryViewAsAccounts) {
    return await manageClient.queryViewAsAccounts(actorDid);
  }
  const fallback = await loadManageSnapshot(manageClient, actorDid);
  const entityNames: Record<string, { name: string; slug: string }> = {};
  for (const e of fallback.entities) {
    entityNames[e.entity_id] = { name: e.entity_name, slug: e.entity_slug };
  }
  return {
    roleTuples: fallback.roleTuples,
    capabilityTuples: fallback.capabilityTuples,
    entityNames,
  };
}

export function formatIcsDate(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeCsvCell(value: unknown): string {
  let s = value == null ? "" : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildJobsCsv(jobs: readonly EnrichedHarbourJob[]): string {
  const headers = [
    "job_id",
    "title",
    "company",
    "company_slug",
    "affiliations",
    "company_tags",
    "job_tags",
    "status",
    "workplace",
    "location",
    "department",
    "url",
    "posted_at",
    "archived_at",
  ];
  const lines = [headers.join(",")];
  for (const job of jobs) {
    lines.push(
      [
        job.job_id,
        job.job_title,
        job.entity_name,
        job.entity_slug,
        job.affiliations.join(";"),
        job.entity_tags.join(";"),
        job.tags.join(";"),
        job.job_status,
        job.workplace_type ?? "",
        job.job_location ?? "",
        job.department ?? "",
        job.job_url ??
          `${HARBOUR_PUBLIC_ORIGIN}/jobs/${encodeURIComponent(job.job_id)}`,
        job.posted_at ? new Date(job.posted_at).toISOString() : "",
        job.archived_at ? new Date(job.archived_at).toISOString() : "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function filterExportJobs(
  jobs: readonly EnrichedHarbourJob[],
  sp: URLSearchParams,
): EnrichedHarbourJob[] {
  const statusParam = sp.get("status")?.trim().toLowerCase() || "all";
  const affParam = resolveAffiliationParam(sp);
  const fromMs = sp.get("from") ? Date.parse(sp.get("from")!) : NaN;
  const toMs = sp.get("to") ? Date.parse(sp.get("to")!) : NaN;
  return jobs.filter((j) => {
    if (statusParam !== "all" && j.job_status !== statusParam) return false;
    if (affParam && !j.affiliations.includes(affParam)) return false;
    if (!Number.isNaN(fromMs) && j.posted_at < fromMs) return false;
    if (!Number.isNaN(toMs) && j.posted_at > toMs + 86_400_000) return false;
    return true;
  });
}

export function isCorsRoute(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/rss/") ||
    pathname.endsWith(".rss") ||
    pathname === "/mcp" ||
    pathname === "/.well-known/oauth-protected-resource"
  );
}

export function withFlashHeaders(
  res: Response,
  setCookie: string | null,
): Response {
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "no-store");
  if (setCookie) {
    headers.append("Set-Cookie", setCookie);
  }
  return new Response(res.body, { status: res.status, headers });
}

export function isHttpsRequest(request: Request, url?: URL): boolean {
  if (url?.protocol === "https:") return true;
  const forwarded = request.headers
    .get("X-Forwarded-Proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwarded === "https") return true;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function createManageSessionTools(
  auth?: HarbourAuthDeps,
): HarbourManageSessionTools {
  const flashStorage = createCookieSessionStorage();
  const ephemeralFallbackSecret = crypto.randomUUID();

  function resolveCookieSecret(): string {
    const secret = auth?.getSessionSecret()?.trim();
    return secret || ephemeralFallbackSecret;
  }

  function getFlashCookie(secure: boolean) {
    return createCookie("__harbour_flash", {
      secrets: [resolveCookieSecret()],
      httpOnly: true,
      sameSite: "Lax",
      secure,
      path: "/manage",
    });
  }

  function getViewAsCookie(secure: boolean) {
    return createCookie("__harbour_view_as", {
      secrets: [resolveCookieSecret()],
      httpOnly: true,
      sameSite: "Lax",
      secure,
      path: "/manage",
      maxAge: 3600,
    });
  }

  return {
    async readViewAsDid(request: Request): Promise<string | null> {
      const cookieHeader = request.headers.get("cookie");
      if (!cookieHeader) return null;
      try {
        const parsed = await getViewAsCookie(isHttpsRequest(request)).parse(
          cookieHeader,
        );
        if (typeof parsed === "string" && parsed.trim()) {
          return parsed.trim();
        }
      } catch {
        // Ignore tampered or expired view-as cookie
      }
      return null;
    },

    async serializeViewAsCookie(
      asDid: string,
      secure = false,
    ): Promise<string> {
      const cookie = getViewAsCookie(secure);
      return asDid
        ? await cookie.serialize(asDid)
        : await cookie.serialize("", { maxAge: 0 });
    },

    async readAndConsumeFlash(request: Request) {
      const cookieHeader = request.headers.get("Cookie");
      if (!cookieHeader || !cookieHeader.includes("__harbour_flash=")) {
        return { notice: null, error: null, setCookie: null };
      }
      const flashCookie = getFlashCookie(isHttpsRequest(request));
      const raw = await flashCookie.parse(cookieHeader);
      if (!raw) {
        return { notice: null, error: null, setCookie: null };
      }
      const session = await flashStorage.read(raw);
      const noticeVal = session.get("notice");
      const errorVal = session.get("error");
      const notice =
        typeof noticeVal === "string" && noticeVal ? noticeVal : null;
      const error = typeof errorVal === "string" && errorVal ? errorVal : null;
      const setCookie = await flashCookie.serialize("", { maxAge: 0 });
      return { notice, error, setCookie };
    },

    async redirectWithFlash(
      location: string,
      flash: { notice?: string; error?: string },
      secure = false,
    ): Promise<Response> {
      const flashCookie = getFlashCookie(secure);
      const session = await flashStorage.read(null);
      if (flash.notice) session.flash("notice", flash.notice);
      if (flash.error) session.flash("error", flash.error);
      const saved = await flashStorage.save(session);
      const headers = new Headers({
        Location: location,
        "Cache-Control": "no-store",
      });
      if (saved) {
        headers.append("Set-Cookie", await flashCookie.serialize(saved));
      }
      return new Response(null, { status: 303, headers });
    },
  };
}
