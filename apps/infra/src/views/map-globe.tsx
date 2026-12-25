import { GEO_ATTRIBUTION } from "../geo.ts";
import { EDGE_HOST, HOSTS } from "../hosts.gen.ts";
import { Badge, Inline, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle, unsafeHTML } from "remix/component";
import type {
  TelemetryGeoPulse,
  TelemetryTopologySnapshot,
  VisitorPlace,
} from "../store.ts";
import { expandablePaneStyles, PaneExpandButton } from "./shell.tsx";

const mapGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(20rem, 1fr) minmax(24rem, 1.35fr)",
  gap: "0.9rem",
  alignItems: "stretch",
  "@media (max-width: 64rem)": {
    gridTemplateColumns: "1fr",
  },
});

const globeCardStyles = css({
  background: "#0d1017",
  color: "#f4f2ed",
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  padding: "0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.65rem",
  position: "relative",
  overflow: "hidden",
  "&[data-expanded='true']": {
    padding: "1.1rem 1.25rem",
  },
});

const globeStageStyles = css({
  position: "relative",
  width: "100%",
  flex: "1 1 auto",
  minHeight: "17rem",
  display: "grid",
  placeItems: "center",
  "[data-pane='globe'][data-expanded='true'] &": {
    minHeight: 0,
  },
});

const globeCanvasWrapStyles = css({
  position: "relative",
  width: "min(100%, 25rem)",
  aspectRatio: "1 / 1",
  "[data-pane='globe'][data-expanded='true'] &": {
    width: "min(100%, calc(100dvh - 14rem), 42rem)",
  },
});

const globeCanvasStyles = css({
  width: "100%",
  height: "100%",
  display: "block",
  cursor: "grab",
  "&:active": { cursor: "grabbing" },
});

const calloutListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.35rem",
  minHeight: "1.6rem",
});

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

export interface TopologyPaneProps {
  topology: { nodes: unknown[]; edges: unknown[] };
  title: string;
  subtitle: string;
  tall?: boolean;
}

/** The draggable topology canvas, driven by the client's `initTopology`. */
export function TopologyPane(handle: Handle<TopologyPaneProps>) {
  return () => {
    const { topology, title, subtitle, tall } = handle.props;
    return (
      <section
        data-pane="topology"
        data-expanded="false"
        mix={[
          topoCardStyles,
          expandablePaneStyles,
          tall ? tallPaneStyles : null,
        ]}
      >
        <div mix={topoHeaderStyles}>
          <div>
            <strong mix={css({ fontSize: "0.86rem" })}>{title}</strong>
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
                {`${topology.nodes.length} nodes · ${topology.edges.length} edges`}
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
            <PaneExpandButton paneId="topology" label={title} tone="light" />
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

        {topology.nodes.length === 0 && (
          <Text tone="muted">
            No traced requests yet. Browse a site or click{" "}
            <strong>Simulate</strong> in the sidebar.
          </Text>
        )}

        <script
          id="telemetry-initial-topology"
          type="application/json"
          innerHTML={unsafeHTML(
            JSON.stringify(topology).replaceAll("<", "\\u003c"),
          )}
        />
      </section>
    );
  };
}

const placeRowStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr auto auto",
  gap: "0.2rem 0.8rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: "#cbd5e1",
  "& span:nth-child(3n+2), & span:nth-child(3n)": {
    textAlign: "right",
    color: "#9aa2b1",
  },
});

const placeName = (p: VisitorPlace) =>
  [p.city, p.country].filter(Boolean).join(", ") || "Unknown";

export interface TelemetryMapGlobeViewProps {
  topology: TelemetryTopologySnapshot;
  pulses: TelemetryGeoPulse[];
  places: VisitorPlace[];
  windowLabel: string;
  devMode?: boolean;
}

