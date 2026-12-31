import { css, type Handle, type RemixNode } from "remix/component";
import type { PdsAdminAccountInfo } from "../shared/pds-admin.ts";
import { DomainSwitcher } from "./domain-switcher.tsx";

const DOODLE_SETTINGS = JSON.stringify({
  color: 0,
  saturation: 1.25,
  iridescence: 1,
  contrast: 1,
  speed: 1,
  scale: 1,
});

const authBodyStyles = css({
  margin: 0,
  minHeight: "100svh",
  display: "grid",
  placeItems: "center",
  padding: "32px 0",
  overflowX: "hidden",
  fontFamily:
    'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontSize: "14px",
  lineHeight: 1.65,
  color: "#1b2025",
  background: "#f6f7f8",
  colorScheme: "light dark",
  "@media (prefers-color-scheme: dark)": {
    background: "#141617",
    color: "#e7ebee",
  },
});

const artworkLayerStyles = css({
  position: "fixed",
  inset: 0,
  pointerEvents: "none",
});

const authArtStyles = css({
  position: "fixed",
  inset: 0,
  width: "100%",
  height: "100%",
  opacity: 0.55,
  pointerEvents: "none",
  "@media (prefers-color-scheme: dark)": {
    opacity: 0.65,
  },
});

const authCardStyles = css({
  position: "relative",
  zIndex: 1,
  boxSizing: "border-box",
  width: "calc(100% - 40px)",
  maxWidth: "420px",
  margin: "0 auto",
  padding: "32px",
  background: "rgba(255, 255, 255, 0.97)",
  border: "1px solid #e3e8eb",
  borderRadius: "12px",
  "@media (max-width: 760px)": {
    width: "calc(100% - 36px)",
    maxWidth: "390px",
    padding: "26px",
  },
  "@media (prefers-color-scheme: dark)": {
    background: "rgba(28, 32, 35, 0.97)",
    borderColor: "#3b474f",
  },
});

const authCardWideStyles = css({
  position: "relative",
  zIndex: 1,
  boxSizing: "border-box",
  width: "calc(100% - 40px)",
  maxWidth: "780px",
  margin: "0 auto",
  padding: "32px",
  background: "rgba(255, 255, 255, 0.97)",
  border: "1px solid #e3e8eb",
  borderRadius: "12px",
  "@media (max-width: 760px)": {
    width: "calc(100% - 24px)",
    padding: "20px",
  },
  "@media (prefers-color-scheme: dark)": {
    background: "rgba(28, 32, 35, 0.97)",
    borderColor: "#3b474f",
  },
});

const manageHeaderRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  flexWrap: "wrap",
  marginBottom: "18px",
});

const manageSectionStyles = css({
  marginTop: "22px",
  paddingTop: "18px",
  borderTop: "1px solid #e6ebf0",
  "@media (prefers-color-scheme: dark)": {
    borderTopColor: "#333d45",
  },
});

const manageFormGridStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr 1fr auto",
  gap: "12px",
  alignItems: "end",
  "@media (max-width: 640px)": {
    gridTemplateColumns: "1fr",
  },
});

const manageTableWrapStyles = css({
  overflowX: "auto",
  marginTop: "12px",
});

const manageTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "13px",
  "& th": {
    textAlign: "left",
    padding: "8px 10px",
    borderBottom: "1px solid #dce3e8",
    color: "#5f6a74",
    fontWeight: 600,
    fontSize: "12px",
  },
  "& td": {
    padding: "10px",
    borderBottom: "1px solid #eef2f5",
    verticalAlign: "middle",
  },
  "@media (prefers-color-scheme: dark)": {
    "& th": {
      borderBottomColor: "#354048",
      color: "#98a4ae",
    },
    "& td": {
      borderBottomColor: "#2a3339",
    },
  },
});

const successBannerStyles = css({
  padding: "14px 16px",
  marginBottom: "16px",
  borderRadius: "8px",
  background: "#eefaf2",
  border: "1px solid #b6e3c6",
  color: "#15572c",
  display: "grid",
  gap: "8px",
  "@media (prefers-color-scheme: dark)": {
    background: "rgba(22, 101, 52, 0.24)",
    borderColor: "rgba(74, 222, 128, 0.35)",
    color: "#bbf7d0",
  },
});

