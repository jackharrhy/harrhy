import { AnalyticsBody } from "@harrhy/ui/analytics";
import { Badge, Inline, Stack } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { GEO_ATTRIBUTION } from "../geo.ts";
import type { TelemetryAnalyticsSnapshot } from "../store.ts";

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

export type AnalyticsTabId = "traffic" | "client" | "firewall";

const tabRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.4rem",
  alignItems: "center",
  marginBottom: "0.75rem",
});

export function AnalyticsTabBar(
  handle: Handle<{
    activeTab: AnalyticsTabId;
    siteId: string;
    days: number;
  }>,
) {
  return () => {
    const { activeTab, siteId, days } = handle.props;
    const encodedSite = encodeURIComponent(siteId);
    return (
      <div mix={tabRowStyles}>
        <a
          href={`/analytics?site=${encodedSite}&days=${days}`}
          data-active={activeTab === "traffic" ? "true" : "false"}
          mix={pillStyles}
        >
          Traffic
        </a>
        <a
          href={`/analytics?tab=client&site=${encodedSite}&days=${days}`}
          data-active={activeTab === "client" ? "true" : "false"}
          mix={pillStyles}
        >
          Client Health
        </a>
        <a
          href={`/analytics?tab=firewall&days=${days}`}
          data-active={activeTab === "firewall" ? "true" : "false"}
          mix={pillStyles}
        >
          Firewall Tally
        </a>
      </div>
    );
  };
}

export function TelemetryAnalyticsView(
  handle: Handle<{ analytics: TelemetryAnalyticsSnapshot }>,
) {
  return () => {
    const { analytics } = handle.props;
    const allSites = Array.from(new Set(["all", ...analytics.sites]));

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
            <Badge>Cookie-free · Daily salted hashes</Badge>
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

        <AnalyticsBody data={analytics} />
        <div
          mix={css({
            fontFamily: tokens.font.mono,
            fontSize: "0.7rem",
            color: tokens.muted,
          })}
        >
          <a
            href={GEO_ATTRIBUTION.href}
            target="_blank"
            rel="noopener noreferrer"
            mix={css({ color: tokens.muted })}
          >
            {GEO_ATTRIBUTION.text}
          </a>
        </div>
      </Stack>
    );
  };
}
