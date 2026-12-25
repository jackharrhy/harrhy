import { z } from "@harrhy/orbit";
import { jsonResponse } from "@harrhy/orbit/http";
import { redirect } from "remix/response/redirect";
import { brandOrigin } from "../../brand.ts";
import { PLOW_ORIGIN } from "../../env.ts";
import { ListsError } from "../../orbs/lists/store.ts";
import { plowLlmsTxt } from "../../plow/api-docs.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { renderHtml } from "../../views/html.ts";
import {
  renderPlowMapPage,
  renderPlowMessagePage,
  renderPlowReplayPage,
  renderPlowUnsubscribePage,
} from "../../views/plow/index.ts";
import type { PlowActions, PlowClient, PlowListsClient } from "./client.ts";
import {
  liveFeatureCollection,
  loadSources,
  requestContext,
  wantsJson,
} from "./helpers.ts";

const signupEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));
const PLOW_CONSENT_SOURCE = "Double opt-in signup on plow.harrhy.xyz";

export interface PlowPublicListsDeps {
  readonly lists?: PlowListsClient;
  readonly resolveListsOrigin: (url: URL) => string;
}

export function createPublicActions(
  client: PlowClient,
  mcpHandler: { fetch(request: Request): Promise<Response> },
  listsDeps?: PlowPublicListsDeps,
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
  const lists = listsDeps?.lists;
  const resolveListsOrigin =
    listsDeps?.resolveListsOrigin ??
    ((url: URL) => brandOrigin("hub:lists", url));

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

      const rawEmail = String(form.get("email") ?? "");
      const name = String(form.get("name") ?? "").trim() || null;
      const wantsProjects = form.get("wants_projects") === "on";
      const wantsSiliconharbour = form.get("wants_siliconharbour") === "on";
      const note = String(form.get("note") ?? "").trim() || null;

      try {
        if (lists) {
          const parsedEmail = signupEmailSchema.safeParse(rawEmail);
          if (!parsedEmail.success) return respond("invalid", 400);
          const email = parsedEmail.data;
          const confirmBaseUrl = resolveListsOrigin(url);
          const subInput = {
            email,
            name: name ? name.slice(0, 120) : null,
            consentSource: PLOW_CONSENT_SOURCE,
            note: note ? note.slice(0, 2000) : null,
            confirmBaseUrl,
          };

          const primary = await lists.subscribe("plow", subInput);

          const extraListIds: string[] = [];
          if (wantsProjects) extraListIds.push("projects");
          if (wantsSiliconharbour) extraListIds.push("siliconharbour");

          for (const extraListId of extraListIds) {
            try {
              await lists.subscribe(extraListId, subInput);
            } catch (err) {
              if (
                err instanceof ListsError &&
                (err.status === 403 || err.status === 404)
              ) {
                continue;
              }
              throw err;
            }
          }

          return respond(primary.status);
        }

        const result = await client.subscribe(
          {
            email: rawEmail,
            name,
            wantsProjects,
            wantsSiliconharbour,
            note,
          },
          requestContext(request, url),
        );
        return respond(result.status);
      } catch {
        return respond("invalid", 400);
      }
    },

    async confirm({ request, url }) {
      const token = (url.searchParams.get("token") ?? "").trim();
      let status = "invalid";
      if (token.length >= 16) {
        if (lists) {
          const listsResult = await lists.confirm(token);
          if (listsResult.status === "confirmed") {
            status = "confirmed";
          } else {
            const legacyResult = await client.confirm(
              token,
              requestContext(request, url),
            );
            status = legacyResult.status;
          }
        } else {
          const result = await client.confirm(
            token,
            requestContext(request, url),
          );
          status = result.status;
        }
      }
      return renderHtml(
        renderPlowMessagePage(
          status === "confirmed"
            ? {
                title: "You're on the list",
                body: "Thanks for confirming! You'll hear from Where the Plow when street alerts and new features are ready.",
              }
            : {
                title: "Link expired",
                body: "That confirmation link isn't valid anymore. Sign up again from the map to get a fresh one.",
              },
        ),
        status === "confirmed" ? 200 : 400,
      );
    },

    async unsubscribe({ url }) {
      const token = (url.searchParams.get("token") ?? "").trim();
      const preview =
        lists?.getUnsubscribePreview && token.length >= 16
          ? await Promise.resolve(lists.getUnsubscribePreview(token)).catch(
              () => null,
            )
          : null;
      return renderHtml(
        renderPlowUnsubscribePage({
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
      let status = "invalid";
      let listName: string | undefined;
      if (token.length >= 16) {
        if (lists) {
          const listsResult = await lists.unsubscribe(token);
          if (listsResult.status === "unsubscribed") {
            status = "unsubscribed";
            listName = listsResult.listName;
          } else {
            const legacyResult = await client.unsubscribe(
              token,
              requestContext(request, url),
            );
            status = legacyResult.status;
          }
        } else {
          const result = await client.unsubscribe(
            token,
            requestContext(request, url),
          );
          status = result.status;
        }
      }
      return renderHtml(
        renderPlowMessagePage(
          status === "unsubscribed"
            ? {
                title: "Unsubscribed",
                body: `You won't get any more email from ${listName ?? "Where the Plow"}.`,
              }
            : {
                title: "Link expired",
                body: "That unsubscribe link isn't valid. Reply to any email and we'll remove you by hand.",
              },
        ),
        status === "unsubscribed" ? 200 : 400,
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
