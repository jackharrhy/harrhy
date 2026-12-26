import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import { createRouter, type Action, type RequestContext } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  buildSubdomainOrigin,
  getListsOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../../env.ts";
import type { ListsOutboxMessage } from "../../orbs/lists/nightmail.ts";
import type {
  DraftCampaignInput,
  GrantListsAccessInput,
  ImportSubscriptionsInput,
  ListCampaignRow,
  ListsCapabilities,
  ListsManageSnapshot,
  ListWithCounts,
  RevokeListsAccessInput,
  SendCampaignInput,
  SubscribeInput,
  UpsertListInput,
} from "../../orbs/lists/store.ts";
import { createElement } from "remix/component";
import { renderHtml } from "../../views/html.ts";
import { ListsMessagePage } from "../../views/lists/index.ts";
import { createApiActions } from "./api.ts";
import { createManageActions } from "./manage.tsx";
import { createPublicActions } from "./public.tsx";

export const listsRoutes = route({
  home: get("/"),
  authCallback: get("/_auth/callback"),
  logout: post("/logout"),
  manage: get("/manage"),
  manageAction: post("/manage/action"),
  adminImport: post("/api/admin/import"),
  adminSyncNightmail: post("/api/admin/sync-nightmail"),
  confirm: get("/confirm"),
  unsubscribe: get("/unsubscribe"),
  unsubscribeAction: post("/unsubscribe"),
  listPage: get("/:slug"),
  listSubscribe: post("/:slug/subscribe"),
});

export type ListsActions = {
  [K in keyof typeof listsRoutes]: Action<
    (typeof listsRoutes)[K],
    RequestContext<any, any>
  >;
};

type MaybePromise<T> = T | Promise<T>;

export interface ListsClient {
  listLists(options?: { publicOnly?: boolean }): MaybePromise<ListWithCounts[]>;
  getList(listId: string): MaybePromise<ListWithCounts | null>;
  upsertList(
    actorDid: string,
    input: UpsertListInput,
  ): MaybePromise<ListWithCounts>;
  subscribe(
    listId: string,
    input: SubscribeInput,
  ): MaybePromise<{
    status: "check_email" | "confirmed" | "skipped_unsubscribed";
    subscriptionId: string;
    subscriberId: string;
    state: "pending" | "confirmed" | "unsubscribed";
  }>;
  confirm(token: string): MaybePromise<
    | {
        status: "confirmed";
        listId: string;
        listName: string;
        subscriptionId: string;
      }
    | { status: "invalid" }
  >;
  getUnsubscribePreview(
    token: string,
  ): MaybePromise<{ listId: string; listName: string } | null>;
  unsubscribe(token: string): MaybePromise<
    | {
        status: "unsubscribed";
        listId: string;
        listName: string;
        subscriptionId: string;
      }
    | { status: "invalid" }
  >;
  deleteSubscription(
    actorDid: string,
    subscriptionId: string,
  ): MaybePromise<{ deleted: true; subscriptionId: string; listId: string }>;
  draftCampaign(
    actorDid: string,
    input: DraftCampaignInput,
  ): MaybePromise<ListCampaignRow>;
  sendCampaign(
    actorDid: string,
    input: SendCampaignInput,
  ): MaybePromise<
    | {
        campaignId: string;
        listId: string;
        state: "sent";
        recipientCount: number;
        nightmailCampaignId: string;
        sentAt: number;
      }
    | {
        campaignId: string;
        listId: string;
        state: "failed";
        recipientCount: number;
        error: string;
      }
  >;
  importSubscriptions(
    actorDid: string,
    input: ImportSubscriptionsInput,
  ): MaybePromise<{ imported: number; skipped: number; lists: number }>;
  syncAllToNightmail(
    actorDid: string,
    listId?: string | null,
  ): MaybePromise<{
    listsProvisioned: number;
    contactsSynced: number;
    errors: string[];
  }>;
  capabilities(actorDid: string): MaybePromise<ListsCapabilities>;
  grantAccess(
    actorDid: string,
    input: GrantListsAccessInput,
  ): MaybePromise<{
    subjectDid: string;
    relation: "manage_subscribers" | "send_campaigns";
    listId: string | null;
  }>;
  revokeAccess(
    actorDid: string,
    input: RevokeListsAccessInput,
  ): MaybePromise<{
    subjectDid: string;
    relation: "manage_subscribers" | "send_campaigns";
    listId: string | null;
  }>;
  manageSnapshot(
    actorDid: string,
    listId?: string,
  ): MaybePromise<ListsManageSnapshot>;
  devOutbox(): MaybePromise<ListsOutboxMessage[] | null>;
}

export interface ListsAuthDeps {
  getSession(req: Request): Promise<PdsSession | null>;
  getSessionSecret(): string;
  getAuthOrigin(url: URL): string;
}

export interface ListsRouterOptions {
  adminPassword?: string;
}

export function createListsRouter(
  client: ListsClient,
  auth?: ListsAuthDeps,
  options?: ListsRouterOptions,
) {
  const router = createRouter({
    defaultHandler: () =>
      renderHtml(
        createElement(ListsMessagePage, {
          title: "Page not found",
          body: "That page does not exist on lists.harrhy.xyz.",
        }),
        404,
      ),
  });

  router.map(listsRoutes, {
    actions: {
      ...createManageActions(client, auth),
      ...createApiActions(client, options),
      ...createPublicActions(client, auth),
    },
  });

  return router;
}

export function handleListsRequest(
  request: Request,
  env: HubEnv,
  getSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  return createListsRouter(
    getListsOrbStub(env),
    {
      getSession:
        getSession ??
        ((req) => readSessionFromRequest(req, getSessionSecret(env))),
      getSessionSecret: () => getSessionSecret(env),
      getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    },
    {
      adminPassword: env.ORBIT_PDS_ADMIN_PASSWORD,
    },
  ).fetch(request);
}
