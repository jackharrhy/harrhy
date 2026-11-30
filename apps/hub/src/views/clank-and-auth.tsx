import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Input,
  Notice,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { space } from "@harrhy/ui/spacing";
import { css, unsafeHTML, type Handle, type RemixNode } from "remix/component";
import type { SpaceMember, SpaceMeta } from "@harrhy/orbit";
import { renderProseSsrHtml } from "@harrhy/prose/ssr";
import { proseEditorStyles } from "@harrhy/prose/styles";
import type { WorkspaceViews } from "../routers/workspace-space.ts";
import {
  compactGraphiteTheme,
  docShellStyles,
  shortUsername,
  workbenchContainerStyles,
  type PageUser,
} from "./html.ts";

const navStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
  paddingBottom: space(1.25),
  marginBottom: space(2),
  borderBottom: `1px solid ${tokens.border}`,
});

const brandLinkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontSize: "1.35rem",
  fontWeight: 700,
  letterSpacing: "-0.02em",
});

const postLinkStyles = css({
  color: tokens.accent,
  textDecoration: "underline",
  textUnderlineOffset: "3px",
  fontFamily: tokens.font.display,
  fontSize: "1.15rem",
  fontWeight: 600,
});

const editorGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 17rem",
  gap: space(2.5),
  alignItems: "start",
  "@media (max-width: 48rem)": {
    gridTemplateColumns: "1fr",
  },
});

function ClankDocument(
  handle: Handle<{
    title: string;
    user: PageUser | null;
    localDomain: string;
    cmsUrl?: string;
    authOrigin?: string;
    scriptSrc?: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    const cmsUrl = props.cmsUrl ?? "/";
    const logoutAction = props.authOrigin
      ? `${props.authOrigin}/logout`
      : "/logout";
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{props.title}</title>
          {props.scriptSrc && <script type="module" src={props.scriptSrc} />}
        </head>
        <body
          mix={[themeStyles(compactGraphiteTheme), themeRoot, docShellStyles]}
        >
          <div mix={workbenchContainerStyles}>
            <header mix={navStyles}>
              <Inline>
                <a href="/" mix={brandLinkStyles}>
                  Clank
                </a>
                {props.user && (
                  <>
                    <ButtonLink href="/" variant="quiet">
                      Workspaces
                    </ButtonLink>
                    <ButtonLink href={cmsUrl} variant="quiet">
                      TeaCMS ↗
                    </ButtonLink>
                  </>
                )}
              </Inline>
              {props.user && (
                <Inline>
                  <Badge>
                    {shortUsername(props.user.handle, props.localDomain)}
                  </Badge>
                  <form method="post" action={logoutAction}>
                    <Button type="submit" variant="quiet">
                      Sign out
                    </Button>
                  </form>
                </Inline>
              )}
            </header>
            <main>{props.children}</main>
          </div>
        </body>
      </html>
    );
  };
}

export function renderLoginPage(props: {
  localDomain: string;
  error?: string;
  next?: string;
  devLocalPds: boolean;
}) {
  return (
    <ClankDocument
      title="Sign in — Harrhy"
      user={null}
      localDomain={props.localDomain}
    >
      <Stack>
        <h1>Sign in</h1>
        <Text tone="muted">Sign in to your private workspace.</Text>
        {props.error && <Notice tone="danger">{props.error}</Notice>}
        <Panel>
          <form method="post" action="/login">
            <input type="hidden" name="next" value={props.next ?? "/"} />
            <Stack>
              <label htmlFor="login-username">Username</label>
              <Input
                id="login-username"
                name="username"
                placeholder="jack"
                required
                autoComplete="username"
              />
              <label htmlFor="login-password">Password</label>
              <Input
                id="login-password"
                name="password"
                type="password"
                placeholder="••••••••"
                required
                autoComplete="current-password"
              />
              <Inline>
                <Button type="submit" variant="primary">
                  Sign in
                </Button>
                <ButtonLink href="/claim" variant="secondary">
                  Have an invite code?
                </ButtonLink>
              </Inline>
            </Stack>
          </form>
        </Panel>
        {props.devLocalPds && (
          <Panel>
            <Stack>
              <Inline>
                <Text>Quick dev sign-in</Text>
                <Badge>Dev only</Badge>
              </Inline>
              <Inline>
                {(
                  [
                    { username: "jack", label: "Continue as jack" },
                    { username: "andrew", label: "Continue as andrew" },
                    { username: "luke", label: "Continue as luke" },
                    { username: "alice", label: "Continue as alice" },
                  ] as const
                ).map((acct) => (
                  <form key={acct.username} method="post" action="/login">
                    <input
                      type="hidden"
                      name="next"
                      value={props.next ?? "/"}
                    />
                    <input
                      type="hidden"
                      name="username"
                      value={acct.username}
                    />
                    <input type="hidden" name="password" value="orbit" />
                    <Button
                      type="submit"
                      variant={
                        acct.username === "jack" ? "primary" : "secondary"
                      }
                    >
                      {acct.label}
                    </Button>
                  </form>
                ))}
              </Inline>
            </Stack>
          </Panel>
        )}
      </Stack>
    </ClankDocument>
  );
}

