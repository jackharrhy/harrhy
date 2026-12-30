import { useStore } from "@harrhy/orbit/remix";
import {
  studioFooterLinkStyles,
  studioNavBadgeStyles,
  studioNavGroupTitleStyles,
  studioNavLinkStyles,
  studioNavScrollStyles,
  StudioSidebarDrawer,
  studioSidebarFooterRowStyles,
  studioSidebarFooterStyles,
} from "@harrhy/ui/studio";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { gearShortLabel } from "../gears.ts";
import { openInfraRpc } from "../rpc.ts";
import { HOSTS } from "@harrhy/host";
import type { SourcePolicyRow, TelemetryStatsSnapshot } from "../store.ts";
import type { TelemetryViewId, TelemetryWindowId } from "./format.ts";
import type { TelemetryStudioStore } from "./studio-store.ts";
import { mergeStudioPolicies, resolvePrimaryGearLabel } from "./top-bar.tsx";

const hostDetailsStyles = css({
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
  "&:hover:not(:disabled)": { background: tokens.surface },
  "&:disabled": { opacity: 0.65, cursor: "wait" },
});

const emptyHintStyles = css({
  padding: "0.2rem 0.5rem",
  fontSize: "0.75rem",
  color: tokens.muted,
});

const VIEW_ROUTES: Record<TelemetryViewId, string> = {
  system: "/",
  issues: "/issues",
  orbs: "/",
  host: "/hosts",
  dns: "/dns",
  cloud: "/cloud",
  buckets: "/buckets",
  stream: "/stream",
  analytics: "/analytics",
  budget: "/budget",
};

export interface TelemetrySidebarProps {
  view: TelemetryViewId;
  pathname: string;
  windowId: TelemetryWindowId;
  stats: TelemetryStatsSnapshot;
  initialPolicies: SourcePolicyRow[];
  devMode: boolean;
  store?: TelemetryStudioStore;
}

