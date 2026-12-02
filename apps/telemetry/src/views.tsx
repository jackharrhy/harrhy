import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Input,
  Notice,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import {
  composeTheme,
  densityOverrides,
  graphiteTheme,
  themeRoot,
  themeStyles,
  tokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { renderToString } from "remix/component/server";
import type { TelemetryArchiveRow, TelemetryStatsSnapshot } from "./store.ts";
import type { TelemetryEventRow } from "./otlp.ts";

const compactTheme = composeTheme(graphiteTheme, densityOverrides.compact);

const shellStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  fontSize: "0.875rem",
});

const containerStyles = css({
  width: "min(76rem, 100%)",
  margin: "0 auto",
  padding: `${space(2)} ${space(2)} ${space(5)}`,
  boxSizing: "border-box",
});

const headerStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
  paddingBottom: space(1.25),
  marginBottom: space(1.75),
  borderBottom: `1px solid ${tokens.border}`,
});

const brandStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontSize: "1.3rem",
  fontWeight: 700,
  letterSpacing: "-0.02em",
});

const statGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))",
  gap: space(1),
});

const statCardStyles = css({
  padding: `${space(0.85)} ${space(1)}`,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  "& span": {
    display: "block",
    fontSize: "0.7rem",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: tokens.muted,
  },
  "& strong": {
    fontFamily: tokens.font.mono,
    fontSize: "1.05rem",
    color: tokens.ink,
  },
});

const filterBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.75),
  alignItems: "center",
  "& select": {
    height: "2rem",
    padding: "0 0.5rem",
    fontFamily: tokens.font.ui,
    fontSize: "0.8rem",
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
  },
});

const tableWrapStyles = css({
  width: "100%",
  overflowX: "auto",
});

const tableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontFamily: tokens.font.mono,
  fontSize: "0.76rem",
  lineHeight: 1.45,
  "& th, & td": {
    textAlign: "left",
    padding: "0.45rem 0.55rem",
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "top",
  },
  "& th": {
    color: tokens.muted,
    fontFamily: tokens.font.ui,
    fontSize: "0.7rem",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    fontWeight: 600,
    whiteSpace: "nowrap",
  },
  "& details summary": {
    cursor: "pointer",
    color: tokens.muted,
  },
  "& details pre": {
    margin: "0.4rem 0 0",
    padding: "0.55rem",
    background: tokens.canvas,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    maxWidth: "38rem",
    fontSize: "0.72rem",
  },
});

function formatIsoShort(ms: number): string {
  try {
    return new Date(ms).toISOString().replace("T", " ").slice(0, 23);
  } catch {
    return String(ms);
  }
}

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "-";
  return `${ms.toFixed(ms < 10 ? 2 : 1)}ms`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function TelemetryDocument(
  handle: Handle<{
    title: string;
    authenticated: boolean;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{props.title}</title>
        </head>
        <body mix={[themeStyles(compactTheme), themeRoot, shellStyles]}>
          <div mix={containerStyles}>
            <header mix={headerStyles}>
              <Inline>
                <a href="/" mix={brandStyles}>
                  Harrhy Telemetry
                </a>
                <Badge>OTLP + DO + R2</Badge>
              </Inline>
              {props.authenticated && (
                <Inline>
                  <form method="post" action="/api/flush">
                    <Button type="submit" variant="secondary">
                      Flush to R2
                    </Button>
                  </form>
                  <ButtonLink href="/" variant="quiet">
                    Refresh
                  </ButtonLink>
                  <form method="post" action="/logout">
                    <Button type="submit" variant="quiet">
                      Sign out
                    </Button>
                  </form>
                </Inline>
              )}
            </header>
            <main>{props.children}</main>
          </div>
        </body>
      </html>
    );
  };
}

