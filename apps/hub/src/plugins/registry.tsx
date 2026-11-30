import { css, type RemixNode } from "remix/component";
import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Notice,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { space as spacing } from "@harrhy/ui/spacing";
import type { SiteId } from "@harrhy/teacms";
import {
  defineSitePlugin,
  verifyPublicFormPost,
  type SitePluginAdminContext,
  type SitePluginDefinition,
  type SitePluginSpaceClient,
} from "@harrhy/teacms/plugins";
import type { HubEnv } from "../env.ts";
import { getSiteKit } from "../shared/sites.ts";
import {
  compactGraphiteTheme,
  docShellStyles,
  renderHtml,
  shortUsername,
  workbenchContainerStyles,
} from "../views/html.ts";
import {
  ContactFormSpace,
  GuestbookSpace,
  type ContactSubmissionRow,
  type GuestbookEntryRow,
} from "./spaces.ts";

const topBarStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing(1.5),
  paddingBottom: spacing(1.25),
  marginBottom: spacing(2),
  borderBottom: `1px solid ${tokens.border}`,
  flexWrap: "wrap",
});

const brandStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontSize: "1.1rem",
  fontWeight: 700,
});

const cardMetaStyles = css({
  fontSize: "0.82rem",
  color: tokens.muted,
  display: "flex",
  flexWrap: "wrap",
  gap: spacing(1),
  alignItems: "center",
});

const msgBodyStyles = css({
  margin: 0,
  whiteSpace: "pre-wrap",
  lineHeight: 1.55,
  fontSize: "0.94rem",
});

function renderPluginAdminDocument(props: {
  ctx: SitePluginAdminContext;
  title: string;
  children: RemixNode;
}): RemixNode {
  const { ctx } = props;
  const site = getSiteKit(ctx.siteId);
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>
          {props.title} — {site.name} — TeaCMS
        </title>
      </head>
      <body
        mix={[themeStyles(compactGraphiteTheme), themeRoot, docShellStyles]}
      >
        <div mix={workbenchContainerStyles}>
          <header mix={topBarStyles}>
            <Inline>
              <a href={`/${ctx.siteId}`} mix={brandStyles}>
                TeaCMS · {site.name}
              </a>
              <ButtonLink href={`/${ctx.siteId}`} variant="quiet">
                ← Back to Pages
              </ButtonLink>
              <ButtonLink href={`/${ctx.siteId}/assets`} variant="quiet">
                Assets
              </ButtonLink>
              <ButtonLink href={ctx.sitePublicOrigin} variant="quiet">
                View Site ↗
              </ButtonLink>
            </Inline>
            <Inline>
              <Badge>
                {shortUsername(ctx.session.handle, ctx.localDomain)}
              </Badge>
              <form method="post" action={`${ctx.authOrigin}/logout`}>
                <Button type="submit" variant="quiet">
                  Sign out
                </Button>
              </form>
            </Inline>
          </header>
          <main>{props.children}</main>
        </div>
      </body>
    </html>
  );
}

export function createPluginSpaceClient(
  env: HubEnv,
  siteId: SiteId,
  pluginId: string,
): SitePluginSpaceClient {
  const stub = env.PLUGIN_SPACES.get(
    env.PLUGIN_SPACES.idFromName(`site:${siteId}:plugin:${pluginId}`),
  );
  const qs = `siteId=${encodeURIComponent(siteId)}&pluginId=${encodeURIComponent(pluginId)}`;

  return {
    async readViews() {
      const res = await stub.fetch(`https://plugin.internal/views?${qs}`);
      if (!res.ok) return {};
      const data = (await res.json()) as { views?: Record<string, unknown> };
      return data.views ?? {};
    },

    async callRpc(session, method, arg = {}) {
      const res = await stub.fetch(`https://plugin.internal/rpc?${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor: { did: session.did, handle: session.handle },
          session,
          method,
          arg,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: unknown;
        error?: string;
      };
      return {
        ok: res.ok && Boolean(data.ok),
        status: res.status,
        result: data.result,
        error: data.error,
      };
    },

    async callPublicRpc(method, arg = {}, rateLimitKey = "global") {
      const res = await stub.fetch(`https://plugin.internal/public-rpc?${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, arg, rateLimitKey }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: unknown;
        error?: string;
      };
      return {
        ok: res.ok && Boolean(data.ok),
        status: res.status,
        result: data.result,
        error: data.error,
      };
    },
  };
}

function clientIpKey(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "local"
  );
}

// ── Plugin 1: Andrew Riso Image & Label Kit ─────────────────────────────────

