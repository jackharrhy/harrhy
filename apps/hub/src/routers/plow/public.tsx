import { z } from "@harrhy/orbit";
import { jsonResponse } from "@harrhy/orbit/http";
import { redirect } from "remix/response/redirect";
import { brandOrigin } from "../../brand.ts";
import { PLOW_ORIGIN } from "../../env.ts";
import { ListsError } from "../../orbs/lists/store.ts";
import { plowLlmsTxt } from "../../plow/api-docs.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { checkRateLimit, clientRateLimitKey } from "../../rate-limit.ts";
import { renderHtml } from "../../views/html.ts";
import {
  PlowCameraDetailPage,
  PlowCamerasPage,
  PlowMapPage,
  PlowMessagePage,
  PlowReplayPage,
  PlowUnsubscribePage,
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
  options?: { now?: () => number },
): Pick<
  PlowActions,
  | "home"
  | "replay"
  | "cameras"
  | "cameraArchive"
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
  const now = options?.now ?? Date.now;

  return {
    async home({ url }) {
      void client.ensurePollers().catch(() => undefined);
      const [sources, live] = await Promise.all([
        loadSources(client),
        client.readLive(),
      ]);
      return renderHtml(
        <PlowMapPage
          sources={sources}
          live={liveFeatureCollection(live)}
          signup={url.searchParams.get("signup")}
        />,
      );
    },

    replay() {
      return renderHtml(<PlowReplayPage />);
    },

    async cameras({ url }) {
      const rawProvider = url.searchParams.get("provider");
      const providerFilter =
        rawProvider === "ntv" ||
        rawProvider === "city" ||
        rawProvider === "gov_nl"
          ? rawProvider
          : null;
      const cams = await client.listCameras();
      return renderHtml(
        <PlowCamerasPage cameras={cams} providerFilter={providerFilter} />,
      );
    },

    async cameraArchive({ params }) {
      const coverage = await client.cameraCoverage(params.id);
      if (!coverage) {
        return renderHtml(
          <PlowMessagePage
            title="Camera not found"
            body="We couldn't find that camera in the archive."
          />,
          404,
        );
      }
      return renderHtml(<PlowCameraDetailPage coverage={coverage} />);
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
        if (wantsJson(request))
          return jsonResponse({ status }, httpStatus, "no-store");
        if (httpStatus === 200)
          return redirect(
            plowRoutes.home.href(undefined, {
              searchParams: { signup: status },
            }),
            303,
          );
        return renderHtml(
          <PlowMessagePage
            title="That didn't work"
            body="Double-check your email address and try again."
          />,
          httpStatus,
        );
      };
      if (!form) return respond("invalid", 400);
      // Honeypot: real people never fill the hidden "website" field.
      if (String(form.get("website") ?? "").trim())
        return respond("check_email");

      const rl = checkRateLimit(
        clientRateLimitKey(request, "plow-signup"),
        10,
        60_000,
        now(),
      );
      if (!rl.allowed) {
        if (wantsJson(request)) {
          return new Response(
            JSON.stringify({
              status: "rate_limited",
              error: "Too many signup requests",
            }),
            {
              status: 429,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
                "Retry-After": String(rl.retryAfterSec),
              },
            },
          );
        }
        const res = await renderHtml(
          <PlowMessagePage
            title="Slow down"
            body="Too many signup attempts right now. Please wait a minute and try again."
          />,
          429,
        );
        res.headers.set("Retry-After", String(rl.retryAfterSec));
        return res;
      }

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
        status === "confirmed" ? (
          <PlowMessagePage
            title="You're on the list"
            body="Thanks for confirming! You'll hear from Where the Plow when street alerts and new features are ready."
          />
        ) : (
          <PlowMessagePage
            title="Link expired"
            body="That confirmation link isn't valid anymore. Sign up again from the map to get a fresh one."
          />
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
        <PlowUnsubscribePage
          token={token}
          listName={preview?.listName ?? null}
        />,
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
        status === "unsubscribed" ? (
          <PlowMessagePage
            title="Unsubscribed"
            body={`You won't get any more email from ${listName ?? "Where the Plow"}.`}
          />
        ) : (
          <PlowMessagePage
            title="Link expired"
            body="That unsubscribe link isn't valid. Reply to any email and we'll remove you by hand."
          />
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
