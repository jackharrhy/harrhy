import { AnalyticsBody } from "@harrhy/ui/analytics";
import { Badge, Inline, Notice, Stack } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { defineSitePlugin } from "@harrhy/teacms/plugins";
import { css } from "remix/component";
import type { SiteAnalyticsSummary } from "../../telemetry-enrichment.ts";
import { renderHtml } from "../../views/html.ts";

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

export const analyticsPlugin = defineSitePlugin({
  id: "analytics",
  name: "Site Analytics",
  description:
    "Page views, unique visitors, referrers, and Core Web Vitals from Telemetry, without cookies or IP storage.",
  defaultSites: ["jack", "andrew", "luke", "steve", "rotund"],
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
                <AnalyticsBody data={data} />
              )}
            </Stack>,
          );
        },
      },
    ],
  },
});