const andrewRisoPlugin = defineSitePlugin({
  id: "andrew-riso",
  name: "Riso Image & Adornments",
  description:
    "Visual Riso duotone images with inline label badges, tape/frame/stamp/polaroid adornments, and audio embeds.",
  defaultSites: ["andrew"],
  components: [
    {
      name: "RisoImage",
      label: "Riso Image & Label",
      description: "Image with optional Riso duotone tint, frame, and label",
      defaultProps: {
        src: "",
        alt: "",
        label: "",
        caption: "",
        adornment: "tape",
        riso: "true",
      },
    },
    {
      name: "YouTube",
      label: "YouTube Video",
      description: "Paste any YouTube watch, share, or shorts link",
      defaultProps: {
        id: "",
        title: "",
        credit: "",
      },
    },
    {
      name: "AudioEmbed",
      label: "Audio Embed",
      description: "SoundCloud or Bandcamp embed player",
      defaultProps: {
        title: "",
        url: "",
        credit: "",
      },
    },
  ],
  cms: {
    pageInspector: {
      id: "riso-inspector",
      label: "Riso & Labels",
      render: () =>
        "Use + Insert → Riso Image & Label to place duotone photos with inline labels and tape/frame adornments.",
    },
  },
});

// ── Plugin 2: Contact Form (Andrew & Luke) ──────────────────────────────────

const contactFormPlugin = defineSitePlugin({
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
            renderPluginAdminDocument({
              ctx,
              title: "Inbox",
              children: (
                <Stack>
                  <Inline>
                    <h1>Contact Inbox</h1>
                    <Badge>{unreadCount} unread</Badge>
                    <Badge>{rows.length} total</Badge>
                  </Inline>
                  <Text tone="muted">
                    Messages submitted via the Contact Form component on your
                    site. Stored in an isolated Orbit Space SQLite database.
                  </Text>
                  {rows.length === 0 ? (
                    <Panel>
                      <Text tone="muted">
                        No messages yet. Add a Contact Form component to any
                        page to receive submissions here.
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
                </Stack>
              ),
            }),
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

// ── Plugin 3: Guestbook (Andrew only) ───────────────────────────────────────

const guestbookPlugin = defineSitePlugin({
  id: "guestbook",
  name: "Guestbook",
  description:
    "Moderated visitor guestbook backed by a child Orbit Space and TeaCMS moderation tab.",
  defaultSites: ["andrew"],
  space: GuestbookSpace as unknown as SitePluginDefinition["space"],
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
    async handleRequest({ request, url, subpath, space }) {
      if (subpath !== "sign" || request.method !== "POST" || !space) {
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
        if (rt.startsWith("/")) returnTo = rt;
      }

      const guard = verifyPublicFormPost(request, url, honeypot);
      if (!guard.ok) {
        return isJson
          ? Response.json({ error: guard.error }, { status: guard.status })
          : new Response(guard.error, { status: guard.status });
      }

      const rpc = await space.callPublicRpc(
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
        async badge({ space }) {
          if (!space) return null;
          const views = await space.readViews();
          const rows = (views.entries as GuestbookEntryRow[]) ?? [];
          const pending = rows.filter((r) => r.status === "pending").length;
          return pending > 0 ? pending : null;
        },
        async render(ctx) {
          const views = (await ctx.space?.readViews()) ?? {};
          const rows = (views.entries as GuestbookEntryRow[]) ?? [];
          const pendingCount = rows.filter(
            (r) => r.status === "pending",
          ).length;
          const approvedCount = rows.filter(
            (r) => r.status === "approved",
          ).length;
          const actionBase = `/${ctx.siteId}/plugins/guestbook/entries`;

          return renderHtml(
            renderPluginAdminDocument({
              ctx,
              title: "Guestbook",
              children: (
                <Stack>
                  <Inline>
                    <h1>Guestbook Moderation</h1>
                    <Badge>{pendingCount} pending</Badge>
                    <Badge>{approvedCount} approved</Badge>
                  </Inline>
                  <Notice tone="neutral">
                    New guestbook notes start as pending and only appear on the
                    live site after you approve them.
                  </Notice>
                  {rows.length === 0 ? (
                    <Panel>
                      <Text tone="muted">
                        No guestbook notes yet. Place a Guestbook component on
                        any page to let visitors sign it.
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
                </Stack>
              ),
            }),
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
            (intent === "approved" ||
              intent === "hidden" ||
              intent === "pending")
          ) {
            await ctx.space.callRpc(ctx.session, "setStatus", {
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

export const ALL_SITE_PLUGINS: SitePluginDefinition[] = [
  andrewRisoPlugin,
  contactFormPlugin,
  guestbookPlugin,
];
