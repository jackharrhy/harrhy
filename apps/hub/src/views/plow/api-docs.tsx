import { CodeBlock, type CodeToken } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle } from "remix/component";
import {
  PUBLIC_API_ERRORS,
  PUBLIC_API_GROUPS,
  PUBLIC_API_NOTICE,
  publicRequestSnippets,
  type PublicApiEndpoint,
} from "../../api/docs.ts";
import {
  type ApiEndpoint,
  PLOW_API_ERRORS,
  PLOW_API_GROUPS,
  PLOW_API_NOTICE,
  requestSnippets,
  SNIPPET_LANGUAGES,
} from "../../plow/api-docs.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { PlowShell, SITE_TITLE, SOURCE_URL } from "./shell.tsx";

const REPO_BLOB_BASE = "https://github.com/jackharrhy/harrhy/blob/main/";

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
  "& code": { fontFamily: tokens.font.mono, fontSize: "0.85em" },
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
  height: "3rem",
  padding: `0 ${space(2.5)}`,
  background: tokens.surface,
  borderBottom: `1px solid ${tokens.border}`,
  "& strong": {
    fontFamily: tokens.font.mono,
    fontSize: "0.875rem",
    fontWeight: 600,
    whiteSpace: "nowrap",
  },
  "& [data-spacer]": { flex: 1 },
  "& > a": {
    fontSize: "0.8125rem",
    color: tokens.muted,
    textDecoration: "none",
  },
  "& > a:hover": { color: tokens.ink },
  "@media (max-width: 720px)": {
    gap: space(1),
    padding: `0 ${space(1.5)}`,
  },
});

const langPickerStyles = css({
  display: "flex",
  border: `1px solid ${tokens.border}`,
  borderRadius: "3px",
  overflow: "hidden",
  "& input": { position: "absolute", opacity: 0, pointerEvents: "none" },
  "& label": {
    padding: `${space(0.25)} ${space(0.875)}`,
    fontSize: "0.75rem",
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
  gridTemplateColumns: "14.5rem minmax(0, 1fr)",
  "@media (max-width: 960px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const docsNavStyles = css({
  position: "sticky",
  top: "3rem",
  alignSelf: "start",
  maxHeight: "calc(100dvh - 3rem)",
  overflowY: "auto",
  padding: `${space(2)} ${space(1.5)}`,
  borderRight: `1px solid ${tokens.border}`,
  fontSize: "0.8125rem",
  "& ul": { listStyle: "none", margin: 0, padding: 0 },
  "& a": {
    display: "flex",
    alignItems: "center",
    gap: space(0.5),
    padding: `${space(0.25)} ${space(0.5)}`,
    borderRadius: "3px",
    color: tokens.muted,
    textDecoration: "none",
  },
  "& a:hover": { color: tokens.ink },
  "& a[data-active='true']": {
    color: tokens.ink,
    fontWeight: 600,
    background: "#f1f5f9",
  },
  "@media (max-width: 960px)": { display: "none" },
});

const navTopLinksStyles = css({
  marginBottom: space(1.5),
  paddingBottom: space(1),
  borderBottom: `1px solid ${tokens.border}`,
});

const navGroupStyles = css({
  marginTop: space(0.5),
  "& > summary": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space(0.5),
    padding: `${space(0.375)} ${space(0.5)}`,
    fontSize: "0.8125rem",
    fontWeight: 500,
    color: tokens.muted,
    cursor: "pointer",
    listStyle: "none",
    userSelect: "none",
    borderRadius: "3px",
  },
  "& > summary::-webkit-details-marker": { display: "none" },
  "& > summary:hover": { color: tokens.ink },
  "&[open] > summary": { color: tokens.ink, fontWeight: 600 },
  "& > summary [data-count]": {
    fontFamily: tokens.font.mono,
    fontSize: "0.6875rem",
    color: tokens.muted,
    fontWeight: 400,
  },
  "& > ul": {
    paddingLeft: space(0.5),
    marginTop: space(0.25),
    marginBottom: space(0.75),
  },
});

