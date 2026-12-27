import { handleAuthBounceCallback } from "@harrhy/atproto";
import { OrbAuthError } from "@harrhy/orbit";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import { redirect } from "remix/response/redirect";
import { brandOrigin } from "../../brand.ts";
import { formatUserErrorWithRef, warnCurrentLog } from "../../logging.ts";
import type { PlowOperationName } from "../../orbs/plow-ops.gen.ts";
import { plowRoutes } from "../../plow/routes.ts";
import {
  resolveAccountInputToDid,
  resolveAccountLabels,
} from "../../shared/account-labels.ts";
import { renderHtml } from "../../views/html.ts";
import {
  PlowManageForbidden,
  PlowManagePage,
  resolvePlowManageTab,
  type PlowManageTab,
} from "../../views/plow/index.ts";
import type {
  PlowActions,
  PlowAuthDeps,
  PlowClient,
  PlowListsClient,
} from "./client.ts";
import { loadSources } from "../../plow/query.ts";
import { requestContext } from "./helpers.ts";

const MANAGE_NOTICES: Record<string, string> = {
  grant: "Access granted",
  revoke: "Access revoked",
};

const MANAGE_INTENTS: Record<string, PlowOperationName> = {
  grant: "grantPlowRole",
  revoke: "revokePlowRole",
};

const ALLOWED_RELATIONS = new Set(["manage_subscribers", "send_campaigns"]);

function isAuthError(err: unknown): boolean {
  if (err instanceof OrbAuthError) return true;
  if (err instanceof Error) {
    return (
      err.name === "OrbAuthError" ||
      err.message.startsWith("Forbidden:") ||
      err.message.startsWith("Unauthorized") ||
      err.message.startsWith("Authentication required") ||
      err.message.includes("OrbAuthError")
    );
  }
  return false;
}

function isSameOriginManagePost(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  if (origin !== null) {
    return origin === url.origin;
  }
  const secFetchSite = request.headers.get("Sec-Fetch-Site")?.toLowerCase();
  if (secFetchSite) {
    return secFetchSite === "same-origin" || secFetchSite === "none";
  }
  return true;
}

/** POST-redirect-GET back to the workbench with a notice or error banner. */
function backToManage(
  key: "notice" | "error",
  message: string,
  tab?: PlowManageTab,
): Response {
  const searchParams: Record<string, string> = {};
  if (tab && tab !== "feeds") searchParams.tab = tab;
  searchParams[key] = message;
  return redirect(plowRoutes.manage.href(undefined, { searchParams }), 303);
}

async function requireManager(
  client: PlowClient,
  auth: PlowAuthDeps | undefined,
  request: Request,
  url: URL,
) {
  if (!auth)
    return {
      response: new Response("Manage not configured", { status: 404 }),
    };
  const session = await auth.getSession(request);
  if (!session) {
    // After signing in the browser comes back with a GET, so a form POST
    // (/manage/action) has to return to the manage page, not to itself.
    const next =
      request.method === "GET"
        ? url
        : new URL(
            plowRoutes.manage.href(undefined, {
              searchParams: {
                error: "You were signed out, so that didn't run. Try it again.",
              },
            }),
            url,
          );
    return {
      response: redirectToAuthBounce(auth.getAuthOrigin(url), next.toString()),
    };
  }
  const caps = await client.capabilities(session.did);
  if (!caps.isSuperadmin && !caps.manageSubscribers && !caps.sendCampaigns) {
    return {
      response: await renderHtml(
        <PlowManageForbidden
          actorDid={session.did}
          actorHandle={session.handle}
        />,
        403,
      ),
    };
  }
  return { session, caps };
}

export interface PlowManageListsDeps {
  readonly lists?: PlowListsClient;
  readonly resolveListsOrigin: (url: URL) => string;
}

export function createManageActions(
  client: PlowClient,
  auth?: PlowAuthDeps,
  listsDeps?: PlowManageListsDeps,
): Pick<PlowActions, "authCallback" | "manage" | "manageAction"> {
  const lists = listsDeps?.lists;
  const resolveListsOrigin =
    listsDeps?.resolveListsOrigin ??
    ((url: URL) => brandOrigin("hub:lists", url));

  return {
    authCallback({ request }) {
      if (!auth) return new Response("Auth not configured", { status: 404 });
      return handleAuthBounceCallback(request, auth.getSessionSecret());
    },

    async manage({ request, url }) {
      const gate = await requireManager(client, auth, request, url);
      if (gate.response) return gate.response;
      const [snapshot, sources, plowList] = await Promise.all([
        client.manageSnapshot(gate.session.did),
        loadSources(client),
        lists
          ? Promise.resolve(lists.getList("plow")).catch(() => null)
          : Promise.resolve(null),
      ]);
      const didsToResolve = [
        ...snapshot.access.map((t) => t.subject_id),
        ...snapshot.audit.map((a) => a.actor_did),
      ];
      const accountLabels = await resolveAccountLabels(didsToResolve, {
        known: { [gate.session.did]: gate.session.handle },
      });
      const activeTab = resolvePlowManageTab(
        url.searchParams.get("tab"),
        snapshot.capabilities,
      );
      return renderHtml(
        <PlowManagePage
          actor={gate.session.handle}
          actorDid={gate.session.did}
          accountLabels={accountLabels}
          requestUrl={url}
          activeTab={activeTab}
          listsOrigin={resolveListsOrigin(url)}
          plowList={plowList}
          snapshot={snapshot}
          sources={sources}
          notice={url.searchParams.get("notice")}
          error={url.searchParams.get("error")}
        />,
      );
    },

    async manageAction({ request, url }) {
      if (!isSameOriginManagePost(request, url)) {
        return new Response("Cross-origin request blocked", { status: 403 });
      }
      const gate = await requireManager(client, auth, request, url);
      if (gate.response) return gate.response;
      const form = await request.formData().catch(() => null);
      if (!form) return backToManage("error", "That form couldn't be read");
      const intent = String(form.get("intent") ?? "").trim();
      const op = MANAGE_INTENTS[intent];
      if (!op) return backToManage("error", `Unknown action ${intent}`);
      if (!gate.caps.isSuperadmin) {
        return backToManage(
          "error",
          "You don't have permission for that",
          "access",
        );
      }

      const rawAccount = String(form.get("did") ?? "").trim();
      const relation = String(form.get("relation") ?? "").trim();
      if (!rawAccount) {
        return backToManage("error", "Account is required", "access");
      }
      if (!ALLOWED_RELATIONS.has(relation)) {
        return backToManage("error", "Invalid role selected", "access");
      }

      try {
        const resolvedDid = await resolveAccountInputToDid(rawAccount);
        const input = {
          did: resolvedDid,
          relation,
        };
        await client.mutate(
          gate.session.did,
          op,
          input,
          requestContext(request, url),
        );
        return backToManage("notice", MANAGE_NOTICES[intent]!, "access");
      } catch (err) {
        warnCurrentLog("plow.manage_failed", err);
        let message: string;
        if (
          err instanceof Error &&
          err.message.includes("cannot revoke your own")
        ) {
          message = "You cannot revoke your own access";
        } else if (isAuthError(err)) {
          message = "You don't have permission for that";
        } else if (
          err instanceof Error &&
          err.message.startsWith("Could not resolve account handle ")
        ) {
          message = err.message;
        } else {
          message = formatUserErrorWithRef("Action failed. Please try again.");
        }
        return backToManage("error", message.slice(0, 300), "access");
      }
    },
  };
}