export function renderClaimPage(props: {
  localDomain: string;
  error?: string;
}) {
  return (
    <ClankDocument
      title="Claim account — Harrhy"
      user={null}
      localDomain={props.localDomain}
    >
      <Stack>
        <h1>Claim your account</h1>
        <Text tone="muted">
          Use an invite code to claim a username on {props.localDomain}.
        </Text>
        {props.error && <Notice tone="danger">{props.error}</Notice>}
        <Panel>
          <form method="post" action="/claim">
            <Stack>
              <label htmlFor="claim-invite">Invite code</label>
              <Input id="claim-invite" name="inviteCode" required />
              <label htmlFor="claim-username">Username</label>
              <Input
                id="claim-username"
                name="username"
                placeholder="alice"
                required
              />
              <label htmlFor="claim-email">Email</label>
              <Input id="claim-email" name="email" type="email" required />
              <label htmlFor="claim-password">Password</label>
              <Input
                id="claim-password"
                name="password"
                type="password"
                required
              />
              <Inline>
                <Button type="submit" variant="primary">
                  Create account
                </Button>
                <ButtonLink href="/login" variant="quiet">
                  Back to sign in
                </ButtonLink>
              </Inline>
            </Stack>
          </form>
        </Panel>
      </Stack>
    </ClankDocument>
  );
}

export function renderClankHomePage(props: {
  user: PageUser;
  localDomain: string;
  cmsUrl?: string;
  authOrigin?: string;
  spaces: Array<{
    id: string;
    title: string;
    role: string;
    ownerHandle: string;
  }>;
}) {
  return (
    <ClankDocument
      title="Workspaces — Clank"
      user={props.user}
      localDomain={props.localDomain}
      cmsUrl={props.cmsUrl}
      authOrigin={props.authOrigin}
    >
      <Stack>
        <Inline>
          <h1>Workspaces</h1>
          <Badge>Private</Badge>
        </Inline>
        <Panel>
          <form method="post" action="/api/spaces">
            <Inline>
              <Input
                name="title"
                placeholder="New workspace title (e.g. Weekend Notes)"
                required
              />
              <Button type="submit" variant="primary">
                Create Workspace
              </Button>
            </Inline>
          </form>
        </Panel>
        {props.spaces.length === 0 ? (
          <Notice>
            <Text tone="muted">
              No workspaces yet. Create one above to write privately or invite
              collaborators.
            </Text>
          </Notice>
        ) : (
          <Stack>
            {props.spaces.map((s) => (
              <Panel key={s.id}>
                <Inline>
                  <Stack>
                    <a
                      href={`/spaces/${encodeURIComponent(s.id)}`}
                      mix={postLinkStyles}
                    >
                      {s.title}
                    </a>
                    <Text tone="muted">
                      Owner: {shortUsername(s.ownerHandle, props.localDomain)}
                    </Text>
                  </Stack>
                  <Badge>{s.role}</Badge>
                </Inline>
              </Panel>
            ))}
          </Stack>
        )}
      </Stack>
    </ClankDocument>
  );
}

