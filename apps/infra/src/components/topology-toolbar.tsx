import { Badge } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { PaneExpandButton } from "./pane-expand.tsx";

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

export interface TopologyHeaderToolbarProps {
  title: string;
  subtitle: string;
  nodeCount: number;
  edgeCount: number;
  zoomPct: number;
  expanded: boolean;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onToggleExpand: () => void;
}

export function TopologyHeaderToolbar(
  handle: Handle<TopologyHeaderToolbarProps>,
) {
  return () => {
    const p = handle.props;
    return (
      <div mix={topoHeaderStyles}>
        <div>
          <strong mix={css({ fontSize: "0.86rem" })}>{p.title}</strong>
          <div
            mix={css({
              fontFamily: tokens.font.mono,
              fontSize: "0.7rem",
              color: tokens.muted,
            })}
          >
            {p.subtitle}
          </div>
        </div>
        <div mix={topoToolbarStyles}>
          <Badge>
            <span id="telemetry-topo-counts">
              {`${p.nodeCount} nodes · ${p.edgeCount} edges`}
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
              title="Fit topology to view (0)"
              mix={[topoToolBtnStyles, on("click", () => p.onFit())]}
            >
              Fit
            </button>
            <button
              type="button"
              id="telemetry-topo-zoom-out"
              aria-label="Zoom out"
              title="Zoom out (-)"
              mix={[topoToolBtnStyles, on("click", () => p.onZoomOut())]}
            >
              −
            </button>
            <span id="telemetry-topo-zoom-pct" mix={topoZoomLabelStyles}>
              {`${p.zoomPct}%`}
            </span>
            <button
              type="button"
              id="telemetry-topo-zoom-in"
              aria-label="Zoom in"
              title="Zoom in (+)"
              mix={[topoToolBtnStyles, on("click", () => p.onZoomIn())]}
            >
              +
            </button>
            <button
              type="button"
              id="telemetry-topo-reset"
              title="Reset dragged node layout"
              mix={[topoToolBtnStyles, on("click", () => p.onReset())]}
            >
              Reset
            </button>
          </div>
          <PaneExpandButton
            paneId="topology"
            label={p.title}
            tone="light"
            expanded={p.expanded}
            onToggle={p.onToggleExpand}
          />
        </div>
      </div>
    );
  };
}