const docsMainStyles = css({
  minWidth: 0,
  "& h1": {
    margin: `0 0 ${space(1.25)}`,
    fontSize: "1.5rem",
    fontWeight: 600,
    lineHeight: 1.25,
  },
  "& h2": {
    margin: `0 0 ${space(0.75)}`,
    fontSize: "1.25rem",
    fontWeight: 600,
    lineHeight: 1.3,
  },
  "& h3": {
    margin: `0 0 ${space(0.5)}`,
    fontSize: "1rem",
    fontWeight: 600,
    lineHeight: 1.35,
  },
  "& p": { margin: `0 0 ${space(1)}`, maxWidth: "40rem" },
  "& pre": { background: "#f8fafc", maxHeight: "22rem" },
  "& figure + figure, & [data-lang] + figure, & figure + [data-lang]": {
    marginTop: space(1.25),
  },
});

const introSectionStyles = css({
  padding: `${space(3.5)} ${space(3.5)} ${space(3)}`,
  borderBottom: `1px solid ${tokens.border}`,
  scrollMarginTop: "3rem",
  "@media (max-width: 720px)": {
    padding: `${space(2)} ${space(1.5)}`,
  },
});

const domainSectionStyles = css({
  padding: `${space(3.5)} ${space(3.5)} ${space(2.5)}`,
  borderBottom: `2px solid ${tokens.border}`,
  scrollMarginTop: "3rem",
  "@media (max-width: 720px)": {
    padding: `${space(2.5)} ${space(1.5)} ${space(2)}`,
  },
});

const domainHeaderStyles = css({
  marginBottom: space(2.5),
  paddingBottom: space(2),
  borderBottom: `1px solid ${tokens.border}`,
});

const domainHeadingRowStyles = css({
  display: "flex",
  alignItems: "baseline",
  flexWrap: "wrap",
  gap: `${space(0.5)} ${space(1.25)}`,
  marginBottom: space(0.5),
  "& h2": { margin: 0 },
  "& code": { color: tokens.muted, fontSize: "0.875rem" },
  "& a": {
    fontFamily: tokens.font.mono,
    fontSize: "0.75rem",
    color: tokens.muted,
    textDecoration: "none",
    marginLeft: "auto",
  },
  "& a:hover": { color: tokens.accent, textDecoration: "underline" },
  "@media (max-width: 720px)": {
    "& a": { marginLeft: 0 },
  },
});

const domainDescStyles = css({
  margin: `0 0 ${space(1.25)}`,
  color: tokens.muted,
  fontSize: "0.9375rem",
});

const usingBannerStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: space(1.25),
  padding: `${space(0.875)} ${space(1.25)}`,
  background: "#f8fafc",
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  maxWidth: "46rem",
  "& span": {
    fontSize: "0.8125rem",
    color: tokens.muted,
  },
  "& button": {
    flex: "0 0 auto",
    fontFamily: tokens.font.ui,
    fontSize: "0.8125rem",
    fontWeight: 500,
    padding: `${space(0.375)} ${space(1)}`,
    background: tokens.surface,
    color: tokens.ink,
    border: `1px solid ${tokens.control.border}`,
    borderRadius: "3px",
    cursor: "pointer",
  },
  "& button:hover": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    borderColor: tokens.selectedSurface,
  },
});

const endpointBlockStyles = css({
  padding: `${space(2)} 0`,
  borderBottom: `1px solid ${tokens.border}`,
  scrollMarginTop: "3.5rem",
  "&:first-of-type": { paddingTop: 0 },
  "&:last-of-type": { borderBottom: "none", paddingBottom: 0 },
});

const endpointGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: space(3),
  alignItems: "start",
  "@media (max-width: 1180px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const endpointLineStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.75),
  margin: `0 0 ${space(1)}`,
  "& code": { fontSize: "0.875rem", fontWeight: 500 },
});

const methodStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.6875rem",
  fontWeight: 600,
  color: "#1d4ed8",
  "&[data-method='POST']": { color: "#15803d" },
  "&[data-method='WS']": { color: "#7c3aed" },
});

const paramTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.8125rem",
  marginTop: space(1),
  marginBottom: space(1),
  "& td": {
    verticalAlign: "top",
    padding: `${space(0.5)} ${space(1)} ${space(0.5)} 0`,
    borderTop: `1px solid ${tokens.border}`,
  },
  "& td:first-child": { whiteSpace: "nowrap" },
  "& [data-type]": {
    fontFamily: tokens.font.mono,
    fontSize: "0.75rem",
    color: tokens.muted,
  },
  "& [data-required]": {
    marginLeft: space(0.5),
    fontSize: "0.6875rem",
    fontWeight: 600,
    color: "#b45309",
  },
});

