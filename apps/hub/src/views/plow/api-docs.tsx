import { CodeBlock, type CodeToken } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle } from "remix/component";
import {
  type ApiEndpoint,
  PLOW_API_ERRORS,
  PLOW_API_GROUPS,
  PLOW_API_NOTICE,
  publicApiPath,
  requestSnippets,
  SNIPPET_LANGUAGES,
} from "../../plow/api-docs.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { PlowShell, SITE_TITLE, SOURCE_URL } from "./shell.tsx";

const highlighted = new Map<string, readonly CodeToken[]>();
/** Highlighting is pure and the docs are static, so each snippet is done once. */
function tokensFor(source: string, language: string): readonly CodeToken[] {
  const key = `${language}\u0000${source}`;
  let cached = highlighted.get(key);
  if (!cached) {
    cached = highlightCode(source, { language });
    highlighted.set(key, cached);
  }
  return cached;
}

const docsRootStyles = css({
  minHeight: "100dvh",
  background: tokens.surface,
  color: tokens.ink,
  fontSize: "0.9375rem",
  lineHeight: 1.6,
  "& a": { color: tokens.accent },
  "& code": { fontFamily: tokens.font.mono, fontSize: "0.875em" },
  // One language picker drives every example on the page (no JS needed).
  ...Object.fromEntries(
    SNIPPET_LANGUAGES.map((l) => [
      `&:has(#lang-${l.id}:checked) [data-lang]:not([data-lang='${l.id}'])`,
      { display: "none" },
    ]),
  ),
});

const docsTopStyles = css({
  position: "sticky",
  top: 0,
  zIndex: 5,
  display: "flex",
  alignItems: "center",
  gap: space(2),
  height: "3.25rem",
  padding: `0 ${space(2)}`,
  background: tokens.surface,
  borderBottom: `1px solid ${tokens.border}`,
  "& strong": { fontSize: "0.9375rem", whiteSpace: "nowrap" },
  "& [data-spacer]": { flex: 1 },
  "& > a": { fontSize: "0.875rem" },
  "@media (max-width: 720px)": {
    gap: space(1),
    padding: `0 ${space(1.5)}`,
    "& [data-base]": { display: "none" },
  },
});

const langPickerStyles = css({
  display: "flex",
  border: `1px solid ${tokens.control.border}`,
  "& input": { position: "absolute", opacity: 0, pointerEvents: "none" },
  "& label": {
    padding: `${space(0.375)} ${space(1)}`,
    fontSize: "0.8125rem",
    color: tokens.muted,
    cursor: "pointer",
  },
  "& input:checked + label": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
  "& input:focus-visible + label": {
    outline: `2px solid ${tokens.focus}`,
    outlineOffset: "-2px",
  },
});

const docsLayoutStyles = css({
  display: "grid",
  gridTemplateColumns: "15rem minmax(0, 1fr)",
  "@media (max-width: 960px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const docsNavStyles = css({
  position: "sticky",
  top: "3.25rem",
  alignSelf: "start",
  maxHeight: "calc(100dvh - 3.25rem)",
  overflowY: "auto",
  padding: `${space(2)} ${space(1.5)}`,
  borderRight: `1px solid ${tokens.border}`,
  fontSize: "0.875rem",
  "& p": {
    margin: `${space(1.5)} 0 ${space(0.5)}`,
    fontSize: "0.6875rem",
    fontWeight: 600,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: tokens.muted,
  },
  "& p:first-child": { marginTop: 0 },
  "& ul": { listStyle: "none", margin: 0, padding: 0 },
  "& a": {
    display: "flex",
    alignItems: "center",
    gap: space(0.75),
    padding: `${space(0.25)} 0`,
    color: tokens.ink,
    textDecoration: "none",
  },
  "& a:hover": { color: tokens.accent },
  "@media (max-width: 960px)": { display: "none" },
});

