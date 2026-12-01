import { Badge, Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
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
import { ContactFormSpace, type ContactSubmissionRow } from "./space.ts";

export const contactFormPlugin = defineSitePlugin({
  id: "contact-form",
  name: "Contact Form",
  description:
    "Public contact form backed by a private child Orbit Space and TeaCMS Inbox tab.",
  defaultSites: ["andrew", "luke"],
  space: ContactFormSpace as unknown as SitePluginDefinition["space"],
  components: [
    {
      name: "ContactForm",
      label: "Contact Form",
      description: "Visitor contact form delivering straight to TeaCMS Inbox",
      defaultProps: {
        heading: "Get in touch",
        buttonLabel: "Send message",
      },
    },
  ],
  public: {
    async handleRequest({ request, url, subpath, space }) {
      if (subpath !== "submit" || request.method !== "POST" || !space) {
        return new Response("Not found", { status: 404 });
      }
      const isJson = (request.headers.get("Content-Type") ?? "").includes(
        "application/json",
      );
      let name = "";
      let email = "";
      let subject = "";
      let message = "";
      let honeypot = "";
      let returnTo = "/contact";

      if (isJson) {
        const body = (await request.json()) as Record<string, unknown>;
        name = String(body.name ?? "");
        email = String(body.email ?? "");
        subject = String(body.subject ?? "");
        message = String(body.message ?? "");
        honeypot = String(body["_hp"] ?? "");
      } else {
        const form = await request.formData();
        name = String(form.get("name") ?? "");
        email = String(form.get("email") ?? "");
        subject = String(form.get("subject") ?? "");
        message = String(form.get("message") ?? "");
        honeypot = String(form.get("_hp") ?? "");
        const rt = String(form.get("returnTo") ?? "");
        if (rt.startsWith("/")) returnTo = rt;
      }

      const guard = verifyPublicFormPost(request, url, honeypot);
      if (!guard.ok) {
        return isJson
          ? Response.json({ error: guard.error }, { status: guard.status })
          : new Response(guard.error, { status: guard.status });
      }

      const rpc = await space.callPublicRpc(
        "submit",
        { name, email, subject, message },
        `contact:${clientIpKey(request)}`,
      );
      if (!rpc.ok) {
        return isJson
          ? Response.json(
              { error: rpc.error ?? "Could not send message" },
              { status: rpc.status },
            )
          : Response.redirect(
              `${url.origin}${returnTo}?contactError=${encodeURIComponent(rpc.error ?? "Could not send message")}`,
              303,
            );
      }

      return isJson
        ? Response.json({ ok: true, result: rpc.result })
        : Response.redirect(`${url.origin}${returnTo}?contactSent=1`, 303);
    },
  },
  cms: {
    tabs: [
      {
        id: "inbox",
        label: "Inbox",
        slot: "main",
        async badge({ space }) {
          if (!space) return null;
          const views = await space.readViews();
          const rows = (views.submissions as ContactSubmissionRow[]) ?? [];
          const unread = rows.filter((r) => r.status === "unread").length;
          return unread > 0 ? unread : null;
        },
        async render(ctx) {
          const views = (await ctx.space?.readViews()) ?? {};
          const rows = (views.submissions as ContactSubmissionRow[]) ?? [];
          const unreadCount = rows.filter((r) => r.status === "unread").length;
          const actionBase = `/${ctx.siteId}/plugins/contact-form/inbox`;

          return renderHtml(
            <Stack>
              <Inline>
                <h1>Contact Inbox</h1>
                <Badge>{unreadCount} unread</Badge>
                <Badge>{rows.length} total</Badge>
              </Inline>
              <Text tone="muted">
                Messages submitted via the Contact Form component on your site.
                Stored in an isolated Orbit Space SQLite database.
              </Text>
              {rows.length === 0 ? (
                <Panel>
                  <Text tone="muted">
                    No messages yet. Add a Contact Form component to any page to
                    receive submissions here.
                  </Text>
                </Panel>
              ) : (
                rows.map((row) => (
                  <Panel key={row.id}>
                    <Stack>
                      <Inline>
                        <strong>{row.name}</strong>
                        <a href={`mailto:${row.email}`}>{row.email}</a>
                        <Badge>{row.status}</Badge>
                      </Inline>
                      {row.subject && (
                        <div mix={cardMetaStyles}>
                          <strong>Subject:</strong> {row.subject}
                        </div>
                      )}
                      <p mix={msgBodyStyles}>{row.message}</p>
                      <div mix={cardMetaStyles}>
                        <span>
                          {new Date(row.created_at).toLocaleString("en-CA")}
                        </span>
                        <form method="post" action={actionBase}>
                          <input type="hidden" name="id" value={row.id} />
                          {row.status !== "read" && (
                            <Button
                              type="submit"
                              name="intent"
                              value="read"
                              variant="quiet"
                            >
                              Mark read
                            </Button>
                          )}
                          {row.status !== "archived" && (
                            <Button
                              type="submit"
                              name="intent"
                              value="archived"
                              variant="quiet"
                            >
                              Archive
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
          if (!ctx.space) return new Response("Missing space", { status: 500 });
          const form = await ctx.request.formData();
          const id = String(form.get("id") ?? "");
          const intent = String(form.get("intent") ?? "");
          if (id && intent === "delete") {
            await ctx.space.callRpc(ctx.session, "remove", { id });
          } else if (
            id &&
            (intent === "read" || intent === "unread" || intent === "archived")
          ) {
            await ctx.space.callRpc(ctx.session, "setStatus", {
              id,
              status: intent,
            });
          }
          return Response.redirect(
            `${ctx.url.origin}/${ctx.siteId}/plugins/contact-form/inbox`,
            303,
          );
        },
      },
    ],
  },
});