export function renderSpacePage(props: {
  user: PageUser;
  localDomain: string;
  cmsUrl?: string;
  authOrigin?: string;
  meta: SpaceMeta;
  members: SpaceMember[];
  role: string;
  views: WorkspaceViews;
}) {
  const mainDoc = props.views.docs[0] ?? {
    id: "main",
    title: props.meta.title,
    markdown: "",
    updated_at: Date.now(),
    updated_by: "",
  };
  const tasks = props.views.tasks ?? [];
  const isViewer = props.role === "viewer";

  return (
    <ClankDocument
      title={`${props.meta.title} — Clank`}
      user={props.user}
      localDomain={props.localDomain}
      cmsUrl={props.cmsUrl}
      authOrigin={props.authOrigin}
      scriptSrc="/assets/space-client.js"
    >
      <div
        id="orbit-space-root"
        data-space-id={props.meta.id}
        data-doc-id={mainDoc.id}
        data-local-domain={props.localDomain}
        data-role={props.role}
      >
        <Stack>
          <Inline>
            <ButtonLink href="/" variant="quiet">
              ← Workspaces
            </ButtonLink>
            <Badge id="space-conn-badge">Connecting…</Badge>
            <Badge>{props.role}</Badge>
            <Text id="space-save-status" tone="muted">
              Synced
            </Text>
          </Inline>

          <div mix={editorGridStyles}>
            <Panel>
              <Stack>
                <Input
                  id="space-doc-title"
                  value={mainDoc.title}
                  placeholder="Workspace title"
                  aria-label="Document title"
                  disabled={isViewer}
                />
                <textarea
                  id="space-doc-markdown"
                  hidden
                  value={mainDoc.markdown}
                  aria-label="Workspace markdown"
                />
                <div
                  id="space-prose-host"
                  mix={[
                    proseEditorStyles,
                    css({
                      minHeight: "22rem",
                      border: `1px solid ${tokens.border}`,
                      borderRadius: "4px",
                      background: tokens.surface,
                    }),
                  ]}
                  innerHTML={unsafeHTML(renderProseSsrHtml(mainDoc.markdown))}
                />
              </Stack>
            </Panel>

            <Stack>
              <Panel>
                <Stack>
                  <Text>Tasks</Text>
                  <div
                    id="space-tasks-list"
                    mix={css({
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.4rem",
                    })}
                  >
                    {tasks.length === 0 ? (
                      <Text tone="muted">No tasks yet.</Text>
                    ) : (
                      tasks.map((t) => (
                        <div
                          key={t.id}
                          mix={css({
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.45rem",
                            fontSize: "0.84rem",
                          })}
                        >
                          <label
                            mix={css({
                              display: "flex",
                              alignItems: "center",
                              gap: "0.4rem",
                              cursor: "pointer",
                              textDecoration: t.done ? "line-through" : "none",
                              color: t.done ? tokens.muted : tokens.ink,
                            })}
                          >
                            <input
                              type="checkbox"
                              checked={t.done}
                              data-task-toggle={t.id}
                              disabled={isViewer}
                            />
                            <span>{t.title}</span>
                          </label>
                          {!isViewer && (
                            <Button
                              type="button"
                              variant="quiet"
                              data-task-delete={t.id}
                              aria-label={`Delete ${t.title}`}
                            >
                              ×
                            </Button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {!isViewer && (
                    <form
                      id="space-task-form"
                      mix={css({ display: "flex", gap: "0.35rem" })}
                    >
                      <Input
                        id="space-task-input"
                        placeholder="Add a task…"
                        aria-label="New task"
                      />
                      <Button type="submit" variant="secondary">
                        Add
                      </Button>
                    </form>
                  )}
                </Stack>
              </Panel>

              <Panel>
                <Stack>
                  <Text>Online</Text>
                  <div id="space-presence">
                    <Text tone="muted">Just you here</Text>
                  </div>
                </Stack>
              </Panel>

              <Panel>
                <Stack>
                  <Text>Members</Text>
                  <div id="space-members">
                    {props.members.map((m) => (
                      <Inline key={m.did}>
                        <Text>
                          {shortUsername(m.handle, props.localDomain)}
                        </Text>
                        <Badge>{m.role}</Badge>
                      </Inline>
                    ))}
                  </div>
                  {props.role === "owner" && (
                    <>
                      <Button id="space-invite-btn" variant="secondary">
                        Create invite link
                      </Button>
                      <Input
                        id="space-invite-output"
                        readOnly
                        hidden
                        aria-label="Invite URL"
                      />
                    </>
                  )}
                </Stack>
              </Panel>
            </Stack>
          </div>
        </Stack>
      </div>
    </ClankDocument>
  );
}