export function TelemetrySidebar(handle: Handle<TelemetrySidebarProps>) {
  let simulating = false;
  useStore(handle, handle.props.store);

  handle.queueTask(() => {
    const store = handle.props.store;
    if (!store || handle.signal.aborted) return;
    store.seedPolicies(handle.props.initialPolicies);
  });

  return () => {
    const props = handle.props;
    const { view, pathname, windowId, stats, devMode, store } = props;
    const drawerOpen = Boolean(store?.mobileDrawerOpen);
    const collapsed = Boolean(store?.sidebarCollapsed);
    const policies = mergeStudioPolicies(props.initialPolicies, store);
    const primaryGear = resolvePrimaryGearLabel(policies);

    return (
      <StudioSidebarDrawer
        id="telemetry-sidebar"
        ariaLabel="Telemetry navigation"
        open={drawerOpen}
        collapsed={collapsed}
        onClose={() => store?.setMobileDrawer(false)}
      >
        <div mix={studioNavScrollStyles}>
          <div>
            <div mix={studioNavGroupTitleStyles}>Views</div>
            {(
              [
                ["system", "System", null],
                ["issues", "Issues", null],
                ["host", "Hosts", null],
                ["dns", "DNS", null],
                ["cloud", "Cloud", null],
                ["buckets", "Buckets", null],
                ["analytics", "Analytics", null],
                ["stream", "Explorer", String(stats.totalBuffered)],
                ["budget", "Budget & Archives", primaryGear],
              ] as const
            ).map(([id, label, badge]) =>
              id === "host" ? (
                <details key={id} open mix={hostDetailsStyles}>
                  <summary
                    data-active={
                      view === "host" && pathname === "/hosts"
                        ? "true"
                        : undefined
                    }
                    mix={studioNavLinkStyles}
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
                    <span mix={studioNavBadgeStyles}>{HOSTS.length}</span>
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
                          pathname === `/hosts/${h.name}` ? "true" : undefined
                        }
                        mix={studioNavLinkStyles}
                      >
                        <span mix={css({ fontFamily: tokens.font.mono })}>
                          {h.name}
                        </span>
                        <span mix={studioNavBadgeStyles}>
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
                      : undefined
                  }
                  mix={studioNavLinkStyles}
                >
                  <span>{label}</span>
                  {badge !== null ? (
                    <span mix={studioNavBadgeStyles}>{badge}</span>
                  ) : null}
                </a>
              ),
            )}
          </div>

          <div>
            <div mix={studioNavGroupTitleStyles}>Sources</div>
            {policies.length === 0 ? (
              <div mix={emptyHintStyles}>No sources yet</div>
            ) : (
              policies.map((p) => (
                <a
                  key={p.service}
                  href={`/stream?service=${encodeURIComponent(p.service)}&window=${windowId}`}
                  mix={studioNavLinkStyles}
                >
                  <span mix={css({ fontFamily: tokens.font.mono })}>
                    {p.service}
                  </span>
                  <span
                    data-source-gear={p.service}
                    mix={studioNavBadgeStyles}
                    title={`Gear: ${p.gear}`}
                  >
                    {gearShortLabel(p.gear)}
                  </span>
                </a>
              ))
            )}
          </div>

          <div>
            <div mix={studioNavGroupTitleStyles}>Sites</div>
            {stats.sites.length === 0 ? (
              <div mix={emptyHintStyles}>No sites yet</div>
            ) : (
              stats.sites.map((site) => (
                <a
                  key={site}
                  href={`/analytics?site=${encodeURIComponent(site)}&days=14`}
                  mix={studioNavLinkStyles}
                >
                  <span mix={css({ fontFamily: tokens.font.mono })}>
                    {site}
                  </span>
                  <span mix={studioNavBadgeStyles}>site</span>
                </a>
              ))
            )}
          </div>

          <div>
            <div mix={studioNavGroupTitleStyles}>Quick Lenses</div>
            <a
              href={`/stream?outcome=error&window=${windowId}`}
              mix={studioNavLinkStyles}
            >
              <span>Errors (5xx)</span>
              <span
                data-tone={stats.errorCount > 0 ? "danger" : undefined}
                mix={studioNavBadgeStyles}
              >
                {stats.errorCount}
              </span>
            </a>
            <a
              href={`/stream?outcome=degraded&window=${windowId}`}
              mix={studioNavLinkStyles}
            >
              <span>Degraded (4xx)</span>
              <span mix={studioNavBadgeStyles}>{stats.degradedCount}</span>
            </a>
            <a
              href={`/stream?kind=pageview&window=${windowId}`}
              mix={studioNavLinkStyles}
            >
              <span>Page Views</span>
            </a>
            <a
              href={`/stream?kind=vitals&window=${windowId}`}
              mix={studioNavLinkStyles}
            >
              <span>Web Vitals</span>
            </a>
            <a
              href={`/stream?kind=span&window=${windowId}`}
              mix={studioNavLinkStyles}
            >
              <span>Child Spans</span>
            </a>
          </div>
        </div>

        <div mix={studioSidebarFooterStyles}>
          <div mix={studioSidebarFooterRowStyles}>
            <button
              type="button"
              mix={[
                flushBtnStyles,
                on("click", async () => {
                  try {
                    const result = await openInfraRpc().flushToR2();
                    const msg = result.key
                      ? `Flushed ${result.flushed} event(s) to ${result.key}`
                      : "No unarchived events to flush";
                    window.location.assign(
                      `/budget?flash=${encodeURIComponent(msg)}#archives`,
                    );
                  } catch {
                    // Ignore transient flush failure
                  }
                }),
              ]}
            >
              Flush to R2 ({stats.unarchivedCount})
            </button>
            {devMode ? (
              <button
                id="telemetry-simulate-btn"
                type="button"
                disabled={simulating}
                title="Send a test burst of sample events"
                mix={[
                  flushBtnStyles,
                  on("click", async (_event, signal) => {
                    simulating = true;
                    handle.update();
                    try {
                      await openInfraRpc().simulateEvent();
                      store?.requestTopologyRefresh();
                    } catch {
                      // Ignore aborted or transient dev simulate error
                    } finally {
                      if (!signal.aborted) {
                        simulating = false;
                        handle.update();
                      }
                    }
                  }),
                ]}
              >
                {simulating ? "Sending…" : "Simulate"}
              </button>
            ) : null}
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
      </StudioSidebarDrawer>
    );
  };
}