const navGroupStyles = css({
  marginTop: space(1),
  "&:first-of-type": { marginTop: space(1.5) },
  "& > summary": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space(0.75),
    padding: `${space(0.375)} 0`,
    fontSize: "0.75rem",
    fontWeight: 600,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: tokens.muted,
    cursor: "pointer",
    listStyle: "none",
    userSelect: "none",
  },
  "& > summary::-webkit-details-marker": { display: "none" },
  "& > summary:hover": { color: tokens.ink },
  "& > summary [data-count]": {
    fontFamily: tokens.font.mono,
    fontSize: "0.6875rem",
    fontWeight: 500,
    color: tokens.muted,
  },
  "&[open] > summary": { color: tokens.ink },
  "& > ul": {
    paddingLeft: space(0.5),
    paddingBottom: space(0.5),
  },
});

const domainDetailsStyles = css({
  borderBottom: `1px solid ${tokens.border}`,
  "& > summary": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space(1.5),
    padding: `${space(1.75)} ${space(3)}`,
    cursor: "pointer",
    listStyle: "none",
    userSelect: "none",
    background: tokens.surface,
    "@media (max-width: 720px)": {
      padding: `${space(1.5)} ${space(1.5)}`,
    },
  },
  "& > summary::-webkit-details-marker": { display: "none" },
  "& > summary:hover": { background: "#f8fafc" },
  "&[open] > summary": {
    borderBottom: `1px solid ${tokens.border}`,
    background: "#f8fafc",
  },
  "& > div > section": {
    padding: space(3),
    borderBottom: `1px solid ${tokens.border}`,
    scrollMarginTop: "3.25rem",
    "@media (max-width: 720px)": {
      padding: `${space(2)} ${space(1.5)}`,
    },
  },
  "& > div > section:last-child": {
    borderBottom: "none",
  },
});

const domainTitleWrapStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  flexWrap: "wrap",
  minWidth: 0,
  "& [data-chevron]": {
    display: "inline-block",
    fontSize: "0.75rem",
    color: tokens.muted,
    transition: "transform 120ms ease",
  },
  "details[open] > summary & [data-chevron]": {
    transform: "rotate(90deg)",
  },
  "& strong": {
    fontSize: "1.0625rem",
    fontWeight: 600,
    color: tokens.ink,
  },
  "& code": {
    fontSize: "0.75rem",
    color: tokens.muted,
    background: "#f1f5f9",
    padding: `0.1rem ${space(0.5)}`,
  },
  "& [data-count]": {
    fontSize: "0.8125rem",
    color: tokens.muted,
  },
});

const notifyTriggerStyles = css({
  flex: "0 0 auto",
  fontFamily: tokens.font.ui,
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: `${space(0.375)} ${space(0.875)}`,
  background: tokens.surface,
  color: tokens.ink,
  border: `1px solid ${tokens.control.border}`,
  cursor: "pointer",
  "&:hover": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    borderColor: tokens.selectedSurface,
  },
});

