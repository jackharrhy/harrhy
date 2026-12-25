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
import type { TelemetryEventRow } from "../otlp.ts";
import type { TelemetryTraceDetail } from "../store.ts";
import {
  expandablePaneStyles,
  formatDuration,
  formatIsoShort,
  OutcomeBadge,
  PaneExpandButton,
} from "./shell.tsx";

const TARGET_COLORS = [
  "#1f2937", // app / hub (charcoal)
  "#2563eb", // do:SiteOrbObject (cobalt)
  "#059669", // r2:* (emerald)
  "#7c3aed", // atproto:* (violet)
  "#d97706", // do:PluginOrbObject (amber)
  "#0891b2", // other (cyan)
];

function colorForTarget(target: string, outcome?: string): string {
  if (outcome === "error") return "#dc2626";
  if (outcome === "degraded") return "#d97706";
  if (target.startsWith("do:Site")) return "#2563eb";
  if (target.startsWith("do:Plugin")) return "#0891b2";
  if (target.startsWith("do:Auth")) return "#4f46e5";
  if (target.startsWith("r2:")) return "#059669";
  if (target.startsWith("atproto:")) return "#7c3aed";
  let hash = 0;
  for (let i = 0; i < target.length; i++) {
    hash = (hash * 31 + target.charCodeAt(i)) | 0;
  }
  return TARGET_COLORS[Math.abs(hash) % TARGET_COLORS.length]!;
}

interface OrderedSpan {
  span: TelemetryEventRow;
  depth: number;
}

function buildSpanTreeOrder(spans: TelemetryEventRow[]): OrderedSpan[] {
  const bySpanId = new Map<string, TelemetryEventRow>();
  for (const sp of spans) {
    if (sp.span_id) bySpanId.set(sp.span_id, sp);
  }
  const children = new Map<string, TelemetryEventRow[]>();
  const roots: TelemetryEventRow[] = [];
  for (const sp of spans) {
    const parent = sp.parent_span_id;
    if (parent && parent !== sp.span_id && bySpanId.has(parent)) {
      const list = children.get(parent) ?? [];
      list.push(sp);
      children.set(parent, list);
    } else {
      roots.push(sp);
    }
  }
  const ordered: OrderedSpan[] = [];
  const visited = new Set<string>();
  function visit(sp: TelemetryEventRow, depth: number) {
    if (visited.has(sp.id)) return;
    visited.add(sp.id);
    ordered.push({ span: sp, depth });
    const kids = (children.get(sp.span_id) ?? []).toSorted(
      (a, b) => (a.start_ms || a.ts) - (b.start_ms || b.ts),
    );
    for (const k of kids) visit(k, depth + 1);
  }
  for (const r of roots.toSorted(
    (a, b) => (a.start_ms || a.ts) - (b.start_ms || b.ts),
  )) {
    visit(r, 0);
  }
  for (const sp of spans) {
    if (!visited.has(sp.id)) ordered.push({ span: sp, depth: 0 });
  }
  return ordered;
}

const breakdownBarStyles = css({
  display: "flex",
  height: "10px",
  borderRadius: "5px",
  overflow: "hidden",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
});

const waterfallGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(16rem, 24rem) minmax(18rem, 1fr)",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  overflow: "hidden",
  background: tokens.surface,
  "@media (max-width: 56rem)": {
    gridTemplateColumns: "1fr",
  },
});

const waterfallRowStyles = css({
  display: "contents",
  "& > div": {
    borderBottom: `1px solid ${tokens.border}`,
    padding: "0.42rem 0.6rem",
    cursor: "pointer",
  },
  "&:hover > div": {
    background: tokens.canvas,
  },
});

const rulerStyles = css({
  display: "flex",
  justifyContent: "space-between",
  fontSize: "0.66rem",
  color: tokens.muted,
  background: tokens.canvas,
  padding: "0.35rem 0.6rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const trackStyles = css({
  position: "relative",
  height: "1.35rem",
  display: "flex",
  alignItems: "center",
});

