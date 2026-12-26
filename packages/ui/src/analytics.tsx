import { css, type Handle } from "remix/component";
import { Inline, Panel, Stack, Text } from "./components.tsx";
import { tokens } from "./theme.ts";

export interface AnalyticsSummaryData {
  readonly days: number;
  readonly totals: {
    readonly views: number;
    readonly uniqueVisitors: number;
    readonly activeVisitors?: number;
    readonly botRequests?: number;
    readonly human404s?: number;
    readonly bot404s?: number;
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
    readonly sparkline?: readonly number[];
  }>;
  readonly topReferrers: ReadonlyArray<{
    readonly host: string;
    readonly views: number;
  }>;
  readonly topReferrerUrls?: ReadonlyArray<{
    readonly url: string;
    readonly host: string;
    readonly views: number;
  }>;
  readonly topCampaigns?: ReadonlyArray<{
    readonly campaign: string;
    readonly views: number;
  }>;
  readonly topEntryPages?: ReadonlyArray<{
    readonly path: string;
    readonly views: number;
  }>;
  readonly topExitPages?: ReadonlyArray<{
    readonly path: string;
    readonly views: number;
  }>;
  readonly topBots?: ReadonlyArray<{
    readonly name: string;
    readonly category: string;
    readonly requests: number;
  }>;
  readonly top404s?: ReadonlyArray<{
    readonly path: string;
    readonly human: number;
    readonly bot: number;
  }>;
  readonly topCountries: ReadonlyArray<{
    readonly country: string;
    readonly views: number;
  }>;
  readonly topCities?: ReadonlyArray<{
    readonly city: string;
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

function Sparkline(handle: Handle<{ values: readonly number[] }>) {
  return () => {
    const { values } = handle.props;
    if (values.length === 0) return null;
    const max = values.reduce((m, v) => Math.max(m, v), 1);
    const w = 84;
    const h = 18;
    const step = w / values.length;
    const barW = Math.max(1.5, step - 1);
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width={w}
        height={h}
        aria-hidden="true"
        mix={css({ flexShrink: 0, display: "block" })}
      >
        {values.map((v, i) => {
          const bh = v > 0 ? Math.max(2, Math.round((v / max) * (h - 2))) : 1;
          return (
            <rect
              key={i}
              x={i * step}
              y={h - bh}
              width={barW}
              height={bh}
              rx={0.75}
              fill={v > 0 ? "#3b82f6" : "var(--hui-border, #ddd8cf)"}
            />
          );
        })}
      </svg>
    );
  };
}

const sectionHeadingStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: tokens.muted,
  marginTop: "0.25rem",
});

const sparkRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.3rem 0",
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

/**
 * Shared KPI strip, traffic chart, GoatCounter-style per-page sparklines,
 * human vs. bot breakdown, full referrers, and entry/exit panels used by
 * `apps/infra` and Orb Studio Analytics tabs (TeaCMS & Silicon Harbour).
 */
