import { handleAuthBounceCallback } from "@harrhy/atproto";
import { OrbAuthError } from "@harrhy/orbit";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import { redirect } from "remix/response/redirect";
import { formatUserErrorWithRef, warnCurrentLog } from "../../logging.ts";
import type { PlowOperationName } from "../../orbs/plow-ops.gen.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { renderHtml } from "../../views/html.ts";
import {
  renderPlowManagePage,
  renderPlowMessagePage,
} from "../../views/plow.tsx";
import type { PlowActions, PlowAuthDeps, PlowClient } from "./client.ts";
import { loadSources, requestContext } from "./helpers.ts";

// ── CSV / JSON import parsing for the legacy where-the-plow signup list ───

export function parseImportList(raw: string): Array<Record<string, unknown>> {
  const text = raw.trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) throw new Error("Expected a JSON array");
    return parsed.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        email: r.email,
        name: r.name ?? null,
        wantsProjects: r.notify_projects === true || r.wantsProjects === true,
        wantsSiliconharbour:
          r.notify_siliconharbour === true || r.wantsSiliconharbour === true,
        note: r.note ?? null,
        signedUpAt: r.created_at ?? r.signedUpAt ?? null,
      };
    });
  }
  const [header, ...rows] = parseCsv(text);
  const cols = header!.map((c) => c.trim().toLowerCase());
  const at = (name: string) => cols.indexOf(name);
  if (at("email") < 0) throw new Error("CSV needs an email column");
  return rows
    .filter((cells) => cells.some((c) => c.trim()))
    .map((cells) => {
      const cell = (name: string) =>
        at(name) >= 0 ? cells[at(name)]?.trim() || null : null;
      const yes = (name: string) =>
        ["1", "true", "yes"].includes((cell(name) ?? "").toLowerCase());
      return {
        email: cell("email"),
        name: cell("name"),
        wantsProjects: yes("notify_projects"),
        wantsSiliconharbour: yes("notify_siliconharbour"),
        note: cell("note"),
        signedUpAt: cell("created_at") ?? cell("timestamp"),
      };
    });
}

/** RFC 4180 CSV: quoted fields may contain commas, quotes ("") and newlines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const MANAGE_NOTICES: Record<string, string> = {
  draft: "Draft saved",
  send: "Campaign sent",
  import: "Import finished",
  delete_subscriber: "Subscriber deleted",
  grant: "Access granted",
  revoke: "Access revoked",
};

const MANAGE_INTENTS: Record<string, PlowOperationName> = {
  draft: "draftCampaign",
  send: "sendCampaign",
  import: "importSubscribers",
  delete_subscriber: "deleteSubscriber",
  grant: "grantPlowRole",
  revoke: "revokePlowRole",
};

/** POST-redirect-GET back to the workbench with a notice or error banner. */
function backToManage(key: "notice" | "error", message: string): Response {
  return redirect(
    plowRoutes.manage.href(undefined, { searchParams: { [key]: message } }),
    303,
  );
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
                error:
                  "You were signed out, so that didn't run. Try it again.",
              },
            }),
            url,
          );
    return {
      response: redirectToAuthBounce(auth.getAuthOrigin(url), next.toString()),
    };
  }
  const caps = await client.capabilities(session.did);
  if (!caps.manageSubscribers && !caps.sendCampaigns) {
    return {
      response: await renderHtml(
        renderPlowMessagePage({
          title: "No access",
          body: `Signed in as ${session.handle}, which can't manage Where the Plow.`,
        }),
        403,
      ),
    };
  }
  return { session };
}

export function createManageActions(
  client: PlowClient,
  auth?: PlowAuthDeps,
): Pick<PlowActions, "authCallback" | "manage" | "manageAction"> {
  return {
    authCallback({ url }) {
      if (!auth) return new Response("Auth not configured", { status: 404 });
      return handleAuthBounceCallback(url, auth.getSessionSecret());
    },

    async manage({ request, url }) {
      const gate = await requireManager(client, auth, request, url);
      if (gate.response) return gate.response;
      const [snapshot, sources, outbox] = await Promise.all([
        client.manageSnapshot(gate.session.did),
        loadSources(client),
        client.devOutbox(),
      ]);
      return renderHtml(
        renderPlowManagePage({
          actor: gate.session.handle,
          snapshot,
          sources,
          outbox,
          notice: url.searchParams.get("notice"),
          error: url.searchParams.get("error"),
        }),
      );
    },

    async manageAction({ request, url }) {
      const gate = await requireManager(client, auth, request, url);
      if (gate.response) return gate.response;
      const form = await request.formData().catch(() => null);
      if (!form) return backToManage("error", "That form couldn't be read");
      const intent = String(form.get("intent") ?? "");
      const op = MANAGE_INTENTS[intent];
      if (!op) return backToManage("error", `Unknown action ${intent}`);

      let input: Record<string, unknown>;
      try {
        switch (intent) {
          case "draft":
            input = {
              ...(form.get("campaign_id")
                ? { campaign_id: String(form.get("campaign_id")) }
                : {}),
              campaign_subject: String(form.get("subject") ?? "").trim(),
              campaign_body: String(form.get("body") ?? ""),
            };
            break;
          case "send":
            if (form.get("confirm_send") !== "on")
              return backToManage("error", "Tick the box to confirm sending");
            input = {
              campaignId: String(form.get("campaign_id") ?? ""),
              consentSource:
                String(form.get("consent_source") ?? "").trim() || null,
            };
            break;
          case "import":
            input = {
              source: String(form.get("source") ?? "").trim(),
              subscribers: parseImportList(String(form.get("list") ?? "")),
            };
            break;
          case "delete_subscriber":
            input = {
              subscriber_id: String(form.get("subscriber_id") ?? ""),
            };
            break;
          default:
            input = {
              did: String(form.get("did") ?? "").trim(),
              relation: String(form.get("relation") ?? ""),
            };
        }
        const result = await client.mutate(
          gate.session.did,
          op,
          input,
          requestContext(request, url),
        );
        const outcome = (result ?? {}) as {
          imported?: number;
          skipped?: number;
          state?: string;
          error?: string;
        };
        if (intent === "send" && outcome.state === "failed") {
          return backToManage(
            "error",
            `Send failed: ${outcome.error ?? "unknown error"}`,
          );
        }
        const detail =
          intent === "import"
            ? `: ${outcome.imported ?? 0} imported, ${outcome.skipped ?? 0} skipped`
            : "";
        return backToManage("notice", `${MANAGE_NOTICES[intent]}${detail}`);
      } catch (err) {
        warnCurrentLog("plow.manage_failed", err);
        const message =
          err instanceof OrbAuthError
            ? "You don't have permission for that"
            : formatUserErrorWithRef("Action failed. Please try again.");
        return backToManage("error", message.slice(0, 300));
      }
    },
  };
}
