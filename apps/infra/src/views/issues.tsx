import { formatIsoShort } from "@harrhy/orbit/std";
import { Badge, Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { tableStyles } from "../components/events-table.tsx";
import type {
  AnomalyBandsSnapshot,
  AnomalyDirection,
  AnomalyMetric,
} from "../anomalies.ts";
import type {
  ErrorIssueDetailResult,
  ErrorIssueListResult,
  ErrorIssueRow,
} from "../issues.ts";

const REPO_COMMIT_BASE = "https://github.com/jackharrhy/harrhy/commit/";

type IssueStatusFilter =
  | "open"
  | "acknowledged"
  | "resolved"
  | "ignored"
  | "all";

const pillBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.4rem",
  alignItems: "center",
  justifyContent: "space-between",
});

const pillGroupStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.4rem",
  alignItems: "center",
});

const pillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.24rem 0.65rem",
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  textDecoration: "none",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.surface,
  "&:hover": {
    color: tokens.ink,
    borderColor: tokens.ink,
  },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

const searchFormStyles = css({
  display: "flex",
  gap: "0.4rem",
  alignItems: "center",
  "& input": {
    fontFamily: tokens.font.mono,
    fontSize: "0.76rem",
    padding: "0.26rem 0.55rem",
    borderRadius: "4px",
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    color: tokens.ink,
    minWidth: "12rem",
  },
});

const monoStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
});

const headingStyles = css({
  fontWeight: 600,
  fontSize: "0.86rem",
});

const smallTextStyles = css({
  fontSize: "0.8rem",
});

const linkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  "&:hover": { textDecoration: "underline" },
});

const mutedLinkStyles = css({
  color: tokens.muted,
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  textDecoration: "none",
  "&:hover": { color: tokens.ink, textDecoration: "underline" },
});

const msgCellStyles = css({
  maxWidth: "34rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
});

const quickBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  borderRadius: "4px",
  padding: "0.14rem 0.45rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.68rem",
  cursor: "pointer",
  "&:hover": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

const preBoxStyles = css({
  margin: 0,
  padding: "0.7rem 0.85rem",
  borderRadius: "4px",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.mono,
  fontSize: "0.76rem",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
});

const formFieldStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
  fontSize: "0.76rem",
  color: tokens.muted,
  "& input[type='text'], & textarea": {
    fontFamily: tokens.font.mono,
    fontSize: "0.78rem",
    padding: "0.4rem 0.55rem",
    borderRadius: "4px",
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    color: tokens.ink,
    width: "100%",
    boxSizing: "border-box",
  },
});

const noteItemStyles = css({
  padding: "0.6rem 0.75rem",
  borderRadius: "4px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
});

const statusBadgeStyles: Record<
  ErrorIssueRow["status"],
  ReturnType<typeof css>
> = {
  open: css({
    color: "#dc2626",
    borderColor: "rgba(220, 38, 38, 0.35)",
  }),
  acknowledged: css({
    color: "#d97706",
    borderColor: "rgba(217, 119, 6, 0.35)",
  }),
  resolved: css({
    color: "#16a34a",
    borderColor: "rgba(22, 163, 74, 0.35)",
  }),
  ignored: css({
    color: tokens.muted,
  }),
};

const warnBadgeStyles = css({
  color: "#d97706",
  borderColor: "rgba(217, 119, 6, 0.35)",
});

const anomalyDirectionStyles: Record<
  AnomalyDirection,
  ReturnType<typeof css>
> = {
  high: css({
    color: "#dc2626",
    borderColor: "rgba(220, 38, 38, 0.35)",
  }),
  low: css({
    color: "#d97706",
    borderColor: "rgba(217, 119, 6, 0.35)",
  }),
};

const anomalyStatusLineStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  color: tokens.muted,
});

const ANOMALY_METRIC_LABEL: Record<AnomalyMetric, string> = {
  requests: "requests/h",
  p95_ms: "p95 latency",
  error_rate_pct: "error rate",
};

function formatAnomalyValue(metric: AnomalyMetric, value: number): string {
  if (metric === "p95_ms") return `${value}ms`;
  if (metric === "error_rate_pct") return `${value}%`;
  return String(value);
}

function formatUtcHour(utcHour: number): string {
  return `${String(utcHour).padStart(2, "0")}:00Z`;
}

function relativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function issuesListHref(params: {
  status?: IssueStatusFilter;
  q?: string;
  service?: string;
}): string {
  const sp = new URLSearchParams();
  if (params.status && params.status !== "open") {
    sp.set("status", params.status);
  }
  if (params.q) sp.set("q", params.q);
  if (params.service) sp.set("service", params.service);
  const qs = sp.toString();
  return qs ? `/issues?${qs}` : "/issues";
}

export interface TelemetryIssuesViewProps {
  data: ErrorIssueListResult;
  anomalies?: AnomalyBandsSnapshot;
  status: IssueStatusFilter;
  q: string;
  service: string;
  notice?: string;
}

export function TelemetryIssuesView(handle: Handle<TelemetryIssuesViewProps>) {
  return () => {
    const { data, anomalies, status, q, service, notice } = handle.props;
    const { issues, counts } = data;
    const totalAll =
      counts.open + counts.acknowledged + counts.resolved + counts.ignored;
    const returnTo = issuesListHref({ status, q, service });

    const tabs: ReadonlyArray<{
      id: IssueStatusFilter;
      label: string;
      count: number;
    }> = [
      { id: "open", label: "Open", count: counts.open },
      { id: "acknowledged", label: "Acknowledged", count: counts.acknowledged },
      { id: "resolved", label: "Resolved", count: counts.resolved },
      { id: "ignored", label: "Ignored", count: counts.ignored },
      { id: "all", label: "All", count: totalAll },
    ];

    return (
      <Stack mix={css({ gap: "0.9rem" })}>
        <div mix={pillBarStyles}>
          <div mix={pillGroupStyles}>
            {tabs.map((tab) => (
              <a
                key={tab.id}
                href={issuesListHref({ status: tab.id, q, service })}
                data-active={status === tab.id ? "true" : "false"}
                mix={pillStyles}
              >
                <span>{tab.label}</span>
                <span>({tab.count})</span>
              </a>
            ))}
          </div>

          <form method="get" action="/issues" mix={searchFormStyles}>
            {status !== "open" ? (
              <input type="hidden" name="status" value={status} />
            ) : null}
            {service ? (
              <input type="hidden" name="service" value={service} />
            ) : null}
            <input
              type="search"
              name="q"
              value={q}
              placeholder="Filter op, message, fp..."
            />
            <Button type="submit">Filter</Button>
          </form>
        </div>

        {notice ? (
          <Panel>
            <Text mix={smallTextStyles}>{notice}</Text>
          </Panel>
        ) : null}

        {anomalies ? (
          anomalies.flagged.length > 0 ? (
            <Panel>
              <Stack mix={css({ gap: "0.55rem" })}>
                <Inline
                  mix={css({
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                  })}
                >
                  <Text mix={headingStyles}>
                    Baseline Anomalies (14d p10–p90)
                  </Text>
                  <span mix={anomalyStatusLineStyles}>
                    {anomalies.flagged.length} flagged across{" "}
                    {anomalies.monitoredServices} monitored{" "}
                    {anomalies.monitoredServices === 1 ? "service" : "services"}
                  </span>
                </Inline>
                <div style="overflow-x:auto">
                  <table mix={tableStyles}>
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th>Metric</th>
                        <th>Dir</th>
                        <th>Current</th>
                        <th>Expected [p10 .. p90]</th>
                        <th>Hour / Basis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {anomalies.flagged.map((a) => (
                        <tr
                          key={`${a.service}:${a.metric}:${a.direction}:${a.hourMs}`}
                        >
                          <td mix={monoStyles}>{a.service}</td>
                          <td mix={monoStyles}>
                            {ANOMALY_METRIC_LABEL[a.metric]}
                          </td>
                          <td>
                            <Badge mix={anomalyDirectionStyles[a.direction]}>
                              {a.direction}
                            </Badge>
                          </td>
                          <td mix={monoStyles} style="font-weight:600">
                            {formatAnomalyValue(a.metric, a.current)}
                          </td>
                          <td mix={monoStyles} style="color:var(--hui-muted)">
                            [{formatAnomalyValue(a.metric, a.p10)} ..{" "}
                            {formatAnomalyValue(a.metric, a.p90)}]
                          </td>
                          <td mix={monoStyles} style="color:var(--hui-muted)">
                            {formatUtcHour(a.utcHour)} - {a.sampleDays}d
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Stack>
            </Panel>
          ) : (
            <div mix={anomalyStatusLineStyles}>
              Hourly baseline (14d p10–p90): all {anomalies.monitoredServices}{" "}
              monitored{" "}
              {anomalies.monitoredServices === 1 ? "service" : "services"}{" "}
              within normal bands.
            </div>
          )
        ) : null}

        <Panel>
          {issues.length === 0 ? (
            <Stack mix={css({ gap: "0.35rem", padding: "1.25rem 0.5rem" })}>
              <Text mix={headingStyles}>
                {status === "open" && !q && !service
                  ? "Error Zero — no open issues."
                  : "No matching issues."}
              </Text>
              <Text tone="muted" mix={smallTextStyles}>
                {status === "open"
                  ? "Resolved and ignored issues are hidden from the Open queue; switch tabs above to review history."
                  : "Try a different status tab or search filter."}
              </Text>
            </Stack>
          ) : (
            <div style="overflow-x:auto">
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>Issue</th>
                    <th>Status</th>
                    <th>Cnt</th>
                    <th>Last seen</th>
                    <th>Service / Operation</th>
                    <th>Message</th>
                    <th>Commit</th>
                    <th>Quick</th>
                  </tr>
                </thead>
                <tbody>
                  {issues.map((issue) => (
                    <tr key={issue.fingerprint}>
                      <td mix={monoStyles}>
                        <a
                          href={`/issues/${encodeURIComponent(issue.fingerprint)}`}
                          mix={linkStyles}
                        >
                          {issue.fingerprint}
                        </a>
                      </td>
                      <td>
                        <Inline mix={css({ gap: "0.3rem" })}>
                          <Badge mix={statusBadgeStyles[issue.status]}>
                            {issue.status}
                          </Badge>
                          {issue.regression_count > 0 ? (
                            <Badge mix={warnBadgeStyles}>
                              regressed ×{issue.regression_count}
                            </Badge>
                          ) : null}
                        </Inline>
                      </td>
                      <td mix={monoStyles}>{issue.occurrence_count}</td>
                      <td
                        mix={monoStyles}
                        title={formatIsoShort(issue.last_seen_at)}
                      >
                        {relativeTime(issue.last_seen_at)}
                      </td>
                      <td mix={monoStyles}>
                        <span style="color:var(--hui-muted)">
                          {issue.service}
                        </span>{" "}
                        {issue.operation}
                      </td>
                      <td mix={msgCellStyles} title={issue.sample_message}>
                        <a
                          href={`/issues/${encodeURIComponent(issue.fingerprint)}`}
                          mix={linkStyles}
                        >
                          {issue.sample_message || issue.normalized_message}
                        </a>
                      </td>
                      <td mix={monoStyles}>
                        {issue.resolved_commit ? (
                          <a
                            href={`${REPO_COMMIT_BASE}${encodeURIComponent(issue.resolved_commit)}`}
                            target="_blank"
                            rel="noreferrer"
                            mix={mutedLinkStyles}
                          >
                            {issue.resolved_commit.slice(0, 8)}
                          </a>
                        ) : (
                          <span style="color:var(--hui-muted)">—</span>
                        )}
                      </td>
                      <td>
                        <Inline
                          mix={css({ gap: "0.25rem", flexWrap: "nowrap" })}
                        >
                          {issue.status !== "resolved" ? (
                            <form
                              method="post"
                              action={`/issues/${encodeURIComponent(issue.fingerprint)}/action`}
                              style="display:inline"
                            >
                              <input
                                type="hidden"
                                name="intent"
                                value="resolve"
                              />
                              <input
                                type="hidden"
                                name="return_to"
                                value={returnTo}
                              />
                              <button type="submit" mix={quickBtnStyles}>
                                Resolve
                              </button>
                            </form>
                          ) : null}
                          {issue.status === "open" ? (
                            <form
                              method="post"
                              action={`/issues/${encodeURIComponent(issue.fingerprint)}/action`}
                              style="display:inline"
                            >
                              <input
                                type="hidden"
                                name="intent"
                                value="ignore"
                              />
                              <input
                                type="hidden"
                                name="return_to"
                                value={returnTo}
                              />
                              <button type="submit" mix={quickBtnStyles}>
                                Ignore
                              </button>
                            </form>
                          ) : null}
                          {issue.status !== "open" ? (
                            <form
                              method="post"
                              action={`/issues/${encodeURIComponent(issue.fingerprint)}/action`}
                              style="display:inline"
                            >
                              <input
                                type="hidden"
                                name="intent"
                                value="reopen"
                              />
                              <input
                                type="hidden"
                                name="return_to"
                                value={returnTo}
                              />
                              <button type="submit" mix={quickBtnStyles}>
                                Reopen
                              </button>
                            </form>
                          ) : null}
                        </Inline>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </Stack>
    );
  };
}

export interface TelemetryIssueDetailViewProps {
  detail: ErrorIssueDetailResult;
  notice?: string;
}

export function TelemetryIssueDetailView(
  handle: Handle<TelemetryIssueDetailViewProps>,
) {
  return () => {
    const { detail, notice } = handle.props;
    const { issue, notes } = detail;
    if (!issue) {
      return (
        <Panel>
          <Stack mix={css({ gap: "0.5rem" })}>
            <Text mix={headingStyles}>Issue not found</Text>
            <a href="/issues" mix={mutedLinkStyles}>
              ← Back to Issues
            </a>
          </Stack>
        </Panel>
      );
    }

    const actionPath = `/issues/${encodeURIComponent(issue.fingerprint)}/action`;

    return (
      <Stack mix={css({ gap: "0.95rem" })}>
        <Inline mix={css({ justifyContent: "space-between", gap: "0.5rem" })}>
          <a href="/issues" mix={mutedLinkStyles}>
            ← Back to Issues
          </a>
          <Inline mix={css({ gap: "0.4rem" })}>
            <Badge mix={statusBadgeStyles[issue.status]}>{issue.status}</Badge>
            {issue.regression_count > 0 ? (
              <Badge mix={warnBadgeStyles}>
                regressed ×{issue.regression_count}
              </Badge>
            ) : null}
          </Inline>
        </Inline>

        {notice ? (
          <Panel>
            <Text mix={smallTextStyles}>{notice}</Text>
          </Panel>
        ) : null}

        <Panel>
          <Stack mix={css({ gap: "0.65rem" })}>
            <Inline
              mix={css({
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "0.5rem",
              })}
            >
              <div>
                <div mix={monoStyles} style="font-weight:700;font-size:0.95rem">
                  {issue.service} - {issue.operation}
                </div>
                <div mix={monoStyles} style="color:var(--hui-muted)">
                  {issue.fingerprint} - {issue.event_kind} - {issue.error_type}
                </div>
              </div>
              <div mix={monoStyles} style="color:var(--hui-muted)">
                {issue.occurrence_count} occurrences - first{" "}
                {formatIsoShort(issue.first_seen_at)} - last{" "}
                {formatIsoShort(issue.last_seen_at)}
              </div>
            </Inline>

            <pre mix={preBoxStyles}>
              {issue.sample_message || issue.normalized_message}
            </pre>

            {issue.normalized_message &&
            issue.normalized_message !== issue.sample_message ? (
              <div mix={monoStyles} style="color:var(--hui-muted)">
                normalized: {issue.normalized_message}
              </div>
            ) : null}

            {issue.resolved_commit ? (
              <div mix={monoStyles}>
                resolved in commit{" "}
                <a
                  href={`${REPO_COMMIT_BASE}${encodeURIComponent(issue.resolved_commit)}`}
                  target="_blank"
                  rel="noreferrer"
                  mix={linkStyles}
                >
                  {issue.resolved_commit}
                </a>
                {issue.resolved_at
                  ? ` (${formatIsoShort(issue.resolved_at)})`
                  : ""}
              </div>
            ) : null}
          </Stack>
        </Panel>

        <Panel>
          <Stack mix={css({ gap: "0.65rem" })}>
            <Text mix={headingStyles}>Triage &amp; Notes</Text>
            <form method="post" action={actionPath}>
              <input
                type="hidden"
                name="return_to"
                value={`/issues/${encodeURIComponent(issue.fingerprint)}`}
              />
              <Stack mix={css({ gap: "0.6rem" })}>
                <label mix={formFieldStyles}>
                  <span>Note / theory (optional)</span>
                  <textarea
                    name="note"
                    rows={2}
                    maxLength={4000}
                    placeholder="Root cause, fix summary, or why this is safe to ignore..."
                  />
                </label>
                <Inline mix={css({ gap: "0.75rem", flexWrap: "wrap" })}>
                  <label mix={formFieldStyles} style="flex:1;min-width:12rem">
                    <span>Commit SHA (optional)</span>
                    <input
                      type="text"
                      name="commit_sha"
                      placeholder="e.g. 80fbc8fc"
                      value={issue.resolved_commit ?? ""}
                    />
                  </label>
                  <label style="display:inline-flex;align-items:center;gap:0.4rem;font-size:0.78rem;color:var(--hui-muted);padding-top:1.1rem">
                    <input type="checkbox" name="compact" value="1" />
                    Compact raw archived events (keep samples)
                  </label>
                </Inline>
                <Inline mix={css({ gap: "0.4rem", flexWrap: "wrap" })}>
                  <Button type="submit" name="intent" value="ack">
                    Acknowledge
                  </Button>
                  <Button
                    type="submit"
                    name="intent"
                    value="resolve"
                    variant="primary"
                  >
                    Resolve
                  </Button>
                  <Button type="submit" name="intent" value="ignore">
                    Ignore
                  </Button>
                  {issue.status !== "open" ? (
                    <Button type="submit" name="intent" value="reopen">
                      Reopen
                    </Button>
                  ) : null}
                  <Button type="submit" name="intent" value="note">
                    Add Note Only
                  </Button>
                </Inline>
              </Stack>
            </form>
          </Stack>
        </Panel>

        <Panel>
          <Stack mix={css({ gap: "0.55rem" })}>
            <Text mix={headingStyles}>
              Sample Traces ({issue.sample_traces.length})
            </Text>
            {issue.sample_traces.length === 0 ? (
              <Text tone="muted" mix={smallTextStyles}>
                No sample traces recorded.
              </Text>
            ) : (
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>Trace ID</th>
                    <th>Timestamp</th>
                    <th>Status</th>
                    <th>Route / Op</th>
                  </tr>
                </thead>
                <tbody>
                  {issue.sample_traces.map((t) => (
                    <tr key={`${t.trace_id}-${t.ts}`}>
                      <td mix={monoStyles}>
                        <a
                          href={`/traces/${encodeURIComponent(t.trace_id)}`}
                          mix={linkStyles}
                        >
                          {t.trace_id}
                        </a>
                      </td>
                      <td mix={monoStyles}>{formatIsoShort(t.ts)}</td>
                      <td mix={monoStyles}>{t.http_status ?? "—"}</td>
                      <td mix={monoStyles}>{t.route}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Stack>
        </Panel>

        <Panel>
          <Stack mix={css({ gap: "0.55rem" })}>
            <Text mix={headingStyles}>History ({notes.length})</Text>
            {notes.length === 0 ? (
              <Text tone="muted" mix={smallTextStyles}>
                No notes or status changes yet.
              </Text>
            ) : (
              <Stack mix={css({ gap: "0.45rem" })}>
                {notes.map((n) => (
                  <div key={n.id} mix={noteItemStyles}>
                    <Inline
                      mix={css({
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                      })}
                    >
                      <Inline mix={css({ gap: "0.4rem" })}>
                        <Badge>{n.kind}</Badge>
                        {n.commit_sha ? (
                          <a
                            href={`${REPO_COMMIT_BASE}${encodeURIComponent(n.commit_sha)}`}
                            target="_blank"
                            rel="noreferrer"
                            mix={mutedLinkStyles}
                          >
                            {n.commit_sha.slice(0, 8)}
                          </a>
                        ) : null}
                      </Inline>
                      <span mix={monoStyles} style="color:var(--hui-muted)">
                        {n.author_did} - {formatIsoShort(n.created_at)}
                      </span>
                    </Inline>
                    <div style="font-size:0.82rem;white-space:pre-wrap">
                      {n.body}
                    </div>
                  </div>
                ))}
              </Stack>
            )}
          </Stack>
        </Panel>
      </Stack>
    );
  };
}
