import { Badge, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type RemixNode } from "remix/component";
import type { TelemetryAnalyticsSnapshot } from "../store.ts";

const pillRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.35rem",
  alignItems: "center",
});

const pillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.22rem 0.55rem",
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  textDecoration: "none",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.surface,
  "&:hover": { color: tokens.ink },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

const kpiGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(9.5rem, 1fr))",
  gap: "0.65rem",
});

const kpiCardStyles = css({
  padding: "0.75rem 0.9rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  "& span": {
    display: "block",
    fontSize: "0.67rem",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: tokens.muted,
    marginBottom: "0.2rem",
  },
  "& strong": {
    fontFamily: tokens.font.mono,
    fontSize: "1.15rem",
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

function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

function renderBarPanel(
  title: string,
  rows: Array<{ label: string; count: number; right?: string }>,
  emptyText = "No traffic recorded yet.",
) {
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
                        background: "#2563eb",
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
}

function renderTrafficChart(series: TelemetryAnalyticsSnapshot["series"]) {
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
}

export function renderTelemetryAnalyticsView(props: {
  analytics: TelemetryAnalyticsSnapshot;
}): RemixNode {
  const { analytics } = props;
  const allSites = Array.from(
    new Set(["all", "jack", "andrew", "luke", ...analytics.sites]),
  );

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
        <div mix={pillRowStyles}>
          {allSites.map((s) => (
            <a
              key={s}
              href={`/analytics?site=${encodeURIComponent(s)}&days=${analytics.days}`}
              data-active={analytics.siteId === s ? "true" : "false"}
              mix={pillStyles}
            >
              {s === "all" ? "All Sites" : s}
            </a>
          ))}
          <Badge>Zero cookies · Rotating daily salt · Forever rollups</Badge>
        </div>

        <div mix={pillRowStyles}>
          {[
            { d: 1, label: "24h" },
            { d: 7, label: "7d" },
            { d: 14, label: "14d" },
            { d: 30, label: "30d" },
            { d: 90, label: "90d" },
          ].map((r) => (
            <a
              key={r.d}
              href={`/analytics?site=${encodeURIComponent(analytics.siteId)}&days=${r.d}`}
              data-active={analytics.days === r.d ? "true" : "false"}
              mix={pillStyles}
            >
              {r.label}
            </a>
          ))}
        </div>
      </Inline>

      <div mix={kpiGridStyles}>
        <div mix={kpiCardStyles}>
          <span>Page Views</span>
          <strong>{analytics.totals.views.toLocaleString()}</strong>
        </div>
        <div mix={kpiCardStyles}>
          <span>Unique Visitors</span>
          <strong>{analytics.totals.uniqueVisitors.toLocaleString()}</strong>
        </div>
        <div mix={kpiCardStyles}>
          <span>Avg Response</span>
          <strong>{formatMs(analytics.totals.avgDurationMs)}</strong>
        </div>
        <div mix={kpiCardStyles}>
          <span>LCP (Web Vital)</span>
          <strong
            style={{ color: vitalColor("lcp", analytics.totals.lcpAvgMs) }}
          >
            {formatMs(analytics.totals.lcpAvgMs)}
          </strong>
        </div>
        <div mix={kpiCardStyles}>
          <span>INP (Web Vital)</span>
          <strong
            style={{ color: vitalColor("inp", analytics.totals.inpAvgMs) }}
          >
            {formatMs(analytics.totals.inpAvgMs)}
          </strong>
        </div>
        <div mix={kpiCardStyles}>
          <span>CLS (Web Vital)</span>
          <strong style={{ color: vitalColor("cls", analytics.totals.clsAvg) }}>
            {analytics.totals.clsAvg !== null
              ? analytics.totals.clsAvg.toFixed(3)
              : "—"}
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
              {analytics.days <= 1
                ? "Hourly Traffic (Last 24h)"
                : `Daily Traffic (Last ${analytics.days}d)`}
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
          {renderTrafficChart(analytics.series)}
        </Stack>
      </Panel>

      <div mix={breakdownGridStyles}>
        {renderBarPanel(
          "Top Pages",
          analytics.topPages.map((p) => ({
            label: p.path,
            count: p.views,
            right: `${p.views} · ${p.avgMs}ms`,
          })),
        )}
        {renderBarPanel(
          "Top Referrers",
          analytics.topReferrers.map((r) => ({
            label: r.host,
            count: r.views,
          })),
          "Mostly direct traffic in this window.",
        )}
        {renderBarPanel(
          "Countries",
          analytics.topCountries.map((c) => ({
            label: c.country,
            count: c.views,
          })),
        )}
        {renderBarPanel(
          "Browsers",
          analytics.topBrowsers.map((b) => ({
            label: b.browser,
            count: b.views,
          })),
        )}
        {renderBarPanel(
          "Devices",
          analytics.topDevices.map((d) => ({
            label: d.device,
            count: d.views,
          })),
        )}
        {renderBarPanel(
          "Viewport Buckets (1KB Beacon)",
          analytics.topViewports.map((v) => ({
            label: v.bucket,
            count: v.views,
          })),
          "Waiting for client Web Vitals beacon pings.",
        )}
      </div>
    </Stack>
  );
}
