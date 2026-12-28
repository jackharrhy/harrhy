import { and, asc, desc, eq } from "drizzle-orm";
import {
  defineOrb,
  OrbAuthError,
  orbMethod,
  orbQuery,
  OrbRuntime,
  OrbValidationError,
  resolveOrbSqlStorage,
  z,
  type OrbAroundCallInfo,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import {
  createOrbQueue,
  type OrbQueueJob,
  type OrbQueueProcessOptions,
  type OrbQueueProcessResult,
  type OrbQueueStats,
} from "@harrhy/orbit/queue";
import { orbitTuples } from "@harrhy/orbit/rebac";
import {
  LISTS_QUERY_POLICIES,
  LISTS_VIEW_POLICIES,
} from "@harrhy/spec/read-policies";
import { LISTS_REBAC_MODEL } from "@harrhy/spec/rebac";
import {
  listAuditLog,
  listCampaigns,
  listsSchema,
  listSubscribers,
  listSubscriptions,
  listsTable,
} from "../lists-schema.gen.ts";
import {
  campaignBodyToBlockHtml,
  createListsOutboxMailer,
  NightmailError,
  type ListsMailer,
  type ListsOutboxMessage,
} from "../../shared/nightmail.ts";

const LISTS_SYSTEM_ID = "lists";
const CONFIRMATION_COOLDOWN_MS = 5 * 60_000;

export class ListsError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ListsError";
    this.status = status;
  }
}

type ListRow = typeof listsTable.$inferSelect;
export type ListSubscriberRow = typeof listSubscribers.$inferSelect;
export type ListCampaignRow = typeof listCampaigns.$inferSelect;
type ListAuditRow = typeof listAuditLog.$inferSelect;
type ListsAccessTuple = typeof orbitTuples.$inferSelect;

export type ListsRelation = "manage_subscribers" | "send_campaigns";
type ListSubscriptionState = "confirmed" | "pending" | "unsubscribed";
export interface ListSubscriberCounts {
  readonly confirmed: number;
  readonly pending: number;
  readonly unsubscribed: number;
}

export interface ListWithCounts extends ListRow {
  readonly counts: ListSubscriberCounts;
  readonly confirmed: number;
  readonly pending: number;
  readonly unsubscribed: number;
}

export interface EnrichedListSubscription {
  readonly subscription_id: string;
  readonly list_id: string;
  readonly subscriber_id: string;
  readonly email: string;
  readonly display_name: string | null;
  readonly nightmail_contact_id: string | null;
  readonly state: string;
  readonly consent_source: string;
  readonly note: string | null;
  readonly metadata_json: string | null;
  readonly confirmed_at: number | null;
  readonly unsubscribed_at: number | null;
  readonly created_at: number;
  readonly updated_at: number;
}

export interface ListsCapabilities {
  readonly isSuperadmin: boolean;
  readonly canManageAny: boolean;
  readonly managedListIds: string[];
  readonly canSendAny: boolean;
}

export interface ListsManageSnapshot {
  readonly capabilities: ListsCapabilities;
  readonly sendableListIds: string[];
  readonly subscriberManagedListIds: string[];
  readonly lists: ListWithCounts[];
  readonly subscriptions: EnrichedListSubscription[];
  readonly campaigns: ListCampaignRow[];
  readonly access: ListsAccessTuple[];
  readonly audit: ListAuditRow[];
  readonly outbox: ListsOutboxMessage[] | null;
}

export interface UpsertListInput {
  readonly listId: string;
  readonly name: string;
  readonly description?: string | null;
  readonly fromEmail: string;
  readonly fromName: string;
  readonly nightmailListId?: string | null;
  readonly defaultConsentSource?: string | null;
  readonly publicSignup?: boolean | number;
}

export interface SubscribeInput {
  readonly email: string;
  readonly name?: string | null;
  readonly consentSource?: string | null;
  readonly note?: string | null;
  readonly metadata?: Record<string, unknown> | string | null;
  readonly confirmBaseUrl: string;
  readonly skipConfirmation?: boolean;
  readonly forceResubscribe?: boolean;
  readonly confirmedAt?: number | null;
  readonly createdAt?: number | null;
}

export interface DraftCampaignInput {
  readonly campaignId?: string | null;
  readonly listId: string;
  readonly subject: string;
  readonly body: string;
  readonly consentSource?: string | null;
}

export interface SendCampaignInput {
  readonly campaignId: string;
  readonly consentSource?: string | null;
  readonly confirmSend: boolean;
}

interface ImportedSubscriptionInput {
  readonly listId: string;
  readonly email: string;
  readonly name?: string | null;
  readonly state?: ListSubscriptionState;
  readonly consentSource?: string | null;
  readonly note?: string | null;
  readonly metadata?: Record<string, unknown> | string | null;
  readonly createdAt?: number | null;
  readonly confirmedAt?: number | null;
  readonly unsubscribedAt?: number | null;
}

export interface ImportSubscriptionsInput {
  readonly lists?: readonly UpsertListInput[];
  readonly subscriptions: readonly ImportedSubscriptionInput[];
}

export interface GrantListsAccessInput {
  readonly subjectDid: string;
  readonly relation: ListsRelation;
  readonly listId?: string | null;
}

export type RevokeListsAccessInput = GrantListsAccessInput;

export interface CampaignRetryPayload {
  readonly campaignId: string;
  readonly listId: string;
  readonly actorDid: string;
  readonly nightmailListId: string;
  readonly from: string;
  readonly fromName: string;
  readonly name: string;
  readonly subject: string;
  readonly html: string;
  readonly consentSource: string;
  readonly recipientCount: number;
}

export interface ListsStoreOptions {
  readonly operatorDid?: string | null;
  readonly bootstrapSuperadminDids?: readonly string[];
  readonly plowNightmailListId?: string | null;
  readonly mailer?: ListsMailer;
  readonly now?: () => number;
  readonly scheduleAlarm?: (at: number) => Promise<void> | void;
  readonly aroundCall?: <T>(
    info: OrbAroundCallInfo<{ did: string | null }>,
    next: () => Promise<T>,
  ) => Promise<T>;
  readonly waitUntil?: (p: Promise<unknown>) => void;
}

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const didSchema = z
  .string()
  .trim()
  .regex(/^did:[a-z0-9]+:[a-zA-Z0-9._:%-]+$/);

const RESERVED_LIST_SLUGS = new Set([
  "manage",
  "logout",
  "confirm",
  "unsubscribe",
  "api",
  "_auth",
  "assets",
]);

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function serializeMetadata(
  raw: Record<string, unknown> | string | null | undefined,
): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? trimmed : null;
  }
  return JSON.stringify(raw);
}

