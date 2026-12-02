import { Badge, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type RemixNode, unsafeHTML } from "remix/component";
import type { TelemetryGeoPulse, TelemetryTopologySnapshot } from "../store.ts";

const mapGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(20rem, 1fr) minmax(22rem, 1.25fr)",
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
});

const globeStageStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "1 / 1",
  maxWidth: "28rem",
  margin: "0 auto",
  display: "grid",
  placeItems: "center",
});

const globeCanvasStyles = css({
  width: "100%",
  height: "100%",
  cursor: "grab",
  "&:active": { cursor: "grabbing" },
});

const calloutListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.35rem",
  minHeight: "1.6rem",
});

const topoWrapStyles = css({
  width: "100%",
  minHeight: "23rem",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  overflow: "auto",
  position: "relative",
});

export function renderTelemetryMapGlobeView(props: {
  topology: TelemetryTopologySnapshot;
  pulses: TelemetryGeoPulse[];
  devMode?: boolean;
}): RemixNode {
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
            Live Traffic Globe & Infrastructure Topology
          </strong>
          <Badge>cobe v2 WebGL · Cap&apos;n Web live stream</Badge>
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
        <section mix={globeCardStyles}>
          <Inline
            mix={css({ justifyContent: "space-between", alignItems: "center" })}
          >
            <div>
              <strong mix={css({ fontSize: "0.86rem", color: "#f4f2ed" })}>
                Global Edge Traffic
              </strong>
              <div
                mix={css({
                  fontFamily: tokens.font.mono,
                  fontSize: "0.7rem",
                  color: "#9aa2b1",
                })}
              >
                Visitor city → Cloudflare colo arcs · drag to spin
              </div>
            </div>
            <span
              id="telemetry-globe-counter"
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.72rem",
                color: "#93c5fd",
              })}
            >
              {`${props.pulses.length} pulses`}
            </span>
          </Inline>

          <div mix={globeStageStyles}>
            <canvas
              id="telemetry-globe"
              width={640}
              height={640}
              mix={globeCanvasStyles}
              aria-label="Live global traffic 3D globe"
            />
          </div>

          <div
            id="telemetry-globe-callouts"
            mix={calloutListStyles}
            aria-live="polite"
          />

          <script
            id="telemetry-initial-pulses"
            type="application/json"
            innerHTML={unsafeHTML(
              JSON.stringify(props.pulses).replaceAll("<", "\\u003c"),
            )}
          />
        </section>

        <Panel>
          <Stack mix={css({ gap: "0.65rem", height: "100%" })}>
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "center",
              })}
            >
              <div>
                <strong mix={css({ fontSize: "0.86rem" })}>
                  Infrastructure Topology Map
                </strong>
                <div
                  mix={css({
                    fontFamily: tokens.font.mono,
                    fontSize: "0.7rem",
                    color: tokens.muted,
                  })}
                >
                  Derived live from OTLP parent→child span edges (Edge → Hub →
                  Orbs → R2 / PDS)
                </div>
              </div>
              <Badge>{`${props.topology.nodes.length} nodes · ${props.topology.edges.length} edges`}</Badge>
            </Inline>

            <div mix={topoWrapStyles}>
              <svg
                id="telemetry-topology"
                viewBox="0 0 880 400"
                width="100%"
                height="400"
                role="img"
                aria-label="Live infrastructure service dependency topology"
                mix={css({
                  display: "block",
                  width: "100%",
                  minHeight: "380px",
                })}
              />
            </div>

            {props.topology.nodes.length === 0 && (
              <Text tone="muted">
                Waiting for traced requests. Browse TeaCMS or click{" "}
                <strong>Simulate</strong> in the sidebar to populate live span
                edges.
              </Text>
            )}

            <script
              id="telemetry-initial-topology"
              type="application/json"
              innerHTML={unsafeHTML(
                JSON.stringify(props.topology).replaceAll("<", "\\u003c"),
              )}
            />
          </Stack>
        </Panel>
      </div>
    </Stack>
  );
}
