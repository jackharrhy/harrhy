import {
  mountDataIslands,
  readJsonScript,
  runClientBoot,
} from "@harrhy/orbit/remix";
import {
  TelemetryEventsPane,
  type TelemetryEventsPaneProps,
} from "./events-table.tsx";
import {
  TelemetryGlobePane,
  type TelemetryGlobePaneProps,
} from "./globe-pane.tsx";
import { TelemetryOverlays } from "./inspector-drawer.tsx";
import type { TelemetryIslandKind } from "./island.tsx";
import {
  TelemetryPolicyList,
  type TelemetryPolicyListProps,
} from "./policy-card.tsx";
import { TelemetrySidebar, type TelemetrySidebarProps } from "./sidebar.tsx";
import { TelemetryStudioStore } from "./studio-store.ts";
import { TelemetryTopBar, type TelemetryTopBarProps } from "./top-bar.tsx";
import {
  TelemetryTopologyBoard,
  type TelemetryTopologyBoardProps,
} from "./topology-board.tsx";
import {
  TelemetryWaterfallPane,
  type TelemetryWaterfallPaneProps,
} from "./waterfall-pane.tsx";

function readSiblingProps<T>(
  host: HTMLElement,
  kind: TelemetryIslandKind,
): T | null {
  const next = host.nextElementSibling;
  if (
    !(next instanceof HTMLScriptElement) ||
    next.dataset.telemetryProps !== kind
  ) {
    return null;
  }
  return readJsonScript<T>(next);
}

export function bootTelemetryStudio(): () => void {
  return runClientBoot(() => {
    const store = new TelemetryStudioStore();
    const disposeIslands = mountDataIslands(
      "[data-telemetry-island]",
      (host) => {
        const kind = host.dataset.telemetryIsland as
          | TelemetryIslandKind
          | undefined;
        if (!kind) return null;
        if (kind === "overlays") {
          return <TelemetryOverlays store={store} />;
        }
        const props = readSiblingProps(host, kind);
        if (!props) return null;
        switch (kind) {
          case "topbar":
            return (
              <TelemetryTopBar
                {...(props as TelemetryTopBarProps)}
                store={store}
              />
            );
          case "sidebar":
            return (
              <TelemetrySidebar
                {...(props as TelemetrySidebarProps)}
                store={store}
              />
            );
          case "topology":
            return (
              <TelemetryTopologyBoard
                {...(props as TelemetryTopologyBoardProps)}
                store={store}
              />
            );
          case "globe":
            return (
              <TelemetryGlobePane
                {...(props as TelemetryGlobePaneProps)}
                store={store}
              />
            );
          case "events-pane":
            return (
              <TelemetryEventsPane
                {...(props as TelemetryEventsPaneProps)}
                store={store}
              />
            );
          case "waterfall-pane":
            return (
              <TelemetryWaterfallPane
                {...(props as TelemetryWaterfallPaneProps)}
                store={store}
              />
            );
          case "policy-list":
            return (
              <TelemetryPolicyList
                {...(props as TelemetryPolicyListProps)}
                store={store}
              />
            );
        }
      },
    );
    store.connect();

    return () => {
      disposeIslands();
      store.dispose();
    };
  });
}
