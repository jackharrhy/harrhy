import { useStore } from "@harrhy/orbit/remix";
import { Inline } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { BRANDS } from "@harrhy/spec/brand";
import type { TelemetryEventRow } from "../otlp.ts";
import type { TelemetryTraceDetail } from "../store.ts";
import { formatDuration } from "@harrhy/orbit/std";
import { expandablePaneStyles, PaneExpandButton } from "./pane-expand.tsx";
import type { TelemetryStudioStore } from "./studio-store.ts";

const TARGET_COLORS = [
  "#1f2937",
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#0891b2",
];

export function colorForTarget(target: string, outcome?: string): string {
  if (outcome === "error") return "#dc2626";
  if (outcome === "degraded") return "#d97706";
  const brandColor = BRANDS[target]?.color;
  if (brandColor) return brandColor;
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

const waterfallSectionStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  padding: "0.75rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.6rem",
});

const waterfallGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(16rem, 24rem) minmax(18rem, 1fr)",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  overflow: "auto",
  flex: "1 1 auto",
  minHeight: 0,
  background: tokens.surface,
  "@media (max-width: 56rem)": {
    gridTemplateColumns: "1fr",
  },
});

const waterfallHeaderCellStyles = css({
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

const spanLabelCellStyles = css({
  borderRight: `1px solid ${tokens.border}`,
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  minWidth: 0,
});

const trackStyles = css({
  position: "relative",
  height: "1.35rem",
  display: "flex",
  alignItems: "center",
});

export interface TelemetryWaterfallPaneProps {
  detail: TelemetryTraceDetail;
  store?: TelemetryStudioStore;
}

export function TelemetryWaterfallPane(
  handle: Handle<TelemetryWaterfallPaneProps>,
) {
  useStore(handle, handle.props.store);

  return () => {
    const { detail, store } = handle.props;
    const ordered = buildSpanTreeOrder(detail.spans);
    const total = Math.max(0.1, detail.totalDurationMs);
    const isExpanded = store?.expandedPaneId === "trace-waterfall";

    return (
      <section
        data-pane="trace-waterfall"
        data-expanded={String(isExpanded)}
        mix={[waterfallSectionStyles, expandablePaneStyles]}
      >
        <Inline
          mix={css({
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.5rem",
          })}
        >
          <strong mix={css({ fontSize: "0.82rem" })}>Span Waterfall</strong>
          <PaneExpandButton
            paneId="trace-waterfall"
            label="Span Waterfall"
            tone="light"
            expanded={isExpanded}
            onToggle={() => store?.togglePane("trace-waterfall")}
          />
        </Inline>

        <div mix={waterfallGridStyles}>
          <div mix={waterfallHeaderCellStyles}>Service / Span Tree</div>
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
            const inspectSpan = () => {
              store?.openInspector(
                `${target} · ${span.operation}`,
                span.trace_id,
                span.raw_json,
              );
            };

            return (
              <div key={span.id} mix={waterfallRowStyles}>
                <div
                  data-event-row="true"
                  mix={[spanLabelCellStyles, on("click", inspectSpan)]}
                  style={{ paddingLeft: `${0.6 + depth * 1.05}rem` }}
                >
                  {depth > 0 ? (
                    <span mix={css({ color: tokens.border })}>└─</span>
                  ) : null}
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
                  mix={[trackStyles, on("click", inspectSpan)]}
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
    );
  };
}