const titleStyles = css({
  fontSize: "29px",
  lineHeight: 1.2,
  letterSpacing: "-0.03em",
  fontWeight: 600,
  margin: "0 0 24px",
});

const formStackStyles = css({
  display: "grid",
  gap: "16px",
});

const fieldLabelStyles = css({
  display: "grid",
  gap: "7px",
  fontWeight: 500,
});

const inputStyles = css({
  boxSizing: "border-box",
  font: "inherit",
  width: "100%",
  minHeight: "44px",
  padding: "10px 12px",
  border: "1px solid #a9b2b9",
  borderRadius: "6px",
  background: "#ffffff",
  color: "#1b2025",
  caretColor: "#245b9e",
  lineHeight: 1.5,
  "&::placeholder": {
    color: "#66727c",
    opacity: 1,
  },
  "&:focus-visible": {
    outline: "2px solid #3675be",
    outlineOffset: "2px",
  },
  "@media (prefers-color-scheme: dark)": {
    borderColor: "#65717b",
    background: "#1c1f21",
    color: "#e7ebee",
    caretColor: "#91b9e5",
    "&::placeholder": {
      color: "#8a96a0",
    },
  },
});

const primaryButtonStyles = css({
  boxSizing: "border-box",
  display: "inline-flex",
  width: "100%",
  minHeight: "44px",
  alignItems: "center",
  justifyContent: "center",
  marginTop: "4px",
  padding: "9px 15px",
  border: "1px solid #20282f",
  borderRadius: "6px",
  background: "#20282f",
  color: "#ffffff",
  font: "inherit",
  fontWeight: 500,
  cursor: "pointer",
  "&:hover": {
    background: "#36424b",
    borderColor: "#36424b",
  },
  "&:focus-visible": {
    outline: "2px solid #3675be",
    outlineOffset: "2px",
  },
  "@media (prefers-color-scheme: dark)": {
    background: "#e3eaf0",
    borderColor: "#e3eaf0",
    color: "#17222c",
    "&:hover": {
      background: "#c9d6e2",
      borderColor: "#c9d6e2",
    },
  },
});

const secondaryButtonStyles = css({
  boxSizing: "border-box",
  display: "inline-flex",
  minHeight: "36px",
  alignItems: "center",
  justifyContent: "center",
  padding: "6px 12px",
  border: "1px solid #b9c1c6",
  borderRadius: "6px",
  background: "#ffffff",
  color: "#1b2025",
  font: "inherit",
  fontSize: "13px",
  fontWeight: 500,
  cursor: "pointer",
  "&:hover": {
    background: "#edf0f2",
    borderColor: "#919da6",
  },
  "&:focus-visible": {
    outline: "2px solid #3675be",
    outlineOffset: "2px",
  },
  "@media (prefers-color-scheme: dark)": {
    background: "#1c1f21",
    borderColor: "#4a545c",
    color: "#e7ebee",
    "&:hover": {
      background: "#303a42",
    },
  },
});

const errorNoticeStyles = css({
  margin: "0 0 16px",
  padding: "11px 14px",
  borderRadius: "6px",
  border: "1px solid #e4b5ae",
  background: "#fdf2f0",
  color: "#8c2c20",
  fontSize: "13px",
  lineHeight: 1.5,
  overflowWrap: "anywhere",
  "@media (prefers-color-scheme: dark)": {
    background: "#402925",
    color: "#f2c1b9",
    borderColor: "#70453d",
  },
});

const footerRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  marginTop: "18px",
  fontSize: "13px",
});

const textLinkStyles = css({
  color: "#245b9e",
  textDecoration: "underline",
  textUnderlineOffset: "4px",
  fontSize: "13px",
  "&:focus-visible": {
    outline: "2px solid #3675be",
    outlineOffset: "2px",
  },
  "@media (prefers-color-scheme: dark)": {
    color: "#91b9e5",
  },
});

const altDisclosureStyles = css({
  marginTop: "18px",
  paddingTop: "16px",
  borderTop: "1px solid #e3e8eb",
  fontSize: "13px",
  "@media (prefers-color-scheme: dark)": {
    borderTopColor: "#343a3f",
  },
});

