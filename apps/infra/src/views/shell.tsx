import { Button, Notice } from "@harrhy/ui/native";
import { StudioAccessDenied, StudioDocument } from "@harrhy/ui/studio";
import {
  composeTheme,
  densityOverrides,
  graphiteTheme,
  tokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { renderToString } from "remix/component/server";
import { createHtmlResponse } from "remix/response/html";
import { OutcomeBadge } from "../components/events-table.tsx";
import {
  formatBytes,
  formatDuration,
  formatIsoShort,
  parseWindowId,
  WINDOW_IDS,
  WINDOW_MS,
  type TelemetryViewId,
  type TelemetryWindowId,
} from "../components/format.ts";
import { TelemetryOverlays } from "../components/inspector-drawer.tsx";
import { TelemetryIsland } from "../components/island.tsx";
import {
  TelemetrySidebar,
  type TelemetrySidebarProps,
} from "../components/sidebar.tsx";
import {
  TelemetryTopBar,
  type TelemetryTopBarProps,
} from "../components/top-bar.tsx";
import type {
  SourcePolicyRow,
  TelemetryBudgetSnapshot,
  TelemetryStatsSnapshot,
} from "../store.ts";
import {
  DomainSwitcher,
  resolveDomainSwitcherData,
} from "./domain-switcher.tsx";

export {
  formatBytes,
  formatDuration,
  formatIsoShort,
  OutcomeBadge,
  parseWindowId,
  WINDOW_MS,
  type TelemetryWindowId,
};

const compactTheme = composeTheme(graphiteTheme, densityOverrides.compact);

const workspaceRowStyles = css({
  flex: 1,
  minHeight: 0,
  position: "relative",
  display: "flex",
});

const mainWorkspaceStyles = css({
  flex: 1,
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

function buildWindowHrefs(
  view: TelemetryViewId,
  requestUrl?: URL,
): Record<TelemetryWindowId, string> {
  const baseRoute = VIEW_ROUTES[view];
  const out = {} as Record<TelemetryWindowId, string>;
  for (const w of WINDOW_IDS) {
    if (!requestUrl) {
      out[w] = `${baseRoute}?window=${w}`;
      continue;
    }
    const next = new URL(requestUrl.href);
    next.searchParams.set("window", w);
    next.searchParams.delete("flash");
    next.searchParams.delete("since");
    next.searchParams.delete("until");
    out[w] = `${next.pathname}${next.search}`;
  }
  return out;
}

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

export function TelemetryShell(handle: Handle<TelemetryShellProps>) {
  return () => {
    const props = handle.props;
    const { view, windowId, stats, budget, policies } = props;
    const domain = resolveDomainSwitcherData("infra", props.requestUrl);

    const topBarProps: TelemetryTopBarProps = {
      crumb: props.crumb ?? VIEW_LABELS[view].toLowerCase(),
      windowId,
      windowHrefs: buildWindowHrefs(view, props.requestUrl),
      databaseSizeBytes: budget.databaseSizeBytes,
      initialPolicies: policies,
      currentDomain: domain.currentDomain,
      domainItems: domain.items,
    };

    const sidebarProps: TelemetrySidebarProps = {
      view,
      pathname: props.requestUrl?.pathname ?? VIEW_ROUTES[view],
      windowId,
      stats,
      initialPolicies: policies,
      devMode: Boolean(props.devMode),
    };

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
        <TelemetryIsland kind="topbar" props={topBarProps}>
          <TelemetryTopBar {...topBarProps} />
        </TelemetryIsland>

        <div id="telemetry-workspace" mix={workspaceRowStyles}>
          <TelemetryIsland kind="sidebar" props={sidebarProps}>
            <TelemetrySidebar {...sidebarProps} />
          </TelemetryIsland>

          <main mix={mainWorkspaceStyles}>
            <div mix={mainScrollStyles}>
              {props.flash ? (
                <div mix={css({ marginBottom: "0.85rem" })}>
                  <Notice tone="neutral">{props.flash}</Notice>
                </div>
              ) : null}
              {props.children}
            </div>

            <TelemetryIsland kind="overlays">
              <TelemetryOverlays />
            </TelemetryIsland>
          </main>
        </div>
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
  return createHtmlResponse(await renderToString(node), {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
