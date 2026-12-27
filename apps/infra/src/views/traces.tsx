import {
  Badge,
  ButtonLink,
  Inline,
  Notice,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { TelemetryIsland } from "../components/island.tsx";
import {
  colorForTarget,
  TelemetryWaterfallPane,
  type TelemetryWaterfallPaneProps,
} from "../components/waterfall-pane.tsx";
import type { TelemetryEventRow } from "../otlp.ts";
import type { TelemetryTraceDetail } from "../store.ts";
import { formatDuration, formatIsoShort } from "@harrhy/orbit/std";
import { OutcomeBadge } from "../components/events-table.tsx";

const breakdownBarStyles = css({
  display: "flex",
  height: "10px",
  borderRadius: "5px",
  overflow: "hidden",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
});

export function TelemetryTracesIndexView(
  handle: Handle<{ events: TelemetryEventRow[] }>,
) {
  return () => {
    const { events } = handle.props;
    const groups = new Map<
      string,
      {
        traceId: string;
        root: TelemetryEventRow;
        spanCount: number;
        maxMs: number;
        hasError: boolean;
        hasDegraded: boolean;
        targets: Set<string>;
      }
    >();

    for (const ev of events) {
      if (!ev.trace_id) continue;
      const cur = groups.get(ev.trace_id);
      const target = ev.peer_service || ev.service;
      if (!cur) {
        groups.set(ev.trace_id, {
          traceId: ev.trace_id,
          root: ev,
          spanCount: 1,
          maxMs: ev.duration_ms ?? 0,
          hasError: ev.outcome === "error",
          hasDegraded: ev.outcome === "degraded",
          targets: new Set(target ? [target] : []),
        });
      } else {
        cur.spanCount += 1;
        if ((ev.duration_ms ?? 0) > cur.maxMs) cur.maxMs = ev.duration_ms ?? 0;
        if (ev.outcome === "error") cur.hasError = true;
        if (ev.outcome === "degraded") cur.hasDegraded = true;
        if (target) cur.targets.add(target);
        if (cur.root.event_kind === "span" && ev.event_kind !== "span") {
          cur.root = ev;
        }
      }
    }

    const list = [...groups.values()];

    return (
      <Stack mix={css({ gap: "0.85rem" })}>
        <Inline
          mix={css({ justifyContent: "space-between", alignItems: "center" })}
        >
          <strong mix={css({ fontSize: "0.95rem" })}>
            Distributed Traces ({list.length})
          </strong>
          <Text tone="muted">Click a trace to view its span waterfall.</Text>
        </Inline>

        <Panel>
          {list.length === 0 ? (
            <Text tone="muted">No traces in this window.</Text>
          ) : (
            <div mix={css({ overflowX: "auto" })}>
              <table
                mix={css({
                  width: "100%",
                  borderCollapse: "collapse",
                  fontFamily: tokens.font.mono,
                  fontSize: "0.72rem",
                  "& th, & td": {
                    textAlign: "left",
                    padding: "0.4rem 0.42rem",
                    borderBottom: `1px solid ${tokens.border}`,
                    verticalAlign: "middle",
                  },
                  "& th": {
                    color: tokens.muted,
                    fontFamily: tokens.font.ui,
                    fontSize: "0.66rem",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    whiteSpace: "nowrap",
                  },
                })}
              >
                <thead>
                  <tr>
                    <th>Time (UTC)</th>
                    <th>Status</th>
                    <th>Root Operation</th>
                    <th>Site / Route</th>
                    <th>Spans</th>
                    <th>Services / Deps</th>
                    <th>Duration</th>
                    <th>Trace</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((g) => {
                    const outcome = g.hasError
                      ? "error"
                      : g.hasDegraded
                        ? "degraded"
                        : "ok";
                    const fullIso = formatIsoShort(g.root.ts);
                    return (
                      <tr key={g.traceId}>
                        <td mix={css({ whiteSpace: "nowrap" })} title={fullIso}>
                          {fullIso.slice(11)}
                        </td>
                        <td>
                          <OutcomeBadge outcome={outcome} />
                        </td>
                        <td
                          mix={css({
                            maxWidth: "12rem",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          })}
                          title={g.root.operation}
                        >
                          {g.root.operation}
                        </td>
                        <td
                          mix={css({
                            maxWidth: "11rem",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          })}
                        >
                          {[g.root.site_id, g.root.http_route]
                            .filter(Boolean)
                            .join(" · ") || "-"}
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          <Badge>{`${g.spanCount}`}</Badge>
                        </td>
                        <td>
                          <Inline
                            mix={css({ gap: "0.2rem", flexWrap: "wrap" })}
                          >
                            {[...g.targets].slice(0, 3).map((t) => (
                              <span
                                key={t}
                                mix={css({
                                  fontSize: "0.64rem",
                                  padding: "0.06rem 0.3rem",
                                  borderRadius: "4px",
                                  color: "#fff",
                                })}
                                style={{ background: colorForTarget(t) }}
                              >
                                {t}
                              </span>
                            ))}
                          </Inline>
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          {formatDuration(g.maxMs)}
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          <a href={`/traces/${encodeURIComponent(g.traceId)}`}>
                            {g.traceId.slice(0, 8)}…
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </Stack>
    );
  };
}

export function TelemetryTraceWaterfallView(
  handle: Handle<{ detail: TelemetryTraceDetail }>,
) {
  return () => {
    const { detail } = handle.props;
    const waterfallProps: TelemetryWaterfallPaneProps = { detail };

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
            <ButtonLink href="/stream?tab=traces" variant="quiet">
              Back to traces
            </ButtonLink>
            <code mix={css({ fontSize: "0.85rem", fontWeight: 600 })}>
              {detail.traceId}
            </code>
            <Badge>{`${detail.spans.length} span${detail.spans.length === 1 ? "" : "s"}`}</Badge>
            <Badge>{formatDuration(detail.totalDurationMs)}</Badge>
          </Inline>
          <Text tone="muted">Click a span to inspect its attributes.</Text>
        </Inline>

        {detail.spans.length === 0 ? (
          <Notice>No buffered spans found for trace {detail.traceId}.</Notice>
        ) : (
          <>
            <Panel>
              <Stack mix={css({ gap: "0.45rem" })}>
                <strong mix={css({ fontSize: "0.8rem" })}>
                  Execution Time Breakdown
                </strong>
                <div mix={breakdownBarStyles}>
                  {detail.breakdown.map((b) => (
                    <div
                      key={b.target}
                      title={`${b.target}: ${b.totalMs}ms (${b.pct}%)`}
                      style={{
                        width: `${Math.max(2, b.pct)}%`,
                        background: colorForTarget(
                          b.target,
                          b.errors > 0 ? "error" : "ok",
                        ),
                      }}
                    />
                  ))}
                </div>
                <Inline mix={css({ gap: "0.75rem", flexWrap: "wrap" })}>
                  {detail.breakdown.map((b) => (
                    <span
                      key={b.target}
                      mix={css({
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.3rem",
                        fontFamily: tokens.font.mono,
                        fontSize: "0.72rem",
                      })}
                    >
                      <span
                        style={{
                          width: "8px",
                          height: "8px",
                          borderRadius: "2px",
                          background: colorForTarget(
                            b.target,
                            b.errors > 0 ? "error" : "ok",
                          ),
                        }}
                      />
                      <span>{b.target}</span>
                      <span mix={css({ color: tokens.muted })}>
                        {`${b.totalMs}ms (${b.pct}%)`}
                      </span>
                    </span>
                  ))}
                </Inline>
              </Stack>
            </Panel>

            <TelemetryIsland kind="waterfall-pane" props={waterfallProps}>
              <TelemetryWaterfallPane {...waterfallProps} />
            </TelemetryIsland>
          </>
        )}
      </Stack>
    );
  };
}