const altSummaryStyles = css({
  cursor: "pointer",
  color: "#59636c",
  fontWeight: 500,
  listStyle: "none",
  userSelect: "none",
  "&:hover": {
    color: "#1b2025",
  },
  "&:focus-visible": {
    outline: "2px solid #3675be",
    outlineOffset: "2px",
  },
  "@media (prefers-color-scheme: dark)": {
    color: "#a4afb8",
    "&:hover": {
      color: "#e7ebee",
    },
  },
});

const altFormWrapStyles = css({
  marginTop: "14px",
});

const devBarStyles = css({
  marginTop: "20px",
  paddingTop: "16px",
  borderTop: "1px dashed #c8d0d6",
  display: "grid",
  gap: "10px",
  "@media (prefers-color-scheme: dark)": {
    borderTopColor: "#3b474f",
  },
});

const devLabelStyles = css({
  fontSize: "12px",
  fontWeight: 500,
  color: "#59636c",
  "@media (prefers-color-scheme: dark)": {
    color: "#a4afb8",
  },
});

const devButtonRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "8px",
});

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function AuthDocument(
  handle: Handle<{
    title: string;
    wide?: boolean;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <meta name="theme-color" content="#f6f7f8" />
          <title>{props.title}</title>
          <script type="module" src="/assets/auth-doodle-client.js" />
        </head>
        <body mix={authBodyStyles}>
          <div class="artwork-layer" mix={artworkLayerStyles}>
            <canvas
              class="auth-art"
              mix={authArtStyles}
              aria-hidden="true"
              data-doodle="silk"
              data-day={todayIsoDate()}
              data-settings={DOODLE_SETTINGS}
            />
          </div>
          <main
            id="main"
            class="auth-page"
            mix={props.wide ? authCardWideStyles : authCardStyles}
          >
            {props.children}
          </main>
        </body>
      </html>
    );
  };
}

/** auth's own 404 and 500 pages, on the doodle backdrop. */
export function AuthErrorPage(handle: Handle<{ status: 404 | 500 }>) {
  return () => {
    const { status } = handle.props;
    return (
      <AuthDocument
        title={status === 404 ? "not found - auth" : "error - auth"}
      >
        <h1 class="login-title" mix={titleStyles}>
          {status === 404 ? "not found" : "something broke"}
        </h1>
        <p>
          {status === 404
            ? "There's nothing at this address."
            : "auth hit an error. Try again in a moment."}
        </p>
        <p>
          <a href="/">Go to your account</a>
        </p>
      </AuthDocument>
    );
  };
}

export function LoginPage(
  handle: Handle<{
    localDomain: string;
    error?: string;
    next?: string;
    devLocalPds: boolean;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <AuthDocument title="auth">
        <h1 class="login-title" mix={titleStyles}>
          auth
        </h1>
        {props.error && (
          <div role="alert" mix={errorNoticeStyles}>
            {props.error}
          </div>
        )}
        <form method="post" action="/login" mix={formStackStyles}>
          <input type="hidden" name="next" value={props.next ?? "/"} />
          <label mix={fieldLabelStyles}>
            Username
            <input
              name="username"
              autoComplete="username"
              required
              autoFocus
              maxLength={250}
              autoCapitalize="none"
              spellCheck={false}
              mix={inputStyles}
            />
          </label>
          <label mix={fieldLabelStyles}>
            Password
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              maxLength={1000}
              mix={inputStyles}
            />
          </label>
          <button type="submit" mix={primaryButtonStyles}>
            Sign in
          </button>
        </form>
        <div mix={footerRowStyles}>
          <a href="/claim" mix={textLinkStyles}>
            Have an invite code?
          </a>
        </div>
        {!props.devLocalPds && (
          <details mix={altDisclosureStyles}>
            <summary mix={altSummaryStyles}>
              Sign in with an external handle
            </summary>
            <div mix={altFormWrapStyles}>
              <form method="post" action="/oauth/login" mix={formStackStyles}>
                <input type="hidden" name="next" value={props.next ?? "/"} />
                <label mix={fieldLabelStyles}>
                  Handle
                  <input
                    name="handle"
                    placeholder="you.bsky.social"
                    required
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    mix={inputStyles}
                  />
                </label>
                <button type="submit" mix={primaryButtonStyles}>
                  Continue
                </button>
              </form>
            </div>
          </details>
        )}
        {props.devLocalPds && (
          <div mix={devBarStyles}>
            <span mix={devLabelStyles}>Dev quick sign-in</span>
            <div mix={devButtonRowStyles}>
              {(["jack", "andrew", "luke", "steve", "alice"] as const).map(
                (username) => (
                  <form key={username} method="post" action="/login">
                    <input
                      type="hidden"
                      name="next"
                      value={props.next ?? "/"}
                    />
                    <input type="hidden" name="username" value={username} />
                    <input type="hidden" name="password" value="orbit" />
                    <button type="submit" mix={secondaryButtonStyles}>
                      {username}
                    </button>
                  </form>
                ),
              )}
            </div>
          </div>
        )}
      </AuthDocument>
    );
  };
}

