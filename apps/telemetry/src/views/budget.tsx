import { Badge, Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type RemixNode } from "remix/component";
import type { TelemetryGear } from "@harrhy/logger/otlp";
import type { TelemetryBudgetSnapshot } from "../store.ts";
import { CANONICAL_TOPOLOGY_NODES } from "../topology-spec.gen.ts";
import { formatBytes } from "./shell.tsx";

const meterGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))",
  gap: "0.85rem",
});

const meterTrackStyles = css({
  height: "10px",
  borderRadius: "5px",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  overflow: "hidden",
});

const gearGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: "0.45rem",
  "@media (max-width: 48rem)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
});

const gearBtnStyles = css({
  appearance: "none",
  textAlign: "left",
  padding: "0.55rem 0.65rem",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.ink,
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
  gap: "0.2rem",
  "&:hover": { background: tokens.surface },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
  "& small": {
    fontSize: "0.69rem",
    opacity: 0.78,
    lineHeight: 1.3,
  },
});

const GEAR_SPECS: Array<{
  id: TelemetryGear;
  num: string;
  label: string;
  desc: string;
}> = [
  {
    id: "sneeze",
    num: "1",
    label: "Sneeze",
    desc: "100% of every request, asset hit, and child span. Best for dev & debugging.",
  },
  {
    id: "cruise",
    num: "2",
    label: "Cruise",
    desc: "100% errors, slow (>250ms), writes & pageviews; 5% static asset sampling.",
  },
  {
    id: "eco",
    num: "3",
    label: "Eco",
    desc: "Errors, slow outliers, and exact pageview/vitals analytics. Drops routine 200s.",
  },
  {
    id: "shed",
    num: "4",
    label: "Shed",
    desc: "Emergency budget brake: 5xx errors, analytics rollups, and 1% trace sample.",
  },
];