function buildTokenUrl(baseUrl: string, path: string, token: string): string {
  const url = new URL(path, baseUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

function isTransientDeliveryError(err: unknown): boolean {
  if (err instanceof NightmailError) {
    return err.status >= 500 || err.status === 429 || err.status === 408;
  }
  if (err && typeof err === "object" && "status" in err) {
    const status = Number((err as { status?: unknown }).status);
    if (Number.isFinite(status)) {
      return status >= 500 || status === 429 || status === 408;
    }
  }
  if (err instanceof Error) {
    if (err.name === "AbortError" || err.name === "TimeoutError") return true;
    if (err instanceof TypeError) return true;
    return /network|timeout|timed out|econn|enotfound|fetch failed|5\d\d|temporar/i.test(
      err.message,
    );
  }
  return false;
}

function wrapListsRpcError<T>(fn: () => Promise<T> | T): Promise<T> {
  return Promise.resolve()
    .then(fn)
    .catch((err: unknown) => {
      if (err instanceof ListsError) {
        if (err.status === 401 || err.status === 403) {
          throw new OrbAuthError(err.message);
        }
        if (err.status === 400) {
          throw new OrbValidationError([{ message: err.message }]);
        }
      }
      throw err;
    });
}

interface ListsRpcDelegate {
  listLists: (opts?: { publicOnly?: boolean }) => ListWithCounts[];
  getList: (listId: string) => ListWithCounts | null;
  capabilities: (actorDid: string) => ListsCapabilities;
  manageSnapshot: (actorDid: string, listId?: string) => ListsManageSnapshot;
  upsertList: (
    actorDid: string,
    input: UpsertListInput,
  ) => Promise<ListWithCounts>;
  requireManageSubscribers: (actorDid: string, listId: string) => void;
  subscribe: (listId: string, input: SubscribeInput) => Promise<unknown>;
  deleteSubscription: (
    actorDid: string,
    subscriptionId: string,
  ) => Promise<unknown>;
  draftCampaign: (
    actorDid: string,
    input: DraftCampaignInput,
  ) => ListCampaignRow;
  sendCampaign: (
    actorDid: string,
    input: SendCampaignInput,
  ) => Promise<unknown>;
  syncAllToNightmail: (
    actorDid: string,
    onlyListId?: string | null,
  ) => Promise<unknown>;
  grantAccess: (actorDid: string, input: GrantListsAccessInput) => unknown;
  revokeAccess: (actorDid: string, input: RevokeListsAccessInput) => unknown;
}

const ListsOrb = defineOrb({
  id: "harrhy.lists",
  schema: listsSchema,
  rebac: LISTS_REBAC_MODEL,
  systemId: LISTS_SYSTEM_ID,
  viewPolicies: LISTS_VIEW_POLICIES,
  queryPolicies: LISTS_QUERY_POLICIES,
  views: {},
  queries: {
    listLists: orbQuery(
      z.object({
        publicOnly: z
          .boolean()
          .optional()
          .describe("Only return lists with public signup enabled"),
      }),
      (ctx, input) => {
        const delegate = ctx.env as ListsRpcDelegate;
        const principal = ctx.principal as OrbInvokePrincipal | null;
        const callerDid = principal?.did?.trim() ?? "";
        const caps = callerDid ? delegate.capabilities(callerDid) : null;
        if (caps?.isSuperadmin) {
          return delegate.listLists(input);
        }
        if (input.publicOnly) {
          return delegate.listLists({ publicOnly: true });
        }
        const managed = new Set(caps?.managedListIds ?? []);
        return delegate
          .listLists()
          .filter((l) => l.public_signup === 1 || managed.has(l.list_id));
      },
      {
        public: true,
        description: "List mailing lists with subscriber counts",
      },
    ),
    getList: orbQuery(
      z.object({
        listId: z.string().min(1).describe("Mailing list slug ID"),
      }),
      (ctx, input) => {
        const delegate = ctx.env as ListsRpcDelegate;
        const list = delegate.getList(input.listId);
        if (!list) return null;
        if (list.public_signup === 1) return list;
        const principal = ctx.principal as OrbInvokePrincipal | null;
        const callerDid = principal?.did?.trim() ?? "";
        if (!callerDid) return null;
        const caps = delegate.capabilities(callerDid);
        if (caps.isSuperadmin || caps.managedListIds.includes(list.list_id)) {
          return list;
        }
        return null;
      },
      { public: true, description: "Get a mailing list by ID" },
    ),
    capabilities: orbQuery(
      z.object({
        actorDid: z
          .string()
          .optional()
          .describe("Actor DID (defaults to authenticated caller)"),
      }),
      (ctx, input) => {
        const delegate = ctx.env as ListsRpcDelegate;
        const principal = ctx.principal as OrbInvokePrincipal | null;
        const callerDid = principal?.did?.trim() ?? "";
        const targetDid = input.actorDid?.trim() || callerDid;
        if (
          input.actorDid &&
          targetDid !== callerDid &&
          (!callerDid || !delegate.capabilities(callerDid).isSuperadmin)
        ) {
          throw new OrbAuthError(
            "Only superadmins can inspect another DID's capabilities",
          );
        }
        return delegate.capabilities(targetDid);
      },
      { description: "Inspect mailing list capabilities for an actor DID" },
    ),
    manageSnapshot: orbQuery(
      z.object({
        listId: z.string().optional().describe("Optional list ID filter"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        const actorDid = principal?.did?.trim() ?? "";
        if (!actorDid) {
          throw new OrbAuthError("Authentication required");
        }
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).manageSnapshot(actorDid, input.listId),
        );
      },
      {
        description:
          "Read management snapshot for lists, subscribers, and campaigns",
      },
    ),
  },
  methods: {
    upsertList: orbMethod(
      z.object({
        listId: slugSchema.describe("Lowercase alphanumeric list slug"),
        name: z.string().trim().min(1).describe("Display name of the list"),
        description: z.string().nullish().describe("List description"),
        fromEmail: emailSchema.describe("Sender email address"),
        fromName: z.string().trim().min(1).describe("Sender display name"),
        nightmailListId: z
          .string()
          .nullish()
          .describe("Nightmail remote list ID"),
        defaultConsentSource: z
          .string()
          .nullish()
          .describe("Default consent evidence text"),
        publicSignup: z
          .boolean()
          .optional()
          .describe("Whether public double opt-in signup is enabled"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).upsertList(principal.did, input),
        );
      },
      {
        description: "Create or update a mailing list definition (superadmin)",
      },
    ),
    subscribe: orbMethod(
      z.object({
        listId: z.string().trim().min(1).describe("Target list slug"),
        email: emailSchema.describe("Subscriber email address"),
        name: z.string().nullish().describe("Subscriber display name"),
        consentSource: z
          .string()
          .nullish()
          .describe("Consent source description"),
        note: z.string().nullish().describe("Optional subscriber note"),
        confirmBaseUrl: z
          .string()
          .url()
          .optional()
          .describe("Base URL for confirmation/unsubscribe links"),
        skipConfirmation: z
          .boolean()
          .optional()
          .describe("Confirm immediately without sending opt-in email"),
        forceResubscribe: z
          .boolean()
          .optional()
          .describe(
            "Override a prior unsubscribed state when skipConfirmation is true",
          ),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        const delegate = ctx.env as ListsRpcDelegate;
        if (input.skipConfirmation) {
          delegate.requireManageSubscribers(
            principal.did,
            input.listId.trim().toLowerCase(),
          );
        }
        return wrapListsRpcError(() =>
          delegate.subscribe(input.listId, {
            email: input.email,
            name: input.name,
            consentSource: input.consentSource,
            note: input.note,
            confirmBaseUrl: input.confirmBaseUrl ?? "https://lists.harrhy.xyz",
            skipConfirmation: input.skipConfirmation,
            forceResubscribe: input.forceResubscribe,
          }),
        );
      },
      { description: "Subscribe an email address to a mailing list" },
    ),
    deleteSubscription: orbMethod(
      z.object({
        subscriptionId: z.string().trim().min(1).describe("Subscription UUID"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).deleteSubscription(
            principal.did,
            input.subscriptionId,
          ),
        );
      },
      { description: "Delete a subscription record" },
    ),
    draftCampaign: orbMethod(
      z.object({
        campaignId: z.string().nullish().describe("Existing draft campaign ID"),
        listId: z.string().trim().min(1).describe("Target list slug"),
        subject: z.string().trim().min(1).describe("Email subject line"),
        body: z.string().trim().min(1).describe("Markdown/plain campaign body"),
        consentSource: z.string().nullish().describe("Consent source note"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).draftCampaign(principal.did, input),
        );
      },
      { description: "Create or update a draft email campaign" },
    ),
    sendCampaign: orbMethod(
      z.object({
        campaignId: z
          .string()
          .trim()
          .min(1)
          .describe("Draft campaign ID to send"),
        consentSource: z.string().nullish().describe("Consent source override"),
        confirmSend: z.boolean().describe("Must be true to confirm sending"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).sendCampaign(principal.did, input),
        );
      },
      { description: "Send a drafted campaign to confirmed subscribers" },
    ),
    syncAllToNightmail: orbMethod(
      z.object({
        listId: z
          .string()
          .nullish()
          .describe("Optional single list ID to sync"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        if (principal.did === "system:admin-sync") {
          throw new OrbAuthError("Forbidden: superadmin access required");
        }
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).syncAllToNightmail(
            principal.did,
            input.listId,
          ),
        );
      },
      { description: "Sync confirmed subscriptions to Nightmail" },
    ),
    grantAccess: orbMethod(
      z.object({
        subjectDid: didSchema.describe("Target ATProto DID"),
        relation: z
          .enum(["manage_subscribers", "send_campaigns"])
          .describe("Permission relation to grant"),
        listId: z
          .string()
          .nullish()
          .describe("Optional list ID scope (omit for global)"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).grantAccess(principal.did, input),
        );
      },
      { description: "Grant mailing list management or campaign access" },
    ),
    revokeAccess: orbMethod(
      z.object({
        subjectDid: didSchema.describe("Target ATProto DID"),
        relation: z
          .enum(["manage_subscribers", "send_campaigns"])
          .describe("Permission relation to revoke"),
        listId: z
          .string()
          .nullish()
          .describe("Optional list ID scope (omit for global)"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal;
        return wrapListsRpcError(() =>
          (ctx.env as ListsRpcDelegate).revokeAccess(principal.did, input),
        );
      },
      { description: "Revoke mailing list management or campaign access" },
    ),
  },
});

function attachCounts(
  row: ListRow,
  countsMap: Map<string, ListSubscriberCounts>,
): ListWithCounts {
  const counts = countsMap.get(row.list_id) ?? {
    confirmed: 0,
    pending: 0,
    unsubscribed: 0,
  };
  return {
    ...row,
    counts,
    confirmed: counts.confirmed,
    pending: counts.pending,
    unsubscribed: counts.unsubscribed,
  };
}

export async function createListsStore(
  storage: OrbStorageInput,
  options: ListsStoreOptions = {},
) {
  const runtime = new OrbRuntime(storage, ListsOrb, {
    aroundCall: options.aroundCall,
    waitUntil: options.waitUntil,
  });
  await runtime.ensureMigrated();

  const db = runtime.db;
  const rebac = runtime.rebac!;
  const queue = createOrbQueue(resolveOrbSqlStorage(storage));
  const now = options.now ?? Date.now;
  const mailer = options.mailer ?? createListsOutboxMailer(now);
  const operatorDid = options.operatorDid?.trim() || null;
  const confirmationCooldown = new Map<string, number>();

  async function syncAlarm(): Promise<number | null> {
    const nextDue = queue.nextDueAt();
    if (nextDue !== null && options.scheduleAlarm) {
      await options.scheduleAlarm(nextDue);
    }
    return nextDue;
  }

  const superadmins = new Set<string>();
  if (operatorDid) superadmins.add(operatorDid);
  for (const did of options.bootstrapSuperadminDids ?? []) {
    if (did.trim()) superadmins.add(did.trim());
  }
  for (const did of superadmins) {
    rebac.grant(
      {
        objectType: "system",
        objectId: LISTS_SYSTEM_ID,
        relation: "admin",
        subjectType: "did",
        subjectId: did,
      },
      "bootstrap",
    );
  }

  function linkListToSystem(listId: string): void {
    rebac.grant(
      {
        objectType: "list",
        objectId: listId,
        relation: "system",
        subjectType: "system",
        subjectId: LISTS_SYSTEM_ID,
      },
      "bootstrap",
    );
  }

  function ensureSeeded(): void {
    const existingAny = db
      .select({ id: listsTable.list_id })
      .from(listsTable)
      .limit(1)
      .get();

    if (!existingAny) {
      const ts = now();
      const canonicalLists: ListRow[] = [
        {
          list_id: "plow",
          name: "Where the Plow",
          description:
            "Plow alerts, live snowplow tracking updates, and new features across Newfoundland.",
          from_email: "plow@harrhy.xyz",
          from_name: "Where the Plow",
          nightmail_list_id: options.plowNightmailListId?.trim() || null,
          default_consent_source:
            "Double opt-in signup on plow.harrhy.xyz / lists.harrhy.xyz",
          public_signup: 1,
          created_at: ts,
          updated_at: ts,
        },
        {
          list_id: "siliconharbour",
          name: "Silicon Harbour",
          description:
            "Tech jobs, community events, and news from Newfoundland and Labrador's tech scene.",
          from_email: "newsletter@siliconharbour.dev",
          from_name: "Silicon Harbour",
          nightmail_list_id: null,
          default_consent_source:
            "Double opt-in signup on siliconharbour.dev / lists.harrhy.xyz",
          public_signup: 1,
          created_at: ts + 1,
          updated_at: ts + 1,
        },
        {
          list_id: "projects",
          name: "Jack's Projects",
          description:
            "Occasional dispatches on new experiments, software, and writing from Jack Harrhy.",
          from_email: "lists@harrhy.xyz",
          from_name: "Jack Harrhy",
          nightmail_list_id: null,
          default_consent_source:
            "Double opt-in signup on harrhy.xyz / lists.harrhy.xyz",
          public_signup: 1,
          created_at: ts + 2,
          updated_at: ts + 2,
        },
      ];

      for (const row of canonicalLists) {
        db.insert(listsTable).values(row).onConflictDoNothing().run();
        linkListToSystem(row.list_id);
      }
      return;
    }

    const configuredPlowId = options.plowNightmailListId?.trim();
    if (configuredPlowId) {
      const plowRow = db
        .select()
        .from(listsTable)
        .where(eq(listsTable.list_id, "plow"))
        .get();
      if (plowRow && !plowRow.nightmail_list_id) {
        db.update(listsTable)
          .set({ nightmail_list_id: configuredPlowId })
          .where(eq(listsTable.list_id, "plow"))
          .run();
      }
    }
  }

  ensureSeeded();

  function appendListAudit(params: {
    listId?: string | null;
    actorDid: string;
    action: string;
    targetId?: string | null;
    detail?: Record<string, unknown> | null;
  }): void {
    db.insert(listAuditLog)
      .values({
        audit_id: crypto.randomUUID(),
        list_id: params.listId ?? null,
        actor_did: params.actorDid,
        action: params.action,
        target_id: params.targetId ?? null,
        detail_json: params.detail ? JSON.stringify(params.detail) : null,
        created_at: now(),
      })
      .run();
  }

  function isSuperadminDid(actorDid: string | null | undefined): boolean {
    const clean = actorDid?.trim();
    if (!clean) return false;
    if (operatorDid && clean === operatorDid) return true;
    return rebac.check("did", clean, "superadmin", "system", LISTS_SYSTEM_ID);
  }

  function canManageSubscribersOnList(
    actorDid: string | null | undefined,
    listId: string,
  ): boolean {
    const clean = actorDid?.trim();
    if (!clean) return false;
    if (isSuperadminDid(clean)) return true;
    if (
      rebac.check("did", clean, "manage_subscribers", "system", LISTS_SYSTEM_ID)
    ) {
      return true;
    }
    return rebac.check("did", clean, "manage_subscribers", "list", listId);
  }

  function canSendCampaignsOnList(
    actorDid: string | null | undefined,
    listId: string,
  ): boolean {
    const clean = actorDid?.trim();
    if (!clean) return false;
    if (isSuperadminDid(clean)) return true;
    if (
      rebac.check("did", clean, "send_campaigns", "system", LISTS_SYSTEM_ID)
    ) {
      return true;
    }
    return rebac.check("did", clean, "send_campaigns", "list", listId);
  }

  function requireSuperadmin(actorDid: string): void {
    if (!isSuperadminDid(actorDid)) {
      throw new OrbAuthError("Forbidden: superadmin access required");
    }
  }

  function requireManageSubscribers(actorDid: string, listId: string): void {
    if (!canManageSubscribersOnList(actorDid, listId)) {
      throw new OrbAuthError(
        `Forbidden: missing manage_subscribers permission on list ${listId}`,
      );
    }
  }

  function requireSendCampaigns(actorDid: string, listId: string): void {
    if (!canSendCampaignsOnList(actorDid, listId)) {
      throw new OrbAuthError(
        `Forbidden: missing send_campaigns permission on list ${listId}`,
      );
    }
  }

  function computeCountsByListId(): Map<string, ListSubscriberCounts> {
    const allSubs = db
      .select({
        list_id: listSubscriptions.list_id,
        state: listSubscriptions.state,
      })
      .from(listSubscriptions)
      .all();
    const map = new Map<
      string,
      { confirmed: number; pending: number; unsubscribed: number }
    >();
    for (const row of allSubs) {
      let entry = map.get(row.list_id);
      if (!entry) {
        entry = { confirmed: 0, pending: 0, unsubscribed: 0 };
        map.set(row.list_id, entry);
      }
      if (row.state === "confirmed") entry.confirmed += 1;
      else if (row.state === "pending") entry.pending += 1;
      else if (row.state === "unsubscribed") entry.unsubscribed += 1;
    }
    return map;
  }

  function listLists(opts?: { publicOnly?: boolean }): ListWithCounts[] {
    ensureSeeded();
    const rows = db
      .select()
      .from(listsTable)
      .orderBy(asc(listsTable.created_at), asc(listsTable.list_id))
      .all();
    const filtered = opts?.publicOnly
      ? rows.filter((r) => r.public_signup === 1)
      : rows;
    const countsMap = computeCountsByListId();
    return filtered.map((row) => attachCounts(row, countsMap));
  }

  function getList(listId: string): ListWithCounts | null {
    ensureSeeded();
    const clean = listId.trim().toLowerCase();
    if (!clean) return null;
    const row = db
      .select()
      .from(listsTable)
      .where(eq(listsTable.list_id, clean))
      .get();
    if (!row) return null;
    return attachCounts(row, computeCountsByListId());
  }

  function upsertListInternal(
    actorDid: string,
    input: UpsertListInput,
  ): ListWithCounts {
    const parsedSlug = slugSchema.safeParse(input.listId);
    if (!parsedSlug.success || RESERVED_LIST_SLUGS.has(parsedSlug.data)) {
      throw new ListsError(
        400,
        "List ID must be a lowercase alphanumeric slug (and not a reserved path)",
      );
    }
    const listId = parsedSlug.data;
    const name = input.name.trim();
    if (!name) {
      throw new ListsError(400, "List name is required");
    }
    const parsedFromEmail = emailSchema.safeParse(input.fromEmail);
    if (!parsedFromEmail.success) {
      throw new ListsError(400, "Valid sender email (from_email) is required");
    }
    const fromName = input.fromName.trim();
    if (!fromName) {
      throw new ListsError(400, "Sender name (from_name) is required");
    }
    const description = (input.description ?? "").trim();
    const nightmailListId = input.nightmailListId?.trim() || null;
    const defaultConsentSource =
      input.defaultConsentSource?.trim() ||
      `Double opt-in signup on lists.harrhy.xyz/${listId}`;
    const publicSignup =
      input.publicSignup === undefined
        ? 1
        : input.publicSignup === true || input.publicSignup === 1
          ? 1
          : 0;

    const ts = now();
    const existing = db
      .select()
      .from(listsTable)
      .where(eq(listsTable.list_id, listId))
      .get();

    if (existing) {
      db.update(listsTable)
        .set({
          name,
          description,
          from_email: parsedFromEmail.data,
          from_name: fromName,
          nightmail_list_id: nightmailListId,
          default_consent_source: defaultConsentSource,
          public_signup: publicSignup,
          updated_at: ts,
        })
        .where(eq(listsTable.list_id, listId))
        .run();
    } else {
      db.insert(listsTable)
        .values({
          list_id: listId,
          name,
          description,
          from_email: parsedFromEmail.data,
          from_name: fromName,
          nightmail_list_id: nightmailListId,
          default_consent_source: defaultConsentSource,
          public_signup: publicSignup,
          created_at: ts,
          updated_at: ts,
        })
        .run();
    }
    linkListToSystem(listId);
    appendListAudit({
      listId,
      actorDid,
      action: existing ? "update_list" : "create_list",
      targetId: listId,
      detail: {
        name,
        from_email: parsedFromEmail.data,
        nightmail_list_id: nightmailListId,
        public_signup: publicSignup,
      },
    });
    return getList(listId)!;
  }

  async function ensureListNightmailId(
    list: ListWithCounts,
  ): Promise<{ list: ListWithCounts; provisioned: boolean }> {
    if (mailer.kind !== "nightmail" || list.nightmail_list_id) {
      return { list, provisioned: false };
    }
    const { listId: remoteId } = await mailer.ensureRemoteList({
      name: list.name,
      description: list.description,
    });
    const ts = now();
    db.update(listsTable)
      .set({ nightmail_list_id: remoteId, updated_at: ts })
      .where(eq(listsTable.list_id, list.list_id))
      .run();
    return {
      list: { ...list, nightmail_list_id: remoteId, updated_at: ts },
      provisioned: true,
    };
  }

  async function upsertList(
    actorDid: string,
    input: UpsertListInput,
  ): Promise<ListWithCounts> {
    requireSuperadmin(actorDid);
    let saved = upsertListInternal(actorDid, input);
    if (mailer.kind === "nightmail" && !saved.nightmail_list_id) {
      const ensured = await ensureListNightmailId(saved);
      saved = ensured.list;
    }
    return saved;
  }

  function upsertSubscriberRow(params: {
    email: string;
    name?: string | null;
    createdAt?: number | null;
  }): ListSubscriberRow {
    const ts = now();
    const cleanName = params.name?.trim() || null;
    const existing = db
      .select()
      .from(listSubscribers)
      .where(eq(listSubscribers.email, params.email))
      .get();
    if (existing) {
      if (cleanName && cleanName !== existing.display_name) {
        db.update(listSubscribers)
          .set({ display_name: cleanName, updated_at: ts })
          .where(eq(listSubscribers.subscriber_id, existing.subscriber_id))
          .run();
        return { ...existing, display_name: cleanName, updated_at: ts };
      }
      return existing;
    }
    const created: ListSubscriberRow = {
      subscriber_id: crypto.randomUUID(),
      email: params.email,
      display_name: cleanName,
      nightmail_contact_id: null,
      created_at: params.createdAt ?? ts,
      updated_at: ts,
    };
    db.insert(listSubscribers).values(created).run();
    return created;
  }

  async function syncConfirmedToNightmail(params: {
    list: ListWithCounts;
    subscriber: ListSubscriberRow;
    source: string;
    evidence: string;
    occurredAt: number;
  }): Promise<string | null> {
    let targetList = params.list;
    if (mailer.kind === "nightmail" && !targetList.nightmail_list_id) {
      const ensured = await ensureListNightmailId(targetList);
      targetList = ensured.list;
    }
    if (!targetList.nightmail_list_id) {
      return params.subscriber.nightmail_contact_id;
    }
    const { contactId } = await mailer.addToList({
      nightmailListId: targetList.nightmail_list_id,
      email: params.subscriber.email,
      name: params.subscriber.display_name,
      source: params.source,
      evidence: params.evidence,
      occurredAt: params.occurredAt,
      properties: { list_id: targetList.list_id },
    });
    db.update(listSubscribers)
      .set({ nightmail_contact_id: contactId, updated_at: now() })
      .where(eq(listSubscribers.subscriber_id, params.subscriber.subscriber_id))
      .run();
    return contactId;
  }

  async function syncAllToNightmail(
    actorDid: string,
    onlyListId?: string | null,
  ): Promise<{
    listsProvisioned: number;
    contactsSynced: number;
    errors: string[];
  }> {
    if (actorDid !== "system:admin-sync") {
      requireSuperadmin(actorDid);
    }
    if (mailer.kind !== "nightmail") {
      return {
        listsProvisioned: 0,
        contactsSynced: 0,
        errors: ["Nightmail API key is not configured on this instance."],
      };
    }
    const targets = onlyListId
      ? [getList(onlyListId)].filter((l): l is ListWithCounts => l !== null)
      : listLists();
    let listsProvisioned = 0;
    let contactsSynced = 0;
    const errors: string[] = [];

    for (const rawList of targets) {
      let list = rawList;
      try {
        const ensured = await ensureListNightmailId(list);
        list = ensured.list;
        if (ensured.provisioned) listsProvisioned++;
      } catch (err) {
        errors.push(
          `list ${list.list_id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }

      const confirmedSubs = db
        .select()
        .from(listSubscriptions)
        .where(eq(listSubscriptions.list_id, list.list_id))
        .all()
        .filter((s) => s.state === "confirmed");

      for (const sub of confirmedSubs) {
        const subscriber = db
          .select()
          .from(listSubscribers)
          .where(eq(listSubscribers.subscriber_id, sub.subscriber_id))
          .get();
        if (!subscriber) continue;
        try {
          await syncConfirmedToNightmail({
            list,
            subscriber,
            source: sub.consent_source || list.default_consent_source,
            evidence:
              sub.note ||
              sub.consent_source ||
              `Synced confirmed subscription for ${list.list_id}`,
            occurredAt: sub.confirmed_at ?? sub.created_at,
          });
          contactsSynced++;
        } catch (err) {
          errors.push(
            `${list.list_id}/${subscriber.email}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    appendListAudit({
      listId: onlyListId ?? null,
      actorDid,
      action: "sync_nightmail",
      targetId: onlyListId ?? "all",
      detail: {
        lists_provisioned: listsProvisioned,
        contacts_synced: contactsSynced,
        error_count: errors.length,
      },
    });

    return { listsProvisioned, contactsSynced, errors };
  }

  async function subscribe(listId: string, input: SubscribeInput) {
    const list = getList(listId);
    if (!list) {
      throw new ListsError(404, `List not found: ${listId}`);
    }
    if (!input.skipConfirmation && list.public_signup === 0) {
      throw new ListsError(403, "Public signup is disabled for this list");
    }
    const parsedEmail = emailSchema.safeParse(input.email);
    if (!parsedEmail.success) {
      throw new ListsError(400, "Enter a valid email address");
    }
    const email = parsedEmail.data;
    const ts = now();
    const subscriber = upsertSubscriberRow({
      email,
      name: input.name,
      createdAt: input.createdAt,
    });

    const existing = db
      .select()
      .from(listSubscriptions)
      .where(
        and(
          eq(listSubscriptions.list_id, list.list_id),
          eq(listSubscriptions.subscriber_id, subscriber.subscriber_id),
        ),
      )
      .get();

    const consentSource =
      input.consentSource?.trim() || list.default_consent_source;
    const note = input.note?.trim() || existing?.note || null;
    const metadataJson =
      serializeMetadata(input.metadata) ?? existing?.metadata_json ?? null;

    if (input.skipConfirmation) {
      if (existing?.state === "unsubscribed" && !input.forceResubscribe) {
        return {
          status: "skipped_unsubscribed" as const,
          subscriptionId: existing.subscription_id,
          subscriberId: subscriber.subscriber_id,
          state: "unsubscribed" as const,
        };
      }
      if (existing?.state === "confirmed") {
        return {
          status: "confirmed" as const,
          subscriptionId: existing.subscription_id,
          subscriberId: subscriber.subscriber_id,
          state: "confirmed" as const,
        };
      }

      const confirmedAt = input.confirmedAt ?? ts;
      const subscriptionId = existing?.subscription_id ?? crypto.randomUUID();
      const unsubscribeToken = existing?.unsubscribe_token ?? randomToken();

      await syncConfirmedToNightmail({
        list,
        subscriber,
        source: consentSource,
        evidence: consentSource,
        occurredAt: confirmedAt,
      });

      if (existing) {
        db.update(listSubscriptions)
          .set({
            state: "confirmed",
            confirm_token: null,
            consent_source: consentSource,
            note,
            metadata_json: metadataJson,
            confirmed_at: confirmedAt,
            unsubscribed_at: null,
            updated_at: ts,
          })
          .where(eq(listSubscriptions.subscription_id, subscriptionId))
          .run();
      } else {
        db.insert(listSubscriptions)
          .values({
            subscription_id: subscriptionId,
            list_id: list.list_id,
            subscriber_id: subscriber.subscriber_id,
            state: "confirmed",
            confirm_token: null,
            unsubscribe_token: unsubscribeToken,
            consent_source: consentSource,
            note,
            metadata_json: metadataJson,
            confirmed_at: confirmedAt,
            unsubscribed_at: null,
            created_at: input.createdAt ?? ts,
            updated_at: ts,
          })
          .run();
      }

      appendListAudit({
        listId: list.list_id,
        actorDid: "system",
        action: "subscribe_direct",
        targetId: subscriptionId,
        detail: { email },
      });

      return {
        status: "confirmed" as const,
        subscriptionId,
        subscriberId: subscriber.subscriber_id,
        state: "confirmed" as const,
      };
    }

    // Standard double opt-in: uniform external status to prevent email enumeration
    if (existing?.state === "confirmed") {
      return {
        status: "check_email" as const,
        subscriptionId: existing.subscription_id,
        subscriberId: subscriber.subscriber_id,
        state: "confirmed" as const,
      };
    }

    const cooldownKey = `${list.list_id}:${email}`;
    const lastSentAt = confirmationCooldown.get(cooldownKey);
    if (
      (existing?.state === "pending" || existing?.state === "unsubscribed") &&
      lastSentAt !== undefined &&
      ts - lastSentAt < CONFIRMATION_COOLDOWN_MS
    ) {
      return {
        status: "check_email" as const,
        subscriptionId: existing.subscription_id,
        subscriberId: subscriber.subscriber_id,
        state:
          existing.state === "unsubscribed"
            ? ("unsubscribed" as const)
            : ("pending" as const),
      };
    }

    const subscriptionId = existing?.subscription_id ?? crypto.randomUUID();
    const confirmToken = randomToken();
    const unsubscribeToken = existing?.unsubscribe_token ?? randomToken();
    const preserveUnsubscribed = existing?.state === "unsubscribed";

    if (existing) {
      db.update(listSubscriptions)
        .set({
          state: preserveUnsubscribed ? "unsubscribed" : "pending",
          confirm_token: confirmToken,
          unsubscribe_token: unsubscribeToken,
          consent_source: consentSource,
          note,
          metadata_json: metadataJson,
          unsubscribed_at: preserveUnsubscribed
            ? existing.unsubscribed_at
            : null,
          updated_at: ts,
        })
        .where(eq(listSubscriptions.subscription_id, subscriptionId))
        .run();
    } else {
      db.insert(listSubscriptions)
        .values({
          subscription_id: subscriptionId,
          list_id: list.list_id,
          subscriber_id: subscriber.subscriber_id,
          state: "pending",
          confirm_token: confirmToken,
          unsubscribe_token: unsubscribeToken,
          consent_source: consentSource,
          note,
          metadata_json: metadataJson,
          confirmed_at: null,
          unsubscribed_at: null,
          created_at: input.createdAt ?? ts,
          updated_at: ts,
        })
        .run();
    }

    await mailer.sendConfirmation({
      to: email,
      name: subscriber.display_name,
      listName: list.name,
      from: list.from_email,
      fromName: list.from_name,
      confirmUrl: buildTokenUrl(input.confirmBaseUrl, "/confirm", confirmToken),
      unsubscribeUrl: buildTokenUrl(
        input.confirmBaseUrl,
        "/unsubscribe",
        unsubscribeToken,
      ),
      idempotencyKey: `lists-confirm-${subscriptionId}-${confirmToken.slice(0, 12)}`,
    });
    confirmationCooldown.set(cooldownKey, ts);

    appendListAudit({
      listId: list.list_id,
      actorDid: "public",
      action: "subscribe",
      targetId: subscriptionId,
      detail: { list_id: list.list_id },
    });

    return {
      status: "check_email" as const,
      subscriptionId,
      subscriberId: subscriber.subscriber_id,
      state: preserveUnsubscribed
        ? ("unsubscribed" as const)
        : ("pending" as const),
    };
  }

  async function confirm(token: string) {
    const clean = token.trim();
    if (clean.length < 16) {
      return { status: "invalid" as const };
    }
    const sub = db
      .select()
      .from(listSubscriptions)
      .where(eq(listSubscriptions.confirm_token, clean))
      .get();
    if (!sub) {
      return { status: "invalid" as const };
    }
    const list = getList(sub.list_id);
    const subscriber = db
      .select()
      .from(listSubscribers)
      .where(eq(listSubscribers.subscriber_id, sub.subscriber_id))
      .get();
    if (!list || !subscriber) {
      return { status: "invalid" as const };
    }
    if (sub.state === "confirmed") {
      return {
        status: "confirmed" as const,
        listId: list.list_id,
        listName: list.name,
        subscriptionId: sub.subscription_id,
      };
    }

    const ts = now();
    await syncConfirmedToNightmail({
      list,
      subscriber,
      source: sub.consent_source,
      evidence: `Confirmed via emailed link for ${list.name} at ${new Date(ts).toISOString()}`,
      occurredAt: ts,
    });

    db.update(listSubscriptions)
      .set({
        state: "confirmed",
        confirmed_at: ts,
        unsubscribed_at: null,
        updated_at: ts,
      })
      .where(eq(listSubscriptions.subscription_id, sub.subscription_id))
      .run();

    appendListAudit({
      listId: list.list_id,
      actorDid: "public",
      action: "confirm",
      targetId: sub.subscription_id,
      detail: { list_id: list.list_id },
    });

    return {
      status: "confirmed" as const,
      listId: list.list_id,
      listName: list.name,
      subscriptionId: sub.subscription_id,
    };
  }

  function getUnsubscribePreview(token: string): {
    listId: string;
    listName: string;
  } | null {
    const clean = token.trim();
    if (clean.length < 16) return null;
    const sub = db
      .select()
      .from(listSubscriptions)
      .where(eq(listSubscriptions.unsubscribe_token, clean))
      .get();
    if (!sub) return null;
    const list = getList(sub.list_id);
    return {
      listId: sub.list_id,
      listName: list?.name ?? sub.list_id,
    };
  }

  async function unsubscribe(token: string) {
    const clean = token.trim();
    if (clean.length < 16) {
      return { status: "invalid" as const };
    }
    const sub = db
      .select()
      .from(listSubscriptions)
      .where(eq(listSubscriptions.unsubscribe_token, clean))
      .get();
    if (!sub) {
      return { status: "invalid" as const };
    }
    const list = getList(sub.list_id);
    const subscriber = db
      .select()
      .from(listSubscribers)
      .where(eq(listSubscribers.subscriber_id, sub.subscriber_id))
      .get();

    const ts = now();
    if (
      sub.state !== "unsubscribed" &&
      list?.nightmail_list_id &&
      subscriber?.nightmail_contact_id
    ) {
      await mailer.removeFromList({
        nightmailListId: list.nightmail_list_id,
        contactId: subscriber.nightmail_contact_id,
        occurredAt: ts,
      });
    }

    db.update(listSubscriptions)
      .set({
        state: "unsubscribed",
        unsubscribed_at: sub.unsubscribed_at ?? ts,
        confirm_token: null,
        updated_at: ts,
      })
      .where(eq(listSubscriptions.subscription_id, sub.subscription_id))
      .run();

    appendListAudit({
      listId: sub.list_id,
      actorDid: "public",
      action: "unsubscribe",
      targetId: sub.subscription_id,
      detail: { list_id: sub.list_id },
    });

    return {
      status: "unsubscribed" as const,
      listId: sub.list_id,
      listName: list?.name ?? sub.list_id,
      subscriptionId: sub.subscription_id,
    };
  }

  async function deleteSubscription(actorDid: string, subscriptionId: string) {
    const cleanId = subscriptionId.trim();
    if (!cleanId) {
      throw new ListsError(400, "Subscription ID is required");
    }
    const sub = db
      .select()
      .from(listSubscriptions)
      .where(eq(listSubscriptions.subscription_id, cleanId))
      .get();
    if (!sub) {
      throw new ListsError(404, "Subscription not found");
    }
    requireManageSubscribers(actorDid, sub.list_id);

    const list = getList(sub.list_id);
    const subscriber = db
      .select()
      .from(listSubscribers)
      .where(eq(listSubscribers.subscriber_id, sub.subscriber_id))
      .get();

    if (
      sub.state === "confirmed" &&
      list?.nightmail_list_id &&
      subscriber?.nightmail_contact_id
    ) {
      await mailer.removeFromList({
        nightmailListId: list.nightmail_list_id,
        contactId: subscriber.nightmail_contact_id,
        occurredAt: now(),
      });
    }

    db.delete(listSubscriptions)
      .where(eq(listSubscriptions.subscription_id, cleanId))
      .run();

    appendListAudit({
      listId: sub.list_id,
      actorDid,
      action: "delete_subscription",
      targetId: cleanId,
      detail: { email: subscriber?.email ?? null },
    });

    return {
      deleted: true as const,
      subscriptionId: cleanId,
      listId: sub.list_id,
    };
  }

  function draftCampaign(
    actorDid: string,
    input: DraftCampaignInput,
  ): ListCampaignRow {
    const listId = input.listId.trim().toLowerCase();
    const list = getList(listId);
    if (!list) {
      throw new ListsError(404, `List not found: ${input.listId}`);
    }
    requireSendCampaigns(actorDid, list.list_id);

    const subject = input.subject.trim();
    const body = input.body.trim();
    if (!subject || !body) {
      throw new ListsError(400, "Campaign subject and body are required");
    }
    const consentSource =
      input.consentSource?.trim() || list.default_consent_source;
    const ts = now();

    const campaignId = input.campaignId?.trim();
    if (campaignId) {
      const existing = db
        .select()
        .from(listCampaigns)
        .where(eq(listCampaigns.campaign_id, campaignId))
        .get();
      if (!existing) {
        throw new ListsError(404, "Campaign not found");
      }
      requireSendCampaigns(actorDid, existing.list_id);
      if (existing.state !== "draft") {
        throw new ListsError(
          400,
          `Campaign is ${existing.state}; only drafts can be edited`,
        );
      }
      db.update(listCampaigns)
        .set({
          list_id: list.list_id,
          subject,
          body,
          consent_source: consentSource,
          updated_at: ts,
        })
        .where(eq(listCampaigns.campaign_id, campaignId))
        .run();
      appendListAudit({
        listId: list.list_id,
        actorDid,
        action: "draft_campaign",
        targetId: campaignId,
        detail: { subject },
      });
      return db
        .select()
        .from(listCampaigns)
        .where(eq(listCampaigns.campaign_id, campaignId))
        .get()!;
    }

    const created: ListCampaignRow = {
      campaign_id: crypto.randomUUID(),
      list_id: list.list_id,
      subject,
      body,
      state: "draft",
      consent_source: consentSource,
      nightmail_campaign_id: null,
      recipient_count: null,
      last_error: null,
      created_by: actorDid,
      sent_at: null,
      created_at: ts,
      updated_at: ts,
    };
    db.insert(listCampaigns).values(created).run();
    appendListAudit({
      listId: list.list_id,
      actorDid,
      action: "draft_campaign",
      targetId: created.campaign_id,
      detail: { subject },
    });
    return created;
  }

  async function sendCampaign(actorDid: string, input: SendCampaignInput) {
    if (!input.confirmSend) {
      throw new ListsError(
        400,
        "Confirm subscriber consent before sending this campaign",
      );
    }
    const campaignId = input.campaignId.trim();
    const campaign = db
      .select()
      .from(listCampaigns)
      .where(eq(listCampaigns.campaign_id, campaignId))
      .get();
    if (!campaign) {
      throw new ListsError(404, "Campaign not found");
    }
    requireSendCampaigns(actorDid, campaign.list_id);
    if (campaign.state === "sent") {
      throw new ListsError(400, "Campaign has already been sent");
    }

    const list = getList(campaign.list_id);
    if (!list) {
      throw new ListsError(404, `List not found: ${campaign.list_id}`);
    }

    const recipientCount = list.counts.confirmed;
    const consentSource =
      input.consentSource?.trim() ||
      campaign.consent_source?.trim() ||
      list.default_consent_source;
    const ts = now();

    try {
      if (mailer.kind === "nightmail" && !list.nightmail_list_id) {
        throw new Error(
          `List "${list.list_id}" has no Nightmail list ID configured`,
        );
      }
      const { campaignId: nightmailCampaignId } = await mailer.sendCampaign({
        nightmailListId: list.nightmail_list_id ?? list.list_id,
        from: list.from_email,
        fromName: list.from_name,
        name: `${list.name}: ${campaign.subject}`.slice(0, 200),
        subject: campaign.subject,
        html: campaignBodyToBlockHtml(campaign.body),
        consentSource,
      });
      const sentAt = now();
      db.update(listCampaigns)
        .set({
          state: "sent",
          consent_source: consentSource,
          nightmail_campaign_id: nightmailCampaignId,
          recipient_count: recipientCount,
          last_error: null,
          sent_at: sentAt,
          updated_at: sentAt,
        })
        .where(eq(listCampaigns.campaign_id, campaign.campaign_id))
        .run();

      appendListAudit({
        listId: list.list_id,
        actorDid,
        action: "send_campaign",
        targetId: campaign.campaign_id,
        detail: {
          subject: campaign.subject,
          recipientCount,
          nightmailCampaignId,
        },
      });

      return {
        campaignId: campaign.campaign_id,
        listId: list.list_id,
        state: "sent" as const,
        recipientCount,
        nightmailCampaignId,
        sentAt,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      let retryJobId: string | undefined;
      if (isTransientDeliveryError(err)) {
        retryJobId = queue.enqueue<CampaignRetryPayload>({
          type: "send_campaign_email",
          payload: {
            campaignId: campaign.campaign_id,
            listId: list.list_id,
            actorDid,
            nightmailListId: list.nightmail_list_id ?? list.list_id,
            from: list.from_email,
            fromName: list.from_name,
            name: `${list.name}: ${campaign.subject}`.slice(0, 200),
            subject: campaign.subject,
            html: campaignBodyToBlockHtml(campaign.body),
            consentSource,
            recipientCount,
          },
          maxAttempts: 4,
          delayMs: 30_000,
          now: ts,
        });
        await syncAlarm();
      }

      db.update(listCampaigns)
        .set({
          state: "failed",
          consent_source: consentSource,
          recipient_count: recipientCount,
          last_error: message.slice(0, 500),
          updated_at: ts,
        })
        .where(eq(listCampaigns.campaign_id, campaign.campaign_id))
        .run();

      appendListAudit({
        listId: list.list_id,
        actorDid,
        action: "send_campaign_failed",
        targetId: campaign.campaign_id,
        detail: {
          error: message.slice(0, 500),
          ...(retryJobId ? { retryJobId } : {}),
        },
      });

      return {
        campaignId: campaign.campaign_id,
        listId: list.list_id,
        state: "failed" as const,
        recipientCount,
        error: message,
        ...(retryJobId ? { retryJobId } : {}),
      };
    }
  }

  async function processRetryQueue(
    opts: OrbQueueProcessOptions = {},
  ): Promise<OrbQueueProcessResult & { readonly nextDueAt: number | null }> {
    const runNow = opts.now ?? now();
    const result = await queue.processDue(
      async (job) => {
        if (job.type !== "send_campaign_email") {
          throw new Error(`Unsupported retry job type: ${job.type}`);
        }
        const payload = job.payload as CampaignRetryPayload;
        const current = db
          .select()
          .from(listCampaigns)
          .where(eq(listCampaigns.campaign_id, payload.campaignId))
          .get();
        if (!current || current.state === "sent") {
          return;
        }
        try {
          const { campaignId: nightmailCampaignId } = await mailer.sendCampaign(
            {
              nightmailListId: payload.nightmailListId,
              from: payload.from,
              fromName: payload.fromName,
              name: payload.name,
              subject: payload.subject,
              html: payload.html,
              consentSource: payload.consentSource,
            },
          );
          const sentAt = opts.now ?? now();
          db.update(listCampaigns)
            .set({
              state: "sent",
              nightmail_campaign_id: nightmailCampaignId,
              recipient_count: payload.recipientCount,
              last_error: null,
              sent_at: sentAt,
              updated_at: sentAt,
            })
            .where(eq(listCampaigns.campaign_id, payload.campaignId))
            .run();
          appendListAudit({
            listId: payload.listId,
            actorDid: payload.actorDid,
            action: "send_campaign",
            targetId: payload.campaignId,
            detail: {
              subject: payload.subject,
              recipientCount: payload.recipientCount,
              nightmailCampaignId,
              retriedJobId: job.id,
            },
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          db.update(listCampaigns)
            .set({
              last_error: message.slice(0, 500),
              updated_at: opts.now ?? now(),
            })
            .where(eq(listCampaigns.campaign_id, payload.campaignId))
            .run();
          throw err;
        }
      },
      {
        baseBackoffMs: 30_000,
        maxBackoffMs: 3_600_000,
        ...opts,
        now: runNow,
      },
    );
    queue.pruneDone(undefined, runNow);
    const nextDueAt = await syncAlarm();
    return { ...result, nextDueAt };
  }

  function queueStats(): OrbQueueStats {
    return queue.stats();
  }

  function listDeadLetters(limit?: number): OrbQueueJob[] {
    return queue.listDead(limit);
  }

  async function retryDeadLetter(id: string): Promise<boolean> {
    const retried = queue.retryDead(id, now());
    if (retried) {
      await syncAlarm();
    }
    return retried;
  }

  function nextRetryDueAt(): number | null {
    return queue.nextDueAt();
  }

  async function importSubscriptions(
    actorDid: string,
    input: ImportSubscriptionsInput,
  ): Promise<{ imported: number; skipped: number; lists: number }> {
    const isSystemImport = actorDid === "system:admin-import";
    const superadmin = isSystemImport || isSuperadminDid(actorDid);

    if (input.lists && input.lists.length > 0 && !superadmin) {
      throw new OrbAuthError(
        "Forbidden: superadmin access required to import list definitions",
      );
    }

    if (!superadmin) {
      const distinctListIds = new Set(
        (input.subscriptions ?? []).map((s) => s.listId.trim().toLowerCase()),
      );
      for (const lid of distinctListIds) {
        requireManageSubscribers(actorDid, lid);
      }
    }

    let listsUpserted = 0;
    for (const listDef of input.lists ?? []) {
      upsertListInternal(actorDid, listDef);
      listsUpserted += 1;
    }

    let imported = 0;
    let skipped = 0;
    const seenInBatch = new Set<string>();

    for (const item of input.subscriptions ?? []) {
      const listId = item.listId.trim().toLowerCase();
      const list = getList(listId);
      if (!list) {
        throw new ListsError(400, `Unknown listId in import: ${item.listId}`);
      }
      const parsedEmail = emailSchema.safeParse(item.email);
      if (!parsedEmail.success) {
        skipped += 1;
        continue;
      }
      const email = parsedEmail.data;
      const batchKey = `${list.list_id}:${email}`;
      if (seenInBatch.has(batchKey)) {
        skipped += 1;
        continue;
      }
      seenInBatch.add(batchKey);

      const ts = now();
      const createdAt = item.createdAt ?? ts;
      const subscriber = upsertSubscriberRow({
        email,
        name: item.name,
        createdAt,
      });

      const existing = db
        .select()
        .from(listSubscriptions)
        .where(
          and(
            eq(listSubscriptions.list_id, list.list_id),
            eq(listSubscriptions.subscriber_id, subscriber.subscriber_id),
          ),
        )
        .get();

      const targetState: ListSubscriptionState = item.state ?? "confirmed";

      if (existing) {
        // Never resurrect an unsubscribed address, and skip identical/already-present rows.
        if (
          targetState === "unsubscribed" &&
          existing.state !== "unsubscribed"
        ) {
          const unsubAt = item.unsubscribedAt ?? ts;
          if (list.nightmail_list_id && subscriber.nightmail_contact_id) {
            await mailer.removeFromList({
              nightmailListId: list.nightmail_list_id,
              contactId: subscriber.nightmail_contact_id,
              occurredAt: unsubAt,
            });
          }
          db.update(listSubscriptions)
            .set({
              state: "unsubscribed",
              confirm_token: null,
              unsubscribed_at: unsubAt,
              updated_at: ts,
            })
            .where(
              eq(listSubscriptions.subscription_id, existing.subscription_id),
            )
            .run();
          imported += 1;
          continue;
        }
        skipped += 1;
        continue;
      }

      const consentSource =
        item.consentSource?.trim() || list.default_consent_source;
      const confirmedAt =
        targetState === "confirmed" ? (item.confirmedAt ?? createdAt) : null;
      const unsubscribedAt =
        targetState === "unsubscribed" ? (item.unsubscribedAt ?? ts) : null;

      if (targetState === "confirmed") {
        await syncConfirmedToNightmail({
          list,
          subscriber,
          source: consentSource,
          evidence: consentSource,
          occurredAt: confirmedAt ?? ts,
        });
      }

      db.insert(listSubscriptions)
        .values({
          subscription_id: crypto.randomUUID(),
          list_id: list.list_id,
          subscriber_id: subscriber.subscriber_id,
          state: targetState,
          confirm_token: targetState === "pending" ? randomToken() : null,
          unsubscribe_token: randomToken(),
          consent_source: consentSource,
          note: item.note?.trim() || null,
          metadata_json: serializeMetadata(item.metadata),
          confirmed_at: confirmedAt,
          unsubscribed_at: unsubscribedAt,
          created_at: createdAt,
          updated_at: ts,
        })
        .run();
      imported += 1;
    }

    appendListAudit({
      listId: null,
      actorDid,
      action: "import_subscriptions",
      targetId: null,
      detail: { imported, skipped, lists: listsUpserted },
    });

    return { imported, skipped, lists: listsUpserted };
  }

  function capabilities(actorDid: string): ListsCapabilities {
    const clean = actorDid?.trim();
    if (!clean) {
      return {
        isSuperadmin: false,
        canManageAny: false,
        managedListIds: [],
        canSendAny: false,
      };
    }
    ensureSeeded();
    const allListIds = db
      .select({ id: listsTable.list_id })
      .from(listsTable)
      .orderBy(asc(listsTable.list_id))
      .all()
      .map((r) => r.id);

    const isSuperadmin = isSuperadminDid(clean);
    const managedSet = new Set<string>();
    let canSendAny = isSuperadmin;

    for (const lid of allListIds) {
      const canManageSub = canManageSubscribersOnList(clean, lid);
      const canSend = canSendCampaignsOnList(clean, lid);
      if (canManageSub || canSend) {
        managedSet.add(lid);
      }
      if (canSend) {
        canSendAny = true;
      }
    }

    const managedListIds = [...managedSet].toSorted();
    return {
      isSuperadmin,
      canManageAny: isSuperadmin || managedListIds.length > 0,
      managedListIds,
      canSendAny,
    };
  }

  function resolveAccessTarget(listId?: string | null): {
    objectType: "system" | "list";
    objectId: string;
  } {
    const cleanListId = listId?.trim().toLowerCase() || "";
    if (!cleanListId) {
      return { objectType: "system", objectId: LISTS_SYSTEM_ID };
    }
    const list = getList(cleanListId);
    if (!list) {
      throw new ListsError(404, `List not found: ${cleanListId}`);
    }
    return { objectType: "list", objectId: list.list_id };
  }

  function grantAccess(actorDid: string, input: GrantListsAccessInput) {
    requireSuperadmin(actorDid);
    const parsedDid = didSchema.safeParse(input.subjectDid);
    if (!parsedDid.success) {
      throw new ListsError(
        400,
        "Enter a valid ATProto DID (did:plc:... or did:web:...)",
      );
    }
    if (
      input.relation !== "manage_subscribers" &&
      input.relation !== "send_campaigns"
    ) {
      throw new ListsError(
        400,
        `Unsupported relation: ${String(input.relation)}`,
      );
    }
    const target = resolveAccessTarget(input.listId);
    rebac.grant(
      {
        objectType: target.objectType,
        objectId: target.objectId,
        relation: input.relation,
        subjectType: "did",
        subjectId: parsedDid.data,
      },
      actorDid,
    );
    appendListAudit({
      listId: target.objectType === "list" ? target.objectId : null,
      actorDid,
      action: "grant_access",
      targetId: parsedDid.data,
      detail: {
        relation: input.relation,
        scope: target.objectType === "list" ? target.objectId : "global",
      },
    });
    return {
      subjectDid: parsedDid.data,
      relation: input.relation,
      listId: target.objectType === "list" ? target.objectId : null,
    };
  }

  function revokeAccess(actorDid: string, input: RevokeListsAccessInput) {
    requireSuperadmin(actorDid);
    const parsedDid = didSchema.safeParse(input.subjectDid);
    if (!parsedDid.success) {
      throw new ListsError(
        400,
        "Enter a valid ATProto DID (did:plc:... or did:web:...)",
      );
    }
    const subjectDid = parsedDid.data;
    if (
      input.relation !== "manage_subscribers" &&
      input.relation !== "send_campaigns"
    ) {
      throw new ListsError(
        400,
        `Unsupported relation: ${String(input.relation)}`,
      );
    }
    const target = resolveAccessTarget(input.listId);
    rebac.revoke({
      objectType: target.objectType,
      objectId: target.objectId,
      relation: input.relation,
      subjectType: "did",
      subjectId: subjectDid,
    });
    appendListAudit({
      listId: target.objectType === "list" ? target.objectId : null,
      actorDid,
      action: "revoke_access",
      targetId: subjectDid,
      detail: {
        relation: input.relation,
        scope: target.objectType === "list" ? target.objectId : "global",
      },
    });
    return {
      subjectDid,
      relation: input.relation,
      listId: target.objectType === "list" ? target.objectId : null,
    };
  }

  function devOutbox(): ListsOutboxMessage[] | null {
    return "messages" in mailer
      ? [...(mailer as { messages: readonly ListsOutboxMessage[] }).messages]
      : null;
  }

  function manageSnapshot(
    actorDid: string,
    listId?: string,
  ): ListsManageSnapshot {
    const caps = capabilities(actorDid);
    if (!caps.canManageAny) {
      throw new OrbAuthError("Forbidden: no mailing list management access");
    }

    const allLists = listLists();
    const visibleLists = caps.isSuperadmin
      ? allLists
      : allLists.filter((l) => caps.managedListIds.includes(l.list_id));

    const filterListId = listId?.trim().toLowerCase() || undefined;
    if (filterListId && !visibleLists.some((l) => l.list_id === filterListId)) {
      throw new OrbAuthError(`Forbidden: no access to list ${filterListId}`);
    }

    const scopedListIds = filterListId
      ? [filterListId]
      : visibleLists.map((l) => l.list_id);
    const scopedSet = new Set(scopedListIds);

    const subscriberManagedListIds = visibleLists
      .map((l) => l.list_id)
      .filter((lid) => canManageSubscribersOnList(actorDid, lid));
    const subscriberManagedSet = new Set(subscriberManagedListIds);

    const sendableListIds = visibleLists
      .map((l) => l.list_id)
      .filter((lid) => canSendCampaignsOnList(actorDid, lid));

    const joinedSubs = db
      .select({
        subscription_id: listSubscriptions.subscription_id,
        list_id: listSubscriptions.list_id,
        subscriber_id: listSubscriptions.subscriber_id,
        email: listSubscribers.email,
        display_name: listSubscribers.display_name,
        nightmail_contact_id: listSubscribers.nightmail_contact_id,
        state: listSubscriptions.state,
        consent_source: listSubscriptions.consent_source,
        note: listSubscriptions.note,
        metadata_json: listSubscriptions.metadata_json,
        confirmed_at: listSubscriptions.confirmed_at,
        unsubscribed_at: listSubscriptions.unsubscribed_at,
        created_at: listSubscriptions.created_at,
        updated_at: listSubscriptions.updated_at,
      })
      .from(listSubscriptions)
      .innerJoin(
        listSubscribers,
        eq(listSubscriptions.subscriber_id, listSubscribers.subscriber_id),
      )
      .orderBy(desc(listSubscriptions.created_at))
      .all();

    const subscriptions: EnrichedListSubscription[] = joinedSubs.filter(
      (row) =>
        scopedSet.has(row.list_id) && subscriberManagedSet.has(row.list_id),
    );

    const campaigns = db
      .select()
      .from(listCampaigns)
      .orderBy(desc(listCampaigns.created_at))
      .all()
      .filter((c) => scopedSet.has(c.list_id));

    const access: ListsAccessTuple[] = caps.isSuperadmin
      ? db
          .select()
          .from(orbitTuples)
          .where(eq(orbitTuples.subject_type, "did"))
          .orderBy(desc(orbitTuples.created_at))
          .all()
      : [];

    const rawAudit = db
      .select()
      .from(listAuditLog)
      .orderBy(desc(listAuditLog.created_at))
      .limit(250)
      .all();

    const audit = rawAudit.filter((row) => {
      if (filterListId) return row.list_id === filterListId;
      if (caps.isSuperadmin) return true;
      return row.list_id !== null && scopedSet.has(row.list_id);
    });

    return {
      capabilities: caps,
      sendableListIds,
      subscriberManagedListIds,
      lists: visibleLists,
      subscriptions,
      campaigns,
      access,
      audit,
      outbox: devOutbox(),
    };
  }

  const rpcDelegate: ListsRpcDelegate = {
    listLists,
    getList,
    capabilities,
    manageSnapshot,
    upsertList,
    requireManageSubscribers,
    subscribe,
    deleteSubscription,
    draftCampaign,
    sendCampaign,
    syncAllToNightmail,
    grantAccess,
    revokeAccess,
  };

  function describe(): OrbManifest {
    return runtime.describe();
  }

  function invoke(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return runtime.invoke(op, input, principal, rpcDelegate);
  }

  return {
    runtime,
    rebac,
    mailer,
    describe,
    invoke,
    listLists,
    getList,
    upsertList,
    subscribe,
    confirm,
    getUnsubscribePreview,
    unsubscribe,
    deleteSubscription,
    draftCampaign,
    sendCampaign,
    importSubscriptions,
    syncAllToNightmail,
    capabilities,
    grantAccess,
    revokeAccess,
    manageSnapshot,
    devOutbox,
    processRetryQueue,
    queueStats,
    listDeadLetters,
    retryDeadLetter,
    nextRetryDueAt,
  };
}

export type ListsStore = Awaited<ReturnType<typeof createListsStore>>;