export function ClaimPage(
  handle: Handle<{
    localDomain: string;
    error?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <AuthDocument title="Claim account | auth">
        <h1 class="login-title" mix={titleStyles}>
          Claim account
        </h1>
        {props.error && (
          <div role="alert" mix={errorNoticeStyles}>
            {props.error}
          </div>
        )}
        <form method="post" action="/claim" mix={formStackStyles}>
          <label mix={fieldLabelStyles}>
            Invite code
            <input
              name="inviteCode"
              required
              autoFocus
              autoCapitalize="none"
              spellCheck={false}
              mix={inputStyles}
            />
          </label>
          <label mix={fieldLabelStyles}>
            Username
            <input
              name="username"
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              mix={inputStyles}
            />
          </label>
          <label mix={fieldLabelStyles}>
            Email
            <input
              name="email"
              type="email"
              required
              autoComplete="email"
              mix={inputStyles}
            />
          </label>
          <label mix={fieldLabelStyles}>
            Password
            <input
              name="password"
              type="password"
              required
              autoComplete="new-password"
              mix={inputStyles}
            />
          </label>
          <button type="submit" mix={primaryButtonStyles}>
            Create account
          </button>
        </form>
        <div mix={footerRowStyles}>
          <a href="/login" mix={textLinkStyles}>
            Back to sign in
          </a>
        </div>
      </AuthDocument>
    );
  };
}

const cliMetaStyles = css({
  margin: "0 0 20px",
  color: "#59636c",
  fontSize: "14px",
  lineHeight: 1.55,
  "@media (prefers-color-scheme: dark)": {
    color: "#a4afb8",
  },
});

export function CliAuthorizePage(
  handle: Handle<{
    handle: string;
    did: string;
    port: number;
    state: string;
    csrfToken: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <AuthDocument title="Authorize CLI | auth">
        <h1 class="login-title" mix={titleStyles}>
          Authorize CLI
        </h1>
        <p mix={cliMetaStyles}>
          Sign in to the <code>harrhy</code> CLI on this device as{" "}
          <strong>{props.handle}</strong>?
        </p>
        <form method="post" action="/cli/login" mix={formStackStyles}>
          <input type="hidden" name="port" value={String(props.port)} />
          <input type="hidden" name="state" value={props.state} />
          <input type="hidden" name="csrf_token" value={props.csrfToken} />
          <button type="submit" mix={primaryButtonStyles}>
            Authorize CLI
          </button>
        </form>
      </AuthDocument>
    );
  };
}

