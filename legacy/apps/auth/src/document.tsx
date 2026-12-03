import { space } from "@harrhy/ui/styles";
import {
  cleanTheme,
  extendTheme,
  themeRoot,
  themeStyles,
} from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle, type RemixNode } from "remix/component";
import { createUiTheme, uiControlStyles } from "@harrhy/ui";
import { dailyArtwork } from "./appearance.mjs";
import { sharedPageStyles } from "./shared-page-styles.ts";
import { managementStyles } from "./management-styles.ts";
import { responsiveStyles } from "./responsive-styles.ts";

const authTheme = extendTheme(cleanTheme, {
  font: {
    ui: "Inter, Arial, sans-serif",
  },
  canvas: "#f6f7f8",
  surface: "#ffffff",
  ink: "#1b2025",
  muted: "#59636c",
  border: "#e2e5e7",
  control: {
    border: "#a9b2b9",
    radius: "6px",
  },
  hoverSurface: "#edf0f2",
  accent: "#20282f",
  onAccent: "#ffffff",
  focus: "#3675be",
  textSize: "14px",
  lineHeight: "1.65",
});

const authThemeStyles = themeStyles(authTheme);

const documentBaseStyles = css({
  fontSynthesis: "none",
  "--surface": "#fff",
  "--line": "#e2e5e7",
  "--muted": "#59636c",
  "--ink": "#1b2025",
  "--control": "#a9b2b9",
  "--blue": "#245b9e",
  "& *": { boxSizing: "border-box" },
  "& body": {
    margin: 0,
    minHeight: "100dvh",
    fontSize: "14px",
    lineHeight: 1.65,
  },
  "& :where(a, button, input, select, textarea, summary):focus-visible": {
    outline: "3px solid #3675be",
    outlineOffset: "4px",
  },
  "& ::selection": {
    background: "#cbdcf0",
    color: "#15273a",
  },
  "@media (prefers-color-scheme: dark)": {
    backgroundColor: "#141617",
    color: "#e7ebee",
    colorScheme: "dark",
    "--surface": "#1c1f21",
    "--line": "#343a3f",
    "--muted": "#a4afb8",
    "--ink": "#e7ebee",
    "--control": "#65717b",
    "--blue": "#91b9e5",
  },
  "@media (prefers-reduced-motion: reduce)": {
    "& *": { scrollBehavior: "auto !important" },
  },
});

const theme = createUiTheme({
  ink: "#1b2025",
  line: "#a9b2b9",
  controlSurface: "#ffffff",
  controlHover: "#edf0f2",
  muted: "#59636c",
  focus: "#3675be",
  actionSurface: "#20282f",
  actionHover: "#36424b",
  actionInk: "#ffffff",
  controlRadius: "6px",
});

const fullWidthAction = css({
  "& .form-stack > button": {
    width: "100%",
    "min-height": "44px",
  },
});

