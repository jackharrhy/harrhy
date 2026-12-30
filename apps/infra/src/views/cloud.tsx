import { Button, Notice } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { CLOUD_INVENTORY } from "../cloud-inventory.gen.ts";
import type { CloudSnapshot } from "../cloud.ts";
import { pillRowStyles, pillStyles } from "./styles.ts";

const GITHUB_BASE = "https://github.com/jackharrhy/harrhy/blob/main";

export type CloudTabId = "overview" | "aws" | "cloudflare" | "spend";

const pageStackStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "1rem",
  maxWidth: "1200px",
});

const headerRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
});

const titleStyles = css({
  margin: 0,
  fontSize: "1.1rem",
  fontWeight: 650,
  color: tokens.ink,
});

const subtitleStyles = css({
  margin: "0.15rem 0 0",
  fontSize: "0.8rem",
  color: tokens.muted,
});

const kpiGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
  gap: "0.65rem",
});

const cardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  padding: "0.85rem 1rem",
});

const kpiLabelStyles = css({
  fontSize: "0.72rem",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: tokens.muted,
  marginBottom: "0.25rem",
});

const kpiValStyles = css({
  fontSize: "1.2rem",
  fontWeight: 650,
  fontFamily: tokens.font.mono,
  color: tokens.ink,
  fontVariantNumeric: "tabular-nums",
});

const kpiSubStyles = css({
  marginTop: "0.2rem",
  fontSize: "0.75rem",
  color: tokens.muted,
  fontFamily: tokens.font.mono,
});

const sectionHeadStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  flexWrap: "wrap",
  marginBottom: "0.65rem",
});

const sectionTitleStyles = css({
  margin: 0,
  fontSize: "0.92rem",
  fontWeight: 650,
  color: tokens.ink,
});

const tableWrapStyles = css({ overflowX: "auto" });

const tableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.78rem",
  fontFamily: tokens.font.mono,
  "& th": {
    textAlign: "left",
    fontWeight: 600,
    color: tokens.muted,
    padding: "0.45rem 0.55rem",
    borderBottom: `1px solid ${tokens.border}`,
    whiteSpace: "nowrap",
  },
  "& td": {
    padding: "0.45rem 0.55rem",
    borderBottom: `1px solid ${tokens.border}`,
    color: tokens.ink,
    verticalAlign: "top",
    wordBreak: "break-word",
  },
  "& tr:last-child td": { borderBottom: "none" },
});

const badgeStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.1rem 0.45rem",
  borderRadius: "999px",
  fontSize: "0.7rem",
  fontWeight: 600,
  fontFamily: tokens.font.mono,
  border: `1px solid ${tokens.border}`,
  "&[data-tone='ok']": {
    color: "#15803d",
    borderColor: "rgba(21, 128, 61, 0.35)",
    background: "rgba(21, 128, 61, 0.08)",
  },
  "&[data-tone='err']": {
    color: "#b91c1c",
    borderColor: "rgba(185, 28, 28, 0.35)",
    background: "rgba(185, 28, 28, 0.08)",
  },
  "&[data-tone='muted']": { color: tokens.muted },
});