export function renderTelemetryUnlockPage(props: { error?: string }) {
  return (
    <TelemetryDocument title="Unlock — Telemetry" authenticated={false}>
      <Panel>
        <form method="post" action="/auth">
          <Stack>
            <h1>Telemetry Inspector</h1>
            <Text tone="muted">
              Enter the collector bearer token (<code>TELEMETRY_TOKEN</code>) to
              inspect wide events, traces, and R2 archives.
            </Text>
            {props.error && <Notice tone="danger">{props.error}</Notice>}
            <label htmlFor="telemetry-token">Bearer token</label>
            <Input
              id="telemetry-token"
              name="token"
              type="password"
              required
              autoComplete="current-password"
            />
            <Inline>
              <Button type="submit" variant="primary">
                Unlock
              </Button>
            </Inline>
          </Stack>
        </form>
      </Panel>
    </TelemetryDocument>
  );
}

function renderOutcomeBadge(outcome: string) {
  const toneStyle =
    outcome === "error"
      ? { background: "#fde8e8", color: "#9b1c1c" }
      : outcome === "degraded"
        ? { background: "#fef3c7", color: "#92400e" }
        : { background: "#e6f4ea", color: "#137333" };
  return <Badge mix={css(toneStyle)}>{outcome || "ok"}</Badge>;
}

