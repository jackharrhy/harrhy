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
import { tokens } from "@harrhy/ui/theme";
import {
  defineSitePlugin,
  verifyPublicFormPost,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { css } from "remix/component";
import { renderHtml } from "../../views/html.ts";
import {
  cardMetaStyles,
  clientIpKey,
  msgBodyStyles,
} from "../shared-styles.ts";
import {
  LETTER_FONTS,
  LettersOrb,
  type LetterFontKey,
  type LetterIssueRow,
  type LetterSettingsView,
  type LetterSubmissionRow,
} from "./orb.ts";

const fieldStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
  fontSize: "0.84rem",
  "& input, & textarea, & select": {
    font: "inherit",
    padding: "0.45rem 0.6rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.surface,
    color: tokens.ink,
    width: "100%",
    boxSizing: "border-box",
  },
});

function parseFontKey(raw: string): LetterFontKey {
  if ((LETTER_FONTS as readonly string[]).includes(raw)) {
    return raw as LetterFontKey;
  }
  return "handwritten";
}

export const lettersPlugin = defineSitePlugin({
  id: "letters",
  name: "Letters",
  description:
    "Correspondence inbox, public letter submission form, and grouped editorial replies for Steve.",
  defaultSites: ["steve"],
  orb: LettersOrb as unknown as SitePluginDefinition["orb"],
  components: [
    {
      name: "Letters",
      label: "Letters Board & Form",
      description:
        "Public letter submission form and published grouped replies",
      defaultProps: {
        heading: "dear steve,",
        buttonLabel: "write to steve",
      },
    },
  ],
  public: {
    async handleRequest({ request, url, subpath, orb }) {
      if (!orb) return new Response("Not found", { status: 404 });

      if (subpath === "issues" && request.method === "GET") {
        const views = await orb.readViews();
        const settings = (views.settings as LetterSettingsView) ?? {
          is_enabled: false,
          updated_at: 0,
        };
        const issues = ((views.issues as LetterIssueRow[]) ?? []).filter(
          (i) => i.state === "published",
        );
        const subs = (
          (views.submissions as LetterSubmissionRow[]) ?? []
        ).filter((s) => s.state === "published" && s.can_publish === 1);
        return Response.json({
          isEnabled: settings.is_enabled,
          issues: issues.map((issue) => ({
            id: issue.id,
            title: issue.title,
            response: issue.response,
            publishedAt: issue.published_at,
            letters: subs
              .filter((s) => s.issue_id === issue.id)
              .map((s) => ({
                id: s.id,
                author: s.author,
                body: s.body,
                fontKey: s.font_key,
                createdAt: s.created_at,
              })),
          })),
        });
      }

      if (subpath !== "submit" || request.method !== "POST") {
        return new Response("Not found", { status: 404 });
      }

      const isJson = (request.headers.get("Content-Type") ?? "").includes(
        "application/json",
      );
      let author = "";
      let email = "";
      let body = "";
      let fontKey: LetterFontKey = "handwritten";
      let canPublish = true;
      let honeypot = "";
      let returnTo = "/";

      if (isJson) {
        const payload = (await request.json()) as Record<string, unknown>;
        author = String(payload.author ?? "");
        email = String(payload.email ?? "");
        body = String(payload.body ?? "");
        fontKey = parseFontKey(String(payload.fontKey ?? "handwritten"));
        canPublish = payload.canPublish !== false;
        honeypot = String(payload["_hp"] ?? "");
      } else {
        const form = await request.formData();
        author = String(form.get("author") ?? "");
        email = String(form.get("email") ?? "");
        body = String(form.get("body") ?? "");
        fontKey = parseFontKey(String(form.get("fontKey") ?? "handwritten"));
        canPublish = form.get("canPublish") !== null;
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
        "submit",
        { author, email, body, fontKey, canPublish },
        `letters:${clientIpKey(request)}`,
      );
      if (!rpc.ok) {
        return isJson
          ? Response.json(
              { error: rpc.error ?? "Could not send letter" },
              { status: rpc.status },
            )
          : Response.redirect(
              `${url.origin}${returnTo}?letterError=${encodeURIComponent(rpc.error ?? "Could not send letter")}`,
              303,
            );
      }

      return isJson
        ? Response.json({ ok: true, result: rpc.result })
        : Response.redirect(`${url.origin}${returnTo}?letterSent=1`, 303);
    },
  },
  cms: {
    tabs: [
      {
        id: "inbox",
        label: "Letters Inbox",
        slot: "main",
        async badge({ orb }) {
          if (!orb) return null;
          const views = await orb.readViews();
          const rows = (views.submissions as LetterSubmissionRow[]) ?? [];
          const inboxCount = rows.filter((r) => r.state === "inbox").length;
          return inboxCount > 0 ? inboxCount : null;
        },
        async render(ctx) {
          const views = (await ctx.orb?.readViews()) ?? {};
          const submissions =
            (views.submissions as LetterSubmissionRow[]) ?? [];
          const issues = (views.issues as LetterIssueRow[]) ?? [];
          const settings = (views.settings as LetterSettingsView) ?? {
            is_enabled: false,
            updated_at: 0,
          };
          const inboxCount = submissions.filter(
            (r) => r.state === "inbox",
          ).length;
          const actionBase = `/${ctx.siteId}/plugins/letters/inbox`;

          return renderHtml(
            <Stack>
              <Inline
                mix={css({
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                })}
              >
                <Inline>
                  <h1>Letters Inbox</h1>
                  <Badge>{inboxCount} in inbox</Badge>
                  <Badge>{submissions.length} total</Badge>
                  <Badge>
                    {settings.is_enabled
                      ? "Public form open"
                      : "Public form closed"}
                  </Badge>
                </Inline>
                <form method="post" action={actionBase}>
                  <input type="hidden" name="intent" value="toggle-enabled" />
                  <input
                    type="hidden"
                    name="enabled"
                    value={settings.is_enabled ? "0" : "1"}
                  />
                  <Button
                    type="submit"
                    variant={settings.is_enabled ? "quiet" : "primary"}
                  >
                    {settings.is_enabled
                      ? "Close public letters"
                      : "Open public letters"}
                  </Button>
                </form>
              </Inline>

              {!settings.is_enabled && (
                <Notice tone="neutral">
                  Public letter submissions start closed. Click &ldquo;Open
                  public letters&rdquo; when you are ready to accept incoming
                  mail.
                </Notice>
              )}

              {submissions.length === 0 ? (
                <Panel>
                  <Text tone="muted">
                    No letters yet. Place a <code>Letters</code> component on
                    your home page to accept letters and show published replies.
                  </Text>
                </Panel>
              ) : (
                submissions.map((row) => (
                  <Panel key={row.id}>
                    <Stack>
                      <Inline>
                        <strong>{row.author}</strong>
                        {row.email && (
                          <a href={`mailto:${row.email}`}>{row.email}</a>
                        )}
                        <Badge>{row.state}</Badge>
                        <Badge>{row.font_key}</Badge>
                        <Badge>
                          {row.can_publish === 1
                            ? "publishable"
                            : "private only"}
                        </Badge>
                      </Inline>
                      <p mix={msgBodyStyles}>{row.body}</p>
                      <div mix={cardMetaStyles}>
                        <span>
                          {new Date(row.created_at).toLocaleString("en-CA")}
                        </span>
                        {issues.length > 0 && (
                          <form method="post" action={actionBase}>
                            <input
                              type="hidden"
                              name="intent"
                              value="assign-issue"
                            />
                            <input type="hidden" name="id" value={row.id} />
                            <Inline>
                              <select name="issueId" value={row.issue_id ?? ""}>
                                <option value="">Unassigned (inbox)</option>
                                {issues.map((iss) => (
                                  <option
                                    key={iss.id}
                                    value={iss.id}
                                    selected={iss.id === row.issue_id}
                                  >
                                    {iss.title} ({iss.state})
                                  </option>
                                ))}
                              </select>
                              <Button type="submit" variant="quiet">
                                Assign
                              </Button>
                            </Inline>
                          </form>
                        )}
                        <form method="post" action={actionBase}>
                          <input type="hidden" name="id" value={row.id} />
                          {row.state !== "archived" && (
                            <Button
                              type="submit"
                              name="intent"
                              value="archive"
                              variant="quiet"
                            >
                              Archive
                            </Button>
                          )}
                          {row.state === "archived" && (
                            <Button
                              type="submit"
                              name="intent"
                              value="restore"
                              variant="quiet"
                            >
                              Restore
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
          const intent = String(form.get("intent") ?? "");
          const id = String(form.get("id") ?? "");

          if (intent === "toggle-enabled") {
            await ctx.orb.callRpc(ctx.session, "setEnabled", {
              enabled: form.get("enabled") === "1",
            });
          } else if (intent === "assign-issue" && id) {
            const issueId = String(form.get("issueId") ?? "").trim() || null;
            await ctx.orb.callRpc(ctx.session, "assignSubmission", {
              submissionId: id,
              issueId,
            });
          } else if (intent === "archive" && id) {
            await ctx.orb.callRpc(ctx.session, "setSubmissionState", {
              id,
              state: "archived",
            });
          } else if (intent === "restore" && id) {
            await ctx.orb.callRpc(ctx.session, "setSubmissionState", {
              id,
              state: "inbox",
            });
          } else if (intent === "delete" && id) {
            await ctx.orb.callRpc(ctx.session, "deleteSubmission", { id });
          }

          return Response.redirect(
            `${ctx.url.origin}/${ctx.siteId}/plugins/letters/inbox`,
            303,
          );
        },
      },
      {
        id: "issues",
        label: "Issues",
        slot: "main",
        async render(ctx) {
          const views = (await ctx.orb?.readViews()) ?? {};
          const issues = (views.issues as LetterIssueRow[]) ?? [];
          const submissions =
            (views.submissions as LetterSubmissionRow[]) ?? [];
          const actionBase = `/${ctx.siteId}/plugins/letters/issues`;

          return renderHtml(
            <Stack>
              <Inline>
                <h1>Letter Issues</h1>
                <Badge>{issues.length} issues</Badge>
              </Inline>

              <Panel>
                <form method="post" action={actionBase}>
                  <input type="hidden" name="intent" value="create-issue" />
                  <Stack>
                    <h2 mix={css({ margin: 0, fontSize: "1rem" })}>
                      New Issue
                    </h2>
                    <label mix={fieldStyles}>
                      Issue title
                      <input
                        type="text"
                        name="title"
                        required
                        maxLength={200}
                        placeholder="Issue #1 — Autumn mailbag"
                      />
                    </label>
                    <label mix={fieldStyles}>
                      Steve&apos;s reply
                      <textarea
                        name="response"
                        rows={4}
                        maxLength={20000}
                        placeholder="Write your reply…"
                      />
                    </label>
                    <div>
                      <Button type="submit" variant="primary">
                        Create draft issue
                      </Button>
                    </div>
                  </Stack>
                </form>
              </Panel>

              {issues.length === 0 ? (
                <Panel>
                  <Text tone="muted">
                    No issues yet. Create an issue above and assign letters from
                    the Inbox tab.
                  </Text>
                </Panel>
              ) : (
                issues.map((issue) => {
                  const attached = submissions.filter(
                    (s) => s.issue_id === issue.id,
                  );
                  return (
                    <Panel key={issue.id}>
                      <Stack>
                        <Inline
                          mix={css({
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                          })}
                        >
                          <Inline>
                            <strong>{issue.title}</strong>
                            <Badge>{issue.state}</Badge>
                            <Badge>{attached.length} letters</Badge>
                          </Inline>
                          <Inline>
                            <form method="post" action={actionBase}>
                              <input type="hidden" name="id" value={issue.id} />
                              {issue.state === "published" ? (
                                <Button
                                  type="submit"
                                  name="intent"
                                  value="unpublish"
                                  variant="quiet"
                                >
                                  Unpublish
                                </Button>
                              ) : (
                                <Button
                                  type="submit"
                                  name="intent"
                                  value="publish"
                                  variant="primary"
                                >
                                  Publish issue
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
                          </Inline>
                        </Inline>

                        {attached.length > 0 && (
                          <Stack>
                            {attached.map((letter) => (
                              <div key={letter.id} mix={cardMetaStyles}>
                                <strong>{letter.author}:</strong>
                                <span>
                                  {letter.body.slice(0, 120)}
                                  {letter.body.length > 120 ? "…" : ""}
                                </span>
                                {letter.can_publish !== 1 && (
                                  <Badge>private only</Badge>
                                )}
                              </div>
                            ))}
                          </Stack>
                        )}

                        <form method="post" action={actionBase}>
                          <input
                            type="hidden"
                            name="intent"
                            value="update-issue"
                          />
                          <input type="hidden" name="id" value={issue.id} />
                          <Stack>
                            <label mix={fieldStyles}>
                              Title
                              <input
                                type="text"
                                name="title"
                                value={issue.title}
                                required
                                maxLength={200}
                              />
                            </label>
                            <label mix={fieldStyles}>
                              Reply
                              <textarea
                                name="response"
                                rows={4}
                                maxLength={20000}
                                value={issue.response}
                              />
                            </label>
                            <div>
                              <Button type="submit" variant="quiet">
                                Save reply
                              </Button>
                            </div>
                          </Stack>
                        </form>
                      </Stack>
                    </Panel>
                  );
                })
              )}
            </Stack>,
          );
        },
        async handleAction(ctx) {
          if (!ctx.orb) return new Response("Missing orb", { status: 500 });
          const form = await ctx.request.formData();
          const intent = String(form.get("intent") ?? "");
          const id = String(form.get("id") ?? "");

          if (intent === "create-issue") {
            await ctx.orb.callRpc(ctx.session, "createIssue", {
              title: String(form.get("title") ?? ""),
              response: String(form.get("response") ?? ""),
            });
          } else if (intent === "update-issue" && id) {
            await ctx.orb.callRpc(ctx.session, "updateIssue", {
              id,
              title: String(form.get("title") ?? ""),
              response: String(form.get("response") ?? ""),
            });
          } else if (intent === "publish" && id) {
            await ctx.orb.callRpc(ctx.session, "publishIssue", { id });
          } else if (intent === "unpublish" && id) {
            await ctx.orb.callRpc(ctx.session, "unpublishIssue", { id });
          } else if (intent === "delete" && id) {
            await ctx.orb.callRpc(ctx.session, "deleteIssue", { id });
          }

          return Response.redirect(
            `${ctx.url.origin}/${ctx.siteId}/plugins/letters/issues`,
            303,
          );
        },
      },
    ],
  },
});