function formatTimeAgo(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export interface TelemetryCloudViewProps {
  snapshot: CloudSnapshot;
  activeTab: CloudTabId;
  windowId: string;
}

export function TelemetryCloudView(handle: Handle<TelemetryCloudViewProps>) {
  return () => {
    const { snapshot, activeTab, windowId } = handle.props;
    const { checks, spend } = snapshot;

    const latestByAccount = new Map<string, (typeof spend.samples)[number]>();
    for (const s of spend.samples) {
      const k = `${s.provider}:${s.accountId}`;
      if (!latestByAccount.has(k)) latestByAccount.set(k, s);
    }
    const totalMtdUsd = Array.from(latestByAccount.values()).reduce(
      (sum, s) => sum + s.monthToDateUsd,
      0,
    );
    const totalDailyUsd = Array.from(latestByAccount.values()).reduce(
      (sum, s) => sum + s.dailyUsd,
      0,
    );

    const tabHref = (tab: CloudTabId) =>
      tab === "overview"
        ? `/cloud?window=${encodeURIComponent(windowId)}`
        : `/cloud?tab=${tab}&window=${encodeURIComponent(windowId)}`;

    return (
      <div mix={pageStackStyles}>
        <div mix={headerRowStyles}>
          <div>
            <h1 mix={titleStyles}>Cloud</h1>
            <p mix={subtitleStyles}>
              AWS Organizations, Cloudflare resources, and cloud spend alerts.
              Domain &amp; DNS routing lives on{" "}
              <a
                href={`/dns?window=${encodeURIComponent(windowId)}`}
                style="color:inherit"
              >
                /dns
              </a>
              .
            </p>
          </div>
          <form method="post" action="/cloud/check">
            <input type="hidden" name="window" value={windowId} />
            <input type="hidden" name="tab" value={activeTab} />
            <Button type="submit" variant="primary">
              Ping AWS Canary
            </Button>
          </form>
        </div>

        <div mix={pillRowStyles}>
          {(
            [
              ["overview", "Overview"],
              ["aws", "AWS"],
              ["cloudflare", "Cloudflare"],
              ["spend", "Spend"],
            ] as const
          ).map(([id, label]) => (
            <a
              key={id}
              href={tabHref(id)}
              data-active={activeTab === id ? "true" : "false"}
              mix={pillStyles}
            >
              {label}
            </a>
          ))}
        </div>

        {spend.lastSpike && (
          <Notice tone="danger">
            <strong>Cloud spend spike ({spend.lastSpike.key}):</strong>{" "}
            {spend.lastSpike.reason} ({spend.lastSpike.date} - MTD $
            {spend.lastSpike.monthToDateUsd.toFixed(2)})
          </Notice>
        )}

        {activeTab === "overview" && (
          <div mix={kpiGridStyles}>
            <div mix={cardStyles}>
              <div mix={kpiLabelStyles}>AWS Accounts</div>
              <div mix={kpiValStyles}>
                {CLOUD_INVENTORY.aws.accounts.length}
              </div>
              <div mix={kpiSubStyles}>
                {CLOUD_INVENTORY.aws.stacks.length} Pulumi stacks -{" "}
                {CLOUD_INVENTORY.aws.region}
              </div>
            </div>

            <div mix={cardStyles}>
              <div mix={kpiLabelStyles}>AWS Canary</div>
              <div mix={kpiValStyles}>
                {checks ? (
                  <span
                    mix={badgeStyles}
                    data-tone={checks.canary.ok ? "ok" : "err"}
                  >
                    {checks.canary.ok
                      ? `ALIVE - ${checks.canary.latencyMs}ms`
                      : `DOWN (${checks.canary.status ?? "err"})`}
                  </span>
                ) : (
                  <span mix={badgeStyles} data-tone="muted">
                    not checked
                  </span>
                )}
              </div>
              <div mix={kpiSubStyles}>
                <a
                  href="https://aws.harrhy.xyz"
                  target="_blank"
                  rel="noopener noreferrer"
                  style="color:inherit"
                >
                  aws.harrhy.xyz
                </a>
                {checks ? ` - ${formatTimeAgo(checks.checkedAtMs)}` : ""}
              </div>
            </div>

            <div mix={cardStyles}>
              <div mix={kpiLabelStyles}>Cloudflare</div>
              <div mix={kpiValStyles}>DNS-only</div>
              <div mix={kpiSubStyles}>
                {CLOUD_INVENTORY.cloudflare.zones.length} zones -{" "}
                <a
                  href={`/dns?window=${encodeURIComponent(windowId)}`}
                  style="color:inherit"
                >
                  view /dns →
                </a>
              </div>
            </div>

            <div mix={cardStyles}>
              <div mix={kpiLabelStyles}>Month-to-Date Spend</div>
              <div mix={kpiValStyles}>
                {latestByAccount.size > 0
                  ? `$${totalMtdUsd.toFixed(2)}`
                  : "$0.00"}
              </div>
              <div mix={kpiSubStyles}>
                {latestByAccount.size > 0
                  ? `$${totalDailyUsd.toFixed(2)}/day - ${latestByAccount.size} account(s)`
                  : "AwsOrb polls CloudWatch AWS/Billing (free tier)"}
              </div>
            </div>
          </div>
        )}

        {activeTab === "aws" && (
          <>
            <section mix={cardStyles}>
              <div mix={sectionHeadStyles}>
                <h2 mix={sectionTitleStyles}>AWS Accounts</h2>
                <a
                  href={`${GITHUB_BASE}/${CLOUD_INVENTORY.aws.sourceDir}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style="font-size:0.78rem;color:var(--hui-muted)"
                >
                  infra/aws →
                </a>
              </div>
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th>ID</th>
                      <th>SSO Profile</th>
                      <th>Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CLOUD_INVENTORY.aws.accounts.map((acc) => (
                      <tr key={acc.id}>
                        <td>{acc.name}</td>
                        <td>{acc.id}</td>
                        <td>{acc.profile}</td>
                        <td>{acc.role}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section mix={cardStyles}>
              <div mix={sectionHeadStyles}>
                <h2 mix={sectionTitleStyles}>Pulumi Stacks</h2>
                <span mix={badgeStyles} data-tone="muted">
                  AwsOrb - 6h alarm
                </span>
              </div>
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Stack</th>
                      <th>Account</th>
                      <th>Resources</th>
                      <th>Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CLOUD_INVENTORY.aws.stacks.map((st) => (
                      <tr key={st.dir}>
                        <td>
                          <a
                            href={`${GITHUB_BASE}/${st.dir}/index.ts`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style="color:inherit;font-weight:600"
                          >
                            {st.project}/{st.stack}
                          </a>
                        </td>
                        <td>{st.accountId}</td>
                        <td>{st.resources.length}</td>
                        <td>{st.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {activeTab === "cloudflare" && (
          <section mix={cardStyles}>
            <div mix={sectionHeadStyles}>
              <h2 mix={sectionTitleStyles}>Cloudflare Account</h2>
              <a
                href={`${GITHUB_BASE}/${CLOUD_INVENTORY.cloudflare.sourceDir}`}
                target="_blank"
                rel="noopener noreferrer"
                style="font-size:0.78rem;color:var(--hui-muted)"
              >
                infra/cloudflare →
              </a>
            </div>
            <p mix={subtitleStyles}>
              Currently used strictly for DNS-only across{" "}
              <strong>{CLOUD_INVENTORY.cloudflare.zones.length} zones</strong>{" "}
              (zero Cloudflare Pages, zero Cloudflare Workers, zero remote R2
              buckets). Manage &amp; audit DNS records on{" "}
              <a
                href={`/dns?window=${encodeURIComponent(windowId)}`}
                style="color:inherit"
              >
                /dns
              </a>
              . Future R2 buckets or Cloudflare services will appear here.
            </p>
          </section>
        )}

        {activeTab === "spend" && (
          <section mix={cardStyles}>
            <div mix={sectionHeadStyles}>
              <h2 mix={sectionTitleStyles}>Cloud Spend &amp; Spike Alerts</h2>
              <span mix={badgeStyles} data-tone="muted">
                CloudWatch AWS/Billing (free) + AWS Budget ($10/mo)
              </span>
            </div>
            {spend.samples.length === 0 ? (
              <p mix={subtitleStyles}>
                <code>AwsOrb</code> polls CloudWatch <code>AWS/Billing</code>{" "}
                <code>EstimatedCharges</code> via free-tier{" "}
                <code>ListMetrics</code> + <code>GetMetricStatistics</code>{" "}
                every 6 hours (zero Cost Explorer charges) and opens an{" "}
                <code>/issues</code> entry + Nightmail email on drastic spend
                jumps (<code>+$5/24h</code> or <code>$25 MTD</code>). Native AWS
                Budget also emails at <code>$10/mo</code> actual or forecasted.
              </p>
            ) : (
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Provider / Account</th>
                      <th>Daily</th>
                      <th>MTD</th>
                      <th>Top Services</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spend.samples.slice(0, 14).map((s) => (
                      <tr key={`${s.provider}:${s.accountId}:${s.date}`}>
                        <td>{s.date}</td>
                        <td>
                          {s.provider.toUpperCase()} -{" "}
                          {s.accountLabel || s.accountId}
                        </td>
                        <td>${s.dailyUsd.toFixed(2)}</td>
                        <td>${s.monthToDateUsd.toFixed(2)}</td>
                        <td>
                          {Object.entries(s.byService ?? {})
                            .toSorted((a, b) => b[1] - a[1])
                            .slice(0, 3)
                            .map(([svc, c]) => `${svc}: $${c.toFixed(2)}`)
                            .join(", ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    );
  };
}
