import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Input,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { TelemetryEventRow } from "../otlp.ts";
import type {
  TelemetryBubbleUpDimension,
  TelemetryHistogramBucket,
  TelemetryStatsSnapshot,
} from "../store.ts";
import {
  expandablePaneStyles,
  formatDuration,
  formatIsoShort,
  OutcomeBadge,
  PaneExpandButton,
  type TelemetryWindowId,
} from "./shell.tsx";

const filterBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.45rem",
  alignItems: "center",
  "& select": {
    height: "2rem",
    padding: "0 0.5rem",
    fontFamily: tokens.font.ui,
    fontSize: "0.78rem",
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
  },
});

const histoPanelStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.65rem 0.85rem",
});

const bubbleGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13.5rem, 1fr))",
  gap: "0.6rem",
});

const bubbleCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.55rem 0.7rem",
});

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

/** The wide-events table; rows open the inspector drawer. */
export function EventsTable(handle: Handle<{ events: TelemetryEventRow[] }>) {
  return () => {
    const { events } = handle.props;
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
            {events.map((ev) => (
              <tr
                key={ev.id}
                data-event-row="true"
                data-event-title={`${ev.service} · ${ev.operation}`}
                data-event-trace={ev.trace_id}
                data-event-json={ev.raw_json}
              >
                <td
                  mix={css({ whiteSpace: "nowrap" })}
                  title={formatIsoShort(ev.ts)}
                >
                  {formatIsoShort(ev.ts).slice(11)}
                </td>
                <td>
                  <OutcomeBadge outcome={ev.outcome} />
                </td>
                <td>
                  <Badge>{ev.event_kind}</Badge>
                </td>
                <td
                  mix={css({
                    maxWidth: "10rem",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  })}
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
                <td
                  mix={css({
                    maxWidth: "15rem",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  })}
                >
                  <div>{ev.operation}</div>
                  {(ev.http_route || ev.http_status) && (
                    <div
                      mix={css({
                        color: tokens.muted,
                        fontSize: "0.69rem",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      })}
                    >
                      {[
                        ev.http_method,
                        ev.http_route,
                        ev.http_status ? String(ev.http_status) : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    </div>
                  )}
                  {ev.error_message && (
                    <div
                      mix={css({
                        color: tokens.danger,
                        fontSize: "0.69rem",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      })}
                    >
                      {ev.error_type ? `${ev.error_type}: ` : ""}
                      {ev.error_message}
                    </div>
                  )}
                </td>
                <td mix={css({ whiteSpace: "nowrap" })}>
                  {formatDuration(ev.duration_ms)}
                </td>
                <td mix={css({ whiteSpace: "nowrap" })}>
                  {[ev.site_id, ev.geo_colo, ev.geo_country]
                    .filter(Boolean)
                    .join(" · ") || "-"}
                </td>
                <td mix={css({ whiteSpace: "nowrap" })}>
                  {ev.trace_id ? (
                    <a
                      href={`/traces/${encodeURIComponent(ev.trace_id)}`}
                      data-stop-inspect="true"
                    >
                      {ev.trace_id.slice(0, 8)}…
                    </a>
                  ) : (
                    "-"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };
}

function EventHistogram(
  handle: Handle<{
    buckets: TelemetryHistogramBucket[];
    windowId: TelemetryWindowId;
  }>,
) {
  return () => {
    const { buckets, windowId } = handle.props;
    if (buckets.length === 0) return null;
    const maxTotal = buckets.reduce(
      (m, b) => Math.max(m, b.ok + b.degraded + b.error),
      1,
    );
    const w = 720;
    const h = 58;
    const step = w / buckets.length;
    const barW = Math.max(4, Math.floor(step - 2));

    return (
      <div mix={histoPanelStyles}>
        <div
          mix={css({
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "0.35rem",
            fontSize: "0.7rem",
            fontFamily: tokens.font.mono,
            color: tokens.muted,
          })}
        >
          <span>Event volume ({windowId}). Click any bar to filter.</span>
          <Inline mix={css({ gap: "0.65rem" })}>
            <span>
              <span style={{ color: "#2f6fed" }}>■</span> ok
            </span>
            <span>
              <span style={{ color: "#d97706" }}>■</span> degraded
            </span>
            <span>
              <span style={{ color: "#dc2626" }}>■</span> error
            </span>
          </Inline>
        </div>
        <svg
          viewBox={`0 0 ${w} ${h + 4}`}
          width="100%"
          height="64"
          role="img"
          aria-label="Event volume histogram"
          mix={css({ display: "block", width: "100%", height: "64px" })}
        >
          {buckets.map((b, i) => {
            const total = b.ok + b.degraded + b.error;
            const x = Math.round(i * step);
            if (total === 0) {
              return (
                <rect
                  key={b.ts}
                  x={x}
                  y={h - 2}
                  width={barW}
                  height={2}
                  rx={1}
                  fill="var(--hui-border, #ddd8cf)"
                />
              );
            }
            const okH = Math.round((b.ok / maxTotal) * h);
            const degH = Math.round((b.degraded / maxTotal) * h);
            const errH = Math.round((b.error / maxTotal) * h);
            let y = h;
            const href = `/stream?since=${b.ts}&until=${b.endTs}&window=${windowId}`;
            return (
              <a key={b.ts} href={href}>
                <g>
                  {okH > 0 && (
                    <rect
                      x={x}
                      y={(y -= okH)}
                      width={barW}
                      height={okH}
                      rx={1}
                      fill="#2f6fed"
                    />
                  )}
                  {degH > 0 && (
                    <rect
                      x={x}
                      y={(y -= degH)}
                      width={barW}
                      height={degH}
                      rx={1}
                      fill="#d97706"
                    />
                  )}
                  {errH > 0 && (
                    <rect
                      x={x}
                      y={(y -= errH)}
                      width={barW}
                      height={errH}
                      rx={1}
                      fill="#dc2626"
                    />
                  )}
                  <title>{`${formatIsoShort(b.ts)} · ok:${b.ok} degraded:${b.degraded} error:${b.error}`}</title>
                </g>
              </a>
            );
          })}
        </svg>
      </div>
    );
  };
}

function BubbleUpPanel(
  handle: Handle<{
    dims: TelemetryBubbleUpDimension[];
    windowId: TelemetryWindowId;
  }>,
) {
  return () => {
    const { dims, windowId } = handle.props;
    if (dims.length === 0) return null;
    return (
      <div>
        <div
          mix={css({
            fontSize: "0.7rem",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            color: tokens.muted,
            marginBottom: "0.4rem",
          })}
        >
          BubbleUp: skewed dimensions on error, degraded, and slow (&gt;250ms)
          events
        </div>
        <div mix={bubbleGridStyles}>
          {dims.slice(0, 4).map((dim) => (
            <div key={dim.field} mix={bubbleCardStyles}>
              <div
                mix={css({
                  fontSize: "0.7rem",
                  fontWeight: 600,
                  color: tokens.muted,
                  marginBottom: "0.3rem",
                })}
              >
                {dim.label}
              </div>
              {dim.items.slice(0, 3).map((item) => {
                const filterHref =
                  dim.field === "site_id"
                    ? `/stream?site=${encodeURIComponent(item.value)}&window=${windowId}`
                    : `/stream?q=${encodeURIComponent(item.value)}&window=${windowId}`;
                return (
                  <a
                    key={item.value}
                    href={filterHref}
                    mix={css({
                      display: "flex",
                      justifyContent: "space-between",
                      gap: "0.4rem",
                      padding: "0.18rem 0",
                      textDecoration: "none",
                      color: tokens.ink,
                      fontFamily: tokens.font.mono,
                      fontSize: "0.72rem",
                      "&:hover": { textDecoration: "underline" },
                    })}
                  >
                    <span
                      mix={css({
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      })}
                    >
                      {item.value}
                    </span>
                    <span
                      mix={css({
                        color: item.lift >= 2 ? "#9b1c1c" : tokens.muted,
                        flexShrink: 0,
                      })}
                    >
                      {item.outlierCount} ({item.lift}×)
                    </span>
                  </a>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  };
}

export interface TelemetryStreamViewProps {
  events: TelemetryEventRow[];
  stats: TelemetryStatsSnapshot;
  histogram: TelemetryHistogramBucket[];
  bubbleUp: TelemetryBubbleUpDimension[];
  windowId: TelemetryWindowId;
  filters: {
    service: string;
    outcome: string;
    siteId: string;
    kind: string;
    q: string;
  };
}

export function TelemetryStreamView(handle: Handle<TelemetryStreamViewProps>) {
  return () => {
    const { events, stats, histogram, bubbleUp, filters, windowId } =
      handle.props;
    const hasFilter = Boolean(
      filters.service ||
      filters.outcome ||
      filters.siteId ||
      filters.kind ||
      filters.q,
    );

    return (
      <Stack mix={css({ gap: "0.85rem" })}>
        <EventHistogram buckets={histogram} windowId={windowId} />
        <BubbleUpPanel dims={bubbleUp} windowId={windowId} />

        <Panel>
          <form method="get" action="/stream" mix={filterBarStyles}>
            <input type="hidden" name="window" value={windowId} />
            <select name="service" aria-label="Service">
              <option value="">All services</option>
              {stats.services.map((svc) => (
                <option
                  key={svc}
                  value={svc}
                  selected={filters.service === svc}
                >
                  {svc}
                </option>
              ))}
            </select>
            <select name="outcome" aria-label="Outcome">
              <option value="">All outcomes</option>
              {["ok", "degraded", "error"].map((val) => (
                <option
                  key={val}
                  value={val}
                  selected={filters.outcome === val}
                >
                  {val}
                </option>
              ))}
            </select>
            <select name="kind" aria-label="Event kind">
              <option value="">All kinds</option>
              {["request", "pageview", "vitals", "span", "job", "event"].map(
                (val) => (
                  <option key={val} value={val} selected={filters.kind === val}>
                    {val}
                  </option>
                ),
              )}
            </select>
            <Input
              name="site"
              value={filters.siteId}
              placeholder="site (jack, andrew…)"
              aria-label="Site"
              mix={css({ maxWidth: "9.5rem" })}
            />
            <Input
              name="q"
              value={filters.q}
              placeholder="Search operation, route, peer, error…"
              aria-label="Search query"
              mix={css({ flex: 1, minWidth: "12rem" })}
            />
            <Button type="submit" variant="primary">
              Filter
            </Button>
            {hasFilter && (
              <ButtonLink href={`/stream?window=${windowId}`} variant="quiet">
                Clear
              </ButtonLink>
            )}
          </form>
        </Panel>

        <section
          data-pane="stream-events"
          data-expanded="false"
          mix={[
            css({
              background: tokens.surface,
              border: `1px solid ${tokens.border}`,
              borderRadius: "8px",
              padding: "0.85rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
            }),
            expandablePaneStyles,
          ]}
        >
          <Inline
            mix={css({
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.5rem",
            })}
          >
            <strong mix={css({ fontSize: "0.86rem" })}>
              Wide Events ({events.length})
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
                paneId="stream-events"
                label="Wide Events"
                tone="light"
              />
            </Inline>
          </Inline>

          {events.length === 0 ? (
            <Text tone="muted">
              No events matched in this window. Browse a site or click{" "}
              <strong>Simulate</strong> in the sidebar.
            </Text>
          ) : (
            <EventsTable events={events} />
          )}
        </section>
      </Stack>
    );
  };
}