export function TelemetryMapGlobeView(
  handle: Handle<TelemetryMapGlobeViewProps>,
) {
  return () => {
    const { topology, pulses, places, windowLabel } = handle.props;
    const edge = HOSTS.find((h) => h.name === EDGE_HOST)?.coords ?? null;
    const visitors = places.reduce((n, p) => n + p.visitors, 0);
    return (
      <Stack mix={css({ gap: "0.9rem" })}>
        <Inline
          mix={css({
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.5rem",
          })}
        >
          <Inline mix={css({ alignItems: "center", gap: "0.5rem" })}>
            <strong mix={css({ fontSize: "0.95rem" })}>
              Traffic Globe & Topology
            </strong>
            <Badge>Live WebGL · Cap&apos;n Web</Badge>
          </Inline>
          <Inline
            mix={css({
              gap: "0.75rem",
              fontFamily: tokens.font.mono,
              fontSize: "0.7rem",
              color: tokens.muted,
            })}
          >
            <span>
              <span style={{ color: "#10b981" }}>●</span> pageview
            </span>
            <span>
              <span style={{ color: "#3b82f6" }}>●</span> rpc / edit
            </span>
            <span>
              <span style={{ color: "#f59e0b" }}>●</span> degraded
            </span>
            <span>
              <span style={{ color: "#ef4444" }}>●</span> error
            </span>
          </Inline>
        </Inline>

        <div mix={mapGridStyles}>
          <section
            data-pane="globe"
            data-expanded="false"
            mix={[globeCardStyles, expandablePaneStyles]}
          >
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: "0.5rem",
              })}
            >
              <div>
                <strong mix={css({ fontSize: "0.86rem", color: "#f4f2ed" })}>
                  Visitors
                </strong>
                <div
                  mix={css({
                    fontFamily: tokens.font.mono,
                    fontSize: "0.7rem",
                    color: "#9aa2b1",
                  })}
                >
                  {`Where requests to ${EDGE_HOST} came from, last ${windowLabel} · drag to spin`}
                </div>
              </div>
              <Inline mix={css({ alignItems: "center", gap: "0.45rem" })}>
                <span
                  id="telemetry-globe-counter"
                  mix={css({
                    fontFamily: tokens.font.mono,
                    fontSize: "0.72rem",
                    color: "#93c5fd",
                  })}
                >
                  {`${visitors} IPs · ${places.length} places`}
                </span>
                <PaneExpandButton paneId="globe" label="Visitors" tone="dark" />
              </Inline>
            </Inline>

            <div id="telemetry-globe-stage" mix={globeStageStyles}>
              <div mix={globeCanvasWrapStyles}>
                <canvas
                  id="telemetry-globe"
                  width={640}
                  height={640}
                  mix={globeCanvasStyles}
                  aria-label="Live global traffic 3D globe"
                />
              </div>
            </div>

            <div
              id="telemetry-globe-callouts"
              mix={calloutListStyles}
              aria-live="polite"
            />

            {places.length > 0 && (
              <div mix={placeRowStyles}>
                <span>Place</span>
                <span>IPs</span>
                <span>Requests</span>
                {places
                  .slice(0, 8)
                  .flatMap((p) => [
                    <span key={`${p.lat},${p.lng}:n`}>{placeName(p)}</span>,
                    <span key={`${p.lat},${p.lng}:v`}>{p.visitors}</span>,
                    <span key={`${p.lat},${p.lng}:r`}>{p.requests}</span>,
                  ])}
              </div>
            )}

            <a
              href={GEO_ATTRIBUTION.href}
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.65rem",
                color: "#6b7280",
                textDecoration: "none",
                alignSelf: "flex-end",
              })}
            >
              {GEO_ATTRIBUTION.text}
            </a>

            <script
              id="telemetry-initial-places"
              type="application/json"
              innerHTML={unsafeHTML(
                JSON.stringify({ edge, places }).replaceAll("<", "\\u003c"),
              )}
            />

            <script
              id="telemetry-initial-pulses"
              type="application/json"
              innerHTML={unsafeHTML(
                JSON.stringify(pulses).replaceAll("<", "\\u003c"),
              )}
            />
          </section>

          <TopologyPane
            topology={topology}
            title="Infrastructure Topology Map"
            subtitle="OTLP span graph · drag nodes to move, scroll to zoom"
          />
        </div>
      </Stack>
    );
  };
}