const layoutStyles = css({
  "& .primary": {
    background: "#20282f",
    color: "#fff",
    borderColor: "#20282f",
  },
  "& .primary:hover": {
    background: "#36424b",
    color: "#fff",
    borderColor: "#36424b",
  },
  "& input, & textarea, & select": {
    font: "inherit",
    width: "100%",
    border: "1px solid var(--control)",
    borderRadius: "6px",
    background: "var(--surface)",
    color: "var(--ink)",
    padding: `${space(1.25)} ${space(1.5)}`,
    minHeight: "44px",
    caretColor: "var(--blue)",
    lineHeight: 1.5,
  },
  "& textarea": { resize: "vertical", minHeight: "80px" },
  "& input::placeholder, & textarea::placeholder": {
    color: "#66727c",
    opacity: 1,
  },
  "& input[type='checkbox']": {
    width: "18px",
    minHeight: "18px",
    height: "18px",
    accentColor: "#303c46",
  },
  "& label": { display: "grid", gap: space(0.875), fontWeight: 500 },
  "& fieldset": { border: 0, padding: 0, margin: 0 },
  "& legend": { fontWeight: 600, marginBottom: space(1.5) },
  "& h1": {
    fontSize: "28px",
    lineHeight: 1.2,
    letterSpacing: "-0.03em",
    fontWeight: 600,
    margin: `0 0 ${space(1.5)}`,
  },
  "& h2": {
    fontSize: "17px",
    lineHeight: 1.4,
    fontWeight: 600,
    margin: `0 0 ${space(1.625)}`,
  },
  "& h3": { fontSize: "15px", margin: `0 0 ${space(1.5)}` },
  "& p": { margin: `0 0 ${space(2)}`, maxWidth: "76ch" },
  "& strong": { fontWeight: 600 },
  "& code": {
    fontFamily: "ui-monospace, monospace",
    fontSize: "12px",
    overflowWrap: "anywhere",
  },
  "& a": { color: "var(--blue)", textUnderlineOffset: "4px" },
  "& button": { cursor: "pointer" },
  "& button:disabled": { cursor: "not-allowed", opacity: 0.5 },
  "& button, & .button": {
    display: "inline-flex",
    minHeight: "42px",
    alignItems: "center",
    justifyContent: "center",
    gap: space(1),
    padding: `${space(1)} ${space(1.875)}`,
    border: "1px solid #b9c1c6",
    borderRadius: "6px",
    background: "var(--surface)",
    color: "var(--ink)",
    font: "inherit",
    fontWeight: 500,
    textDecoration: "none",
    whiteSpace: "nowrap",
    lineHeight: 1.4,
  },
  "& button:hover, & .button:hover": {
    background: "#edf0f2",
    borderColor: "#919da6",
  },
  "& button:active, & .button:active": { background: "#e2e7eb" },
  "& .brand": {
    fontSize: "29px",
    fontWeight: 700,
    letterSpacing: "-0.035em",
    color: "#202a32",
    textDecoration: "none",
    lineHeight: 1,
  },
  "& .brand-dot": { color: "#547b9a" },
  "& .desktop-nav": {
    display: "flex",
    alignItems: "center",
    gap: space(0.375),
  },
  "& .desktop-nav > a, & .nav-button": {
    border: 0,
    background: "transparent",
    color: "#4a555f",
    padding: `${space(1.125)} ${space(1.5)}`,
    textDecoration: "none",
    borderRadius: "5px",
    minHeight: "44px",
    display: "flex",
    alignItems: "center",
  },
  "& .desktop-nav > a:hover, & .nav-button:hover, & .desktop-nav > a[aria-current='page']":
    {
      background: "#e7eaed",
      color: "#1d2932",
    },
  "& .desktop-nav > a[aria-current='page']": { fontWeight: 600 },
  "& .mobile-nav": { display: "none" },
  "&.authentication": { overflowX: "hidden" },
  "&.authentication:has(.login-title)": {
    display: "grid",
    minHeight: "100svh",
    placeItems: "center",
    padding: `${space(4)} 0`,
  },
  "& .auth-page": {
    position: "relative",
    zIndex: 1,
    maxWidth: "420px",
    margin: "clamp(24px, 8vh, 90px) auto 50px",
    padding: space(4),
    background: "rgba(255, 255, 255, 0.97)",
    border: "1px solid #e3e8eb",
    borderRadius: "12px",
  },
  "& .auth-page h1": { fontSize: "29px", marginBottom: space(1.125) },
  "& .auth-page:has(.login-title)": {
    width: "calc(100% - 40px)",
    margin: "0 auto",
  },
  "& .auth-page .login-title": { marginBottom: space(3) },
  "& .auth-page .form-stack > button": {
    width: "100%",
    marginTop: space(0.5),
  },
  "& .auth-page .text-link": { fontSize: "13px" },
  "& .auth-art": {
    position: "fixed",
    inset: 0,
    width: "100%",
    height: "100%",
    opacity: 0.55,
    pointerEvents: "none",
    "--doodle-ink": "#c7d5df",
    "--doodle-fill": "#dce7ee",
    "--doodle-wash": "#eef3f6",
  },
  "& .artwork-layer": { position: "fixed", inset: 0, pointerEvents: "none" },
  "& .desktop-nav > form": {
    margin: `0 0 0 ${space(1.5)}`,
    paddingLeft: space(1.5),
    borderLeft: "1px solid var(--line)",
  },
  "& .site-header": {
    position: "relative",
    zIndex: 2,
    margin: "auto",
    minHeight: "78px",
    maxWidth: "1184px",
    width: "100%",
    padding: `0 ${space(3.5)}`,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space(3.5),
    borderBottom: "1px solid var(--line)",
  },
  "& .workspace": {
    maxWidth: "1184px",
    padding: `0 ${space(3.5)}`,
    margin: `${space(5.5)} auto ${space(10)}`,
  },
  "& .page-heading": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: space(2.75),
    marginBottom: space(3.75),
  },
  "& .page-heading > div > p": { marginBottom: 0, maxWidth: "68ch" },
  "& .section": { marginTop: space(6) },
  "& .detail-section": {
    margin: `${space(4)} 0`,
    padding: `${space(3.25)} 0 0`,
    borderTop: "1px solid var(--line)",
  },
  "& .detail-section > p": { maxWidth: "75ch" },
  "& .section-heading": {
    display: "flex",
    justifyContent: "space-between",
    gap: space(2.25),
    alignItems: "center",
    marginBottom: space(2),
  },
  "& .form-stack": { display: "grid", gap: space(2.25), maxWidth: "600px" },
  "& .form-stack > button": { justifySelf: "start" },
  "& .form-stack + .form-stack": { marginTop: space(3.125) },
});

