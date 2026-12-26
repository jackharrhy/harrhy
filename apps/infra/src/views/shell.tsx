import { gearShortLabel } from "../gears.ts";
import { HOSTS } from "../hosts.gen.ts";
import { Badge, Button, Notice } from "@harrhy/ui/native";
import {
  StudioAccessDenied,
  StudioDocument,
  studioFooterLinkStyles,
  StudioShell,
  studioSidebarFooterRowStyles,
  studioSidebarFooterStyles,
  studioSidebarStyles,
  studioTopCrumbStyles,
  studioTopSlashStyles,
} from "@harrhy/ui/studio";
import { DomainSwitcher } from "./domain-switcher.tsx";
import {
  composeTheme,
  densityOverrides,
  graphiteTheme,
  tokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { renderToString } from "remix/component/server";
import type {
  SourcePolicyRow,
  TelemetryBudgetSnapshot,
  TelemetryStatsSnapshot,
} from "../store.ts";

type TelemetryViewId =
  | "system"
  | "orbs"
  | "host"
  | "stream"
  | "analytics"
  | "budget";

export type TelemetryWindowId = "15m" | "1h" | "24h" | "7d" | "14d";

export const WINDOW_MS: Record<TelemetryWindowId, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "14d": 14 * 24 * 60 * 60 * 1000,
};

export function parseWindowId(raw: string | null): TelemetryWindowId {
  if (
    raw === "15m" ||
    raw === "1h" ||
    raw === "24h" ||
    raw === "7d" ||
    raw === "14d"
  ) {
    return raw;
  }
  return "24h";
}

const compactTheme = composeTheme(graphiteTheme, densityOverrides.compact);

