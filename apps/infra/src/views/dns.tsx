import { Button, Notice } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import {
  CLOUD_INVENTORY,
  type CloudflareDnsRecordSpec,
} from "../cloud-inventory.gen.ts";
import type { CloudSnapshot, DnsDriftItem } from "../cloud.ts";
import { pillRowStyles, pillStyles } from "./styles.ts";

const GITHUB_BASE = "https://github.com/jackharrhy/harrhy/blob/main";

export type DnsTabId = "domains" | "records";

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

const cardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  padding: "0.85rem 1rem",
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

const DOMAIN_META: Record<
  string,
  { registrar: string; nameservers: string; routesTo: string }
> = {
  "andrewgossecomposer.com": {
    registrar: "Porkbun",
    nameservers: "dakota / kelly.ns.cloudflare.com",
    routesTo: "bowring (hub)",
  },
  "burger.beauty": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "newport via bowring Caddy (big.burger.beauty)",
  },
  "cheesetown.rocks": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "newport (DDNS)",
  },
  "harrhy.xyz": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo:
      "bowring (hub + infra), aws.harrhy.xyz (AWS Lambda), Fastmail, Nightmail",
  },
  "jack.camera": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "bowring (hub), R2 custom domains",
  },
  "jackharrhy.com": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "bowring (301 → harrhy.xyz), Fastmail",
  },
  "jackharrhy.dev": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo:
      "bowring (301 + newport legacy), home.jackharrhy.dev (newport DDNS), Resend",
  },
  "notsca.red": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "newport via bowring Caddy",
  },
  "rotund.org": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "bowring (hub), jellyfin → newport DDNS",
  },
  "siliconharbour.dev": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "bowring (hub), Porkbun mail",
  },
  "stackcoin.world": {
    registrar: "Porkbun",
    nameservers: "dakota / kelly.ns.cloudflare.com",
    routesTo: "newport via bowring Caddy",
  },
  "steve-letter-writ.ing": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "bowring (hub)",
  },
  "stickertrade.ca": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "newport via bowring Caddy",
  },
  "tracks.lat": {
    registrar: "Porkbun",
    nameservers: "ben / gina.ns.cloudflare.com",
    routesTo: "tracks.lat host",
  },
  "untempleos.dev": {
    registrar: "Porkbun",
    nameservers: "dakota / kelly.ns.cloudflare.com",
    routesTo: "unrouted / parked",
  },
  "useairlock.dev": {
    registrar: "Porkbun",
    nameservers: "dakota / kelly.ns.cloudflare.com",
    routesTo: "unrouted / parked",
  },
};

export interface TelemetryDnsViewProps {
  snapshot: CloudSnapshot;
  activeTab: DnsTabId;
  selectedZone?: string;
  selectedType?: string;
  windowId: string;
}

