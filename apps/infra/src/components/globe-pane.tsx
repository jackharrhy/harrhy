import { useStore } from "@harrhy/orbit/remix";
import { Inline } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle } from "remix/component";
import { GEO_ATTRIBUTION } from "../geo.ts";
import { EDGE_HOST } from "../hosts.gen.ts";
import type { TelemetryGeoPulse, VisitorPlace } from "../store.ts";
import { mountCobeGlobe, type GlobeCameraRef } from "./globe-engine.ts";
import { expandablePaneStyles, PaneExpandButton } from "./pane-expand.tsx";
import type { TelemetryStudioStore } from "./studio-store.ts";
import { pulseHex } from "./topology-layout.ts";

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

const calloutPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  maxWidth: "100%",
  padding: "0.18rem 0.5rem",
  borderRadius: "999px",
  background: "rgba(255, 255, 255, 0.07)",
  border: "1px solid rgba(255, 255, 255, 0.14)",
  fontFamily: tokens.font.mono,
  fontSize: "0.68rem",
  color: "#e5e7eb",
  overflow: "hidden",
});

const calloutDotStyles = css({
  flexShrink: 0,
  width: "6px",
  height: "6px",
  borderRadius: "99px",
});

const calloutLabelStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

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

function formatGlobeCalloutLabel(p: TelemetryGeoPulse): string {
  return [
    p.siteId || p.service,
    p.path,
    p.city ? `${p.city} → ${p.colo}` : p.colo,
  ]
    .filter(Boolean)
    .join(" · ");
}

function placeName(p: VisitorPlace): string {
  return [p.city, p.country].filter(Boolean).join(", ") || "Unknown";
}

export interface TelemetryGlobePaneProps {
  edge: [number, number] | null;
  places: VisitorPlace[];
  initialPulses: TelemetryGeoPulse[];
  windowLabel: string;
  store?: TelemetryStudioStore;
}

export function TelemetryGlobePane(handle: Handle<TelemetryGlobePaneProps>) {
  let pulses = [...handle.props.initialPulses];
  const camera: GlobeCameraRef = {
    phi: 1.85,
    theta: 0.28,
    dragging: false,
  };
  let pointerX = 0;
  let pointerY = 0;
  let lastExpanded = false;
  let forceResize: (() => void) | null = null;

  useStore(handle, handle.props.store);

  handle.queueTask(() => {
    const store = handle.props.store;
    if (!store || handle.signal.aborted) return;

    store.addEventListener(
      "pulses",
      (event) => {
        if (event.detail.length === 0) return;
        pulses = [...event.detail, ...pulses].slice(0, 64);
        handle.update();
      },
      { signal: handle.signal },
    );
  });

  return () => {
    const { places, windowLabel, store } = handle.props;
    const isExpanded = store?.expandedPaneId === "globe";
    if (isExpanded !== lastExpanded) {
      lastExpanded = isExpanded;
      handle.queueTask(() => forceResize?.());
    }

    const visitors = places.reduce((n, p) => n + p.visitors, 0);
    const latestCallouts = pulses.slice(0, 5);

    return (
      <section
        data-pane="globe"
        data-expanded={String(isExpanded)}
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
            <PaneExpandButton
              paneId="globe"
              label="Visitors"
              tone="dark"
              expanded={isExpanded}
              onToggle={() => store?.togglePane("globe")}
            />
          </Inline>
        </Inline>

        <div id="telemetry-globe-stage" mix={globeStageStyles}>
          <div mix={globeCanvasWrapStyles}>
            <canvas
              id="telemetry-globe"
              width={640}
              height={640}
              aria-label="Live global traffic 3D globe"
              mix={[
                globeCanvasStyles,
                ref((canvas, signal) => {
                  const engine = mountCobeGlobe(canvas, signal, camera, () => ({
                    edge: handle.props.edge,
                    places: handle.props.places,
                    pulses,
                  }));
                  forceResize = engine.resize;
                  signal.addEventListener(
                    "abort",
                    () => {
                      forceResize = null;
                    },
                    { once: true },
                  );
                }),
                on("pointerdown", (e) => {
                  camera.dragging = true;
                  pointerX = e.clientX;
                  pointerY = e.clientY;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }),
                on("pointermove", (e) => {
                  if (!camera.dragging) return;
                  const dx = e.clientX - pointerX;
                  const dy = e.clientY - pointerY;
                  pointerX = e.clientX;
                  pointerY = e.clientY;
                  camera.phi += dx * 0.008;
                  camera.theta = Math.max(
                    -0.9,
                    Math.min(1.1, camera.theta + dy * 0.006),
                  );
                }),
                on("pointerup", () => {
                  camera.dragging = false;
                }),
                on("pointercancel", () => {
                  camera.dragging = false;
                }),
              ]}
            />
          </div>
        </div>

        <div
          id="telemetry-globe-callouts"
          mix={calloutListStyles}
          aria-live="polite"
        >
          {latestCallouts.map((p) => {
            const label = formatGlobeCalloutLabel(p);
            return (
              <span key={p.id} title={label} mix={calloutPillStyles}>
                <span
                  mix={calloutDotStyles}
                  style={{ background: pulseHex(p) }}
                />
                <span mix={calloutLabelStyles}>{label}</span>
              </span>
            );
          })}
        </div>

        {places.length > 0 ? (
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
        ) : null}

        <a
          href={GEO_ATTRIBUTION.href}
          target="_blank"
          rel="noopener noreferrer"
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
      </section>
    );
  };
}
