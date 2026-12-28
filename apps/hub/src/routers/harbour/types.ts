import type { PdsSession } from "@harrhy/atproto";
import type { McpTelemetryEvent } from "@harrhy/orbit/mcp";
import type { OrbInvokePrincipal, OrbManifest } from "@harrhy/orbit/rpc";
import type { AnalyticsSummaryData } from "@harrhy/ui/analytics";
import type { Action, RequestContext } from "remix/router";
import { get, post, route } from "remix/routes";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  HarbourActorCapabilities,
  HarbourAuditRow,
  HarbourEntityQuery,
  HarbourEntityRelationRow,
  HarbourEventQuery,
  HarbourImportSourceRow,
  HarbourJobQuery,
  HarbourJobRow,
  HarbourManageSnapshot,
  HarbourNewsQuery,
  HarbourPublicJobSubmission,
} from "../../orbs/harbour/store/index.ts";

export const HARBOUR_PUBLIC_ORIGIN = "https://siliconharbour.dev";
export const HARBOUR_MEDIA_PREFIX = "harbour/";
export const MAX_SEARCH_QUERY_LEN = 120;
export const ALLOWED_IMAGE_TYPES = new Set([
  "image/webp",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/avif",
]);
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export const harbourRoutes = route({
  authCallback: get("/_auth/callback"),
  authLogout: post("/logout"),
  brandSvg: get("/siliconharbour.svg"),
  newsIcon: get("/news-icons/*"),
  techIcon: get("/tech-icons/*"),
  mediaAsset: get("/media/*"),
  manage: get("/manage"),
  manageAction: post("/manage/action"),
  manageViewAs: post("/manage/view-as"),
  manageUpload: post("/manage/upload"),
  manageImageProxy: get("/manage/image-proxy"),
  manageExportJobsCsv: get("/manage/export/jobs.csv"),
  manageExportJobsJson: get("/manage/export/jobs.json"),
  managePortal: get("/manage/:slug"),
  home: get("/"),
  jobs: get("/jobs"),
  jobSubmit: get("/jobs/submit"),
  jobSubmitPost: post("/jobs/submit"),
  jobDetail: get("/jobs/:id"),
  events: get("/events"),
  eventDetail: get("/events/:slug"),
  directory: get("/directory"),
  directorySlot: get("/directory/:slot"),
  entityCategoryDetail: get("/directory/:category/:slug"),
  news: get("/news"),
  newsLinks: get("/news/links"),
  newsArticles: get("/news/articles"),
  newsDetail: get("/news/:slug"),
  about: get("/about"),
  stayConnected: get("/stay-connected"),
  sitemap: get("/sitemap"),
  sitemapXml: get("/sitemap.xml"),
  calendarIcs: get("/calendar.ics"),
  llmsTxt: get("/llms.txt"),
  oauthProtectedResource: get("/.well-known/oauth-protected-resource"),
  apiIndex: get("/api"),
  apiNotify: post("/api/notify"),
  mcp: "/mcp",
  apiJobs: get("/api/jobs"),
  apiJobDetail: get("/api/jobs/:id"),
  apiEntities: get("/api/entities"),
  apiEntityDetail: get("/api/entities/:slug"),
  apiOrganizations: get("/api/organizations"),
  apiCompanies: get("/api/companies"),
  apiCompanyDetail: get("/api/companies/:slug"),
  apiGroups: get("/api/groups"),
  apiGroupDetail: get("/api/groups/:slug"),
  apiEducation: get("/api/education"),
  apiEducationDetail: get("/api/education/:slug"),
  apiEvents: get("/api/events"),
  apiEventDetail: get("/api/events/:slug"),
  apiNews: get("/api/news"),
  apiNewsDetail: get("/api/news/:slug"),
  apiPeople: get("/api/people"),
  apiPersonDetail: get("/api/people/:slug"),
  apiProjects: get("/api/projects"),
  apiProjectDetail: get("/api/projects/:slug"),
  apiProducts: get("/api/products"),
  apiProductDetail: get("/api/products/:slug"),
  apiTechnologies: get("/api/technologies"),
  apiTechnologyDetail: get("/api/technologies/:slug"),
  apiOperations: get("/api/operations"),
  rssAll: get("/rss/all.xml"),
  rssJobs: get("/rss/jobs.xml"),
  rssEvents: get("/rss/events.xml"),
  rssNews: get("/rss/news.xml"),
  feedRss: get("/feed.rss"),
  jobsRss: get("/jobs.rss"),
  eventsRss: get("/events.rss"),
  newsRss: get("/news.rss"),
});

