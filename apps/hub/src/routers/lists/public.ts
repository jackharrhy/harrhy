import { jsonResponse } from "@harrhy/orbit/http";
import { ListsError } from "../../orbs/lists/store.ts";
import { renderHtml } from "../../views/html.ts";
import {
  renderListsDirectoryPage,
  renderListsMessagePage,
  renderListSubscribePage,
  renderListsUnsubscribePage,
} from "../../views/lists/index.ts";
import type { ListsActions, ListsAuthDeps, ListsClient } from "./index.ts";

function wantsJson(request: Request): boolean {
  const accept = (request.headers.get("Accept") ?? "").toLowerCase();
  return accept.includes("application/json") && !accept.includes("text/html");
}

async function resolvePublicViewer(
  client: ListsClient,
  auth: ListsAuthDeps | undefined,
  request: Request,
): Promise<{ actorHandle: string | null; canManage: boolean }> {
  if (!auth) return { actorHandle: null, canManage: false };
  const session = await auth.getSession(request).catch(() => null);
  if (!session?.did) return { actorHandle: null, canManage: false };
  const caps = await Promise.resolve(client.capabilities(session.did)).catch(
    () => null,
  );
  return {
    actorHandle: session.handle ?? null,
    canManage: Boolean(caps?.canManageAny),
  };
}

export function createPublicActions(
  client: ListsClient,
  auth?: ListsAuthDeps,
): Pick<
  ListsActions,
  | "home"
  | "listPage"
  | "listSubscribe"
  | "confirm"
  | "unsubscribe"
  | "unsubscribeAction"
> {
  return {
    async home({ request }) {
      const [lists, viewer] = await Promise.all([
        client.listLists({ publicOnly: true }),
        resolvePublicViewer(client, auth, request),
      ]);
      return renderHtml(
        renderListsDirectoryPage({
          lists,
          actorHandle: viewer.actorHandle,
          canManage: viewer.canManage,
        }),
      );
    },

    async listPage({ request, url, params }) {
      const [list, viewer] = await Promise.all([
        client.getList(params.slug),
        resolvePublicViewer(client, auth, request),
      ]);
      if (!list || list.public_signup === 0) {
        return renderHtml(
          renderListsMessagePage({
            title: "List not found",
            body: "That mailing list does not exist or is not open for public signups.",
            backHref: "/",
            backLabel: "All mailing lists",
          }),
          404,
        );
      }
      return renderHtml(
        renderListSubscribePage({
          list,
          subscribed: url.searchParams.get("subscribed") === "1",
          error: url.searchParams.get("error"),
          actorHandle: viewer.actorHandle,
          canManage: viewer.canManage,
        }),
      );
    },

    async listSubscribe({ request, url, params }) {
      const list = await client.getList(params.slug);
      if (!list || list.public_signup === 0) {
        if (wantsJson(request)) {
          return jsonResponse({ error: "List not found" }, 404, "no-store");
        }
        return renderHtml(
          renderListsMessagePage({
            title: "List not found",
            body: "That mailing list does not exist or is not open for public signups.",
          }),
          404,
        );
      }

      const form = await request.formData().catch(() => null);
      if (!form) {
        if (wantsJson(request)) {
          return jsonResponse({ error: "Invalid form data" }, 400, "no-store");
        }
        return renderHtml(
          renderListSubscribePage({
            list,
            error: "Could not read form submission. Try again.",
          }),
          400,
        );
      }

      // Honeypot field: silently drop automated submissions without sending mail.
      if (String(form.get("website") ?? "").trim()) {
        if (wantsJson(request)) {
          return jsonResponse({ status: "check_email" }, 200, "no-store");
        }
        return renderHtml(
          renderListSubscribePage({
            list,
            subscribed: true,
          }),
        );
      }

      const email = String(form.get("email") ?? "").trim();
      const name = String(form.get("name") ?? "").trim() || null;

      try {
        await client.subscribe(list.list_id, {
          email,
          name,
          confirmBaseUrl: url.origin,
        });
        if (wantsJson(request)) {
          return jsonResponse({ status: "check_email" }, 200, "no-store");
        }
        const viewer = await resolvePublicViewer(client, auth, request);
        return renderHtml(
          renderListSubscribePage({
            list,
            subscribed: true,
            actorHandle: viewer.actorHandle,
            canManage: viewer.canManage,
          }),
        );
      } catch (err) {
        const status = err instanceof ListsError ? err.status : 400;
        const message =
          err instanceof ListsError
            ? err.message
            : "Enter a valid email address and try again.";
        if (wantsJson(request)) {
          return jsonResponse({ error: message }, status, "no-store");
        }
        const viewer = await resolvePublicViewer(client, auth, request);
        return renderHtml(
          renderListSubscribePage({
            list,
            error: message,
            actorHandle: viewer.actorHandle,
            canManage: viewer.canManage,
          }),
          status,
        );
      }
    },

    async confirm({ url }) {
      const token = (url.searchParams.get("token") ?? "").trim();
      const result = token
        ? await client.confirm(token)
        : { status: "invalid" as const };
      if (result.status === "confirmed") {
        return renderHtml(
          renderListsMessagePage({
            title: "Subscription confirmed",
            body: `You are now subscribed to ${result.listName}.`,
            backHref: `/${result.listId}`,
            backLabel: `Back to ${result.listName}`,
          }),
        );
      }
      return renderHtml(
        renderListsMessagePage({
          title: "Invalid or expired link",
          body: "That confirmation link is no longer valid. Submit your email again to receive a fresh link.",
          backHref: "/",
          backLabel: "All mailing lists",
        }),
        400,
      );
    },

    async unsubscribe({ url }) {
      const token = (url.searchParams.get("token") ?? "").trim();
      const preview = token ? await client.getUnsubscribePreview(token) : null;
      return renderHtml(
        renderListsUnsubscribePage({
          token,
          listName: preview?.listName ?? null,
        }),
      );
    },

    async unsubscribeAction({ request, url }) {
      const form = await request.formData().catch(() => null);
      const token = String(
        form?.get("token") ?? url.searchParams.get("token") ?? "",
      ).trim();
      const result = token
        ? await client.unsubscribe(token)
        : { status: "invalid" as const };
      if (result.status === "unsubscribed") {
        return renderHtml(
          renderListsMessagePage({
            title: "Unsubscribed",
            body: `You have been unsubscribed from ${result.listName} and will not receive further mail from this list.`,
            backHref: "/",
            backLabel: "All mailing lists",
          }),
        );
      }
      return renderHtml(
        renderListsMessagePage({
          title: "Invalid unsubscribe link",
          body: "That unsubscribe link is no longer valid. Reply to any email if you need manual removal.",
          backHref: "/",
          backLabel: "All mailing lists",
        }),
        400,
      );
    },
  };
}