const notifyDialogStyles = css({
  width: "min(26rem, calc(100vw - 2rem))",
  padding: space(2.5),
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  boxShadow: "0 20px 50px rgba(0, 0, 0, 0.18)",
  "&::backdrop": {
    background: "rgba(15, 23, 42, 0.45)",
  },
  "& h2": {
    margin: `0 0 ${space(0.75)}`,
    fontSize: "1.125rem",
  },
  "& p": {
    margin: `0 0 ${space(1.5)}`,
    fontSize: "0.875rem",
    color: tokens.muted,
    lineHeight: 1.5,
  },
  "& label": {
    display: "block",
    fontSize: "0.8125rem",
    fontWeight: 600,
    marginBottom: space(1.25),
  },
  "& input": {
    display: "block",
    width: "100%",
    boxSizing: "border-box",
    marginTop: space(0.375),
    padding: `${space(0.5)} ${space(0.75)}`,
    fontFamily: tokens.font.ui,
    fontSize: "0.875rem",
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.control.border}`,
  },
  "& [data-actions]": {
    display: "flex",
    justifyContent: "flex-end",
    gap: space(1),
    marginTop: space(1.5),
  },
  "& button": {
    fontFamily: tokens.font.ui,
    fontSize: "0.8125rem",
    fontWeight: 500,
    padding: `${space(0.5)} ${space(1.25)}`,
    border: `1px solid ${tokens.control.border}`,
    background: tokens.surface,
    color: tokens.ink,
    cursor: "pointer",
  },
  "& button[type='submit']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    borderColor: tokens.selectedSurface,
  },
  "& [data-status]": {
    marginTop: space(1),
    fontSize: "0.8125rem",
    minHeight: "1.25rem",
  },
});

const API_DOCS_CLIENT_JS = `(() => {
  const openForHash = (hash) => {
    if (!hash || hash.length < 2) return;
    const target = document.getElementById(hash.slice(1));
    if (!target) return;
    const details = target.closest('details[data-domain-section]');
    if (details) details.open = true;
  };
  openForHash(location.hash);
  window.addEventListener('hashchange', () => openForHash(location.hash));
  document.addEventListener('click', (ev) => {
    const link = ev.target instanceof Element ? ev.target.closest('a[href^="#"]') : null;
    if (link) openForHash(link.getAttribute('href'));
    const btn = ev.target instanceof Element ? ev.target.closest('button[data-notify-domain]') : null;
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    const dlg = document.getElementById('api-notify-dialog');
    if (!(dlg instanceof HTMLDialogElement)) return;
    const domain = btn.getAttribute('data-notify-domain') || '';
    const title = btn.getAttribute('data-notify-title') || domain;
    const domainInput = dlg.querySelector('input[name="domain"]');
    const heading = dlg.querySelector('[data-dialog-title]');
    const status = dlg.querySelector('[data-status]');
    if (domainInput instanceof HTMLInputElement) domainInput.value = domain;
    if (heading) heading.textContent = 'Using the ' + title + ' API?';
    if (status) status.textContent = '';
    dlg.showModal();
  });
  const dlg = document.getElementById('api-notify-dialog');
  if (dlg instanceof HTMLDialogElement) {
    const cancel = dlg.querySelector('[data-cancel]');
    if (cancel) cancel.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (ev) => {
      if (ev.target === dlg) dlg.close();
    });
    const form = dlg.querySelector('form');
    if (form instanceof HTMLFormElement) {
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const status = dlg.querySelector('[data-status]');
        const submit = form.querySelector('button[type="submit"]');
        if (submit instanceof HTMLButtonElement) submit.disabled = true;
        if (status) status.textContent = 'Sending…';
        try {
          const data = Object.fromEntries(new FormData(form).entries());
          const res = await fetch('/notify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (status) status.textContent = body.error || 'Could not save subscription.';
          } else if (body.status === 'confirmed') {
            if (status) status.textContent = "You're already on this API's update list.";
          } else {
            if (status) status.textContent = 'Check your email to confirm.';
            form.reset();
          }
        } catch {
          if (status) status.textContent = 'Network error — try again.';
        } finally {
          if (submit instanceof HTMLButtonElement) submit.disabled = false;
        }
      });
    }
  }
})();`;

const docsMainStyles = css({
  minWidth: 0,
  "& > section": {
    padding: space(3),
    borderBottom: `1px solid ${tokens.border}`,
    scrollMarginTop: "3.25rem",
  },
  "& h1": { margin: `0 0 ${space(1)}`, fontSize: "1.75rem", lineHeight: 1.2 },
  "& h2": { margin: `0 0 ${space(1)}`, fontSize: "1.25rem" },
  "& h3": {
    margin: `${space(2)} 0 ${space(0.75)}`,
    fontSize: "0.75rem",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: tokens.muted,
  },
  "& p": { margin: `0 0 ${space(1)}`, maxWidth: "42rem" },
  "& pre": { background: "#f6f8fa", maxHeight: "24rem" },
  "& figure + figure, & [data-lang] + figure, & figure + [data-lang]": {
    marginTop: space(1.5),
  },
  "@media (max-width: 720px)": {
    "& > section": { padding: `${space(2)} ${space(1.5)}` },
  },
});

/** Description on the left, request and response on the right, like most API references. */
const endpointGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: space(3),
  alignItems: "start",
  "@media (max-width: 1200px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const endpointLineStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  flexWrap: "wrap",
  margin: `0 0 ${space(1.5)}`,
  padding: `${space(0.75)} ${space(1)}`,
  background: "#f6f8fa",
  border: `1px solid ${tokens.border}`,
  "& code": { fontSize: "0.875rem" },
});

const methodStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.6875rem",
  fontWeight: 700,
  letterSpacing: "0.04em",
  minWidth: "2.5rem",
  textAlign: "center",
  padding: `${space(0.125)} ${space(0.5)}`,
  color: "#ffffff",
  background: "#1d4ed8",
  "&[data-method='POST']": { background: "#15803d" },
  "&[data-method='WS']": { background: "#7c3aed" },
});

const paramTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.875rem",
  "& th": {
    textAlign: "left",
    fontWeight: 600,
    color: tokens.muted,
    fontSize: "0.75rem",
    padding: `${space(0.5)} ${space(1)} ${space(0.5)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& td": {
    verticalAlign: "top",
    padding: `${space(0.75)} ${space(1)} ${space(0.75)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& td:first-child": { whiteSpace: "nowrap" },
  "& td:first-child code": { fontWeight: 600 },
  "& [data-type]": {
    color: tokens.muted,
    fontFamily: tokens.font.mono,
    fontSize: "0.8125rem",
  },
  "& [data-required]": {
    color: "#b91c1c",
    fontSize: "0.75rem",
    marginLeft: space(0.5),
  },
});

const noteStyles = css({
  margin: `${space(1.5)} 0 0`,
  padding: `${space(1)} ${space(1.25)}`,
  borderLeft: "3px solid #d4a514",
  background: "#fef9e7",
  fontSize: "0.875rem",
  maxWidth: "42rem",
});

const gapAboveStyles = css({ marginTop: "1rem" });

/** A CodeBlock highlighted as `highlight` (an @harrhy/ui/highlight language). */
function HighlightedCode(
  handle: Handle<{
    label: string;
    language: string;
    source: string;
    highlight: string;
  }>,
) {
  return () => {
    const p = handle.props;
    return (
      <CodeBlock
        label={p.label}
        language={p.language}
        source={p.source}
        tokens={tokensFor(p.source, p.highlight)}
      />
    );
  };
}

function Method(handle: Handle<{ method: string }>) {
  return () => (
    <span mix={[methodStyles]} data-method={handle.props.method}>
      {handle.props.method}
    </span>
  );
}

function EndpointSection(
  handle: Handle<{
    endpoint: ApiEndpoint;
    origin: string;
    stripApiPrefix?: boolean;
  }>,
) {
  return () => {
    const e = handle.props.endpoint;
    const displayPath = publicApiPath(e.path, handle.props.stripApiPrefix);
    const snippets = requestSnippets(e, handle.props.origin, {
      stripApiPrefix: handle.props.stripApiPrefix,
    });
    const response =
      e.response === undefined ? null : JSON.stringify(e.response, null, 2);
    return (
      <section id={e.id} aria-labelledby={`${e.id}-title`}>
        <div mix={[endpointGridStyles]}>
          <div>
            <h2 id={`${e.id}-title`}>{e.title}</h2>
            <div mix={[endpointLineStyles]}>
              <Method method={e.method} />
              <code>{displayPath}</code>
            </div>
            <p>{e.summary}</p>
            {e.params?.length ? (
              <>
                <h3>Parameters</h3>
                <table mix={[paramTableStyles]}>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {e.params.map((p) => (
                      <tr>
                        <td>
                          <code>{p.name}</code>
                          {p.required ? (
                            <span data-required>required</span>
                          ) : null}
                          <div data-type>{p.type}</div>
                        </td>
                        <td>{p.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}
            <h3>Returns</h3>
            <p>{e.returns}</p>
          </div>
          <div>
            {snippets
              ? SNIPPET_LANGUAGES.map((l) => (
                  <div data-lang={l.id}>
                    <HighlightedCode
                      label="Request"
                      language={l.label}
                      source={snippets[l.id]}
                      highlight={l.highlight}
                    />
                  </div>
                ))
              : null}
            {response ? (
              <HighlightedCode
                label="Response"
                language={e.method === "POST" ? "200 · event data" : "200"}
                source={response}
                highlight="json"
              />
            ) : null}
          </div>
        </div>
      </section>
    );
  };
}

export function PlowApiPage(
  handle: Handle<{
    origin: string;
    mode?: "api" | "plow";
    plowOrigin?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    const isApiHost = props.mode === "api";
    const siteTitle = isApiHost ? "Harrhy API" : `${SITE_TITLE} API`;
    const pageTitle = isApiHost
      ? "Harrhy API · Newfoundland & Labrador Civic Data"
      : `API reference · ${SITE_TITLE}`;
    const mapHref = isApiHost
      ? (props.plowOrigin ?? "https://plow.harrhy.xyz/")
      : plowRoutes.home.href();
    const mcpConfig = JSON.stringify(
      {
        mcpServers: {
          [isApiHost ? "harrhy-api" : "where-the-plow"]: {
            url: new URL(plowRoutes.mcp.href(), props.origin).href,
          },
        },
      },
      null,
      2,
    );
    const errorSample = JSON.stringify(
      { error: "hours must be between 1 and 168" },
      null,
      2,
    );
    return (
      <PlowShell title={pageTitle}>
        <div mix={[docsRootStyles]}>
          <header mix={[docsTopStyles]}>
            <strong>{siteTitle}</strong>
            <code data-base>{props.origin}</code>
            <span data-spacer />
            <div
              mix={[langPickerStyles]}
              role="radiogroup"
              aria-label="Example language"
            >
              {SNIPPET_LANGUAGES.map((l, i) => (
                <>
                  <input
                    type="radio"
                    name="lang"
                    id={`lang-${l.id}`}
                    value={l.id}
                    checked={i === 0}
                  />
                  <label for={`lang-${l.id}`}>{l.label}</label>
                </>
              ))}
            </div>
            <a href={mapHref}>{isApiHost ? "Where the Plow" : "Map"}</a>
          </header>

          <div mix={[docsLayoutStyles]}>
            <nav mix={[docsNavStyles]} aria-label="API reference">
              <p>Overview</p>
              <ul>
                <li>
                  <a href="#introduction">Introduction</a>
                </li>
                <li>
                  <a href="#errors">Errors</a>
                </li>
              </ul>
              {PLOW_API_GROUPS.map((g) => (
                <details mix={[navGroupStyles]} open={!isApiHost}>
                  <summary>
                    <span>{g.title}</span>
                    <span data-count>{g.endpoints.length}</span>
                  </summary>
                  <ul>
                    {g.endpoints.map((e) => (
                      <li>
                        <a href={`#${e.id}`}>
                          <Method method={e.method} />
                          {e.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </nav>

            <main mix={[docsMainStyles]}>
              <section id="introduction">
                <div mix={[endpointGridStyles]}>
                  <div>
                    <h1>{isApiHost ? "Harrhy API" : "API reference"}</h1>
                    <p>
                      {isApiHost
                        ? "Public Newfoundland & Labrador civic data for scripts, backends, and CLIs: snowplows, highway and NTV cameras, winter road conditions, ECCC weather, Newfoundland Power outages, Metrobus transit, school closures, and ferries. Responses are JSON or GeoJSON over HTTPS with no API key."
                        : "Live and historical positions of snowplows and other winter maintenance vehicles across Newfoundland, plus highway cameras, roads, weather, power outages, transit, closures, and ferries. Responses are JSON or GeoJSON over HTTPS."}
                    </p>
                    {isApiHost ? (
                      <p>
                        <strong>Custom User-Agent required.</strong> Every
                        request to a data endpoint must send a descriptive{" "}
                        <code>User-Agent</code> header identifying your script
                        or app (e.g. <code>my-app/1.0 (you@example.com)</code>).
                        Missing, default browser, and generic HTTP client
                        User-Agents return <code>403</code>.
                      </p>
                    ) : null}
                    <p>
                      Times are epoch milliseconds and coordinates are
                      [longitude, latitude]. Responses are cached at the edge;
                      please cache on your side too and poll no faster than
                      every few seconds.
                    </p>
                    <p mix={[noteStyles]} role="note">
                      <strong>No API contract.</strong> {PLOW_API_NOTICE}
                    </p>
                    <p mix={[gapAboveStyles]}>
                      Also: <a href={plowRoutes.llmsTxt.href()}>llms.txt</a> ·{" "}
                      <a href={SOURCE_URL}>Source</a>
                    </p>
                  </div>
                  <div>
                    <CodeBlock
                      label="Base URL"
                      source={props.origin}
                      tokens={[{ text: props.origin }]}
                    />
                    {isApiHost ? (
                      <CodeBlock
                        label="Required header"
                        source="User-Agent: my-app/1.0 (you@example.com)"
                        tokens={[
                          { text: "User-Agent: my-app/1.0 (you@example.com)" },
                        ]}
                      />
                    ) : null}
                    <HighlightedCode
                      label="MCP client config"
                      language="JSON"
                      source={mcpConfig}
                      highlight="json"
                    />
                  </div>
                </div>
              </section>

              <section id="errors">
                <div mix={[endpointGridStyles]}>
                  <div>
                    <h2>Errors</h2>
                    <p>
                      Failures use ordinary HTTP status codes with a JSON body
                      holding a readable message.
                    </p>
                    <table mix={[paramTableStyles]}>
                      <thead>
                        <tr>
                          <th scope="col">Status</th>
                          <th scope="col">Meaning</th>
                        </tr>
                      </thead>
                      <tbody>
                        {PLOW_API_ERRORS.map((err) => (
                          <tr>
                            <td>
                              <code>{String(err.status)}</code>
                            </td>
                            <td>{err.meaning}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <HighlightedCode
                      label="Error"
                      language="400"
                      source={errorSample}
                      highlight="json"
                    />
                  </div>
                </div>
              </section>

              {PLOW_API_GROUPS.map((g) => (
                <details
                  id={`domain-${g.id}`}
                  data-domain-section={g.id}
                  mix={[domainDetailsStyles]}
                  open={!isApiHost}
                >
                  <summary>
                    <span mix={[domainTitleWrapStyles]}>
                      <span data-chevron aria-hidden="true">
                        ▸
                      </span>
                      <strong>{g.title}</strong>
                      <code>{g.id === "mcp" ? "/mcp" : `/${g.id}`}</code>
                      <span data-count>
                        {g.endpoints.length}{" "}
                        {g.endpoints.length === 1 ? "endpoint" : "endpoints"}
                      </span>
                    </span>
                    {isApiHost ? (
                      <button
                        type="button"
                        mix={[notifyTriggerStyles]}
                        data-notify-domain={g.id}
                        data-notify-title={g.title}
                      >
                        Using this?
                      </button>
                    ) : null}
                  </summary>
                  <div>
                    {g.endpoints.map((e) => (
                      <EndpointSection
                        endpoint={e}
                        origin={props.origin}
                        stripApiPrefix={isApiHost}
                      />
                    ))}
                  </div>
                </details>
              ))}
            </main>
          </div>
          {isApiHost ? (
            <>
              <dialog id="api-notify-dialog" mix={[notifyDialogStyles]}>
                <h2 data-dialog-title>Using this API?</h2>
                <p>
                  Leave your email and I'll send a heads-up if these endpoints
                  change or break. Separate list per API domain; double opt-in
                  and easy unsubscribe.
                </p>
                <form method="post" action={`${props.origin}/notify`}>
                  <input type="hidden" name="domain" value="" />
                  <label>
                    Email
                    <input
                      type="email"
                      name="email"
                      required
                      placeholder="you@example.com"
                      autocomplete="email"
                    />
                  </label>
                  <label>
                    What are you building? (optional)
                    <input
                      type="text"
                      name="project"
                      maxLength={200}
                      placeholder="e.g. Discord bot, transit display, script"
                    />
                  </label>
                  <div data-status role="status" aria-live="polite" />
                  <div data-actions>
                    <button type="button" data-cancel>
                      Cancel
                    </button>
                    <button type="submit">Notify me</button>
                  </div>
                </form>
              </dialog>
              <script innerHTML={unsafeHTML(API_DOCS_CLIENT_JS)} />
            </>
          ) : null}
        </div>
      </PlowShell>
    );
  };
}