interface HarbourReadClient {
  queryEntities(
    filters?: HarbourEntityQuery,
  ): Promise<EnrichedHarbourEntity[]> | EnrichedHarbourEntity[];
  queryEntityRelations?():
    | Promise<HarbourEntityRelationRow[]>
    | HarbourEntityRelationRow[];
  queryJobs(
    filters?: HarbourJobQuery,
  ): Promise<EnrichedHarbourJob[]> | EnrichedHarbourJob[];
  queryEvents(
    filters?: HarbourEventQuery,
  ): Promise<EnrichedHarbourEvent[]> | EnrichedHarbourEvent[];
  queryNews(
    filters?: HarbourNewsQuery,
  ): Promise<EnrichedHarbourNews[]> | EnrichedHarbourNews[];
  submitPublicJob?(
    input: HarbourPublicJobSubmission,
  ):
    | Promise<{ job: HarbourJobRow; entityCreated: boolean }>
    | { job: HarbourJobRow; entityCreated: boolean };
  describe?(): OrbManifest;
  describeOrb?(): Promise<OrbManifest>;
  invoke?(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown>;
  invokeOrb?(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown>;
}

export interface HarbourViewAsAccounts {
  roleTuples: HarbourManageSnapshot["roleTuples"];
  capabilityTuples: HarbourManageSnapshot["capabilityTuples"];
  entityNames: Record<string, { name: string; slug: string }>;
}

export interface HarbourViewAsState {
  activeDid: string | null;
  activeLabel: string | null;
  returnTo: string;
  options: Array<{ did: string; label: string; portalSlug?: string }>;
}

export type HarbourMemberDirectory = Record<
  string,
  { name: string; contact: string }
>;

export interface HarbourManageClient extends HarbourReadClient {
  getActorCapabilities(
    actorDid: string,
  ): Promise<HarbourActorCapabilities> | HarbourActorCapabilities;
  queryImportSources():
    | Promise<HarbourImportSourceRow[]>
    | HarbourImportSourceRow[];
  queryEntityRelations?():
    | Promise<HarbourEntityRelationRow[]>
    | HarbourEntityRelationRow[];
  queryManageSnapshot?(
    actorDid: string,
  ): Promise<HarbourManageSnapshot> | HarbourManageSnapshot;
  queryViewAsAccounts?(
    actorDid: string,
  ): Promise<HarbourViewAsAccounts> | HarbourViewAsAccounts;
  queryAuditLog(params: {
    actorDid: string;
    limit?: number;
  }): Promise<HarbourAuditRow[]> | HarbourAuditRow[];
  mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): unknown;
  runImportSourceNow?(sourceId: string, actorDid?: string): Promise<unknown>;
}

export type HarbourClient = HarbourReadClient | HarbourManageClient;

export interface HarbourAuthDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getSessionSecret(): string;
  getAuthOrigin(url: URL): string;
}

import type { HarbourMediaAsset } from "../../orbs/harbour/store/types.ts";
import type { SubscribeInput } from "../../orbs/lists/store.ts";

export interface HarbourMediaDeps {
  get(key: string): Promise<{
    body: ReadableStream | ArrayBuffer | Uint8Array;
    contentType: string;
  } | null>;
  put(
    key: string,
    body: ArrayBuffer | Uint8Array,
    contentType: string,
  ): Promise<void>;
  list(): Promise<HarbourMediaAsset[]>;
  delete(key: string): Promise<void>;
}

interface HarbourListsClient {
  getList(listId: string): unknown;
  upsertList(
    actorDid: string,
    input: {
      listId: string;
      name: string;
      description?: string;
      fromEmail: string;
      fromName: string;
      publicSignup?: boolean;
    },
  ): unknown;
  subscribe(
    listId: string,
    input: SubscribeInput,
  ):
    | Promise<{
        status: "check_email" | "confirmed" | "skipped_unsubscribed";
      }>
    | {
        status: "check_email" | "confirmed" | "skipped_unsubscribed";
      };
}

export interface HarbourRouterOptions {
  onMcpTelemetry?: (event: McpTelemetryEvent) => void;
  fetchAnalytics?: (days?: number) => Promise<AnalyticsSummaryData | null>;
  media?: HarbourMediaDeps;
  fetchStaticAsset?: (request: Request) => Promise<Response>;
  lists?: HarbourListsClient;
  listsOrigin?: string;
  operatorDid?: string;
}

export interface HarbourManageSessionTools {
  readViewAsDid(request: Request): Promise<string | null>;
  serializeViewAsCookie(asDid: string, secure?: boolean): Promise<string>;
  readAndConsumeFlash(request: Request): Promise<{
    notice: string | null;
    error: string | null;
    setCookie: string | null;
  }>;
  redirectWithFlash(
    location: string,
    flash: { notice?: string; error?: string },
    secure?: boolean,
  ): Promise<Response>;
}

export type HarbourActions = {
  [K in keyof typeof harbourRoutes]: Action<
    (typeof harbourRoutes)[K],
    RequestContext<any, any>
  >;
};

export function isManageClient(
  client: HarbourClient,
): client is HarbourManageClient {
  return (
    "mutate" in client &&
    typeof client.mutate === "function" &&
    "getActorCapabilities" in client &&
    typeof client.getActorCapabilities === "function"
  );
}
