import { Badge, Inline, Panel, Stack } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type {
  ClientPerfGroup,
  TelemetryClientHealthSummary,
} from "../store.ts";
import { formatIsoShort } from "./shell.tsx";

const pillRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.4rem",
  alignItems: "center",
});

const pillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.22rem 0.6rem",
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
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

const kpiGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
  gap: "0.65rem",
});

const kpiCardStyles = css({
  padding: "0.75rem 0.9rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
});

const kpiLabelStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.68rem",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: tokens.muted,
});

const kpiValueStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "1.45rem",
  fontWeight: 700,
  color: tokens.ink,
  lineHeight: 1.1,
  "&[data-tone='danger']": {
    color: "#9b1c1c",
  },
  "&[data-tone='warn']": {
    color: "#92400e",
  },
});

const kpiSubStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: tokens.muted,
});

const tableWrapStyles = css({
  overflowX: "auto",
});

const tableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  "& th": {
    textAlign: "left",
    padding: "0.45rem 0.55rem",
    borderBottom: `1px solid ${tokens.border}`,
    color: tokens.muted,
    fontWeight: 600,
    fontSize: "0.68rem",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
  },
  "& td": {
    padding: "0.48rem 0.55rem",
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "top",
  },
});

const errorTypeBadgeStyles = css({
  background: "#fde8e8",
  color: "#9b1c1c",
});

const engineBadgeStyles = css({
  background: tokens.canvas,
  color: tokens.ink,
  textTransform: "uppercase",
  letterSpacing: "0.03em",
});

const fpsBadgeStyles = css({
  fontWeight: 700,
  "&[data-fps-tier='good']": {
    background: "#e6f4ea",
    color: "#137333",
  },
  "&[data-fps-tier='warn']": {
    background: "#fef3c7",
    color: "#92400e",
  },
  "&[data-fps-tier='bad']": {
    background: "#fde8e8",
    color: "#9b1c1c",
  },
});

const slowBadgeStyles = css({
  background: "#fde8e8",
  color: "#9b1c1c",
  fontWeight: 700,
});

const stackDetailsStyles = css({
  marginTop: "0.3rem",
  "& summary": {
    cursor: "pointer",
    color: tokens.muted,
    fontSize: "0.69rem",
    userSelect: "none",
  },
  "& pre": {
    margin: "0.35rem 0 0",
    padding: "0.45rem 0.55rem",
    background: tokens.canvas,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    fontSize: "0.68rem",
    lineHeight: 1.4,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    maxWidth: "34rem",
    maxHeight: "12rem",
    overflowY: "auto",
  },
});

const breakdownDetailsStyles = css({
  marginTop: "0.28rem",
  "& summary": {
    cursor: "pointer",
    color: tokens.muted,
    fontSize: "0.69rem",
    userSelect: "none",
  },
});

const headerLinkStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  color: tokens.muted,
  textDecoration: "none",
  "&:hover": {
    textDecoration: "underline",
    color: tokens.ink,
  },
});

function fpsTier(avgFps: number): "good" | "warn" | "bad" {
  if (avgFps >= 50) return "good";
  if (avgFps >= 30) return "warn";
  return "bad";
}

