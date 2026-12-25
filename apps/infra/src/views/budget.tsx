import { EDGE_HOST } from "../hosts.gen.ts";
import { Badge, Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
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
    desc: "All requests, asset hits, and child spans. For dev and debugging.",
  },
  {
    id: "cruise",
    num: "2",
    label: "Cruise",
    desc: "All errors, slow (>250ms), writes, and pageviews; 5% static assets.",
  },
  {
    id: "eco",
    num: "3",
    label: "Eco",
    desc: "Errors, slow requests, and pageview/vitals analytics. Drops routine 200s.",
  },
  {
    id: "shed",
    num: "4",
    label: "Shed",
    desc: "Budget brake: 5xx errors, analytics rollups, and 1% trace sample.",
  },
];

export function TelemetryBudgetView(
  handle: Handle<{ budget: TelemetryBudgetSnapshot }>,
) {
  return () => {
    const { budget } = handle.props;
    const storagePct = Math.min(
      100,
      Math.round(
        (budget.databaseSizeBytes / budget.softCapStorageBytes) * 1000,
      ) / 10,
    );
    const disk = budget.disk;
    const diskPct = disk
      ? Math.min(100, Math.round((disk.usedB / disk.totalB) * 1000) / 10)
      : 0;
    const knownServices = new Set(budget.policies.map((p) => p.service));
    const canonicalAppServices = CANONICAL_TOPOLOGY_NODES.filter(
      (node) => node.tier === "app" && node.id !== "infra",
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
            <strong mix={css({ fontSize: "1rem" })}>Budget & Gear Shift</strong>
            <div mix={css({ fontSize: "0.78rem", color: tokens.muted })}>
              14-day DO SQLite retention · Hourly gzipped R2 archives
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
                  mix={css({
                    fontFamily: tokens.font.mono,
                    fontSize: "0.75rem",
                  })}
                >
                  {`${formatBytes(budget.databaseSizeBytes)} / ${formatBytes(budget.softCapStorageBytes)} prune cap`}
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
                {`${budget.totalBuffered.toLocaleString()} live rows · ${budget.unarchivedCount.toLocaleString()} awaiting hourly R2 flush · past the cap, events older than ${budget.hotRetentionDays} days are pruned early`}
              </div>
            </Stack>
          </Panel>

          <Panel>
            <Stack mix={css({ gap: "0.45rem" })}>
              <Inline mix={css({ justifyContent: "space-between" })}>
                <strong mix={css({ fontSize: "0.82rem" })}>
                  {`${EDGE_HOST} disk`}
                </strong>
                <span
                  mix={css({
                    fontFamily: tokens.font.mono,
                    fontSize: "0.75rem",
                  })}
                >
                  {disk
                    ? `${formatBytes(disk.usedB)} / ${formatBytes(disk.totalB)}`
                    : "no host reading yet"}
                </span>
              </Inline>
              <div mix={meterTrackStyles}>
                <div
                  style={{
                    width: `${Math.max(1, diskPct)}%`,
                    height: "100%",
                    background:
                      diskPct > budget.brakeDiskPct
                        ? "#dc2626"
                        : diskPct > 75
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
                {`Gears auto-brake above ${budget.brakeDiskPct}% full · R2 cold archives: ${budget.archiveCount} (${formatBytes(budget.archiveTotalBytes)})`}
              </div>
            </Stack>
          </Panel>
        </div>

        <Stack mix={css({ gap: "0.75rem" })}>
          <strong mix={css({ fontSize: "0.88rem" })}>Source Policies</strong>
          <Text tone="muted">
            Changes update <code>source_policies</code> in{" "}
            <code>InfraOrbObject</code> and return to each app on its next{" "}
            <code>POST /v1/logs</code> response, with no redeploy needed.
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
  };
}
