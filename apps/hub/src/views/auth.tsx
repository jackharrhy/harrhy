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
import { css, type Handle, type RemixNode } from "remix/component";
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

function AuthDocument(
  handle: Handle<{
    title: string;
    user: PageUser | null;
    localDomain: string;
    cmsUrl?: string;
    authOrigin?: string;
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
        </head>
        <body
          mix={[themeStyles(compactGraphiteTheme), themeRoot, docShellStyles]}
        >
          <div mix={workbenchContainerStyles}>
            <header mix={navStyles}>
              <Inline>
                <a href="/" mix={brandLinkStyles}>
                  Harrhy
                </a>
                {props.user && (
                  <ButtonLink href={cmsUrl} variant="quiet">
                    TeaCMS ↗
                  </ButtonLink>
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
    <AuthDocument
      title="Sign in — Harrhy"
      user={null}
      localDomain={props.localDomain}
    >
      <Stack>
        <h1>Sign in</h1>
        <Text tone="muted">
          Sign in to TeaCMS and your ATProto-backed sites.
        </Text>
        {props.error && <Notice tone="danger">{props.error}</Notice>}
        {!props.devLocalPds && (
          <Panel>
            <form method="post" action="/oauth/login">
              <input type="hidden" name="next" value={props.next ?? "/"} />
              <Stack>
                <Inline>
                  <strong>Sign in with ATProto OAuth</strong>
                  <Badge>Spaces-enabled</Badge>
                </Inline>
                <Text tone="muted">
                  Recommended for private ATProto Spaces and external Atmosphere
                  handles (e.g. <code>jack.{props.localDomain}</code> or{" "}
                  <code>you.bsky.social</code>).
                </Text>
                <label htmlFor="oauth-handle">Handle</label>
                <Input
                  id="oauth-handle"
                  name="handle"
                  placeholder={`jack.${props.localDomain}`}
                  required
                  autoComplete="username"
                />
                <Inline>
                  <Button type="submit" variant="primary">
                    Continue with ATProto
                  </Button>
                </Inline>
              </Stack>
            </form>
          </Panel>
        )}
        <Panel>
          <form method="post" action="/login">
            <input type="hidden" name="next" value={props.next ?? "/"} />
            <Stack>
              <strong>
                {props.devLocalPds
                  ? "Local dev sign-in"
                  : "PDS password sign-in"}
              </strong>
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
                <Button
                  type="submit"
                  variant={props.devLocalPds ? "primary" : "secondary"}
                >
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
    </AuthDocument>
  );
}

export function renderClaimPage(props: {
  localDomain: string;
  error?: string;
}) {
  return (
    <AuthDocument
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
    </AuthDocument>
  );
}
