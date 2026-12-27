import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
} from "@harrhy/atproto";
import { OrbAuthError } from "@harrhy/orbit";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import { redirect } from "remix/response/redirect";
import { ListsError, type ListsRelation } from "../../orbs/lists/store.ts";
import {
  resolveAccountInputToDid,
  resolveAccountLabels,
} from "../../shared/account-labels.ts";
import { renderHtml } from "../../views/html.ts";
import {
  ListsManageForbidden,
  ListsManagePage,
  resolveListsManageTab,
  resolveSubscriberStateFilter,
  type ListsManageTab,
} from "../../views/lists/index.ts";
import type { ListsActions, ListsAuthDeps, ListsClient } from "./index.ts";
import { listsRoutes } from "./routes.ts";

function isAuthError(err: unknown): boolean {
  if (err instanceof OrbAuthError) return true;
  if (err instanceof Error) {
    return (
      err.name === "OrbAuthError" ||
      err.message.startsWith("Forbidden:") ||
      err.message.includes("OrbAuthError")
    );
  }
  return false;
}

function formStr(form: FormData, key: string): string {
  const raw = form.get(key);
  return typeof raw === "string" ? raw.trim() : "";
}

function redirectToManage(params: {
  tab?: ListsManageTab;
  list?: string | null;
  state?: string | null;
  q?: string | null;
  notice?: string;
  error?: string;
}): Response {
  const searchParams: Record<string, string> = {};
  if (params.tab && params.tab !== "overview") searchParams.tab = params.tab;
  if (params.list) searchParams.list = params.list;
  if (params.state && params.state !== "all") searchParams.state = params.state;
  if (params.q) searchParams.q = params.q;
  if (params.notice) searchParams.notice = params.notice;
  if (params.error) searchParams.error = params.error;
  return redirect(listsRoutes.manage.href(undefined, { searchParams }), 303);
}