export function OAuthAuthorizePage(
  handle: Handle<{
    handle: string;
    did: string;
    clientId: string;
    clientName: string;
    redirectUri: string;
    redirectHost: string;
    state: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string;
    resource: string;
    csrfToken: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <AuthDocument title={`Authorize ${props.clientName} | auth`}>
        <h1 class="login-title" mix={titleStyles}>
          Authorize {props.clientName}
        </h1>
        <p mix={cliMetaStyles}>
          Allow <strong>{props.clientName}</strong> (
          <code>{props.redirectHost}</code>) to access MCP tools as{" "}
          <strong>{props.handle}</strong>
          {props.resource ? (
            <>
              {" "}
              for <code>{props.resource}</code>
            </>
          ) : null}
          ?
        </p>
        <form method="post" action="/oauth/authorize" mix={formStackStyles}>
          <input type="hidden" name="response_type" value="code" />
          <input type="hidden" name="client_id" value={props.clientId} />
          <input type="hidden" name="redirect_uri" value={props.redirectUri} />
          <input type="hidden" name="state" value={props.state} />
          <input
            type="hidden"
            name="code_challenge"
            value={props.codeChallenge}
          />
          <input
            type="hidden"
            name="code_challenge_method"
            value={props.codeChallengeMethod}
          />
          <input type="hidden" name="scope" value={props.scope} />
          <input type="hidden" name="resource" value={props.resource} />
          <input type="hidden" name="csrf_token" value={props.csrfToken} />
          <button
            type="submit"
            name="decision"
            value="approve"
            mix={primaryButtonStyles}
          >
            Approve
          </button>
          <button
            type="submit"
            name="decision"
            value="deny"
            mix={secondaryButtonStyles}
          >
            Deny
          </button>
        </form>
      </AuthDocument>
    );
  };
}

export interface AuthServiceItem {
  name: string;
  description: string;
  href: string;
  badge?: string;
  emoji?: string;
  color?: string;
}

const serviceTileStyles = css({
  flexShrink: 0,
  width: "36px",
  height: "36px",
  borderRadius: "8px",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "18px",
  lineHeight: 1,
});

const accountHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  marginBottom: "6px",
});

const accountHandleStyles = css({
  fontSize: "22px",
  lineHeight: 1.2,
  letterSpacing: "-0.025em",
  fontWeight: 600,
  margin: 0,
  wordBreak: "break-word",
});

const accountSubtitleStyles = css({
  margin: "0 0 22px",
  color: "#59636c",
  fontSize: "13px",
  lineHeight: 1.5,
  "@media (prefers-color-scheme: dark)": {
    color: "#a4afb8",
  },
});

const accountBadgeStyles = css({
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  padding: "2px 8px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 600,
  letterSpacing: "0.02em",
  background: "#eef2f6",
  color: "#2c3640",
  border: "1px solid #d7dfe6",
  "@media (prefers-color-scheme: dark)": {
    background: "#262d33",
    color: "#d4dde6",
    borderColor: "#3b474f",
  },
});

const serviceListStyles = css({
  display: "grid",
  gap: "10px",
});

const serviceCardStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  padding: "13px 14px",
  borderRadius: "8px",
  border: "1px solid #dfe5ea",
  background: "#fafbfc",
  color: "inherit",
  textDecoration: "none",
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: "#8fa0ae",
    background: "#ffffff",
  },
  "&:focus-visible": {
    outline: "2px solid #3675be",
    outlineOffset: "2px",
  },
  "@media (prefers-color-scheme: dark)": {
    borderColor: "#343f47",
    background: "#22272b",
    "&:hover": {
      borderColor: "#657582",
      background: "#282e33",
    },
  },
});

const serviceInfoStyles = css({
  minWidth: 0,
  display: "grid",
  gap: "2px",
});

const serviceTitleRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "8px",
  flexWrap: "wrap",
});

const serviceNameStyles = css({
  fontWeight: 600,
  fontSize: "14px",
  lineHeight: 1.3,
});

const serviceDescStyles = css({
  fontSize: "12.5px",
  lineHeight: 1.4,
  color: "#59636c",
  "@media (prefers-color-scheme: dark)": {
    color: "#9aa6b0",
  },
});

const serviceArrowStyles = css({
  flexShrink: 0,
  color: "#7b8792",
  fontSize: "15px",
  "@media (prefers-color-scheme: dark)": {
    color: "#8a96a0",
  },
});

const accountFooterStyles = css({
  marginTop: "22px",
  paddingTop: "16px",
  borderTop: "1px solid #e6ebf0",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  "@media (prefers-color-scheme: dark)": {
    borderTopColor: "#333d45",
  },
});