export function formatIsoShort(ms: number): string {
  try {
    return new Date(ms).toISOString().replace("T", " ").slice(0, 23);
  } catch {
    return String(ms);
  }
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "-";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms.toFixed(ms < 10 ? 2 : 1)}ms`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function OutcomeBadge(handle: Handle<{ outcome: string }>) {
  return () => {
    const { outcome } = handle.props;
    const toneStyle =
      outcome === "error"
        ? { background: "#fde8e8", color: "#9b1c1c" }
        : outcome === "degraded"
          ? { background: "#fef3c7", color: "#92400e" }
          : { background: "#e6f4ea", color: "#137333" };
    return <Badge mix={css(toneStyle)}>{outcome || "ok"}</Badge>;
  };
}

const livePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.18rem 0.5rem",
  borderRadius: "999px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: tokens.muted,
  whiteSpace: "nowrap",
  "&[data-live='true']": {
    color: "#137333",
    borderColor: "#b7dfc4",
    background: "#eef8f1",
  },
});

const liveDotStyles = css({
  width: "6px",
  height: "6px",
  borderRadius: "999px",
  background: tokens.muted,
  "[data-live='true'] &": {
    background: "#16a34a",
  },
});

const windowGroupStyles = css({
  display: "inline-flex",
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  overflow: "hidden",
  background: tokens.canvas,
});

const windowBtnStyles = css({
  padding: "0.2rem 0.45rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  textDecoration: "none",
  color: tokens.muted,
  borderRight: `1px solid ${tokens.border}`,
  "&:last-child": { borderRight: "none" },
  "&:hover": { color: tokens.ink, background: tokens.surface },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
  },
});

const budgetPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.18rem 0.5rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: tokens.ink,
  textDecoration: "none",
  whiteSpace: "nowrap",
  "&:hover": { background: tokens.canvas },
});

const railScrollStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "0.6rem 0.55rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
});

const railSectionTitleStyles = css({
  fontSize: "0.65rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: tokens.muted,
  padding: "0 0.4rem 0.25rem",
});

const railLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
  padding: "0.36rem 0.5rem",
  borderRadius: "5px",
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.8rem",
  lineHeight: 1.25,
  "&:hover": { background: tokens.surface },
  "&[data-active='true']": {
    background: tokens.surface,
    fontWeight: 600,
    boxShadow: `inset 0 0 0 1px ${tokens.border}`,
  },
});

const railBadgeStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.67rem",
  color: tokens.muted,
  padding: "0.05rem 0.35rem",
  borderRadius: "4px",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
});

const mainWorkspaceStyles = css({
  minWidth: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  position: "relative",
  background: tokens.canvas,
});

const mainScrollStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "1rem 1.25rem 3rem",
});

const inspectorDrawerStyles = css({
  position: "fixed",
  top: "2.75rem",
  right: 0,
  bottom: 0,
  width: "min(30rem, 92vw)",
  background: tokens.surface,
  borderLeft: `1px solid ${tokens.border}`,
  boxShadow: "-8px 0 32px rgb(0 0 0 / 0.12)",
  zIndex: 70,
  display: "none",
  flexDirection: "column",
  "&[data-open='true']": { display: "flex" },
});

const paneBackdropStyles = css({
  position: "fixed",
  inset: 0,
  zIndex: 55,
  background: "rgba(15, 17, 23, 0.56)",
  backdropFilter: "blur(3px)",
  display: "none",
  "&[data-open='true']": { display: "block" },
});

export const expandablePaneStyles = css({
  boxSizing: "border-box",
  "&[data-expanded='true']": {
    boxSizing: "border-box",
    position: "fixed",
    inset: "0.75rem",
    zIndex: 60,
    margin: 0,
    width: "calc(100vw - 1.5rem)",
    height: "calc(100dvh - 1.5rem)",
    maxHeight: "calc(100dvh - 1.5rem)",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    boxShadow: "0 24px 64px rgba(0, 0, 0, 0.34)",
  },
});

const paneExpandBtnLightStyles = css({
  appearance: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.ink,
  borderRadius: "4px",
  padding: "0.2rem 0.5rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.69rem",
  lineHeight: 1.2,
  cursor: "pointer",
  whiteSpace: "nowrap",
  "&:hover": { background: tokens.surface, borderColor: tokens.ink },
});

const paneExpandBtnDarkStyles = css({
  appearance: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  border: "1px solid rgba(255, 255, 255, 0.18)",
  background: "rgba(255, 255, 255, 0.08)",
  color: "#f4f2ed",
  borderRadius: "4px",
  padding: "0.2rem 0.5rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.69rem",
  lineHeight: 1.2,
  cursor: "pointer",
  whiteSpace: "nowrap",
  "&:hover": {
    background: "rgba(255, 255, 255, 0.16)",
    borderColor: "rgba(255, 255, 255, 0.34)",
  },
});

export function PaneExpandButton(
  handle: Handle<{ paneId: string; label: string; tone?: "light" | "dark" }>,
) {
  return () => {
    const { paneId, label, tone = "light" } = handle.props;
    return (
      <button
        type="button"
        data-pane-expand={paneId}
        aria-expanded="false"
        aria-label={`Expand ${label} to full view`}
        title="Expand to full view (Esc to exit)"
        mix={
          tone === "dark" ? paneExpandBtnDarkStyles : paneExpandBtnLightStyles
        }
      >
        <span data-expand-icon="true" aria-hidden="true">
          ⤢
        </span>
        <span data-expand-label="true">Expand</span>
      </button>
    );
  };
}

const inspectorHeadStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0.65rem 0.9rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
});

const inspectorBodyStyles = css({
  flex: 1,
  overflowY: "auto",
  padding: "0.85rem 0.95rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  lineHeight: 1.5,
  "& pre": {
    margin: "0.5rem 0 0",
    padding: "0.65rem",
    background: tokens.canvas,
    border: `1px solid ${tokens.border}`,
    borderRadius: "6px",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    fontSize: "0.71rem",
  },
});

const flushBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.ink,
  borderRadius: "4px",
  padding: "0.2rem 0.45rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  cursor: "pointer",
  "&:hover": { background: tokens.surface },
});

export interface TelemetryShellProps {
  title: string;
  view: TelemetryViewId;
  crumb?: string;
  requestUrl?: URL;
  windowId: TelemetryWindowId;
  stats: TelemetryStatsSnapshot;
  budget: TelemetryBudgetSnapshot;
  policies: SourcePolicyRow[];
  devMode?: boolean;
  flash?: string;
  children: RemixNode;
}

const VIEW_ROUTES: Record<TelemetryViewId, string> = {
  system: "/",
  orbs: "/",
  host: "/hosts",
  stream: "/stream",
  analytics: "/analytics",
  budget: "/budget",
};

const VIEW_LABELS: Record<TelemetryViewId, string> = {
  system: "System",
  orbs: "Orbs",
  host: "Hosts",
  stream: "Explorer",
  analytics: "Analytics",
  budget: "Budget & Archives",
};

export function TelemetryShell(handle: Handle<TelemetryShellProps>) {
  return () => {
    const props = handle.props;
    const { view, windowId, stats, budget, policies } = props;
    const primaryPolicy =
      policies.find((p) => p.service === "hub") ?? policies[0];
    const primaryGear = primaryPolicy
      ? gearShortLabel(primaryPolicy.gear)
      : "1·SNZ";
    const baseRoute = VIEW_ROUTES[view];
    const windowHref = (w: TelemetryWindowId) => {
      if (!props.requestUrl) return `${baseRoute}?window=${w}`;
      const next = new URL(props.requestUrl.href);
      next.searchParams.set("window", w);
      next.searchParams.delete("flash");
      next.searchParams.delete("since");
      next.searchParams.delete("until");
      return `${next.pathname}${next.search}`;
    };

    const sidebar = (
      <aside id="telemetry-sidebar" data-open="false" mix={studioSidebarStyles}>
        <div mix={railScrollStyles}>
          <div>
            <div mix={railSectionTitleStyles}>Views</div>
            {(
              [
                ["system", "System", null],
                ["host", "Hosts", null],
                ["analytics", "Analytics", null],
                ["stream", "Explorer", String(stats.totalBuffered)],
                ["budget", "Budget & Archives", primaryGear],
              ] as const
            ).map(([id, label, badge]) =>
              id === "host" ? (
                <details
                  key={id}
                  open
                  mix={css({
                    "& > summary": {
                      listStyle: "none",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    },
                    "& > summary::-webkit-details-marker": {
                      display: "none",
                    },
                  })}
                >
                  <summary
                    data-active={
                      view === "host" && props.requestUrl?.pathname === "/hosts"
                        ? "true"
                        : "false"
                    }
                    mix={railLinkStyles}
                  >
                    <a
                      href={`/hosts?window=${windowId}`}
                      mix={css({
                        color: "inherit",
                        textDecoration: "none",
                        flex: 1,
                      })}
                    >
                      {label}
                    </a>
                    <span mix={railBadgeStyles}>{HOSTS.length}</span>
                  </summary>
                  <div
                    mix={css({
                      paddingLeft: "0.75rem",
                      display: "flex",
                      flexDirection: "column",
                    })}
                  >
                    {HOSTS.map((h) => (
                      <a
                        key={h.name}
                        href={`/hosts/${encodeURIComponent(h.name)}?window=${windowId}`}
                        data-active={
                          props.requestUrl?.pathname === `/hosts/${h.name}`
                            ? "true"
                            : "false"
                        }
                        mix={railLinkStyles}
                      >
                        <span mix={css({ fontFamily: tokens.font.mono })}>
                          {h.name}
                        </span>
                        <span mix={railBadgeStyles}>
                          {h.tailnetAddr ? "ts" : "edge"}
                        </span>
                      </a>
                    ))}
                  </div>
                </details>
              ) : (
                <a
                  key={id}
                  href={`${VIEW_ROUTES[id]}?window=${windowId}`}
                  data-active={
                    view === id || (view === "orbs" && id === "system")
                      ? "true"
                      : "false"
                  }
                  mix={railLinkStyles}
                >
                  <span>{label}</span>
                  {badge !== null && <span mix={railBadgeStyles}>{badge}</span>}
                </a>
              ),
            )}
          </div>

          <div>
            <div mix={railSectionTitleStyles}>Sources</div>
            {policies.length === 0 ? (
              <div
                mix={css({
                  padding: "0.2rem 0.5rem",
                  fontSize: "0.75rem",
                  color: tokens.muted,
                })}
              >
                No sources yet
              </div>
            ) : (
              policies.map((p) => (
                <a
                  key={p.service}
                  href={`/stream?service=${encodeURIComponent(p.service)}&window=${windowId}`}
                  mix={railLinkStyles}
                >
                  <span mix={css({ fontFamily: tokens.font.mono })}>
                    {p.service}
                  </span>
                  <span
                    data-source-gear={p.service}
                    mix={railBadgeStyles}
                    title={`Gear: ${p.gear}`}
                  >
                    {gearShortLabel(p.gear)}
                  </span>
                </a>
              ))
            )}
          </div>

          <div>
            <div mix={railSectionTitleStyles}>Sites</div>
            {stats.sites.length === 0 ? (
              <div
                mix={css({
                  padding: "0.2rem 0.5rem",
                  fontSize: "0.75rem",
                  color: tokens.muted,
                })}
              >
                No sites yet
              </div>
            ) : (
              stats.sites.map((site) => (
                <a
                  key={site}
                  href={`/analytics?site=${encodeURIComponent(site)}&days=14`}
                  mix={railLinkStyles}
                >
                  <span mix={css({ fontFamily: tokens.font.mono })}>
                    {site}
                  </span>
                  <span mix={railBadgeStyles}>site</span>
                </a>
              ))
            )}
          </div>

          <div>
            <div mix={railSectionTitleStyles}>Quick Lenses</div>
            <a
              href={`/stream?outcome=error&window=${windowId}`}
              mix={railLinkStyles}
            >
              <span>Errors (5xx)</span>
              <span
                mix={[
                  railBadgeStyles,
                  stats.errorCount > 0
                    ? css({
                        background: "#fde8e8",
                        color: "#9b1c1c",
                        borderColor: "#f5bcbc",
                      })
                    : css({}),
                ]}
              >
                {stats.errorCount}
              </span>
            </a>
            <a
              href={`/stream?outcome=degraded&window=${windowId}`}
              mix={railLinkStyles}
            >
              <span>Degraded (4xx)</span>
              <span mix={railBadgeStyles}>{stats.degradedCount}</span>
            </a>
            <a
              href={`/stream?kind=pageview&window=${windowId}`}
              mix={railLinkStyles}
            >
              <span>Page Views</span>
            </a>
            <a
              href={`/stream?kind=vitals&window=${windowId}`}
              mix={railLinkStyles}
            >
              <span>Web Vitals</span>
            </a>
            <a
              href={`/stream?kind=span&window=${windowId}`}
              mix={railLinkStyles}
            >
              <span>Child Spans</span>
            </a>
          </div>
        </div>

        <div mix={studioSidebarFooterStyles}>
          <div mix={studioSidebarFooterRowStyles}>
            <form method="post" action="/api/flush">
              <button type="submit" mix={flushBtnStyles}>
                Flush to R2 ({stats.unarchivedCount})
              </button>
            </form>
            {props.devMode && (
              <button
                id="telemetry-simulate-btn"
                type="button"
                mix={flushBtnStyles}
                title="Send a test burst of sample events"
              >
                Simulate
              </button>
            )}
          </div>
          <div mix={studioSidebarFooterRowStyles}>
            <span
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.7rem",
                color: tokens.muted,
              })}
            >
              infra.harrhy.xyz
            </span>
            <form method="post" action="/logout" mix={css({ margin: 0 })}>
              <button
                type="submit"
                mix={[
                  studioFooterLinkStyles,
                  css({
                    background: "none",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                  }),
                ]}
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>
    );

    const main = (
      <main mix={mainWorkspaceStyles}>
        <div mix={mainScrollStyles}>
          {props.flash && (
            <div mix={css({ marginBottom: "0.85rem" })}>
              <Notice tone="neutral">{props.flash}</Notice>
            </div>
          )}
          {props.children}
        </div>

        <div
          id="telemetry-pane-backdrop"
          data-open="false"
          aria-hidden="true"
          mix={paneBackdropStyles}
        />

        <aside
          id="telemetry-inspector"
          data-open="false"
          aria-label="Event & span inspector"
          mix={inspectorDrawerStyles}
        >
          <div mix={inspectorHeadStyles}>
            <strong
              id="telemetry-inspector-title"
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.8rem",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              })}
            >
              Inspector
            </strong>
            <button
              id="telemetry-inspector-close"
              type="button"
              mix={flushBtnStyles}
            >
              Close (Esc)
            </button>
          </div>
          <div id="telemetry-inspector-body" mix={inspectorBodyStyles} />
        </aside>
      </main>
    );

    return (
      <StudioDocument
        title={props.title}
        theme={compactTheme}
        clientScript="/assets/telemetry-client.js"
        bodyAttrs={{
          "data-telemetry-view": view,
          "data-telemetry-window": windowId,
        }}
      >
        <StudioShell
          workspaceId="telemetry-workspace"
          topLeft={
            <>
              <DomainSwitcher
                currentId="infra"
                requestUrl={props.requestUrl}
                homeHref="/"
              />
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>
                {props.crumb ?? VIEW_LABELS[view].toLowerCase()}
              </span>
            </>
          }
          topRight={
            <>
              <span
                id="telemetry-live-pill"
                data-live="false"
                mix={livePillStyles}
              >
                <span mix={liveDotStyles} />
                <span id="telemetry-live-text">Connecting…</span>
              </span>
              <div mix={windowGroupStyles} aria-label="Time window">
                {(["15m", "1h", "24h", "7d", "14d"] as const).map((w) => (
                  <a
                    key={w}
                    href={windowHref(w)}
                    data-active={windowId === w ? "true" : "false"}
                    mix={windowBtnStyles}
                  >
                    {w}
                  </a>
                ))}
              </div>
              <a href="/budget" mix={budgetPillStyles} title="Budget & Gears">
                <span>{primaryGear}</span>
                <span mix={css({ color: tokens.muted })}>·</span>
                <span>{formatBytes(budget.databaseSizeBytes)}</span>
              </a>
            </>
          }
          sidebar={sidebar}
        >
          {main}
        </StudioShell>
      </StudioDocument>
    );
  };
}

/** Shown when the visitor is signed in but isn't allowed in, or sign-in is unset. */
export function InfraDeniedPage(
  handle: Handle<{ message: string; requestUrl?: URL }>,
) {
  return () => {
    const { message, requestUrl } = handle.props;
    return (
      <StudioAccessDenied
        title="Infra"
        theme={compactTheme}
        heading="Infra"
        message={message}
        topLeft={
          <DomainSwitcher
            currentId="infra"
            requestUrl={requestUrl}
            homeHref="/"
          />
        }
        action={
          <form method="post" action="/logout">
            <Button type="submit">Switch account</Button>
          </form>
        }
      />
    );
  };
}

export async function renderTelemetryHtml(
  node: RemixNode,
  status = 200,
): Promise<Response> {
  const html = await renderToString(node);
  return new Response(`<!doctype html>${html}`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
