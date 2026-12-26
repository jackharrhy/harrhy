import { Badge, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle, unsafeHTML } from "remix/component";
import type { SystemSnapshot } from "../system.ts";
import { expandablePaneStyles, PaneExpandButton } from "./shell.tsx";

const topoCardStyles = css({
  background: tokens.surface,
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  padding: "0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.65rem",
  minWidth: 0,
  "&[data-expanded='true']": {
    padding: "1rem 1.15rem",
  },
});

const topoHeaderStyles = css({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  flexWrap: "wrap",
  gap: "0.5rem",
});

const topoToolbarStyles = css({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "0.4rem",
});

const topoControlGroupStyles = css({
  display: "inline-flex",
  alignItems: "center",
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  overflow: "hidden",
  background: tokens.canvas,
});

const topoToolBtnStyles = css({
  appearance: "none",
  border: "none",
  borderRight: `1px solid ${tokens.border}`,
  background: "transparent",
  color: tokens.ink,
  padding: "0.2rem 0.48rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.69rem",
  lineHeight: 1.2,
  cursor: "pointer",
  "&:last-child": { borderRight: "none" },
  "&:hover": { background: tokens.surface },
});

const topoZoomLabelStyles = css({
  padding: "0.2rem 0.42rem",
  borderRight: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.mono,
  fontSize: "0.67rem",
  color: tokens.muted,
  minWidth: "2.75rem",
  textAlign: "center",
  userSelect: "none",
});

const topoViewportStyles = css({
  position: "relative",
  flex: "1 1 auto",
  minHeight: "25rem",
  width: "100%",
  overflow: "clip",
  touchAction: "none",
  backgroundColor: tokens.canvas,
  backgroundImage:
    "radial-gradient(circle, rgba(111, 106, 98, 0.24) 1px, transparent 1px)",
  backgroundSize: "24px 24px",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  cursor: "grab",
  outline: "none",
  "&[data-panning='true']": { cursor: "grabbing" },
  "&:focus-visible": { outline: `2px solid ${tokens.accent}` },
});

const topoWorldStyles = css({
  position: "absolute",
  inset: 0,
  transformOrigin: "0 0",
  willChange: "transform",
});

const topoLayerStyles = css({
  position: "absolute",
  inset: 0,
  pointerEvents: "none",
});

const topoEdgesSvgStyles = css({
  position: "absolute",
  top: 0,
  left: 0,
  overflow: "visible",
  pointerEvents: "none",
});

const topoHintStyles = css({
  position: "absolute",
  left: "0.55rem",
  bottom: "0.5rem",
  zIndex: 3,
  pointerEvents: "none",
  padding: "0.18rem 0.45rem",
  borderRadius: "4px",
  background: "rgba(255, 255, 255, 0.86)",
  border: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.mono,
  fontSize: "0.65rem",
  color: tokens.muted,
});

const tallPaneStyles = css({
  minHeight: "calc(100dvh - 7.5rem)",
});

/** Home: every node in the Lean model, with this window's traffic on top. */
export function SystemView(handle: Handle<{ system: SystemSnapshot }>) {
  return () => {
    const { system } = handle.props;
    const active = system.nodes.filter((n) => n.requests > 0).length;
    const subtitle = `${system.nodes.length} nodes from the model · ${active} active in this window · click an Orb to open it`;
    return (
      <section
        data-pane="topology"
        data-expanded="false"
        mix={[topoCardStyles, expandablePaneStyles, tallPaneStyles]}
      >
        <div mix={topoHeaderStyles}>
          <div>
            <strong mix={css({ fontSize: "0.86rem" })}>System</strong>
            <div
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.7rem",
                color: tokens.muted,
              })}
            >
              {subtitle}
            </div>
          </div>
          <div mix={topoToolbarStyles}>
            <Badge>
              <span id="telemetry-topo-counts">
                {`${system.nodes.length} nodes · ${system.edges.length} edges`}
              </span>
            </Badge>
            <div
              mix={topoControlGroupStyles}
              role="group"
              aria-label="Topology canvas controls"
            >
              <button
                type="button"
                id="telemetry-topo-fit"
                mix={topoToolBtnStyles}
                title="Fit topology to view (0)"
              >
                Fit
              </button>
              <button
                type="button"
                id="telemetry-topo-zoom-out"
                mix={topoToolBtnStyles}
                aria-label="Zoom out"
                title="Zoom out (-)"
              >
                −
              </button>
              <span id="telemetry-topo-zoom-pct" mix={topoZoomLabelStyles}>
                100%
              </span>
              <button
                type="button"
                id="telemetry-topo-zoom-in"
                mix={topoToolBtnStyles}
                aria-label="Zoom in"
                title="Zoom in (+)"
              >
                +
              </button>
              <button
                type="button"
                id="telemetry-topo-reset"
                mix={topoToolBtnStyles}
                title="Reset dragged node layout"
              >
                Reset
              </button>
            </div>
            <PaneExpandButton paneId="topology" label="System" tone="light" />
          </div>
        </div>

        <div
          id="telemetry-topology-viewport"
          role="region"
          aria-label="Interactive infrastructure topology canvas"
          tabIndex={0}
          mix={topoViewportStyles}
        >
          <div id="telemetry-topology-world" mix={topoWorldStyles}>
            <div id="telemetry-topology-tiers" mix={topoLayerStyles} />
            <svg
              id="telemetry-topology-edges"
              width="1"
              height="1"
              aria-hidden="true"
              mix={topoEdgesSvgStyles}
            />
            <div id="telemetry-topology-nodes" mix={topoLayerStyles} />
          </div>
          <div mix={topoHintStyles}>
            Drag canvas to pan · Scroll / pinch to zoom · Drag any node ·
            Double-click to fit
          </div>
        </div>

        {system.nodes.length === 0 && (
          <Text tone="muted">
            No traced requests yet. Browse a site or click{" "}
            <strong>Simulate</strong> in the sidebar.
          </Text>
        )}

        <script
          id="telemetry-initial-topology"
          type="application/json"
          innerHTML={unsafeHTML(
            JSON.stringify(system).replaceAll("<", "\\u003c"),
          )}
        />
      </section>
    );
  };
}