export function AccountHomePage(
  handle: Handle<{
    handle: string;
    did: string;
    isOperator: boolean;
    services: readonly AuthServiceItem[];
    requestUrl?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <AuthDocument title="auth">
        {props.isOperator && props.requestUrl ? (
          <div style="margin-bottom:14px">
            <DomainSwitcher
              currentId="app:auth"
              requestUrl={props.requestUrl}
              enabled
              homeHref="/"
            />
          </div>
        ) : null}
        <div mix={accountHeaderStyles}>
          <h1 mix={accountHandleStyles}>@{props.handle}</h1>
          <div style="display:flex;align-items:center;gap:8px">
            {props.isOperator ? (
              <a
                href="/manage"
                mix={secondaryButtonStyles}
                style="text-decoration:none;font-size:12px;padding:5px 10px"
              >
                Manage accounts
              </a>
            ) : null}
            {props.isOperator && <span mix={accountBadgeStyles}>Operator</span>}
          </div>
        </div>
        <p mix={accountSubtitleStyles}>
          Signed in. Choose a workspace or service below.
        </p>
        {props.services.length > 0 ? (
          <div mix={serviceListStyles}>
            {props.services.map((svc) => (
              <a key={svc.href} href={svc.href} mix={serviceCardStyles}>
                <div style="display:flex;align-items:center;gap:12px;min-width:0">
                  {svc.emoji ? (
                    <span
                      aria-hidden="true"
                      mix={serviceTileStyles}
                      style={svc.color ? `background:${svc.color}` : undefined}
                    >
                      {svc.emoji}
                    </span>
                  ) : null}
                  <div mix={serviceInfoStyles}>
                    <div mix={serviceTitleRowStyles}>
                      <span mix={serviceNameStyles}>{svc.name}</span>
                      {svc.badge && (
                        <span mix={accountBadgeStyles}>{svc.badge}</span>
                      )}
                    </div>
                    <span mix={serviceDescStyles}>{svc.description}</span>
                  </div>
                </div>
                <span aria-hidden="true" mix={serviceArrowStyles}>
                  →
                </span>
              </a>
            ))}
          </div>
        ) : (
          <p mix={accountSubtitleStyles}>
            No workspace grants are linked to this account yet.
          </p>
        )}
        <div mix={accountFooterStyles}>
          <span mix={devLabelStyles}>harrhy.xyz auth</span>
          <form method="post" action="/logout">
            <button type="submit" mix={secondaryButtonStyles}>
              Sign out
            </button>
          </form>
        </div>
      </AuthDocument>
    );
  };
}