export function TelemetryTracesIndexView(
  handle: Handle<{ events: TelemetryEventRow[] }>,
) {
  return () => {
    const { events } = handle.props;
    // Group recent events by trace_id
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
        // Prefer root non-span event as summary label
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
                        <td
                          mix={css({ whiteSpace: "nowrap" })}
                          title={fullIso}
                        >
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
    const ordered = buildSpanTreeOrder(detail.spans);
    const total = Math.max(0.1, detail.totalDurationMs);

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
            <ButtonLink href="/traces" variant="quiet">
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

            <section
              data-pane="trace-waterfall"
              data-expanded="false"
              mix={[
                css({
                  background: tokens.surface,
                  border: `1px solid ${tokens.border}`,
                  borderRadius: "8px",
                  padding: "0.75rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.6rem",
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
                <strong mix={css({ fontSize: "0.82rem" })}>
                  Span Waterfall
                </strong>
                <PaneExpandButton
                  paneId="trace-waterfall"
                  label="Span Waterfall"
                  tone="light"
                />
              </Inline>
              <div
                mix={[
                  waterfallGridStyles,
                  css({ overflow: "auto", flex: "1 1 auto", minHeight: 0 }),
                ]}
              >
                <div
                  mix={css({
                    background: tokens.canvas,
                    padding: "0.35rem 0.6rem",
                    borderBottom: `1px solid ${tokens.border}`,
                    borderRight: `1px solid ${tokens.border}`,
                    fontFamily: tokens.font.ui,
                    fontSize: "0.68rem",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    color: tokens.muted,
                    fontWeight: 600,
                  })}
                >
                  Service / Span Tree
                </div>
                <div mix={rulerStyles}>
                  <span>0ms</span>
                  <span>{formatDuration(total * 0.25)}</span>
                  <span>{formatDuration(total * 0.5)}</span>
                  <span>{formatDuration(total * 0.75)}</span>
                  <span>{formatDuration(total)}</span>
                </div>

                {ordered.map(({ span, depth }) => {
                  const target = span.peer_service || span.service || "app";
                  const barColor = colorForTarget(target, span.outcome);
                  const relStart = Math.max(
                    0,
                    (span.start_ms || span.ts) - detail.rootStartMs,
                  );
                  const dur = Math.max(0.1, span.duration_ms ?? 0.2);
                  const leftPct = Math.min(96, (relStart / total) * 100);
                  const widthPct = Math.max(
                    1.5,
                    Math.min(100 - leftPct, (dur / total) * 100),
                  );

                  return (
                    <div key={span.id} mix={waterfallRowStyles}>
                      <div
                        data-event-row="true"
                        data-event-title={`${target} · ${span.operation}`}
                        data-event-trace={span.trace_id}
                        data-event-json={span.raw_json}
                        mix={css({
                          borderRight: `1px solid ${tokens.border}`,
                          display: "flex",
                          alignItems: "center",
                          gap: "0.35rem",
                          minWidth: 0,
                        })}
                        style={{ paddingLeft: `${0.6 + depth * 1.05}rem` }}
                      >
                        {depth > 0 && (
                          <span mix={css({ color: tokens.border })}>└─</span>
                        )}
                        <span
                          mix={css({
                            fontSize: "0.64rem",
                            padding: "0.06rem 0.32rem",
                            borderRadius: "3px",
                            color: "#fff",
                            flexShrink: 0,
                          })}
                          style={{ background: barColor }}
                        >
                          {target}
                        </span>
                        <span
                          mix={css({
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          })}
                        >
                          {span.operation}
                        </span>
                      </div>

                      <div
                        data-event-row="true"
                        data-event-title={`${target} · ${span.operation}`}
                        data-event-trace={span.trace_id}
                        data-event-json={span.raw_json}
                        mix={trackStyles}
                      >
                        <div
                          style={{
                            position: "absolute",
                            left: `${leftPct.toFixed(2)}%`,
                            width: `${widthPct.toFixed(2)}%`,
                            height: "14px",
                            borderRadius: "3px",
                            background: barColor,
                            opacity: 0.9,
                          }}
                          title={`${span.operation} (${formatDuration(span.duration_ms)})`}
                        />
                        <span
                          style={
                            leftPct + widthPct > 84
                              ? {
                                  position: "absolute",
                                  right: "6px",
                                  fontSize: "0.66rem",
                                  fontWeight: 600,
                                  color: "#ffffff",
                                  textShadow: "0 1px 2px rgba(0,0,0,0.45)",
                                  whiteSpace: "nowrap",
                                }
                              : {
                                  position: "absolute",
                                  left: `${(leftPct + widthPct + 1).toFixed(2)}%`,
                                  fontSize: "0.68rem",
                                  color: "var(--hui-muted, #6f6a62)",
                                  whiteSpace: "nowrap",
                                }
                          }
                        >
                          {formatDuration(span.duration_ms)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </Stack>
    );
  };
}
