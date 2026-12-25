import { css, type Handle } from "remix/component";
import { Inline, Panel, Stack, Text } from "./components.tsx";
import { tokens } from "./theme.ts";

export interface AnalyticsSummaryData {
  readonly days: number;
  readonly totals: {
    readonly views: number;
    readonly uniqueVisitors: number;
    readonly avgDurationMs: number | null;
    readonly lcpAvgMs: number | null;
    readonly inpAvgMs: number | null;
    readonly clsAvg: number | null;
  };
  readonly series: ReadonlyArray<{
    readonly ts: number;
    readonly label: string;
    readonly views: number;
    readonly uniqueVisitors: number;
  }>;
  readonly topPages: ReadonlyArray<{
    readonly path: string;
    readonly views: number;
    readonly avgMs: number;
  }>;
  readonly topReferrers: ReadonlyArray<{
    readonly host: string;
    readonly views: number;
  }>;
  readonly topCountries: ReadonlyArray<{
    readonly country: string;
    readonly views: number;
  }>;
  readonly topBrowsers: ReadonlyArray<{
    readonly browser: string;
    readonly views: number;
  }>;
  readonly topDevices: ReadonlyArray<{
    readonly device: string;
    readonly views: number;
  }>;
  readonly topViewports: ReadonlyArray<{
    readonly bucket: string;
    readonly views: number;
  }>;
}

const kpiGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(9.5rem, 1fr))",
  gap: "0.7rem",
});

const kpiCardStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  padding: "0.7rem 0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.2rem",
  "& span": {
    fontFamily: tokens.font.mono,
    fontSize: "0.68rem",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    color: tokens.muted,
  },
  "& strong": {
    fontFamily: tokens.font.mono,
    fontSize: "1.25rem",
    fontWeight: 700,
    color: tokens.ink,
  },
});

const breakdownGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(17.5rem, 1fr))",
  gap: "0.85rem",
});

function vitalColor(metric: "lcp" | "inp" | "cls", val: number | null): string {
  if (val === null) return "var(--hui-muted, #6f6a62)";
  if (metric === "lcp") {
    return val <= 2500 ? "#16a34a" : val <= 4000 ? "#d97706" : "#dc2626";
  }
  if (metric === "inp") {
    return val <= 200 ? "#16a34a" : val <= 500 ? "#d97706" : "#dc2626";
  }
  return val <= 0.1 ? "#16a34a" : val <= 0.25 ? "#d97706" : "#dc2626";
}

export function formatAnalyticsMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "-";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export interface AnalyticsBarRow {
  readonly label: string;
  readonly count: number;
  readonly right?: string;
}

export interface AnalyticsBarPanelProps {
  readonly title: string;
  readonly rows: ReadonlyArray<AnalyticsBarRow>;
  readonly emptyText?: string;
}

