import { Button, Notice } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import {
  CLOUD_INVENTORY,
  type CloudflareDnsRecordSpec,
} from "../cloud-inventory.gen.ts";
import type { CloudSnapshot, DnsDriftItem } from "../cloud.ts";

const GITHUB_BASE = "https://github.com/jackharrhy/harrhy/blob/main";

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
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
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
  fontSize: "1.25rem",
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

const pillRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.35rem",
  marginBottom: "0.75rem",
});

const pillLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.2rem 0.55rem",
  borderRadius: "999px",
  border: `1px solid ${tokens.border}`,
  fontSize: "0.74rem",
  fontFamily: tokens.font.mono,
  color: tokens.muted,
  textDecoration: "none",
  "&:hover": { color: tokens.ink, borderColor: tokens.ink },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.canvas,
    borderColor: tokens.ink,
  },
});

const tableWrapStyles = css({
  overflowX: "auto",
});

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
  "& tr:last-child td": {
    borderBottom: "none",
  },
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
  "&[data-tone='muted']": {
    color: tokens.muted,
  },
});

const twoColGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
  gap: "0.75rem",
});

const codeBlockStyles = css({
  margin: "0.5rem 0 0",
  padding: "0.65rem 0.8rem",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  overflowX: "auto",
  whiteSpace: "pre",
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
  selectedZone?: string;
  selectedType?: string;
  windowId: string;
}

export function TelemetryCloudView(handle: Handle<TelemetryCloudViewProps>) {
  return () => {
    const { snapshot, selectedZone, selectedType, windowId } = handle.props;
    const { checks, spend } = snapshot;

    const driftByKey = new Map<string, DnsDriftItem>();
    for (const item of checks?.dnsItems ?? []) {
      driftByKey.set(item.key, item);
    }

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

    const recordTypes = ["A", "AAAA", "CNAME", "MX", "TXT"];
    const filteredRecords: readonly CloudflareDnsRecordSpec[] =
      CLOUD_INVENTORY.cloudflare.records.filter((r) => {
        if (selectedZone && r.zone !== selectedZone) return false;
        if (selectedType && r.type !== selectedType) return false;
        return true;
      });

    const recordCountByZone = new Map<string, number>();
    for (const r of CLOUD_INVENTORY.cloudflare.records) {
      recordCountByZone.set(r.zone, (recordCountByZone.get(r.zone) ?? 0) + 1);
    }

    const buildCloudHref = (opts: { zone?: string; type?: string }) => {
      const sp = new URLSearchParams();
      sp.set("window", windowId);
      if (opts.zone) sp.set("zone", opts.zone);
      if (opts.type) sp.set("type", opts.type);
      return `/cloud?${sp.toString()}`;
    };

    return (
      <div mix={pageStackStyles}>
        <div mix={headerRowStyles}>
          <div>
            <h1 mix={titleStyles}>Cloud &amp; IaC</h1>
            <p mix={subtitleStyles}>
              Declarative inventory generated from <code>infra/cloudflare</code>{" "}
              (OpenTofu) and <code>infra/aws</code> (Pulumi), plus live
              unauthenticated checks and push-based spend alerts.
            </p>
          </div>
          <form method="post" action="/cloud/check">
            <input type="hidden" name="window" value={windowId} />
            {selectedZone && (
              <input type="hidden" name="zone" value={selectedZone} />
            )}
            <Button type="submit" variant="primary">
              Run Live Checks
            </Button>
          </form>
        </div>

        {spend.lastSpike && (
          <Notice tone="danger">
            <strong>Cloud spend spike ({spend.lastSpike.key}):</strong>{" "}
            {spend.lastSpike.reason} ({spend.lastSpike.date} · MTD $
            {spend.lastSpike.monthToDateUsd.toFixed(2)} · email{" "}
            {spend.lastSpike.emailSent ? "sent" : "not configured / throttled"})
          </Notice>
        )}

        {checks && checks.dnsDriftCount > 0 && (
          <Notice tone="danger">
            <strong>DNS drift detected:</strong> {checks.dnsDriftCount} of{" "}
            {checks.dnsCheckedCount} checked records differ from{" "}
            <code>dns.tf</code>.
          </Notice>
        )}

        <div mix={kpiGridStyles}>
          <div mix={cardStyles}>
            <div mix={kpiLabelStyles}>Cloudflare Zones</div>
            <div mix={kpiValStyles}>
              {CLOUD_INVENTORY.cloudflare.zones.length}
            </div>
            <div mix={kpiSubStyles}>
              {CLOUD_INVENTORY.cloudflare.records.length} explicit DNS records
            </div>
          </div>

          <div mix={cardStyles}>
            <div mix={kpiLabelStyles}>AWS Accounts</div>
            <div mix={kpiValStyles}>{CLOUD_INVENTORY.aws.accounts.length}</div>
            <div mix={kpiSubStyles}>
              {CLOUD_INVENTORY.aws.stacks.length} Pulumi stacks ·{" "}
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
                    ? `ALIVE · ${checks.canary.latencyMs}ms`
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
              {checks ? ` · ${formatTimeAgo(checks.checkedAtMs)}` : ""}
            </div>
          </div>

          <div mix={cardStyles}>
            <div mix={kpiLabelStyles}>DNS Drift (DoH)</div>
            <div mix={kpiValStyles}>
              {checks ? (
                <span
                  mix={badgeStyles}
                  data-tone={checks.dnsDriftCount === 0 ? "ok" : "err"}
                >
                  {checks.dnsDriftCount === 0
                    ? `0 drift (${checks.dnsCheckedCount})`
                    : `${checks.dnsDriftCount} drifted`}
                </span>
              ) : (
                <span mix={badgeStyles} data-tone="muted">
                  not checked
                </span>
              )}
            </div>
            <div mix={kpiSubStyles}>cloudflare-dns.com DoH</div>
          </div>

          <div mix={cardStyles}>
            <div mix={kpiLabelStyles}>Month-to-Date Spend</div>
            <div mix={kpiValStyles}>
              {latestByAccount.size > 0 ? `$${totalMtdUsd.toFixed(2)}` : "—"}
            </div>
            <div mix={kpiSubStyles}>
              {latestByAccount.size > 0
                ? `$${totalDailyUsd.toFixed(2)}/day across ${latestByAccount.size} account(s)`
                : "awaiting POST /v1/cloud/spend"}
            </div>
          </div>
        </div>

        {/* Cloud Spend Section */}
        <section mix={cardStyles}>
          <div mix={sectionHeadStyles}>
            <h2 mix={sectionTitleStyles}>Cloud Spend &amp; Spike Alerts</h2>
            <span mix={badgeStyles} data-tone="muted">
              triggers on +$5/day · 2× 7d avg · $25 MTD
            </span>
          </div>
          {spend.samples.length === 0 ? (
            <p mix={subtitleStyles}>
              No spend readings pushed yet. Push daily totals from AWS Cost
              Explorer (or a cron job) to <code>POST /v1/cloud/spend</code>{" "}
              using <code>TELEMETRY_TOKEN</code> — drastic jumps automatically
              open an <code>/issues</code> entry and email you via Nightmail.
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
                    <th>Forecast</th>
                    <th>Top Services</th>
                  </tr>
                </thead>
                <tbody>
                  {spend.samples.slice(0, 14).map((s) => (
                    <tr key={`${s.provider}:${s.accountId}:${s.date}`}>
                      <td>{s.date}</td>
                      <td>
                        {s.provider.toUpperCase()} ·{" "}
                        {s.accountLabel || s.accountId}
                      </td>
                      <td>${s.dailyUsd.toFixed(2)}</td>
                      <td>${s.monthToDateUsd.toFixed(2)}</td>
                      <td>
                        {s.forecastMonthUsd !== undefined
                          ? `$${s.forecastMonthUsd.toFixed(2)}`
                          : "—"}
                      </td>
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
          <details style="margin-top:0.65rem">
            <summary style="cursor:pointer;font-size:0.78rem;color:var(--hui-muted)">
              Push payload example (<code>POST /v1/cloud/spend</code>)
            </summary>
            <pre mix={codeBlockStyles}>
              {`curl -X POST https://infra.harrhy.xyz/v1/cloud/spend \\
  -H "Authorization: Bearer $TELEMETRY_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"provider":"aws","accountId":"714000190305","accountLabel":"jack-production","date":"2026-12-29","dailyUsd":0.00,"monthToDateUsd":0.00,"byService":{"AWS Lambda":0.00}}'`}
            </pre>
          </details>
        </section>

        {/* AWS Section */}
        <section mix={cardStyles}>
          <div mix={sectionHeadStyles}>
            <h2 mix={sectionTitleStyles}>AWS Organizations &amp; Pulumi</h2>
            <a
              href={`${GITHUB_BASE}/${CLOUD_INVENTORY.aws.sourceDir}`}
              target="_blank"
              rel="noopener noreferrer"
              style="font-size:0.78rem;color:var(--hui-muted)"
            >
              infra/aws →
            </a>
          </div>
          <div mix={twoColGridStyles}>
            <div>
              <div mix={kpiLabelStyles}>Accounts</div>
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th>ID</th>
                      <th>Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CLOUD_INVENTORY.aws.accounts.map((acc) => (
                      <tr key={acc.id}>
                        <td>{acc.name}</td>
                        <td>{acc.id}</td>
                        <td>{acc.role}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <div mix={kpiLabelStyles}>Pulumi Stacks</div>
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Stack</th>
                      <th>Account</th>
                      <th>Resources</th>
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
                            style="color:inherit"
                          >
                            {st.project}/{st.stack}
                          </a>
                        </td>
                        <td>{st.accountId}</td>
                        <td>{st.resources.length} resources</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* Cloudflare DNS Section */}
        <section mix={cardStyles}>
          <div mix={sectionHeadStyles}>
            <h2 mix={sectionTitleStyles}>
              Cloudflare DNS ({filteredRecords.length} shown)
            </h2>
            <a
              href={`${GITHUB_BASE}/${CLOUD_INVENTORY.cloudflare.sourceDir}/dns.tf`}
              target="_blank"
              rel="noopener noreferrer"
              style="font-size:0.78rem;color:var(--hui-muted)"
            >
              infra/cloudflare/dns.tf →
            </a>
          </div>

          <div mix={pillRowStyles}>
            <a
              href={buildCloudHref({ type: selectedType })}
              data-active={!selectedZone ? "true" : undefined}
              mix={pillLinkStyles}
            >
              All zones ({CLOUD_INVENTORY.cloudflare.zones.length})
            </a>
            {CLOUD_INVENTORY.cloudflare.zones.map((z) => (
              <a
                key={z}
                href={buildCloudHref({ zone: z, type: selectedType })}
                data-active={selectedZone === z ? "true" : undefined}
                mix={pillLinkStyles}
              >
                {z} ({recordCountByZone.get(z) ?? 0})
              </a>
            ))}
          </div>

          <div mix={pillRowStyles}>
            <a
              href={buildCloudHref({ zone: selectedZone })}
              data-active={!selectedType ? "true" : undefined}
              mix={pillLinkStyles}
            >
              All types
            </a>
            {recordTypes.map((t) => (
              <a
                key={t}
                href={buildCloudHref({ zone: selectedZone, type: t })}
                data-active={selectedType === t ? "true" : undefined}
                mix={pillLinkStyles}
              >
                {t}
              </a>
            ))}
          </div>

          <div mix={tableWrapStyles}>
            <table mix={tableStyles}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Content</th>
                  <th>TTL</th>
                  <th>Live DoH</th>
                </tr>
              </thead>
              <tbody>
                {filteredRecords.map((r) => {
                  const drift = driftByKey.get(r.key);
                  return (
                    <tr key={r.key}>
                      <td>{r.name}</td>
                      <td>
                        {r.type}
                        {r.priority !== undefined ? ` (${r.priority})` : ""}
                      </td>
                      <td>{r.content}</td>
                      <td>{r.ttl}s</td>
                      <td>
                        {drift ? (
                          <span
                            mix={badgeStyles}
                            data-tone={drift.status === "ok" ? "ok" : "err"}
                            title={
                              drift.actual.length > 0
                                ? `Live: ${drift.actual.join(" | ")}`
                                : drift.error
                            }
                          >
                            {drift.status}
                          </span>
                        ) : (
                          <span mix={badgeStyles} data-tone="muted">
                            —
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p mix={subtitleStyles} style="margin-top:0.65rem">
            Dynamic DDNS records updated by <code>newport</code>:{" "}
            {CLOUD_INVENTORY.cloudflare.dynamicRecords.join(", ")}.
          </p>
        </section>
      </div>
    );
  };
}