export function AuthManageAccountsPage(
  handle: Handle<{
    operatorHandle: string;
    localDomain: string;
    accounts: readonly PdsAdminAccountInfo[];
    csrfToken: string;
    requestUrl?: string;
    generatedLink?: {
      handle: string;
      url: string;
      createdNew?: boolean;
    } | null;
    error?: string | null;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <AuthDocument title="Manage accounts - auth" wide>
        {props.requestUrl ? (
          <div style="margin-bottom:14px">
            <DomainSwitcher
              currentId="app:auth"
              requestUrl={props.requestUrl}
              enabled
              homeHref="/"
            />
          </div>
        ) : null}

        <div mix={manageHeaderRowStyles}>
          <div>
            <h1 mix={accountHandleStyles}>Manage accounts</h1>
            <p mix={accountSubtitleStyles} style="margin:2px 0 0">
              {props.accounts.length} account
              {props.accounts.length === 1 ? "" : "s"} on {props.localDomain}
            </p>
          </div>
          <a href="/" mix={secondaryButtonStyles} style="text-decoration:none">
            ← Back to account
          </a>
        </div>

        {props.error ? <p mix={errorNoticeStyles}>{props.error}</p> : null}

        {props.generatedLink ? (
          <div mix={successBannerStyles}>
            <div style="font-weight:600">
              {props.generatedLink.createdNew
                ? `Created @${props.generatedLink.handle}. Send this one-time setup link:`
                : `One-time password reset link for @${props.generatedLink.handle}:`}
            </div>
            <input
              type="text"
              readOnly
              value={props.generatedLink.url}
              mix={inputStyles}
              style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px"
            />
            <div style="font-size:12px;opacity:0.85">
              Single-use link (expires in 7 days). Opening it lets them set a
              password and sign straight in.
            </div>
          </div>
        ) : null}

        <section
          mix={manageSectionStyles}
          style="margin-top:0;padding-top:0;border-top:none"
        >
          <h2 style="font-size:15px;font-weight:600;margin:0 0 10px">
            Provision account
          </h2>
          <form method="post" action="/manage/accounts">
            <input type="hidden" name="csrf_token" value={props.csrfToken} />
            <div mix={manageFormGridStyles}>
              <label mix={fieldLabelStyles}>
                <span>Handle</span>
                <input
                  type="text"
                  name="handle"
                  placeholder={`name or name.${props.localDomain}`}
                  required
                  mix={inputStyles}
                />
              </label>
              <label mix={fieldLabelStyles}>
                <span>Email</span>
                <input
                  type="email"
                  name="email"
                  placeholder="user@example.com"
                  required
                  mix={inputStyles}
                />
              </label>
              <button
                type="submit"
                mix={primaryButtonStyles}
                style="white-space:nowrap"
              >
                Create &amp; get setup link
              </button>
            </div>
          </form>
        </section>

        <section mix={manageSectionStyles}>
          <h2 style="font-size:15px;font-weight:600;margin:0">
            Accounts ({props.accounts.length})
          </h2>
          {props.accounts.length === 0 ? (
            <p mix={accountSubtitleStyles} style="margin-top:8px">
              No accounts found on PDS.
            </p>
          ) : (
            <div mix={manageTableWrapStyles}>
              <table mix={manageTableStyles}>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Email</th>
                    <th>Created</th>
                    <th style="text-align:right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {props.accounts.map((acc) => (
                    <tr key={acc.did}>
                      <td>
                        <div style="font-weight:600">@{acc.handle}</div>
                        <div style="font-size:11px;color:#6c7781;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">
                          {acc.did}
                        </div>
                      </td>
                      <td>{acc.email ?? "-"}</td>
                      <td>
                        {acc.indexedAt ? acc.indexedAt.slice(0, 10) : "-"}
                      </td>
                      <td style="text-align:right;white-space:nowrap">
                        <form
                          method="post"
                          action="/manage/accounts/reset-link"
                          style="display:inline"
                        >
                          <input
                            type="hidden"
                            name="csrf_token"
                            value={props.csrfToken}
                          />
                          <input type="hidden" name="did" value={acc.did} />
                          <input
                            type="hidden"
                            name="handle"
                            value={acc.handle}
                          />
                          <button
                            type="submit"
                            mix={secondaryButtonStyles}
                            style="font-size:12px;padding:6px 10px"
                          >
                            Reset password link
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </AuthDocument>
    );
  };
}

export function ResetPasswordPage(
  handle: Handle<{
    handle: string | null;
    token: string;
    error?: string | null;
    invalid?: boolean;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <AuthDocument title="Set password - auth">
        <h1 class="login-title" mix={titleStyles}>
          {props.invalid ? "link expired" : "set your password"}
        </h1>
        {props.invalid ? (
          <>
            <p mix={errorNoticeStyles}>
              This password setup link is invalid, expired, or has already been
              used. Ask your admin for a fresh link.
            </p>
            <p style="margin-top:16px">
              <a href="/login">Back to sign in</a>
            </p>
          </>
        ) : (
          <>
            <p mix={accountSubtitleStyles} style="margin-top:-12px">
              Finish setting up <strong>@{props.handle}</strong>.
            </p>
            {props.error ? <p mix={errorNoticeStyles}>{props.error}</p> : null}
            <form
              method="post"
              action={`/reset/${props.token}`}
              mix={formStackStyles}
            >
              <label mix={fieldLabelStyles}>
                <span>New password</span>
                <input
                  type="password"
                  name="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  mix={inputStyles}
                />
              </label>
              <label mix={fieldLabelStyles}>
                <span>Confirm password</span>
                <input
                  type="password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  mix={inputStyles}
                />
              </label>
              <button type="submit" mix={primaryButtonStyles}>
                Set password &amp; sign in
              </button>
            </form>
          </>
        )}
      </AuthDocument>
    );
  };
}
