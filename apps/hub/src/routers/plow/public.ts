import { jsonResponse } from "@harrhy/orbit/http";
import { redirect } from "remix/response/redirect";
import { PLOW_ORIGIN } from "../../env.ts";
import { plowLlmsTxt } from "../../plow/api-docs.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { renderHtml } from "../../views/html.ts";
import {
  renderPlowMapPage,
  renderPlowMessagePage,
  renderPlowReplayPage,
  renderPlowUnsubscribePage,
} from "../../views/plow/index.ts";
import type { PlowActions, PlowClient } from "./client.ts";
import {
  liveFeatureCollection,
  loadSources,
  requestContext,
  wantsJson,
} from "./helpers.ts";

export function createPublicActions(
  client: PlowClient,
  mcpHandler: { fetch(request: Request): Promise<Response> },
): Pick<
  PlowActions,
  | "home"
  | "replay"
  | "live"
  | "signup"
  | "confirm"
  | "unsubscribe"
  | "unsubscribeAction"
  | "llmsTxt"
  | "docs"
  | "mcp"
> {
  return {
    async home({ url }) {
      void client.ensurePollers().catch(() => undefined);
      const [sources, live] = await Promise.all([
        loadSources(client),
        client.readLive(),
      ]);
      return renderHtml(
        renderPlowMapPage({
          sources,
          live: liveFeatureCollection(live),
          signup: url.searchParams.get("signup"),
        }),
      );
    },

    replay() {
      return renderHtml(renderPlowReplayPage());
    },

    live({ request }) {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      return client.connectLive(request);
    },

    async signup({ request, url }) {
      const form = await request.formData().catch(() => null);
      // Documents go back to the map (POST-redirect-GET), which opens the alerts notice.
      const respond = (status: string, httpStatus = 200) => {
        if (wantsJson(request)) return jsonResponse({ status }, httpStatus);
        if (httpStatus === 200)
          return redirect(
            plowRoutes.home.href(undefined, {
              searchParams: { signup: status },
            }),
            303,
          );
        return renderHtml(
          renderPlowMessagePage({
            title: "That didn't work",
            body: "Double-check your email address and try again.",
          }),
          httpStatus,
        );
      };
      if (!form) return respond("invalid", 400);
      // Honeypot: real people never fill the hidden "website" field.
      if (String(form.get("website") ?? "").trim())
        return respond("check_email");
      try {
        const result = await client.subscribe(
          {
            email: String(form.get("email") ?? ""),
            name: String(form.get("name") ?? "").trim() || null,
            wantsProjects: form.get("wants_projects") === "on",
            wantsSiliconharbour: form.get("wants_siliconharbour") === "on",
            note: String(form.get("note") ?? "").trim() || null,
          },
          requestContext(request, url),
        );
        return respond(result.status);
      } catch {
        return respond("invalid", 400);
      }
    },

    async confirm({ request, url }) {
      const token = url.searchParams.get("token") ?? "";
      const result =
        token.length >= 16
          ? await client.confirm(token, requestContext(request, url))
          : { status: "invalid" };
      return renderHtml(
        renderPlowMessagePage(
          result.status === "confirmed"
            ? {
                title: "You're on the list",
                body: "Thanks for confirming! You'll hear from Where the Plow when street alerts and new features are ready.",
              }
            : {
                title: "Link expired",
                body: "That confirmation link isn't valid anymore. Sign up again from the map to get a fresh one.",
              },
        ),
        result.status === "confirmed" ? 200 : 400,
      );
    },

    unsubscribe({ url }) {
      return renderHtml(
        renderPlowUnsubscribePage({
          token: url.searchParams.get("token") ?? "",
        }),
      );
    },

    async unsubscribeAction({ request, url }) {
      const form = await request.formData().catch(() => null);
      const token = String(
        form?.get("token") ?? url.searchParams.get("token") ?? "",
      );
      const result =
        token.length >= 16
          ? await client.unsubscribe(token, requestContext(request, url))
          : { status: "invalid" };
      return renderHtml(
        renderPlowMessagePage(
          result.status === "unsubscribed"
            ? {
                title: "Unsubscribed",
                body: "You won't get any more email from Where the Plow.",
              }
            : {
                title: "Link expired",
                body: "That unsubscribe link isn't valid. Reply to any email and we'll remove you by hand.",
              },
        ),
        result.status === "unsubscribed" ? 200 : 400,
      );
    },

    llmsTxt() {
      return new Response(plowLlmsTxt(PLOW_ORIGIN), {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    },

    docs() {
      return redirect(plowRoutes.apiIndex.href(), 301);
    },

    mcp({ request }) {
      return mcpHandler.fetch(request);
    },
  };
}
