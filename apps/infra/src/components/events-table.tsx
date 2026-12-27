import { useStore } from "@harrhy/orbit/remix";
import { Badge, Inline, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import type { TelemetryEventRow } from "../otlp.ts";
import { formatDuration, formatIsoShort } from "@harrhy/orbit/std";
import { expandablePaneStyles, PaneExpandButton } from "./pane-expand.tsx";
import type { TelemetryStudioStore } from "./studio-store.ts";

const outcomeErrorStyles = css({ background: "#fde8e8", color: "#9b1c1c" });
const outcomeDegradedStyles = css({ background: "#fef3c7", color: "#92400e" });
const outcomeOkStyles = css({ background: "#e6f4ea", color: "#137333" });

export function OutcomeBadge(handle: Handle<{ outcome: string }>) {
  return () => {
    const { outcome } = handle.props;
    const toneMix =
      outcome === "error"
        ? outcomeErrorStyles
        : outcome === "degraded"
          ? outcomeDegradedStyles
          : outcomeOkStyles;
    return <Badge mix={toneMix}>{outcome || "ok"}</Badge>;
  };
}

export const tableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  lineHeight: 1.4,
  "& th, & td": {
    textAlign: "left",
    padding: "0.38rem 0.4rem",
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "middle",
  },
  "& th": {
    color: tokens.muted,
    fontFamily: tokens.font.ui,
    fontSize: "0.67rem",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    fontWeight: 600,
    whiteSpace: "nowrap",
    background: tokens.canvas,
  },
  "& tbody tr": {
    cursor: "pointer",
  },
  "& tbody tr:hover": {
    background: tokens.canvas,
  },
});

const eventsSectionStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  padding: "0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.5rem",
});

const serviceCellStyles = css({
  maxWidth: "10rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const opCellStyles = css({
  maxWidth: "15rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const subRouteStyles = css({
  color: tokens.muted,
  fontSize: "0.69rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

const subErrorStyles = css({
  color: tokens.danger,
  fontSize: "0.69rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

const nowrapStyles = css({ whiteSpace: "nowrap" });

interface EventsTableProps {
  events: readonly TelemetryEventRow[];
  onInspect?: (title: string, traceId: string, rawJson: string) => void;
}

function EventsTable(handle: Handle<EventsTableProps>) {
  return () => {
    const { events, onInspect } = handle.props;
    return (
      <div mix={css({ overflow: "auto", flex: "1 1 auto", minHeight: 0 })}>
        <table mix={tableStyles}>
          <thead>
            <tr>
              <th>Time (UTC)</th>
              <th>Outcome</th>
              <th>Kind</th>
              <th>Service</th>
              <th>Operation / Route</th>
              <th>Duration</th>
              <th>Site / Geo</th>
              <th>Trace</th>
            </tr>
          </thead>
          <tbody id="telemetry-stream-body">
            {events.map((ev) => {
              const title = `${ev.service} · ${ev.operation}`;
              return (
                <tr
                  key={ev.id}
                  data-event-row="true"
                  mix={
                    onInspect
                      ? on("click", () =>
                          onInspect(title, ev.trace_id, ev.raw_json),
                        )
                      : undefined
                  }
                >
                  <td mix={nowrapStyles} title={formatIsoShort(ev.ts)}>
                    {formatIsoShort(ev.ts).slice(11)}
                  </td>
                  <td>
                    <OutcomeBadge outcome={ev.outcome} />
                  </td>
                  <td>
                    <Badge>{ev.event_kind}</Badge>
                  </td>
                  <td
                    mix={serviceCellStyles}
                    title={
                      ev.peer_service
                        ? `${ev.service} → ${ev.peer_service}`
                        : ev.service
                    }
                  >
                    {ev.service}
                    {ev.peer_service ? (
                      <span mix={css({ color: tokens.muted })}>
                        {` → ${ev.peer_service}`}
                      </span>
                    ) : null}
                  </td>
                  <td mix={opCellStyles}>
                    <div>{ev.operation}</div>
                    {ev.http_route || ev.http_status ? (
                      <div mix={subRouteStyles}>
                        {[
                          ev.http_method,
                          ev.http_route,
                          ev.http_status ? String(ev.http_status) : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      </div>
                    ) : null}
                    {ev.error_message ? (
                      <div mix={subErrorStyles}>
                        {ev.error_type ? `${ev.error_type}: ` : ""}
                        {ev.error_message}
                      </div>
                    ) : null}
                  </td>
                  <td mix={nowrapStyles}>{formatDuration(ev.duration_ms)}</td>
                  <td mix={nowrapStyles}>
                    {[ev.site_id, ev.geo_colo, ev.geo_country]
                      .filter(Boolean)
                      .join(" · ") || "-"}
                  </td>
                  <td mix={nowrapStyles}>
                    {ev.trace_id ? (
                      <a
                        href={`/traces/${encodeURIComponent(ev.trace_id)}`}
                        mix={on("click", (e) => e.stopPropagation())}
                      >
                        {ev.trace_id.slice(0, 8)}…
                      </a>
                    ) : (
                      "-"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };
}

export interface TelemetryEventsPaneProps {
  initialEvents: TelemetryEventRow[];
  liveStream?: boolean;
  expandable?: boolean;
  paneId?: string;
  store?: TelemetryStudioStore;
}

export function TelemetryEventsPane(handle: Handle<TelemetryEventsPaneProps>) {
  let rows = [...handle.props.initialEvents];
  const knownIds = new Set(rows.map((r) => r.id));
  let seenInitialRecent = false;

  useStore(handle, handle.props.store, () => {
    const store = handle.props.store;
    if (!store) return;
    if (handle.props.liveStream && store.recentEvents) {
      if (!seenInitialRecent) {
        seenInitialRecent = true;
        for (const r of store.recentEvents) knownIds.add(r.id);
      } else {
        const fresh = store.recentEvents.filter((r) => !knownIds.has(r.id));
        if (fresh.length > 0) {
          for (const r of fresh) knownIds.add(r.id);
          rows = [...fresh, ...rows].slice(0, 100);
        }
      }
    }
    void handle.update();
  });

  return () => {
    const { expandable = true, paneId = "stream-events", store } = handle.props;
    const inspect = (title: string, traceId: string, rawJson: string) => {
      store?.openInspector(title, traceId, rawJson);
    };

    if (!expandable) {
      return <EventsTable events={rows} onInspect={inspect} />;
    }

    const isExpanded = store?.expandedPaneId === paneId;

    return (
      <section
        data-pane={paneId}
        data-expanded={String(isExpanded)}
        mix={[eventsSectionStyles, expandablePaneStyles]}
      >
        <Inline
          mix={css({
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.5rem",
          })}
        >
          <strong mix={css({ fontSize: "0.86rem" })}>
            {`Wide Events (${rows.length})`}
          </strong>
          <Inline mix={css({ alignItems: "center", gap: "0.5rem" })}>
            <span
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.7rem",
                color: tokens.muted,
              })}
            >
              Click a row to inspect
            </span>
            <PaneExpandButton
              paneId={paneId}
              label="Wide Events"
              tone="light"
              expanded={isExpanded}
              onToggle={() => store?.togglePane(paneId)}
            />
          </Inline>
        </Inline>

        {rows.length === 0 ? (
          <Text tone="muted">
            No events matched in this window. Browse a site or click{" "}
            <strong>Simulate</strong> in the sidebar.
          </Text>
        ) : (
          <EventsTable events={rows} onInspect={inspect} />
        )}
      </section>
    );
  };
}