export function AnalyticsBody(handle: Handle<{ data: AnalyticsSummaryData }>) {
  return () => {
    const { data } = handle.props;
    const active = data.totals.activeVisitors ?? 0;
    const bots = data.totals.botRequests ?? 0;
    const totalTraffic = data.totals.views + bots;
    const humanPct =
      totalTraffic > 0
        ? Math.round((data.totals.views / totalTraffic) * 100)
        : 100;
    const hasRefUrls = (data.topReferrerUrls?.length ?? 0) > 0;
    const hasBots = (data.topBots?.length ?? 0) > 0;
    const has404s = (data.top404s?.length ?? 0) > 0;
    const hasCampaigns = (data.topCampaigns?.length ?? 0) > 0;

    return (
      <>
        <div mix={kpiGridStyles}>
          <div mix={kpiCardStyles}>
            <span>Active Now (5m)</span>
            <strong
              mix={css({
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
              })}
            >
              <span
                aria-hidden="true"
                style={{
                  width: "8px",
                  height: "8px",
                  borderRadius: "999px",
                  background:
                    active > 0 ? "#16a34a" : "var(--hui-border, #ccc)",
                  display: "inline-block",
                }}
              />
              {active.toLocaleString()}
            </strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>Human Views</span>
            <strong>{data.totals.views.toLocaleString()}</strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>Unique Humans</span>
            <strong>{data.totals.uniqueVisitors.toLocaleString()}</strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>Bot Traffic</span>
            <strong>
              {bots.toLocaleString()}
              {totalTraffic > 0 ? (
                <span
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 500,
                    color: "var(--hui-muted, #6f6a62)",
                    marginLeft: "0.35rem",
                  }}
                >
                  ({100 - humanPct}%)
                </span>
              ) : null}
            </strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>Avg Response</span>
            <strong>{formatAnalyticsMs(data.totals.avgDurationMs)}</strong>
          </div>
          <div mix={kpiCardStyles}>
            <span>LCP / INP / CLS</span>
            <strong mix={css({ fontSize: "0.88rem" })}>
              <span style={{ color: vitalColor("lcp", data.totals.lcpAvgMs) }}>
                {formatAnalyticsMs(data.totals.lcpAvgMs)}
              </span>
              {" · "}
              <span style={{ color: vitalColor("inp", data.totals.inpAvgMs) }}>
                {formatAnalyticsMs(data.totals.inpAvgMs)}
              </span>
              {" · "}
              <span style={{ color: vitalColor("cls", data.totals.clsAvg) }}>
                {data.totals.clsAvg !== null
                  ? data.totals.clsAvg.toFixed(3)
                  : "-"}
              </span>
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
                  ? "Hourly Human Traffic (Last 24h)"
                  : `Daily Human Traffic (Last ${data.days}d)`}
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

        <Panel>
          <Stack mix={css({ gap: "0.35rem" })}>
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "center",
              })}
            >
              <strong mix={css({ fontSize: "0.84rem" })}>
                Top Pages &amp; Trend (Humans)
              </strong>
              <Text
                mix={css({
                  fontFamily: tokens.font.mono,
                  fontSize: "0.7rem",
                  color: tokens.muted,
                })}
              >
                {data.topPages.length} pages
              </Text>
            </Inline>
            {data.topPages.length === 0 ? (
              <Text mix={css({ color: tokens.muted, fontSize: "0.82rem" })}>
                No human pageviews recorded in this window yet.
              </Text>
            ) : (
              <div>
                {data.topPages.map((p) => (
                  <div key={p.path} mix={sparkRowStyles}>
                    <span
                      mix={css({
                        fontFamily: tokens.font.mono,
                        fontSize: "0.8rem",
                        color: tokens.ink,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        minWidth: 0,
                        flex: 1,
                      })}
                      title={p.path}
                    >
                      {p.path}
                    </span>
                    {p.sparkline && p.sparkline.length > 0 ? (
                      <Sparkline values={p.sparkline} />
                    ) : null}
                    <span
                      mix={css({
                        fontFamily: tokens.font.mono,
                        fontSize: "0.76rem",
                        color: tokens.muted,
                        whiteSpace: "nowrap",
                        minWidth: "6.2rem",
                        textAlign: "right",
                      })}
                    >
                      <strong style={{ color: "var(--hui-ink)" }}>
                        {p.views.toLocaleString()}
                      </strong>{" "}
                      · {p.avgMs}ms
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Stack>
        </Panel>

        <div mix={sectionHeadingStyles}>Human Audience &amp; Navigation</div>
        <div mix={breakdownGridStyles}>
          {hasRefUrls ? (
            <Panel>
              <Stack mix={css({ gap: "0.45rem" })}>
                <strong mix={css({ fontSize: "0.84rem" })}>
                  Top Referrer URLs
                </strong>
                <div>
                  {(data.topReferrerUrls ?? []).map((r) => {
                    const display = r.url.replace(/^https?:\/\//i, "");
                    return (
                      <div key={r.url} mix={sparkRowStyles}>
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          mix={css({
                            fontFamily: tokens.font.mono,
                            fontSize: "0.76rem",
                            color: tokens.ink,
                            textDecoration: "underline",
                            textUnderlineOffset: "2px",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            minWidth: 0,
                            flex: 1,
                          })}
                          title={r.url}
                        >
                          {display}
                        </a>
                        <span
                          mix={css({
                            fontFamily: tokens.font.mono,
                            fontSize: "0.76rem",
                            color: tokens.muted,
                            whiteSpace: "nowrap",
                          })}
                        >
                          {r.views.toLocaleString()}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </Stack>
            </Panel>
          ) : (
            <AnalyticsBarPanel
              title="Top Referrers"
              rows={data.topReferrers.map((r) => ({
                label: r.host,
                count: r.views,
              }))}
              emptyText="Mostly direct traffic in this window."
            />
          )}

          {hasRefUrls ? (
            <AnalyticsBarPanel
              title="Top Referrer Domains"
              rows={data.topReferrers.map((r) => ({
                label: r.host,
                count: r.views,
              }))}
              emptyText="Mostly direct traffic in this window."
            />
          ) : null}

          {hasCampaigns ? (
            <AnalyticsBarPanel
              title="Campaigns (utm_source / ref)"
              rows={(data.topCampaigns ?? []).map((c) => ({
                label: c.campaign,
                count: c.views,
              }))}
            />
          ) : null}

          <AnalyticsBarPanel
            title="Entry Pages"
            rows={(data.topEntryPages ?? []).map((p) => ({
              label: p.path,
              count: p.views,
            }))}
            emptyText="No visitor entry pages yet."
          />
          <AnalyticsBarPanel
            title="Exit Pages"
            rows={(data.topExitPages ?? []).map((p) => ({
              label: p.path,
              count: p.views,
            }))}
            emptyText="No visitor exit pages yet."
          />
          <AnalyticsBarPanel
            title="Countries"
            rows={data.topCountries.map((c) => ({
              label: c.country,
              count: c.views,
            }))}
          />
          <AnalyticsBarPanel
            title="Cities (GeoIP)"
            rows={(data.topCities ?? []).map((c) => ({
              label: c.country ? `${c.city}, ${c.country}` : c.city,
              count: c.views,
            }))}
            emptyText="No city GeoIP data in this window."
          />
          <AnalyticsBarPanel
            title="Browsers (Humans)"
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

        <div mix={sectionHeadingStyles}>Automated Bots &amp; 404s</div>
        <div mix={breakdownGridStyles}>
          <AnalyticsBarPanel
            title="Bot &amp; Crawler Families"
            rows={(data.topBots ?? []).map((b) => ({
              label: `${b.name} (${b.category})`,
              count: b.requests,
              right: b.requests.toLocaleString(),
            }))}
            emptyText={
              hasBots
                ? undefined
                : "No automated bot traffic recorded in this window."
            }
          />
          <AnalyticsBarPanel
            title="Top 404s (Human vs. Bot)"
            rows={(data.top404s ?? []).map((r) => ({
              label: r.path,
              count: r.human + r.bot,
              right: `${r.human} human · ${r.bot} bot`,
            }))}
            emptyText={
              has404s ? undefined : "Zero 404 responses in this window."
            }
          />
        </div>
      </>
    );
  };
}