export type DocumentProps = {
  title: string;
  children: RemixNode;
  user?: unknown;
  admin?: boolean;
  csrf?: string;
  error?: string;
  narrow?: boolean;
  active?: string;
  preview?: { base: string; name: string; exit: string };
};

function Navigation(handle: Handle<DocumentProps>) {
  return () => {
    const { user, admin, csrf, active, preview } = handle.props;
    const base = preview?.base || "";
    const link = (path: string, label: string, key?: string) => (
      <a href={path} aria-current={active === key ? "page" : undefined}>
        {label}
      </a>
    );
    if (preview)
      return (
        <>
          {link(base, "Your apps", "apps")}
          {link(base + "/account", "Account", "account")}
        </>
      );
    if (!user)
      return handle.props.title === "auth" ? null : link("/login", "Sign in");
    return (
      <>
        {link("/", "Your apps", "apps")}
        {link("/account", "Account", "account")}
        {admin ? (
          <>
            {link("/manage/people", "People", "people")}
            {link("/manage/groups", "Groups", "groups")}
            {link("/manage/services", "Services", "services")}
            {link("/manage/activity", "Activity", "activity")}
          </>
        ) : null}
        <form method="post" action="/logout">
          <input type="hidden" name="csrf" value={csrf || ""} />
          <button class="nav-button">Sign out</button>
        </form>
      </>
    );
  };
}

export function Document(handle: Handle<DocumentProps>) {
  return () => {
    const { title, user, narrow, preview, error, children } = handle.props;
    const login = title === "auth" && !user;
    const showNavigation = !login;
    return (
      <html lang="en" mix={[authThemeStyles, themeRoot, documentBaseStyles]}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <meta name="theme-color" content="#f6f7f8" />
          <title>
            {title}
            {title === "auth" ? "" : " · auth"}
          </title>
          <link
            rel="preload"
            href="/fonts/InterVariable.woff2"
            as="font"
            type="font/woff2"
            crossOrigin="anonymous"
          />
          <link rel="stylesheet" href="/fonts.css" />
          {login ? (
            <script type="module" src="/assets/doodle-motion.mjs" />
          ) : null}
        </head>
        <body
          class={narrow ? "authentication" : ""}
          mix={[
            theme,
            uiControlStyles,
            layoutStyles,
            sharedPageStyles,
            managementStyles,
            responsiveStyles,
            login ? fullWidthAction : null,
          ]}
        >
          <a class="skip-link" href="#main">
            Skip to content
          </a>
          {narrow ? (
            <div class="artwork-layer" innerHTML={unsafeHTML(dailyArtwork())} />
          ) : null}
          {preview ? (
            <aside class="preview-banner">
              <strong>Viewing {preview.name}</strong>
              <span>Temporary Auth preview · Read only</span>
              <a href={preview.exit}>Exit preview</a>
            </aside>
          ) : null}
          {showNavigation ? (
            <header class="site-header">
              <a class="brand" href={preview?.base || "/"} aria-label="auth">
                auth
                <span class="brand-dot" aria-hidden="true">
                  .
                </span>
              </a>
              <nav class="desktop-nav" aria-label="Main">
                <Navigation {...handle.props} />
              </nav>
              <details class="mobile-nav">
                <summary>Menu</summary>
                <nav aria-label="Mobile">
                  <Navigation {...handle.props} />
                </nav>
              </details>
            </header>
          ) : null}
          <main id="main" class={narrow ? "auth-page" : "workspace"}>
            {error ? (
              <p role="alert" class="error">
                {error}
              </p>
            ) : null}
            {children}
          </main>
        </body>
      </html>
    );
  };
}
