import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import type {
  OrbQueueJob,
  OrbQueueProcessOptions,
  OrbQueueProcessResult,
  OrbQueueStats,
} from "@harrhy/orbit/queue";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  createListsNightmailMailer,
  createListsOutboxMailer,
  type ListsMailer,
  type ListsOutboxMessage,
} from "../../shared/nightmail.ts";
import {
  createListsStore,
  type DraftCampaignInput,
  type GrantListsAccessInput,
  type ImportSubscriptionsInput,
  type ListCampaignRow,
  type ListsCapabilities,
  type ListsManageSnapshot,
  type ListsStore,
  type ListWithCounts,
  type RevokeListsAccessInput,
  type SendCampaignInput,
  type SubscribeInput,
  type UpsertListInput,
} from "./store.ts";

function createMailer(env: HubEnv): ListsMailer {
  const apiKey = env.NIGHTMAIL_API_KEY?.trim();
  if (apiKey) {
    return createListsNightmailMailer({ apiKey });
  }
  return createListsOutboxMailer();
}

export class ListsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<ListsStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    const mailer = createMailer(env);
    const plowNightmailListId =
      env.PLOW_NIGHTMAIL_LIST_ID?.trim() ||
      env.NIGHTMAIL_PLOW_LIST_ID?.trim() ||
      null;

    this.storePromise = createListsStore(sql, {
      operatorDid: getOperatorDid(env),
      plowNightmailListId,
      mailer,
      scheduleAlarm: async (at) => {
        await ctx.storage.setAlarm(at);
      },
      waitUntil: (p) => ctx.waitUntil(p),
    });
  }

  private runLogged<T>(
    operation: string,
    actorDid: string | null,
    fn: (store: ListsStore) => Promise<T> | T,
  ): Promise<T> {
    return runHubOrbOperationLog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      {
        orb: "do:ListsOrbObject",
        op: operation,
        "orb.transport": "do_rpc",
        "site.id": "lists",
        ...(actorDid ? { "actor.did": actorDid } : {}),
      },
      async () => {
        const store = await this.storePromise;
        return fn(store);
      },
    );
  }

  listLists(options?: { publicOnly?: boolean }): Promise<ListWithCounts[]> {
    return this.runLogged("listLists", null, (s) => s.listLists(options));
  }

  getList(listId: string): Promise<ListWithCounts | null> {
    return this.runLogged("getList", null, (s) => s.getList(listId));
  }

  upsertList(
    actorDid: string,
    input: UpsertListInput,
  ): Promise<ListWithCounts> {
    return this.runLogged("upsertList", actorDid, (s) =>
      s.upsertList(actorDid, input),
    );
  }

  subscribe(listId: string, input: SubscribeInput) {
    return this.runLogged("subscribe", null, (s) => s.subscribe(listId, input));
  }

  confirm(token: string) {
    return this.runLogged("confirm", null, (s) => s.confirm(token));
  }

  getUnsubscribePreview(token: string) {
    return this.runLogged("getUnsubscribePreview", null, (s) =>
      s.getUnsubscribePreview(token),
    );
  }

  unsubscribe(token: string) {
    return this.runLogged("unsubscribe", null, (s) => s.unsubscribe(token));
  }

  deleteSubscription(actorDid: string, subscriptionId: string) {
    return this.runLogged("deleteSubscription", actorDid, (s) =>
      s.deleteSubscription(actorDid, subscriptionId),
    );
  }

  draftCampaign(
    actorDid: string,
    input: DraftCampaignInput,
  ): Promise<ListCampaignRow> {
    return this.runLogged("draftCampaign", actorDid, (s) =>
      s.draftCampaign(actorDid, input),
    );
  }

  sendCampaign(actorDid: string, input: SendCampaignInput) {
    return this.runLogged("sendCampaign", actorDid, (s) =>
      s.sendCampaign(actorDid, input),
    );
  }

  importSubscriptions(actorDid: string, input: ImportSubscriptionsInput) {
    return this.runLogged("importSubscriptions", actorDid, (s) =>
      s.importSubscriptions(actorDid, input),
    );
  }

  syncAllToNightmail(actorDid: string, listId?: string | null) {
    return this.runLogged("syncAllToNightmail", actorDid, (s) =>
      s.syncAllToNightmail(actorDid, listId),
    );
  }

  capabilities(actorDid: string): Promise<ListsCapabilities> {
    return this.runLogged("capabilities", actorDid, (s) =>
      s.capabilities(actorDid),
    );
  }

  grantAccess(actorDid: string, input: GrantListsAccessInput) {
    return this.runLogged("grantAccess", actorDid, (s) =>
      s.grantAccess(actorDid, input),
    );
  }

  revokeAccess(actorDid: string, input: RevokeListsAccessInput) {
    return this.runLogged("revokeAccess", actorDid, (s) =>
      s.revokeAccess(actorDid, input),
    );
  }

  manageSnapshot(
    actorDid: string,
    listId?: string,
  ): Promise<ListsManageSnapshot> {
    return this.runLogged("manageSnapshot", actorDid, (s) =>
      s.manageSnapshot(actorDid, listId),
    );
  }

  devOutbox(): Promise<ListsOutboxMessage[] | null> {
    return this.runLogged("devOutbox", null, (s) => s.devOutbox());
  }

  queueStats(): Promise<OrbQueueStats> {
    return this.runLogged("queueStats", null, (s) => s.queueStats());
  }

  listDeadLetters(limit?: number): Promise<OrbQueueJob[]> {
    return this.runLogged("listDeadLetters", null, (s) =>
      s.listDeadLetters(limit),
    );
  }

  retryDeadLetter(id: string): Promise<boolean> {
    return this.runLogged("retryDeadLetter", null, (s) =>
      s.retryDeadLetter(id),
    );
  }

  processRetryQueue(
    options?: OrbQueueProcessOptions,
  ): Promise<OrbQueueProcessResult & { readonly nextDueAt: number | null }> {
    return this.runLogged("processRetryQueue", null, (s) =>
      s.processRetryQueue(options),
    );
  }

  override async alarm(): Promise<void> {
    await this.runLogged("alarm", null, async (s) => {
      const result = await s.processRetryQueue();
      if (result.nextDueAt !== null) {
        await this.ctx.storage.setAlarm(result.nextDueAt);
      }
      return result;
    });
  }

  describeOrb(): Promise<OrbManifest> {
    return this.runLogged("describeOrb", null, (s) => s.describe());
  }

  invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return this.runLogged("invokeOrb", principal?.did ?? null, (s) =>
      s.invoke(op, input, principal),
    );
  }
}
