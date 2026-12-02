import { Badge, Inline, Notice, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";
import { defineSitePlugin } from "@harrhy/teacms/plugins";
import type { SiteAnalyticsSummary } from "../../telemetry-enrichment.ts";
import { renderHtml } from "../../views/html.ts";

const kpiGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(9.5rem, 1fr))",
  gap: "0.75rem",
});

const kpiCardStyles = css({
  padding: "0.75rem 0.9rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  "& span": {
    display: "block",
    fontSize: "0.68rem",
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
  gridTemplateColumns: "repeat(auto-fit, minmax(17rem, 1fr))",
  gap: "0.9rem",
});

const barRowStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.2rem",
  padding: "0.3rem 0",
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": { borderBottom: "none" },
});

const barMetaStyles = css({
  display: "flex",
  justifyContent: "space-between",
  gap: "0.5rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.76rem",
});

const barTrackStyles = css({
  height: "5px",
  borderRadius: "3px",
  background: tokens.canvas,
  overflow: "hidden",
});

const barFillStyles = css({
  height: "100%",
  background: tokens.accent,
  borderRadius: "3px",
});

const rangePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.2rem 0.55rem",
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  textDecoration: "none",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.surface,
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

function renderBarList(
  title: string,
  items: Array<{ label: string; count: number; right?: string }>,
  emptyText = "No data in this window yet.",
) {
  const max = items.reduce((m, it) => Math.max(m, it.count), 1);
  return (
    <Panel>
      <Stack>
        <strong mix={css({ fontSize: "0.84rem" })}>{title}</strong>
        {items.length === 0 ? (
          <Text tone="muted">{emptyText}</Text>
        ) : (
          <div>
            {items.map((it) => {
              const pct = Math.max(2, Math.round((it.count / max) * 100));
              return (
                <div key={it.label} mix={barRowStyles}>
                  <div mix={barMetaStyles}>
                    <span
                      mix={css({
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      })}
                    >
                      {it.label}
                    </span>
                    <span mix={css({ color: tokens.muted, flexShrink: 0 })}>
                      {it.right ?? String(it.count)}
                    </span>
                  </div>
                  <div mix={barTrackStyles}>
                    <div mix={barFillStyles} style={{ width: `${pct}%` }} />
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

function renderSparkline(series: SiteAnalyticsSummary["series"]) {
  if (series.length === 0) return null;
  const maxViews = series.reduce((m, s) => Math.max(m, s.views), 1);
  const w = 640;
  const h = 110;
  const barW = Math.max(3, Math.floor((w - series.length * 2) / series.length));
  return (
    <svg
      viewBox={`0 0 ${w} ${h + 22}`}
      width="100%"
      height="132"
      role="img"
      aria-label="Page views over time"
      mix={css({ display: "block", width: "100%", height: "auto" })}
    >
      {series.map((pt, i) => {
        const bh = Math.max(2, Math.round((pt.views / maxViews) * h));
        const x = i * (barW + 2);
        const y = h - bh;
        return (
          <g key={`${pt.ts}-${i}`}>
            <rect
              x={x}
              y={y}
              width={barW}
              height={bh}
              rx={2}
              fill={
                pt.views > 0
                  ? "var(--hui-accent, #2f6fed)"
                  : "var(--hui-border, #d8d4cd)"
              }
            >
              <title>{`${pt.label}: ${pt.views} views (${pt.uniqueVisitors} unique)`}</title>
            </rect>
            {(i === 0 ||
              i === Math.floor(series.length / 2) ||
              i === series.length - 1) && (
              <text
                x={x}
                y={h + 15}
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
    </svg>
  );
}

function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export const analyticsPlugin = defineSitePlugin({
  id: "analytics",
  name: "Site Analytics",
  description:
    "Privacy-first page views, unique visitors, referrers, and Core Web Vitals powered by Telemetry.",
  defaultSites: ["jack", "andrew", "luke"],
  cms: {
    tabs: [
      {
        id: "overview",
        label: "Analytics",
        slot: "main",
        async render(ctx) {
          const rawDays = Number(ctx.url.searchParams.get("days") ?? "14");
          const days = [1, 7, 14, 30].includes(rawDays) ? rawDays : 14;
          const data = (await ctx.fetchSiteAnalytics?.(
            days,
          )) as SiteAnalyticsSummary | null;

          const baseHref = `/${ctx.siteId}/plugins/analytics/overview`;
          return renderHtml(
            <Stack mix={css({ gap: "1rem", maxWidth: "66rem" })}>
              <Inline
                mix={css({
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                })}
              >
                <Inline mix={css({ alignItems: "center", gap: "0.5rem" })}>
                  <h2 mix={css({ margin: 0, fontSize: "1.1rem" })}>
                    Site Analytics
                  </h2>
                  <Badge>Zero cookies · No IP storage</Badge>
                </Inline>
                <Inline mix={css({ gap: "0.35rem" })}>
                  {[
                    { d: 1, label: "24h" },
                    { d: 7, label: "7d" },
                    { d: 14, label: "14d" },
                    { d: 30, label: "30d" },
                  ].map((r) => (
                    <a
                      key={r.d}
                      href={`${baseHref}?days=${r.d}`}
                      data-active={days === r.d ? "true" : "false"}
                      mix={rangePillStyles}
                    >
                      {r.label}
                    </a>
                  ))}
                </Inline>
              </Inline>

              {!data ? (
                <Notice tone="neutral">
                  Analytics is not connected yet. Configure{" "}
                  <code>TELEMETRY_OTLP_URL</code> on Hub to stream site page
                  views and Web Vitals into Telemetry.
                </Notice>
              ) : (
                <>
                  <div mix={kpiGridStyles}>
                    <div mix={kpiCardStyles}>
                      <span>Page Views</span>
                      <strong>{data.totals.views.toLocaleString()}</strong>
                    </div>
                    <div mix={kpiCardStyles}>
                      <span>Unique Visitors</span>
                      <strong>
                        {data.totals.uniqueVisitors.toLocaleString()}
                      </strong>
                    </div>
                    <div mix={kpiCardStyles}>
                      <span>Avg Response</span>
                      <strong>{formatMs(data.totals.avgDurationMs)}</strong>
                    </div>
                    <div mix={kpiCardStyles}>
                      <span>LCP (Avg)</span>
                      <strong>{formatMs(data.totals.lcpAvgMs)}</strong>
                    </div>
                    <div mix={kpiCardStyles}>
                      <span>INP (Avg)</span>
                      <strong>{formatMs(data.totals.inpAvgMs)}</strong>
                    </div>
                    <div mix={kpiCardStyles}>
                      <span>CLS (Avg)</span>
                      <strong>
                        {data.totals.clsAvg !== null
                          ? data.totals.clsAvg.toFixed(3)
                          : "—"}
                      </strong>
                    </div>
                  </div>

                  <Panel>
                    <Stack>
                      <strong mix={css({ fontSize: "0.84rem" })}>
                        Traffic (
                        {days === 1 ? "Hourly · 24h" : `Daily · ${days}d`})
                      </strong>
                      {renderSparkline(data.series)}
                    </Stack>
                  </Panel>

                  <div mix={breakdownGridStyles}>
                    {renderBarList(
                      "Top Pages",
                      data.topPages.map((p) => ({
                        label: p.path,
                        count: p.views,
                        right: `${p.views} · ${p.avgMs}ms`,
                      })),
                    )}
                    {renderBarList(
                      "Referrers",
                      data.topReferrers.map((r) => ({
                        label: r.host,
                        count: r.views,
                      })),
                      "Mostly direct traffic in this window.",
                    )}
                    {renderBarList(
                      "Countries",
                      data.topCountries.map((c) => ({
                        label: c.country,
                        count: c.views,
                      })),
                    )}
                    {renderBarList(
                      "Browsers",
                      data.topBrowsers.map((b) => ({
                        label: b.browser,
                        count: b.views,
                      })),
                    )}
                    {renderBarList(
                      "Devices",
                      data.topDevices.map((d) => ({
                        label: d.device,
                        count: d.views,
                      })),
                    )}
                    {renderBarList(
                      "Viewports (Beacon)",
                      data.topViewports.map((v) => ({
                        label: v.bucket,
                        count: v.views,
                      })),
                      "Waiting for Web Vitals beacon pings.",
                    )}
                  </div>
                </>
              )}
            </Stack>,
          );
        },
      },
    ],
  },
});