export function createManageActions(
  client: ListsClient,
  auth?: ListsAuthDeps,
): Pick<ListsActions, "authCallback" | "logout" | "manage" | "manageAction"> {
  return {
    authCallback({ request }) {
      if (!auth) return new Response("Auth not configured", { status: 404 });
      return handleAuthBounceCallback(request, auth.getSessionSecret());
    },

    logout({ url }) {
      const headers = new Headers({ Location: "/" });
      for (const cookie of buildClearSessionCookies(url.origin)) {
        headers.append("Set-Cookie", cookie);
      }
      return new Response(null, { status: 303, headers });
    },

    async manage({ request, url }) {
      if (!auth) {
        return new Response("Manage not configured", { status: 404 });
      }
      const session = await auth.getSession(request);
      if (!session?.did) {
        return redirectToAuthBounce(auth.getAuthOrigin(url), url.toString());
      }
      const caps = await client.capabilities(session.did);
      if (!caps.canManageAny) {
        return renderHtml(
          <ListsManageForbidden
            actorDid={session.did}
            actorHandle={session.handle}
          />,
          403,
        );
      }

      const rawList = (url.searchParams.get("list") ?? "").trim().toLowerCase();
      const selectedListId = rawList || null;

      let snapshot;
      try {
        snapshot = await client.manageSnapshot(
          session.did,
          selectedListId ?? undefined,
        );
      } catch (err) {
        if (isAuthError(err)) {
          return renderHtml(
            <ListsManageForbidden
              actorDid={session.did}
              actorHandle={session.handle}
            />,
            403,
          );
        }
        throw err;
      }

      const activeTab = resolveListsManageTab(
        url.searchParams.get("tab"),
        snapshot.capabilities,
      );
      const stateFilter = resolveSubscriberStateFilter(
        url.searchParams.get("state"),
      );
      const searchQuery = (url.searchParams.get("q") ?? "").trim();
      const editListId =
        (url.searchParams.get("edit") ?? "").trim().toLowerCase() || null;

      const didsToResolve = [
        ...snapshot.access.map((t) => t.subject_id),
        ...snapshot.audit.flatMap((a) =>
          a.target_id ? [a.actor_did, a.target_id] : [a.actor_did],
        ),
      ];
      const accountLabels = await resolveAccountLabels(didsToResolve, {
        known: { [session.did]: session.handle },
      });

      return renderHtml(
        <ListsManagePage
          actorDid={session.did}
          actorHandle={session.handle}
          accountLabels={accountLabels}
          origin={url.origin}
          activeTab={activeTab}
          selectedListId={selectedListId}
          stateFilter={stateFilter}
          searchQuery={searchQuery}
          editListId={editListId}
          snapshot={snapshot}
          notice={url.searchParams.get("notice")}
          error={url.searchParams.get("error")}
        />,
      );
    },

    async manageAction({ request, url }) {
      if (!auth) {
        return new Response("Manage not configured", { status: 404 });
      }
      const session = await auth.getSession(request);
      if (!session?.did) {
        const nextUrl = new URL(
          listsRoutes.manage.href(undefined, {
            searchParams: {
              error: "Session expired. Sign in and repeat that action.",
            },
          }),
          url.origin,
        );
        return redirectToAuthBounce(
          auth.getAuthOrigin(url),
          nextUrl.toString(),
        );
      }

      const caps = await client.capabilities(session.did);
      if (!caps.canManageAny) {
        return new Response("Forbidden", { status: 403 });
      }

      const form = await request.formData().catch(() => null);
      if (!form) {
        return redirectToManage({ error: "Invalid form submission." });
      }

      const intent =
        formStr(form, "intent") ||
        formStr(form, "action") ||
        formStr(form, "op");

      try {
        switch (intent) {
          case "upsert_list": {
            const list = await client.upsertList(session.did, {
              listId: formStr(form, "list_id"),
              name: formStr(form, "name"),
              description: formStr(form, "description"),
              fromEmail: formStr(form, "from_email"),
              fromName: formStr(form, "from_name"),
              nightmailListId: formStr(form, "nightmail_list_id") || null,
              defaultConsentSource:
                formStr(form, "default_consent_source") || null,
              publicSignup:
                form.get("public_signup") === "on" ||
                form.get("public_signup") === "1" ||
                form.get("public_signup") === "true",
            });
            return redirectToManage({
              tab: "lists",
              notice: `Saved list ${list.name}.`,
            });
          }

          case "sync_nightmail": {
            const listId = formStr(form, "list_id") || null;
            const res = await client.syncAllToNightmail(session.did, listId);
            if (res.errors.length > 0) {
              return redirectToManage({
                tab: "lists",
                error: `Synced ${res.contactsSynced} contacts (${res.listsProvisioned} lists provisioned), with ${res.errors.length} error(s): ${res.errors[0]}`,
              });
            }
            return redirectToManage({
              tab: "lists",
              notice: `Synced ${res.contactsSynced} confirmed subscribers across Nightmail (${res.listsProvisioned} list(s) provisioned).`,
            });
          }

          case "draft_campaign": {
            const listId = formStr(form, "list_id");
            await client.draftCampaign(session.did, {
              campaignId: formStr(form, "campaign_id") || null,
              listId,
              subject: formStr(form, "subject"),
              body: String(form.get("body") ?? ""),
              consentSource: formStr(form, "consent_source") || null,
            });
            return redirectToManage({
              tab: "campaigns",
              list: listId || null,
              notice: "Saved campaign draft.",
            });
          }

          case "send_campaign": {
            const confirmSend =
              form.get("confirm_send") === "on" ||
              form.get("confirm_send") === "1" ||
              form.get("confirm_send") === "true";
            if (!confirmSend) {
              return redirectToManage({
                tab: "campaigns",
                error: "Confirm subscriber consent before sending.",
              });
            }
            const result = await client.sendCampaign(session.did, {
              campaignId: formStr(form, "campaign_id"),
              consentSource: formStr(form, "consent_source") || null,
              confirmSend: true,
            });
            if (result.state === "failed") {
              return redirectToManage({
                tab: "campaigns",
                list: result.listId,
                error: `Campaign send failed: ${result.error}`,
              });
            }
            return redirectToManage({
              tab: "campaigns",
              list: result.listId,
              notice: `Campaign sent to ${result.recipientCount} confirmed subscribers.`,
            });
          }

          case "delete_subscription": {
            await client.deleteSubscription(
              session.did,
              formStr(form, "subscription_id"),
            );
            return redirectToManage({
              tab: "subscribers",
              list: formStr(form, "return_list") || null,
              state: formStr(form, "return_state") || null,
              q: formStr(form, "return_q") || null,
              notice: "Subscription deleted.",
            });
          }

          case "grant": {
            const relation = formStr(form, "relation") as ListsRelation;
            const rawAccount =
              formStr(form, "subject_did") || formStr(form, "did");
            const subjectDid = await resolveAccountInputToDid(rawAccount);
            const listId = formStr(form, "list_id") || null;
            await client.grantAccess(session.did, {
              subjectDid,
              relation,
              listId,
            });
            const displayTarget = rawAccount.startsWith("did:")
              ? "account"
              : rawAccount;
            return redirectToManage({
              tab: "access",
              notice: `Granted access to ${displayTarget}.`,
            });
          }

          case "revoke": {
            const relation = formStr(form, "relation") as ListsRelation;
            const rawAccount =
              formStr(form, "subject_did") || formStr(form, "did");
            const subjectDid = await resolveAccountInputToDid(rawAccount);
            const listId = formStr(form, "list_id") || null;
            await client.revokeAccess(session.did, {
              subjectDid,
              relation,
              listId,
            });
            return redirectToManage({
              tab: "access",
              notice: "Revoked access.",
            });
          }

          default:
            return redirectToManage({
              error: `Unknown manage action: ${intent || "(empty)"}`,
            });
        }
      } catch (err) {
        if (isAuthError(err)) {
          return new Response(
            err instanceof Error ? err.message : "Forbidden",
            { status: 403 },
          );
        }
        const message =
          err instanceof ListsError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Action failed.";
        return redirectToManage({ error: message.slice(0, 300) });
      }
    },
  };
}