export function TelemetryDnsView(handle: Handle<TelemetryDnsViewProps>) {
  return () => {
    const { snapshot, activeTab, selectedZone, selectedType, windowId } =
      handle.props;
    const { checks } = snapshot;

    const driftByKey = new Map<string, DnsDriftItem>();
    const checkedCountByZone = new Map<string, number>();
    const driftCountByZone = new Map<string, number>();
    for (const item of checks?.dnsItems ?? []) {
      driftByKey.set(item.key, item);
      checkedCountByZone.set(
        item.zone,
        (checkedCountByZone.get(item.zone) ?? 0) + 1,
      );
      if (item.status !== "ok") {
        driftCountByZone.set(
          item.zone,
          (driftCountByZone.get(item.zone) ?? 0) + 1,
        );
      }
    }

    const recordCountByZone = new Map<string, number>();
    for (const r of CLOUD_INVENTORY.cloudflare.records) {
      recordCountByZone.set(r.zone, (recordCountByZone.get(r.zone) ?? 0) + 1);
    }

    const filteredRecords: readonly CloudflareDnsRecordSpec[] =
      CLOUD_INVENTORY.cloudflare.records.filter((r) => {
        if (selectedZone && r.zone !== selectedZone) return false;
        if (selectedType && r.type !== selectedType) return false;
        return true;
      });

    const buildHref = (opts: {
      tab?: DnsTabId;
      zone?: string;
      type?: string;
    }) => {
      const sp = new URLSearchParams();
      sp.set("window", windowId);
      const t = opts.tab ?? activeTab;
      if (t !== "domains") sp.set("tab", t);
      if (opts.zone) sp.set("zone", opts.zone);
      if (opts.type) sp.set("type", opts.type);
      return `/dns?${sp.toString()}`;
    };

    const driftedItems = (checks?.dnsItems ?? []).filter(
      (i) => i.status !== "ok",
    );

    return (
      <div mix={pageStackStyles}>
        <div mix={headerRowStyles}>
          <div>
            <h1 mix={titleStyles}>DNS &amp; Domains</h1>
            <p mix={subtitleStyles}>
              {CLOUD_INVENTORY.cloudflare.zones.length} domains managed
              declaratively in{" "}
              <a
                href={`${GITHUB_BASE}/infra/cloudflare/dns.tf`}
                target="_blank"
                rel="noopener noreferrer"
                style="color:inherit"
              >
                infra/cloudflare/dns.tf
              </a>{" "}
              (Cloudflare DNS-only, <code>proxied = false</code>).
            </p>
          </div>
          <form method="post" action="/dns/check">
            <input type="hidden" name="window" value={windowId} />
            <input type="hidden" name="tab" value={activeTab} />
            {selectedZone && (
              <input type="hidden" name="zone" value={selectedZone} />
            )}
            <Button type="submit" variant="primary">
              Check Live DNS Drift
            </Button>
          </form>
        </div>

        <div mix={pillRowStyles}>
          <a
            href={buildHref({
              tab: "domains",
              zone: undefined,
              type: undefined,
            })}
            data-active={activeTab === "domains" ? "true" : "false"}
            mix={pillStyles}
          >
            Domains ({CLOUD_INVENTORY.cloudflare.zones.length})
          </a>
          <a
            href={buildHref({
              tab: "records",
              zone: selectedZone,
              type: selectedType,
            })}
            data-active={activeTab === "records" ? "true" : "false"}
            mix={pillStyles}
          >
            Records ({CLOUD_INVENTORY.cloudflare.records.length})
          </a>
        </div>

        {driftedItems.length > 0 && (
          <Notice tone="danger">
            <strong>{driftedItems.length} DNS record(s) drifted:</strong>{" "}
            {driftedItems
              .slice(0, 5)
              .map((d) => `${d.name} (${d.type}: ${d.status})`)
              .join(", ")}
          </Notice>
        )}

        {activeTab === "domains" ? (
          <section mix={cardStyles}>
            <div mix={sectionHeadStyles}>
              <h2 mix={sectionTitleStyles}>Domains &amp; Routing</h2>
              {checks ? (
                <span
                  mix={badgeStyles}
                  data-tone={checks.dnsDriftCount === 0 ? "ok" : "err"}
                >
                  {checks.dnsDriftCount === 0
                    ? `0 drift (${checks.dnsCheckedCount} checked)`
                    : `${checks.dnsDriftCount} drifted`}
                </span>
              ) : (
                <span mix={badgeStyles} data-tone="muted">
                  not checked yet
                </span>
              )}
            </div>
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>Domain</th>
                    <th>Registrar</th>
                    <th>Nameservers</th>
                    <th>Routes To</th>
                    <th>Records</th>
                    <th>Drift</th>
                  </tr>
                </thead>
                <tbody>
                  {CLOUD_INVENTORY.cloudflare.zones.map((zone) => {
                    const meta = DOMAIN_META[zone] ?? {
                      registrar: "Porkbun",
                      nameservers: "Cloudflare DNS",
                      routesTo: "bowring (hub)",
                    };
                    const checkedCount = checkedCountByZone.get(zone) ?? 0;
                    const driftCount = driftCountByZone.get(zone) ?? 0;
                    const recCount = recordCountByZone.get(zone) ?? 0;
                    return (
                      <tr key={zone}>
                        <td>
                          <a
                            href={buildHref({ tab: "records", zone })}
                            style="color:inherit;font-weight:600"
                          >
                            {zone}
                          </a>
                        </td>
                        <td>{meta.registrar}</td>
                        <td>{meta.nameservers}</td>
                        <td>{meta.routesTo}</td>
                        <td>{recCount}</td>
                        <td>
                          {checks ? (
                            checkedCount === 0 ? (
                              <span mix={badgeStyles} data-tone="muted">
                                unchecked
                              </span>
                            ) : (
                              <span
                                mix={badgeStyles}
                                data-tone={driftCount === 0 ? "ok" : "err"}
                              >
                                {driftCount === 0
                                  ? "ok"
                                  : `${driftCount} drift`}
                              </span>
                            )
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
              Dynamic DDNS A records updated every 5m from <code>newport</code>:{" "}
              {CLOUD_INVENTORY.cloudflare.dynamicRecords.join(", ")}.
            </p>
          </section>
        ) : (
          <section mix={cardStyles}>
            <div mix={sectionHeadStyles}>
              <h2 mix={sectionTitleStyles}>
                Explicit DNS Records ({filteredRecords.length} shown)
              </h2>
            </div>

            <div mix={pillRowStyles} style="margin-bottom:0.5rem">
              <a
                href={buildHref({ tab: "records", type: selectedType })}
                data-active={!selectedZone ? "true" : "false"}
                mix={pillStyles}
              >
                All zones
              </a>
              {CLOUD_INVENTORY.cloudflare.zones.map((z) => (
                <a
                  key={z}
                  href={buildHref({
                    tab: "records",
                    zone: z,
                    type: selectedType,
                  })}
                  data-active={selectedZone === z ? "true" : "false"}
                  mix={pillStyles}
                >
                  {z} ({recordCountByZone.get(z) ?? 0})
                </a>
              ))}
            </div>

            <div mix={pillRowStyles} style="margin-bottom:0.75rem">
              <a
                href={buildHref({ tab: "records", zone: selectedZone })}
                data-active={!selectedType ? "true" : "false"}
                mix={pillStyles}
              >
                All types
              </a>
              {["A", "AAAA", "CNAME", "MX", "TXT"].map((t) => (
                <a
                  key={t}
                  href={buildHref({
                    tab: "records",
                    zone: selectedZone,
                    type: t,
                  })}
                  data-active={selectedType === t ? "true" : "false"}
                  mix={pillStyles}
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
          </section>
        )}
      </div>
    );
  };
}