export function renderTelemetryBudgetView(props: {
  budget: TelemetryBudgetSnapshot;
}): RemixNode {
  const { budget } = props;
  const storagePct = Math.min(
    100,
    Math.round(
      (budget.databaseSizeBytes / budget.includedStorageBytes) * 1000,
    ) / 10,
  );
  const writesPct = Math.min(
    100,
    Math.round(
      (budget.monthlyWritesProjected / budget.includedMonthlyWrites) * 1000,
    ) / 10,
  );
  const knownServices = new Set(budget.policies.map((p) => p.service));
  const canonicalAppServices = CANONICAL_TOPOLOGY_NODES.filter(
    (node) => node.tier === "app" && node.id !== "telemetry",
  ).map((node) => node.id);
  const policies = [
    ...budget.policies,
    ...canonicalAppServices
      .filter((svc) => !knownServices.has(svc))
      .map((service) => ({
        service,
        gear: "cruise" as TelemetryGear,
        sample_asset_rate: 0.05,
        slow_ms: 250,
        auto_brake: 1,
        version: 0,
        updated_at: 0,
      })),
  ];

  return (
    <Stack mix={css({ gap: "0.95rem", maxWidth: "68rem" })}>
      <Inline
        mix={css({
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.5rem",
        })}
      >
        <div>
          <strong mix={css({ fontSize: "1rem" })}>
            Telemetry Budget & Per-Source Gear Shift
          </strong>
          <div mix={css({ fontSize: "0.78rem", color: tokens.muted })}>
            Hot 14-day DO SQLite window · Hourly gzipped R2 cold archive · Live
            policy feedback on every OTLP ingest
          </div>
        </div>
        <Badge>{`Hot retention: ${budget.hotRetentionDays} days · Flush every ${budget.flushIntervalMinutes}m`}</Badge>
      </Inline>

      <div mix={meterGridStyles}>
        <Panel>
          <Stack mix={css({ gap: "0.45rem" })}>
            <Inline mix={css({ justifyContent: "space-between" })}>
              <strong mix={css({ fontSize: "0.82rem" })}>
                DO SQLite Storage (Live)
              </strong>
              <span
                mix={css({ fontFamily: tokens.font.mono, fontSize: "0.75rem" })}
              >
                {`${formatBytes(budget.databaseSizeBytes)} / 5 GB included (10 GB max)`}
              </span>
            </Inline>
            <div mix={meterTrackStyles}>
              <div
                style={{
                  width: `${Math.max(1, storagePct)}%`,
                  height: "100%",
                  background:
                    storagePct > 75
                      ? "#dc2626"
                      : storagePct > 40
                        ? "#d97706"
                        : "#16a34a",
                }}
              />
            </div>
            <div
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.72rem",
                color: tokens.muted,
              })}
            >
              {`${budget.totalBuffered.toLocaleString()} live rows · ${budget.unarchivedCount.toLocaleString()} awaiting hourly R2 flush · Soft cap ${formatBytes(budget.softCapStorageBytes)}`}
            </div>
          </Stack>
        </Panel>

        <Panel>
          <Stack mix={css({ gap: "0.45rem" })}>
            <Inline mix={css({ justifyContent: "space-between" })}>
              <strong mix={css({ fontSize: "0.82rem" })}>
                SQLite Row-Write Budget (Workers Paid)
              </strong>
              <span
                mix={css({ fontFamily: tokens.font.mono, fontSize: "0.75rem" })}
              >
                {`${budget.dailyWritesEst.toLocaleString()} today · ${(budget.monthlyWritesProjected / 1_000_000).toFixed(2)}M / 50M mo`}
              </span>
            </Inline>
            <div mix={meterTrackStyles}>
              <div
                style={{
                  width: `${Math.max(1, writesPct)}%`,
                  height: "100%",
                  background:
                    writesPct > 80
                      ? "#dc2626"
                      : writesPct > 50
                        ? "#d97706"
                        : "#2563eb",
                }}
              />
            </div>
            <div
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.72rem",
                color: tokens.muted,
              })}
            >
              {`Auto-Brake threshold: ${budget.dailyWritesBudget.toLocaleString()} writes/day · R2 cold archives: ${budget.archiveCount} (${formatBytes(budget.archiveTotalBytes)})`}
            </div>
          </Stack>
        </Panel>
      </div>

      <Stack mix={css({ gap: "0.75rem" })}>
        <strong mix={css({ fontSize: "0.88rem" })}>
          Source Transmission (Live Cap&apos;n Web Control Plane)
        </strong>
        <Text tone="muted">
          Shifting a source updates <code>source_policies</code> inside{" "}
          <code>TelemetryOrbObject</code> immediately and propagates back to the
          app&apos;s OTLP shipper on its very next <code>POST /v1/logs</code>{" "}
          response — no redeploys required.
        </Text>

        {policies.map((p) => (
          <Panel key={p.service}>
            <form
              method="post"
              action="/api/policy"
              data-policy-form={p.service}
            >
              <input type="hidden" name="service" value={p.service} />
              <input
                type="hidden"
                name="gear"
                value={p.gear}
                data-gear-input={p.service}
              />
              <Stack mix={css({ gap: "0.65rem" })}>
                <Inline
                  mix={css({
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                  })}
                >
                  <Inline mix={css({ alignItems: "center", gap: "0.45rem" })}>
                    <code mix={css({ fontSize: "0.9rem", fontWeight: 700 })}>
                      {p.service}
                    </code>
                    <Badge>{`v${p.version}`}</Badge>
                    <span
                      data-policy-status={p.service}
                      mix={css({
                        fontFamily: tokens.font.mono,
                        fontSize: "0.72rem",
                        color: tokens.muted,
                      })}
                    >
                      {p.version === 0 ? "standby default" : "active"}
                    </span>
                  </Inline>

                  <Inline
                    mix={css({
                      gap: "0.75rem",
                      alignItems: "center",
                      flexWrap: "wrap",
                      fontFamily: tokens.font.mono,
                      fontSize: "0.74rem",
                    })}
                  >
                    <label>
                      Asset sample{" "}
                      <input
                        name="sampleAssetRate"
                        type="number"
                        step="0.01"
                        min="0"
                        max="1"
                        value={String(p.sample_asset_rate)}
                        mix={css({
                          width: "4.2rem",
                          padding: "0.18rem 0.35rem",
                          border: `1px solid ${tokens.border}`,
                          borderRadius: "4px",
                          fontFamily: tokens.font.mono,
                          fontSize: "0.74rem",
                        })}
                      />
                    </label>
                    <label>
                      Slow (ms){" "}
                      <input
                        name="slowMs"
                        type="number"
                        min="10"
                        max="60000"
                        value={String(p.slow_ms)}
                        mix={css({
                          width: "4.8rem",
                          padding: "0.18rem 0.35rem",
                          border: `1px solid ${tokens.border}`,
                          borderRadius: "4px",
                          fontFamily: tokens.font.mono,
                          fontSize: "0.74rem",
                        })}
                      />
                    </label>
                    <label
                      mix={css({
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.3rem",
                      })}
                    >
                      <input
                        name="autoBrake"
                        type="checkbox"
                        value="1"
                        checked={p.auto_brake === 1}
                      />
                      Auto-Brake
                    </label>
                    <Button type="submit" variant="secondary">
                      Save
                    </Button>
                  </Inline>
                </Inline>

                <div mix={gearGridStyles}>
                  {GEAR_SPECS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      data-gear-pick={g.id}
                      data-gear-service={p.service}
                      data-active={p.gear === g.id ? "true" : "false"}
                      mix={gearBtnStyles}
                    >
                      <span
                        mix={css({
                          fontFamily: tokens.font.mono,
                          fontSize: "0.78rem",
                          fontWeight: 700,
                        })}
                      >
                        {`Gear ${g.num} · ${g.label}`}
                      </span>
                      <small>{g.desc}</small>
                    </button>
                  ))}
                </div>
              </Stack>
            </form>
          </Panel>
        ))}
      </Stack>
    </Stack>
  );
}