function formatRelativeSeen(ts: number, now: number): string {
  const diffMs = Math.max(0, now - ts);
  const secs = Math.floor(diffMs / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function renderPerfBreakdown(p: ClientPerfGroup) {
  const gpuSummary = p.topGpus
    .slice(0, 2)
    .map((g) => `${g.gpu} (${g.avgFps.toFixed(0)} fps)`)
    .join(", ");
  const browserSummary = p.topBrowsers
    .slice(0, 3)
    .map((b) => b.browser)
    .join(", ");

  return (
    <div mix={css({ display: "flex", flexDirection: "column", gap: "0.2rem" })}>
      {gpuSummary ? (
        <div mix={css({ fontSize: "0.71rem" })}>{gpuSummary}</div>
      ) : null}
      {browserSummary ? (
        <div mix={css({ fontSize: "0.69rem", color: tokens.muted })}>
          {browserSummary}
        </div>
      ) : null}
      {!gpuSummary && !browserSummary ? (
        <span mix={css({ color: tokens.muted })}>—</span>
      ) : null}
      {p.slowestProfile &&
      (p.slowestProfile.avgFps < 50 ||
        p.slowestProfile.p95FrameMs > 50 ||
        p.breakdown.length > 1) ? (
        <div
          mix={css({
            fontSize: "0.68rem",
            color:
              p.slowestProfile.avgFps < 30 || p.slowestProfile.p95FrameMs > 50
                ? "#9b1c1c"
                : "#92400e",
          })}
        >
          Slowest: {p.slowestProfile.label} (
          {p.slowestProfile.avgFps.toFixed(1)} fps · p95{" "}
          {p.slowestProfile.p95FrameMs.toFixed(1)}ms)
        </div>
      ) : null}
      {p.breakdown.length > 1 ? (
        <details mix={breakdownDetailsStyles}>
          <summary>
            Device / GPU breakdown ({p.breakdown.length} profiles)
          </summary>
          <div
            mix={css({
              marginTop: "0.3rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.2rem",
              fontSize: "0.68rem",
            })}
          >
            {p.breakdown.map((item) => (
              <div
                key={`${item.gpu}-${item.browser}-${item.device}`}
                mix={css({
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "0.6rem",
                  padding: "0.18rem 0.35rem",
                  background: tokens.canvas,
                  borderRadius: "3px",
                })}
              >
                <span>{[item.gpu, item.browser, item.device].join(" · ")}</span>
                <span mix={css({ whiteSpace: "nowrap" })}>
                  {item.samples}× · {item.avgFps.toFixed(1)} fps · p95{" "}
                  {item.p95FrameMs.toFixed(1)}ms
                  {item.slowSessions > 0 ? ` · ${item.slowSessions} slow` : ""}
                </span>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

export function TelemetryClientHealthView(
  handle: Handle<{ summary: TelemetryClientHealthSummary; days: number }>,
) {
  return () => {
    const { summary, days } = handle.props;
    const now = Date.now();
    const allSites = Array.from(
      new Set([
        "all",
        ...summary.sites,
        ...(summary.siteId !== "all" ? [summary.siteId] : []),
      ]),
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
                href={`/analytics?tab=client&site=${encodeURIComponent(s)}&days=${days}`}
                data-active={summary.siteId === s ? "true" : "false"}
                mix={pillStyles}
              >
                {s === "all" ? "All Sites" : s}
              </a>
            ))}
            <Badge>Client errors · WebGL / WebGPU / MapLibre</Badge>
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
                href={`/analytics?tab=client&site=${encodeURIComponent(summary.siteId)}&days=${r.d}`}
                data-active={days === r.d ? "true" : "false"}
                mix={pillStyles}
              >
                {r.label}
              </a>
            ))}
          </div>
        </Inline>

        <div mix={kpiGridStyles}>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Total Client Errors</span>
            <span
              mix={kpiValueStyles}
              data-tone={summary.totals.totalErrors > 0 ? "danger" : "neutral"}
            >
              {summary.totals.totalErrors.toLocaleString()}
            </span>
            <span mix={kpiSubStyles}>in {days}d window</span>
          </div>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Unique Error Groups</span>
            <span mix={kpiValueStyles}>
              {summary.totals.uniqueErrorGroups.toLocaleString()}
            </span>
            <span mix={kpiSubStyles}>host · type · message · route</span>
          </div>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Render Perf Samples</span>
            <span mix={kpiValueStyles}>
              {summary.totals.perfSamples.toLocaleString()}
            </span>
            <span mix={kpiSubStyles}>WebGL · WebGPU · MapLibre</span>
          </div>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Slow Render Sessions (&lt; 30 fps)</span>
            <span
              mix={kpiValueStyles}
              data-tone={summary.totals.slowSessions > 0 ? "warn" : "neutral"}
            >
              {summary.totals.slowSessions.toLocaleString()}
            </span>
            <span mix={kpiSubStyles}>&lt; 30 fps or p95 &gt; 50ms</span>
          </div>
        </div>

        <Panel>
          <Stack mix={css({ gap: "0.55rem" })}>
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
              })}
            >
              <strong>Grouped Frontend Errors ({summary.errors.length})</strong>
              <a href="/stream?kind=client_error" mix={headerLinkStyles}>
                Explore raw error events →
              </a>
            </Inline>

            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>Error</th>
                    <th>Host / Route</th>
                    <th>Component</th>
                    <th>Browsers &amp; OS</th>
                    <th>Count</th>
                    <th>Last Seen</th>
                    <th>Trace</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.errors.length === 0 ? (
                    <tr>
                      <td colSpan={7} mix={css({ color: tokens.muted })}>
                        No frontend client errors recorded in this window.
                      </td>
                    </tr>
                  ) : (
                    summary.errors.map((g) => (
                      <tr
                        key={`${g.host}|${g.errorType}|${g.errorMessage}|${g.httpRoute}|${g.component}`}
                      >
                        <td mix={css({ minWidth: "220px" })}>
                          <div
                            mix={css({
                              display: "flex",
                              alignItems: "baseline",
                              flexWrap: "wrap",
                              gap: "0.4rem",
                            })}
                          >
                            <Badge mix={errorTypeBadgeStyles}>
                              {g.errorType}
                            </Badge>
                            <span mix={css({ fontWeight: 600 })}>
                              {g.errorMessage}
                            </span>
                          </div>
                          {g.sampleSource ? (
                            <div
                              mix={css({
                                marginTop: "0.2rem",
                                fontSize: "0.69rem",
                                color: tokens.muted,
                              })}
                            >
                              {g.sampleSource}
                            </div>
                          ) : null}
                          {g.sampleStack ? (
                            <details mix={stackDetailsStyles}>
                              <summary>Stack preview</summary>
                              <pre>{g.sampleStack}</pre>
                            </details>
                          ) : null}
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          <div>{g.host || g.siteId || "—"}</div>
                          <div
                            mix={css({
                              fontSize: "0.7rem",
                              color: tokens.muted,
                            })}
                          >
                            {g.httpRoute}
                          </div>
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          {g.component ? (
                            <Badge>{g.component}</Badge>
                          ) : (
                            <span mix={css({ color: tokens.muted })}>—</span>
                          )}
                        </td>
                        <td>
                          <div>
                            {g.browsers.length > 0 ? (
                              g.browsers.join(", ")
                            ) : (
                              <span mix={css({ color: tokens.muted })}>—</span>
                            )}
                          </div>
                          {g.devices.length > 0 ? (
                            <div
                              mix={css({
                                fontSize: "0.69rem",
                                color: tokens.muted,
                              })}
                            >
                              {g.devices.join(", ")}
                            </div>
                          ) : null}
                        </td>
                        <td
                          mix={css({
                            fontWeight: 700,
                            whiteSpace: "nowrap",
                          })}
                        >
                          {g.count.toLocaleString()}
                        </td>
                        <td
                          mix={css({
                            whiteSpace: "nowrap",
                            color: tokens.muted,
                          })}
                          title={formatIsoShort(g.lastSeenMs)}
                        >
                          {formatRelativeSeen(g.lastSeenMs, now)}
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          {g.latestTraceId ? (
                            <a
                              href={`/traces/${encodeURIComponent(g.latestTraceId)}`}
                            >
                              {g.latestTraceId.slice(0, 8)}…
                            </a>
                          ) : (
                            <span mix={css({ color: tokens.muted })}>—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Stack>
        </Panel>

        <Panel>
          <Stack mix={css({ gap: "0.55rem" })}>
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
              })}
            >
              <strong>
                WebGL / WebGPU / MapLibre Performance ({summary.perf.length})
              </strong>
              <a href="/stream?kind=client_perf" mix={headerLinkStyles}>
                Explore raw perf samples →
              </a>
            </Inline>

            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>Component / Engine</th>
                    <th>Samples</th>
                    <th>Avg FPS</th>
                    <th>p95 Frame</th>
                    <th>Jank %</th>
                    <th>Init</th>
                    <th>Slow</th>
                    <th>GPU / Browser Breakdown</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.perf.length === 0 ? (
                    <tr>
                      <td colSpan={8} mix={css({ color: tokens.muted })}>
                        No WebGL, WebGPU, or MapLibre performance samples
                        recorded in this window.
                      </td>
                    </tr>
                  ) : (
                    summary.perf.map((p) => {
                      const tier = fpsTier(p.avgFps);
                      return (
                        <tr key={`${p.component}|${p.engine}|${p.host}`}>
                          <td mix={css({ whiteSpace: "nowrap" })}>
                            <Inline
                              mix={css({
                                gap: "0.4rem",
                                alignItems: "center",
                              })}
                            >
                              <strong>{p.component}</strong>
                              <Badge mix={engineBadgeStyles}>{p.engine}</Badge>
                            </Inline>
                            <div
                              mix={css({
                                fontSize: "0.7rem",
                                color: tokens.muted,
                                marginTop: "0.15rem",
                              })}
                            >
                              {p.host || p.siteId || "—"}
                              {p.latestTraceId ? (
                                <>
                                  {" · "}
                                  <a
                                    href={`/traces/${encodeURIComponent(p.latestTraceId)}`}
                                  >
                                    {p.latestTraceId.slice(0, 8)}…
                                  </a>
                                </>
                              ) : null}
                            </div>
                          </td>
                          <td mix={css({ whiteSpace: "nowrap" })}>
                            <div>{p.samples.toLocaleString()}</div>
                            {p.totalSampleS > 0 ? (
                              <div
                                mix={css({
                                  fontSize: "0.68rem",
                                  color: tokens.muted,
                                })}
                              >
                                {p.totalSampleS}s
                              </div>
                            ) : null}
                          </td>
                          <td mix={css({ whiteSpace: "nowrap" })}>
                            <Badge mix={fpsBadgeStyles} data-fps-tier={tier}>
                              {p.avgFps.toFixed(1)} fps
                            </Badge>
                          </td>
                          <td
                            mix={css({
                              whiteSpace: "nowrap",
                              color: p.p95FrameMs > 50 ? "#9b1c1c" : tokens.ink,
                              fontWeight: p.p95FrameMs > 50 ? 700 : 400,
                            })}
                          >
                            {p.p95FrameMs.toFixed(1)} ms
                          </td>
                          <td mix={css({ whiteSpace: "nowrap" })}>
                            {p.avgJankPct.toFixed(1)}%
                          </td>
                          <td mix={css({ whiteSpace: "nowrap" })}>
                            {p.avgInitMs !== null
                              ? `${Math.round(p.avgInitMs)} ms`
                              : "—"}
                          </td>
                          <td mix={css({ whiteSpace: "nowrap" })}>
                            {p.slowSessions > 0 ? (
                              <Badge mix={slowBadgeStyles}>
                                {p.slowSessions.toLocaleString()}
                              </Badge>
                            ) : (
                              <span mix={css({ color: tokens.muted })}>0</span>
                            )}
                          </td>
                          <td mix={css({ minWidth: "240px" })}>
                            {renderPerfBreakdown(p)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Stack>
        </Panel>
      </Stack>
    );
  };
}
