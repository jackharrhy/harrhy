import type { TelemetryGear } from "@harrhy/logger/otlp";
import { Badge, Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { openInfraRpc } from "../rpc.ts";
import { TelemetryIsland } from "../components/island.tsx";
import { TelemetryPolicyList } from "../components/policy-card.tsx";
import { EDGE_HOST } from "@harrhy/host";
import type {
  TelemetryArchiveRow,
  TelemetryBudgetSnapshot,
  TelemetryStatsSnapshot,
} from "../store.ts";
import { CANONICAL_TOPOLOGY_NODES } from "../topology-spec.gen.ts";
import { formatBytes, formatIsoShort } from "@harrhy/orbit/std";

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

export function TelemetryBudgetView(
  handle: Handle<{
    budget: TelemetryBudgetSnapshot;
    archives: TelemetryArchiveRow[];
    stats: TelemetryStatsSnapshot;
  }>,
) {
  return () => {
    const { budget, archives, stats } = handle.props;
    const storagePct = Math.min(
      100,
      Math.round(
        (budget.databaseSizeBytes / budget.softCapStorageBytes) * 1000,
      ) / 10,
    );
    const disk = budget.disk;
    const diskPct =
      disk && disk.totalB > 0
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
              14-day DO SQLite retention - Hourly gzipped R2 archives
            </div>
          </div>
          <Badge>{`Hot retention: ${budget.hotRetentionDays} days - Flush every ${budget.flushIntervalMinutes}m`}</Badge>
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
                {`${budget.totalBuffered.toLocaleString()} live rows - ${budget.unarchivedCount.toLocaleString()} awaiting hourly R2 flush - past the cap, events older than ${budget.hotRetentionDays} days are pruned early`}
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
                {`Gears auto-brake above ${budget.brakeDiskPct}% full - R2 cold archives: ${budget.archiveCount} (${formatBytes(budget.archiveTotalBytes)})`}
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

          <TelemetryIsland kind="policy-list" props={{ policies }}>
            <TelemetryPolicyList policies={policies} />
          </TelemetryIsland>
        </Stack>

        <Stack id="archives" mix={css({ gap: "0.75rem", marginTop: "0.5rem" })}>
          <Inline
            mix={css({
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.5rem",
            })}
          >
            <div>
              <strong mix={css({ fontSize: "0.95rem" })}>
                R2 Cold Archives ({archives.length})
              </strong>
              <div mix={css({ fontSize: "0.78rem", color: tokens.muted })}>
                Unarchived wide events flush hourly (or at 5,000 rows) as
                gzipped NDJSON into <code>harrhy-telemetry</code>, while the
                last 14 days stay hot in DO SQLite.
              </div>
            </div>
            <Inline mix={css({ gap: "0.5rem", alignItems: "center" })}>
              <Badge>{`${stats.unarchivedCount} unarchived`}</Badge>
              <Button
                type="button"
                variant="primary"
                mix={on("click", async () => {
                  try {
                    const result = await openInfraRpc().flushToR2();
                    const msg = result.key
                      ? `Flushed ${result.flushed} event(s) to ${result.key}`
                      : "No unarchived events to flush";
                    window.location.assign(
                      `/budget?flash=${encodeURIComponent(msg)}#archives`,
                    );
                  } catch {
                    // Ignore transient flush failure
                  }
                })}
              >
                Flush to R2 now
              </Button>
            </Inline>
          </Inline>

          <Panel>
            {archives.length === 0 ? (
              <Text tone="muted">
                No R2 archives flushed yet. Click{" "}
                <strong>Flush to R2 now</strong> or wait for the next hourly
                Durable Object alarm.
              </Text>
            ) : (
              <div mix={css({ overflowX: "auto" })}>
                <table
                  mix={css({
                    width: "100%",
                    borderCollapse: "collapse",
                    fontFamily: tokens.font.mono,
                    fontSize: "0.75rem",
                    "& th, & td": {
                      textAlign: "left",
                      padding: "0.45rem 0.55rem",
                      borderBottom: `1px solid ${tokens.border}`,
                    },
                    "& th": {
                      color: tokens.muted,
                      fontFamily: tokens.font.ui,
                      fontSize: "0.68rem",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    },
                  })}
                >
                  <thead>
                    <tr>
                      <th>R2 Object Key</th>
                      <th>Events</th>
                      <th>Size</th>
                      <th>Created (UTC)</th>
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
                        <td>{arc.event_count.toLocaleString()}</td>
                        <td>{formatBytes(arc.byte_size)}</td>
                        <td>{formatIsoShort(arc.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </Stack>
      </Stack>
    );
  };
}