export function AnalyticsBarPanel(handle: Handle<AnalyticsBarPanelProps>) {
  return () => {
    const {
      title,
      rows,
      emptyText = "No traffic recorded yet.",
    } = handle.props;
    const max = rows.reduce((m, r) => Math.max(m, r.count), 1);
    return (
      <Panel>
        <Stack mix={css({ gap: "0.45rem" })}>
          <strong mix={css({ fontSize: "0.84rem" })}>{title}</strong>
          {rows.length === 0 ? (
            <Text tone="muted">{emptyText}</Text>
          ) : (
            <div>
              {rows.map((r) => {
                const pct = Math.max(2, Math.round((r.count / max) * 100));
                return (
                  <div
                    key={r.label}
                    mix={css({
                      padding: "0.28rem 0",
                      borderBottom: `1px solid ${tokens.border}`,
                      "&:last-child": { borderBottom: "none" },
                    })}
                  >
                    <div
                      mix={css({
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        fontFamily: tokens.font.mono,
                        fontSize: "0.74rem",
                        marginBottom: "0.18rem",
                      })}
                    >
                      <span
                        mix={css({
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        })}
                      >
                        {r.label}
                      </span>
                      <span mix={css({ color: tokens.muted, flexShrink: 0 })}>
                        {r.right ?? String(r.count)}
                      </span>
                    </div>
                    <div
                      mix={css({
                        height: "5px",
                        borderRadius: "3px",
                        background: tokens.canvas,
                        overflow: "hidden",
                      })}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: "100%",
                          background: "var(--hui-accent, #2563eb)",
                          borderRadius: "3px",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Stack>
      </Panel>
    );
  };
}

function TrafficChart(
  handle: Handle<{ series: AnalyticsSummaryData["series"] }>,
) {
  return () => {
    const { series } = handle.props;
    if (series.length === 0) return null;
    const maxViews = series.reduce((m, s) => Math.max(m, s.views), 1);
    const w = 740;
    const h = 135;
    const step = w / series.length;
    const barW = Math.max(4, Math.floor(step - 3));
    const uniquePoints = series
      .map((pt, i) => {
        const x = Math.round(i * step + barW / 2);
        const y = Math.round(h - (pt.uniqueVisitors / maxViews) * (h - 6) - 3);
        return `${x},${y}`;
      })
      .join(" ");

    return (
      <svg
        viewBox={`0 0 ${w} ${h + 24}`}
        width="100%"
        height="160"
        role="img"
        aria-label="Page views and unique visitors chart"
        mix={css({ display: "block", width: "100%", height: "auto" })}
      >
        {series.map((pt, i) => {
          const bh = Math.max(2, Math.round((pt.views / maxViews) * (h - 6)));
          const x = Math.round(i * step);
          const y = h - bh;
          return (
            <g key={`${pt.ts}-${i}`}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={bh}
                rx={2}
                fill={pt.views > 0 ? "#93c5fd" : "var(--hui-border, #ddd8cf)"}
              >
                <title>{`${pt.label}: ${pt.views} views · ${pt.uniqueVisitors} unique visitors`}</title>
              </rect>
              {(i === 0 ||
                i === Math.floor(series.length / 2) ||
                i === series.length - 1) && (
                <text
                  x={x}
                  y={h + 16}
                  fontSize="10"
                  fontFamily="monospace"
                  fill="var(--hui-muted, #6f6a62)"
                >
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}
        {series.length > 1 && (
          <polyline
            fill="none"
            stroke="#1d4ed8"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={uniquePoints}
          />
        )}
      </svg>
    );
  };
}

/**
 * Shared KPI strip, traffic chart, and 6-panel breakdown grid used by both
 * `apps/infra` and Orb Studio Analytics tabs (TeaCMS & Silicon Harbour).
 */
export function AnalyticsBody(handle: Handle<{ data: AnalyticsSummaryData }>) {
  return () => {
    const { data } = handle.props;
    return (
      <>
        <div mix={kpiGridStyles}>
          <div mix={kpiCardStyles}>
            <span>Page Views</span>
            <strong>{data.totals.views.toLocaleString()}</strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>Unique Visitors</span>
            <strong>{data.totals.uniqueVisitors.toLocaleString()}</strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>Avg Response</span>
            <strong>{formatAnalyticsMs(data.totals.avgDurationMs)}</strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>LCP (Web Vital)</span>
            <strong style={{ color: vitalColor("lcp", data.totals.lcpAvgMs) }}>
              {formatAnalyticsMs(data.totals.lcpAvgMs)}
            </strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>INP (Web Vital)</span>
            <strong style={{ color: vitalColor("inp", data.totals.inpAvgMs) }}>
              {formatAnalyticsMs(data.totals.inpAvgMs)}
            </strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>CLS (Web Vital)</span>
            <strong style={{ color: vitalColor("cls", data.totals.clsAvg) }}>
              {data.totals.clsAvg !== null
                ? data.totals.clsAvg.toFixed(3)
                : "-"}
            </strong>
          </div>
        </div>

        <Panel>
          <Stack mix={css({ gap: "0.4rem" })}>
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "center",
              })}
            >
              <strong mix={css({ fontSize: "0.84rem" })}>
                {data.days <= 1
                  ? "Hourly Traffic (Last 24h)"
                  : `Daily Traffic (Last ${data.days}d)`}
              </strong>
              <Inline
                mix={css({
                  gap: "0.7rem",
                  fontFamily: tokens.font.mono,
                  fontSize: "0.7rem",
                  color: tokens.muted,
                })}
              >
                <span>
                  <span style={{ color: "#93c5fd" }}>■</span> views
                </span>
                <span>
                  <span style={{ color: "#1d4ed8" }}>━</span> unique visitors
                </span>
              </Inline>
            </Inline>
            <TrafficChart series={data.series} />
          </Stack>
        </Panel>

        <div mix={breakdownGridStyles}>
          <AnalyticsBarPanel
            title="Top Pages"
            rows={data.topPages.map((p) => ({
              label: p.path,
              count: p.views,
              right: `${p.views} · ${p.avgMs}ms`,
            }))}
          />
          <AnalyticsBarPanel
            title="Top Referrers"
            rows={data.topReferrers.map((r) => ({
              label: r.host,
              count: r.views,
            }))}
            emptyText="Mostly direct traffic in this window."
          />
          <AnalyticsBarPanel
            title="Countries"
            rows={data.topCountries.map((c) => ({
              label: c.country,
              count: c.views,
            }))}
          />
          <AnalyticsBarPanel
            title="Browsers"
            rows={data.topBrowsers.map((b) => ({
              label: b.browser,
              count: b.views,
            }))}
          />
          <AnalyticsBarPanel
            title="Devices"
            rows={data.topDevices.map((d) => ({
              label: d.device,
              count: d.views,
            }))}
          />
          <AnalyticsBarPanel
            title="Viewport Buckets (1KB Beacon)"
            rows={data.topViewports.map((v) => ({
              label: v.bucket,
              count: v.views,
            }))}
            emptyText="Waiting for client Web Vitals beacon pings."
          />
        </div>
      </>
    );
  };
}
