import { isSafeRelativeRedirectPath } from "@harrhy/atproto";
import {
  Badge,
  Button,
  Inline,
  Notice,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import {
  defineSitePlugin,
  verifyPublicFormPost,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { renderHtml } from "../../views/html.ts";
import {
  cardMetaStyles,
  clientIpKey,
  msgBodyStyles,
} from "../shared-styles.ts";
import { GuestbookOrb, type GuestbookEntryRow } from "./orb.ts";

export const guestbookPlugin = defineSitePlugin({
  id: "guestbook",
  name: "Guestbook",
  description:
    "Moderated visitor guestbook backed by a child Orbit Orb and TeaCMS moderation tab.",
  defaultSites: ["andrew"],
  orb: GuestbookOrb as unknown as SitePluginDefinition["orb"],
  components: [
    {
      name: "Guestbook",
      label: "Guestbook",
      description: "Moderated visitor guestbook entries & sign form",
      defaultProps: {
        heading: "Guestbook",
        placeholder: "Leave a note…",
      },
    },
  ],
  public: {
    async handleRequest({ request, url, subpath, orb }) {
      if (subpath !== "sign" || request.method !== "POST" || !orb) {
        return new Response("Not found", { status: 404 });
      }
      const isJson = (request.headers.get("Content-Type") ?? "").includes(
        "application/json",
      );
      let author = "";
      let website = "";
      let message = "";
      let honeypot = "";
      let returnTo = "/guestbook";

      if (isJson) {
        const body = (await request.json()) as Record<string, unknown>;
        author = String(body.author ?? "");
        website = String(body.website ?? "");
        message = String(body.message ?? "");
        honeypot = String(body["_hp"] ?? "");
      } else {
        const form = await request.formData();
        author = String(form.get("author") ?? "");
        website = String(form.get("website") ?? "");
        message = String(form.get("message") ?? "");
        honeypot = String(form.get("_hp") ?? "");
        const rt = String(form.get("returnTo") ?? "");
        if (isSafeRelativeRedirectPath(rt)) returnTo = rt;
      }

      const guard = verifyPublicFormPost(request, url, honeypot);
      if (!guard.ok) {
        return isJson
          ? Response.json({ error: guard.error }, { status: guard.status })
          : new Response(guard.error, { status: guard.status });
      }

      const rpc = await orb.callPublicRpc(
        "sign",
        { author, website, message },
        `guestbook:${clientIpKey(request)}`,
      );
      if (!rpc.ok) {
        return isJson
          ? Response.json(
              { error: rpc.error ?? "Could not sign guestbook" },
              { status: rpc.status },
            )
          : Response.redirect(
              `${url.origin}${returnTo}?guestbookError=${encodeURIComponent(rpc.error ?? "Could not sign guestbook")}`,
              303,
            );
      }

      return isJson
        ? Response.json({ ok: true, result: rpc.result })
        : Response.redirect(`${url.origin}${returnTo}?guestbookSigned=1`, 303);
    },
  },
  cms: {
    tabs: [
      {
        id: "entries",
        label: "Guestbook",
        slot: "main",
        async badge({ orb }) {
          if (!orb) return null;
          const views = await orb.readViews();
          const rows = (views.entries as GuestbookEntryRow[]) ?? [];
          const pending = rows.filter((r) => r.status === "pending").length;
          return pending > 0 ? pending : null;
        },
        async render(ctx) {
          const views = (await ctx.orb?.readViews()) ?? {};
          const rows = (views.entries as GuestbookEntryRow[]) ?? [];
          const pendingCount = rows.filter(
            (r) => r.status === "pending",
          ).length;
          const approvedCount = rows.filter(
            (r) => r.status === "approved",
          ).length;
          const actionBase = `/${ctx.siteId}/plugins/guestbook/entries`;

          return renderHtml(
            <Stack>
              <Inline>
                <h1>Guestbook Moderation</h1>
                <Badge>{pendingCount} pending</Badge>
                <Badge>{approvedCount} approved</Badge>
              </Inline>
              <Notice tone="neutral">
                New guestbook notes start as pending and only appear on the live
                site after you approve them.
              </Notice>
              {rows.length === 0 ? (
                <Panel>
                  <Text tone="muted">
                    No guestbook notes yet. Place a Guestbook component on any
                    page to let visitors sign it.
                  </Text>
                </Panel>
              ) : (
                rows.map((row) => (
                  <Panel key={row.id}>
                    <Stack>
                      <Inline>
                        <strong>{row.author}</strong>
                        {row.website && (
                          <a
                            href={row.website}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {row.website}
                          </a>
                        )}
                        <Badge>{row.status}</Badge>
                      </Inline>
                      <p mix={msgBodyStyles}>{row.message}</p>
                      <div mix={cardMetaStyles}>
                        <span>
                          {new Date(row.created_at).toLocaleString("en-CA")}
                        </span>
                        <form method="post" action={actionBase}>
                          <input type="hidden" name="id" value={row.id} />
                          {row.status !== "approved" && (
                            <Button
                              type="submit"
                              name="intent"
                              value="approved"
                              variant="quiet"
                            >
                              Approve
                            </Button>
                          )}
                          {row.status !== "hidden" && (
                            <Button
                              type="submit"
                              name="intent"
                              value="hidden"
                              variant="quiet"
                            >
                              Hide
                            </Button>
                          )}
                          <Button
                            type="submit"
                            name="intent"
                            value="delete"
                            variant="quiet"
                          >
                            Delete
                          </Button>
                        </form>
                      </div>
                    </Stack>
                  </Panel>
                ))
              )}
            </Stack>,
          );
        },
        async handleAction(ctx) {
          if (!ctx.orb) return new Response("Missing orb", { status: 500 });
          const form = await ctx.request.formData();
          const id = String(form.get("id") ?? "");
          const intent = String(form.get("intent") ?? "");
          if (id && intent === "delete") {
            await ctx.orb.callRpc(ctx.session, "remove", { id });
          } else if (
            id &&
            (intent === "approved" ||
              intent === "hidden" ||
              intent === "pending")
          ) {
            await ctx.orb.callRpc(ctx.session, "setStatus", {
              id,
              status: intent,
            });
          }
          return Response.redirect(
            `${ctx.url.origin}/${ctx.siteId}/plugins/guestbook/entries`,
            303,
          );
        },
      },
    ],
  },
});