const returnsLineStyles = css({
  fontSize: "0.875rem",
  color: tokens.muted,
  margin: `${space(0.75)} 0 0`,
});

const metaLinksStyles = css({
  marginTop: space(1.5),
  fontSize: "0.8125rem",
  color: tokens.muted,
});

const notifyDialogStyles = css({
  width: "min(25rem, calc(100vw - 2rem))",
  padding: space(2.5),
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  background: tokens.surface,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  boxShadow: "0 20px 50px rgba(0, 0, 0, 0.16)",
  "&::backdrop": {
    background: "rgba(15, 23, 42, 0.4)",
  },
  "& h2": {
    margin: `0 0 ${space(0.75)}`,
    fontSize: "1.0625rem",
  },
  "& p": {
    margin: `0 0 ${space(1.5)}`,
    fontSize: "0.8125rem",
    color: tokens.muted,
    lineHeight: 1.5,
  },
  "& label": {
    display: "block",
    fontSize: "0.8125rem",
    fontWeight: 500,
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
    borderRadius: "3px",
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
    padding: `${space(0.5)} ${space(1.125)}`,
    border: `1px solid ${tokens.control.border}`,
    borderRadius: "3px",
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
  const navGroups = Array.from(document.querySelectorAll('details[data-nav-domain]'));
  const navLinks = Array.from(document.querySelectorAll('nav[data-api-nav] a[href^="#"]'));

  const setActiveDomain = (domainId) => {
    for (const d of navGroups) {
      d.open = d.getAttribute('data-nav-domain') === domainId;
    }
  };

  const setActiveLink = (id) => {
    for (const a of navLinks) {
      a.setAttribute('data-active', a.getAttribute('href') === '#' + id ? 'true' : 'false');
    }
  };

  const syncForHash = (hash) => {
    if (!hash || hash.length < 2) return;
    const id = hash.slice(1);
    const el = document.getElementById(id);
    if (!el) return;
    const domain = el.closest('[data-domain-section]');
    if (domain) setActiveDomain(domain.getAttribute('data-domain-section'));
    setActiveLink(id);
  };

  syncForHash(location.hash);
  window.addEventListener('hashchange', () => syncForHash(location.hash));

  if ('IntersectionObserver' in window) {
    const sections = Array.from(document.querySelectorAll('[data-domain-section]'));
    const domainObserver = new IntersectionObserver(
      (entries) => {
        let best = null;
        for (const entry of entries) {
          if (entry.isIntersecting && (!best || entry.boundingClientRect.top < best.boundingClientRect.top)) {
            best = entry;
          }
        }
        if (best) {
          const id = best.target.getAttribute('data-domain-section');
          if (id) setActiveDomain(id);
        }
      },
      { rootMargin: '-15% 0px -70% 0px', threshold: 0 }
    );
    for (const s of sections) domainObserver.observe(s);

    const endpoints = Array.from(document.querySelectorAll('[data-endpoint-id]'));
    const epObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = entry.target.getAttribute('data-endpoint-id');
            if (id) setActiveLink(id);
            break;
          }
        }
      },
      { rootMargin: '-12% 0px -75% 0px', threshold: 0 }
    );
    for (const ep of endpoints) epObserver.observe(ep);
  }

  document.addEventListener('click', (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest('button[data-notify-domain]') : null;
    if (!btn) return;
    const dlg = document.getElementById('api-notify-dialog');
    if (!(dlg instanceof HTMLDialogElement)) return;
    const domain = btn.getAttribute('data-notify-domain') || '';
    const title = btn.getAttribute('data-notify-title') || domain;
    const domainInput = dlg.querySelector('input[name="domain"]');
    const heading = dlg.querySelector('[data-dialog-title]');
    const status = dlg.querySelector('[data-status]');
    if (domainInput instanceof HTMLInputElement) domainInput.value = domain;
    if (heading) heading.textContent = 'using ' + title.toLowerCase() + '?';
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
        if (status) status.textContent = 'sending…';
        try {
          const data = Object.fromEntries(new FormData(form).entries());
          const res = await fetch('/notify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (status) status.textContent = body.error || 'could not save subscription.';
          } else if (body.status === 'confirmed') {
            if (status) status.textContent = "you're already on this list.";
          } else {
            if (status) status.textContent = 'check your email to confirm.';
            form.reset();
          }
        } catch {
          if (status) status.textContent = 'network error, try again.';
        } finally {
          if (submit instanceof HTMLButtonElement) submit.disabled = false;
        }
      });
    }
  }
})();`;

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

function EndpointBlock(
  handle: Handle<{
    endpoint: ApiEndpoint | PublicApiEndpoint;
    origin: string;
    isApiHost?: boolean;
  }>,
) {
  return () => {
    const e = handle.props.endpoint;
    const snippets = handle.props.isApiHost
      ? publicRequestSnippets(e as PublicApiEndpoint, handle.props.origin)
      : requestSnippets(e as ApiEndpoint, handle.props.origin);
    const response =
      e.response === undefined ? null : JSON.stringify(e.response, null, 2);
    return (
      <article
        id={e.id}
        data-endpoint-id={e.id}
        mix={[endpointBlockStyles]}
        aria-labelledby={`${e.id}-title`}
      >
        <div mix={[endpointGridStyles]}>
          <div>
            <h3 id={`${e.id}-title`}>{e.title}</h3>
            <div mix={[endpointLineStyles]}>
              <Method method={e.method} />
              <code>{e.path}</code>
            </div>
            <p>{e.summary}</p>
            {e.params?.length ? (
              <table mix={[paramTableStyles]}>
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
            ) : null}
            <p mix={[returnsLineStyles]}>{e.returns}</p>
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
      </article>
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
    const pageTitle = isApiHost
      ? "api.harrhy.xyz"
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
    const groups = isApiHost ? PUBLIC_API_GROUPS : PLOW_API_GROUPS;
    const notice = isApiHost ? PUBLIC_API_NOTICE : PLOW_API_NOTICE;
    const errorSample = JSON.stringify(
      isApiHost
        ? {
            error: {
              code: "InvalidParameter",
              message: "days must be an integer between 1 and 365",
              target: "days",
            },
          }
        : { error: "hours must be between 1 and 168" },
      null,
      2,
    );
    return (
      <PlowShell title={pageTitle}>
        <div mix={[docsRootStyles]}>
          <header mix={[docsTopStyles]}>
            <strong>
              {isApiHost ? "api.harrhy.xyz" : `${SITE_TITLE} api`}
            </strong>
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
            <a href={mapHref}>{isApiHost ? "plow" : "map"}</a>
          </header>

          <div mix={[docsLayoutStyles]}>
            <nav mix={[docsNavStyles]} data-api-nav aria-label="API reference">
              <ul mix={[navTopLinksStyles]}>
                <li>
                  <a href="#introduction">intro</a>
                </li>
                <li>
                  <a href="#errors">errors</a>
                </li>
              </ul>
              {groups.map((g) => (
                <details
                  mix={[navGroupStyles]}
                  data-nav-domain={g.id}
                  open={!isApiHost}
                >
                  <summary>
                    <span>{g.title.toLowerCase()}</span>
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
              <section id="introduction" mix={[introSectionStyles]}>
                <div mix={[endpointGridStyles]}>
                  <div>
                    <h1>{isApiHost ? "api.harrhy.xyz" : "api reference"}</h1>
                    {isApiHost ? (
                      <>
                        <p>
                          here are some apis built from data my different
                          services produce. mostly just putting this stuff back
                          out into the world in case anyone gets use out of it.
                        </p>
                        <p>
                          each section links to its implementation on github if
                          you'd rather just see how i'm hitting the upstream
                          apis yourself. i'm also storing more historical data
                          and doing some cleanup along the way, which might be
                          useful if you'd rather just hit these directly.
                        </p>
                        <p>
                          <strong>scripts only:</strong> set a custom{" "}
                          <code>User-Agent</code> header (like{" "}
                          <code>my-app/1.0 (you@example.com)</code>). missing,
                          browser, and default curl/python user-agents return{" "}
                          <code>403</code>.
                        </p>
                        <p>
                          <strong>pagination &amp; errors:</strong> collection
                          endpoints support <code>?limit=&amp;cursor=</code> and
                          return{" "}
                          <code>{"{ value, count, total, nextLink }"}</code> (or
                          GeoJSON <code>FeatureCollection</code> with{" "}
                          <code>count</code>, <code>total</code>,{" "}
                          <code>nextLink</code>). errors always return{" "}
                          <code>{"{ error: { code, message, target? } }"}</code>
                          .
                        </p>
                        <p>
                          <strong>no api contract:</strong> {notice}
                        </p>
                      </>
                    ) : (
                      <>
                        <p>
                          live and historical data from where the plow.
                          responses are json or geojson over https.
                        </p>
                        <p>
                          <strong>No API contract.</strong> {PLOW_API_NOTICE}
                        </p>
                      </>
                    )}
                    <p mix={[metaLinksStyles]}>
                      <a href={plowRoutes.llmsTxt.href()}>llms.txt</a> ·{" "}
                      <a href={SOURCE_URL}>source</a>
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
                      label="MCP config"
                      language="JSON"
                      source={mcpConfig}
                      highlight="json"
                    />
                  </div>
                </div>
              </section>

              <section id="errors" mix={[introSectionStyles]}>
                <div mix={[endpointGridStyles]}>
                  <div>
                    <h2>errors</h2>
                    <p>
                      failures return standard http status codes with a json
                      body explaining what went wrong.
                    </p>
                    <table mix={[paramTableStyles]}>
                      <tbody>
                        {isApiHost
                          ? PUBLIC_API_ERRORS.map((err) => (
                              <tr>
                                <td>
                                  <code>{String(err.status)}</code>
                                  <div data-type>{err.code}</div>
                                </td>
                                <td>{err.meaning}</td>
                              </tr>
                            ))
                          : PLOW_API_ERRORS.map((err) => (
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

              {groups.map((g) => (
                <section
                  id={`domain-${g.id}`}
                  data-domain-section={g.id}
                  mix={[domainSectionStyles]}
                >
                  <header mix={[domainHeaderStyles]}>
                    <div mix={[domainHeadingRowStyles]}>
                      <h2>{g.title.toLowerCase()}</h2>
                      <code>{g.id === "mcp" ? "/mcp" : `/${g.id}`}</code>
                      <a
                        href={`${REPO_BLOB_BASE}${g.sourcePath}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        implementation:{" "}
                        {g.sourcePath.replace("apps/hub/src/", "")} →
                      </a>
                    </div>
                    <p mix={[domainDescStyles]}>{g.description}</p>
                    {isApiHost ? (
                      <div mix={[usingBannerStyles]}>
                        <span>
                          actually using {g.title.toLowerCase()}? drop your
                          email so i can reach out before changing anything.
                        </span>
                        <button
                          type="button"
                          data-notify-domain={g.id}
                          data-notify-title={g.title}
                        >
                          using this?
                        </button>
                      </div>
                    ) : null}
                  </header>
                  {g.endpoints.map((e) => (
                    <EndpointBlock
                      endpoint={e}
                      origin={props.origin}
                      isApiHost={isApiHost}
                    />
                  ))}
                </section>
              ))}
            </main>
          </div>
          {isApiHost ? (
            <>
              <dialog id="api-notify-dialog" mix={[notifyDialogStyles]}>
                <h2 data-dialog-title>using this?</h2>
                <p>
                  drop your email and i'll reach out ahead of time if these
                  endpoints change. separate list per section, double opt-in,
                  unsubscribe anytime.
                </p>
                <form method="post" action={`${props.origin}/notify`}>
                  <input type="hidden" name="domain" value="" />
                  <label>
                    email
                    <input
                      type="email"
                      name="email"
                      required
                      placeholder="you@example.com"
                      autocomplete="email"
                    />
                  </label>
                  <label>
                    what are you building? (optional)
                    <input
                      type="text"
                      name="project"
                      maxLength={200}
                      placeholder="e.g. discord bot, transit display, script"
                    />
                  </label>
                  <div data-status role="status" aria-live="polite" />
                  <div data-actions>
                    <button type="button" data-cancel>
                      cancel
                    </button>
                    <button type="submit">notify me</button>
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