export function renderTelemetryHomePage(props: {
  events: TelemetryEventRow[];
  stats: TelemetryStatsSnapshot;
  archives: TelemetryArchiveRow[];
  filters: {
    service: string;
    outcome: string;
    siteId: string;
    q: string;
  };
  flash?: string;
}) {
  const { events, stats, archives, filters } = props;
  return (
    <TelemetryDocument title="Telemetry — Harrhy" authenticated={true}>
      <Stack mix={css({ gap: space(2) })}>
        {props.flash && <Notice tone="neutral">{props.flash}</Notice>}

        <div mix={statGridStyles}>
          <div mix={statCardStyles}>
            <span>Buffered Events</span>
            <strong>{stats.totalBuffered}</strong>
          </div>
          <div mix={statCardStyles}>
            <span>Unarchived</span>
            <strong>{stats.unarchivedCount}</strong>
          </div>
          <div mix={statCardStyles}>
            <span>Degraded / Error</span>
            <strong>
              {stats.degradedCount} / {stats.errorCount}
            </strong>
          </div>
          <div mix={statCardStyles}>
            <span>R2 Archives</span>
            <strong>{stats.archiveCount}</strong>
          </div>
        </div>

        <Panel>
          <form method="get" action="/" mix={filterBarStyles}>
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
            <Input
              name="site"
              value={filters.siteId}
              placeholder="site (e.g. jack)"
              aria-label="Site filter"
              mix={css({ maxWidth: "10rem" })}
            />
            <Input
              name="q"
              value={filters.q}
              placeholder="Search operation, route, error…"
              aria-label="Search query"
              mix={css({ flex: 1, minWidth: "12rem" })}
            />
            <Button type="submit" variant="primary">
              Filter
            </Button>
            {(filters.service ||
              filters.outcome ||
              filters.siteId ||
              filters.q) && (
              <ButtonLink href="/" variant="quiet">
                Clear
              </ButtonLink>
            )}
          </form>
        </Panel>

        <Panel>
          <Stack>
            <Inline>
              <h2>Recent Wide Events ({events.length})</h2>
            </Inline>
            {events.length === 0 ? (
              <Text tone="muted">
                No telemetry events matched. Configure{" "}
                <code>TELEMETRY_OTLP_URL</code> on Hub or post OTLP/JSON
                payloads to <code>POST /v1/logs</code>.
              </Text>
            ) : (
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Time (UTC)</th>
                      <th>Outcome</th>
                      <th>Service</th>
                      <th>Operation</th>
                      <th>Duration</th>
                      <th>Site / Route</th>
                      <th>Trace</th>
                      <th>Payload</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((ev) => (
                      <tr key={ev.id}>
                        <td>{formatIsoShort(ev.ts)}</td>
                        <td>{renderOutcomeBadge(ev.outcome)}</td>
                        <td>{ev.service}</td>
                        <td>
                          <div>{ev.operation}</div>
                          {ev.error_message && (
                            <div mix={css({ color: tokens.danger })}>
                              {ev.error_type ? `${ev.error_type}: ` : ""}
                              {ev.error_message}
                            </div>
                          )}
                        </td>
                        <td>{formatDuration(ev.duration_ms)}</td>
                        <td>
                          {[
                            ev.site_id,
                            ev.http_method && ev.http_route
                              ? `${ev.http_method} ${ev.http_route}`
                              : ev.http_route,
                            ev.http_status ? String(ev.http_status) : "",
                          ]
                            .filter(Boolean)
                            .join(" · ") || "-"}
                        </td>
                        <td>
                          {ev.trace_id ? (
                            <a
                              href={`/traces/${encodeURIComponent(ev.trace_id)}`}
                            >
                              {ev.trace_id.slice(0, 12)}…
                            </a>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td>
                          <details>
                            <summary>
                              {ev.archived ? "archived" : "buffered"}
                            </summary>
                            <pre>{prettyJson(ev.raw_json)}</pre>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Stack>
        </Panel>

        <Panel>
          <Stack>
            <h2>R2 NDJSON Archives ({archives.length})</h2>
            {archives.length === 0 ? (
              <Text tone="muted">
                No R2 batches flushed yet. Unarchived events flush automatically
                on alarm or via Flush to R2.
              </Text>
            ) : (
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Object Key</th>
                      <th>Events</th>
                      <th>Size</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {archives.map((arc) => (
                      <tr key={arc.key}>
                        <td>
                          <a
                            href={`/api/archives/object?key=${encodeURIComponent(arc.key)}`}
                          >
                            {arc.key}
                          </a>
                        </td>
                        <td>{arc.event_count}</td>
                        <td>{formatBytes(arc.byte_size)}</td>
                        <td>{formatIsoShort(arc.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Stack>
        </Panel>
      </Stack>
    </TelemetryDocument>
  );
}

export function renderTelemetryTracePage(props: {
  traceId: string;
  spans: TelemetryEventRow[];
}) {
  return (
    <TelemetryDocument
      title={`Trace ${props.traceId.slice(0, 12)} — Telemetry`}
      authenticated={true}
    >
      <Stack mix={css({ gap: space(1.5) })}>
        <Inline>
          <ButtonLink href="/" variant="quiet">
            ← All events
          </ButtonLink>
          <h1>Trace {props.traceId}</h1>
          <Badge>{props.spans.length} spans</Badge>
        </Inline>
        {props.spans.length === 0 ? (
          <Notice>No buffered spans found for trace ID {props.traceId}.</Notice>
        ) : (
          <Panel>
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>Time (UTC)</th>
                    <th>Outcome</th>
                    <th>Service</th>
                    <th>Operation</th>
                    <th>Span</th>
                    <th>Parent</th>
                    <th>Duration</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {props.spans.map((sp) => (
                    <tr key={sp.id}>
                      <td>{formatIsoShort(sp.ts)}</td>
                      <td>{renderOutcomeBadge(sp.outcome)}</td>
                      <td>{sp.service}</td>
                      <td>{sp.operation}</td>
                      <td>{sp.span_id || "-"}</td>
                      <td>{sp.parent_span_id || "-"}</td>
                      <td>{formatDuration(sp.duration_ms)}</td>
                      <td>
                        <details>
                          <summary>inspect</summary>
                          <pre>{prettyJson(sp.raw_json)}</pre>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </Stack>
    </TelemetryDocument>
  );
}

export async function renderTelemetryHtml(
  node: RemixNode,
  status = 200,
): Promise<Response> {
  const html = await renderToString(node);
  return new Response(`<!doctype html>${html}`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
