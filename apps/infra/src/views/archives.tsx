import { Badge, Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { TelemetryArchiveRow, TelemetryStatsSnapshot } from "../store.ts";
import { formatBytes, formatIsoShort } from "./shell.tsx";

export function TelemetryArchivesView(
  handle: Handle<{
    archives: TelemetryArchiveRow[];
    stats: TelemetryStatsSnapshot;
  }>,
) {
  return () => {
    const { archives, stats } = handle.props;
    return (
      <Stack mix={css({ gap: "0.9rem", maxWidth: "66rem" })}>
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
              Unarchived wide events flush hourly (or at 5,000 rows) as gzipped
              NDJSON into <code>harrhy-telemetry</code>, while the last 14 days
              stay hot in DO SQLite.
            </div>
          </div>
          <Inline mix={css({ gap: "0.5rem", alignItems: "center" })}>
            <Badge>{`${stats.unarchivedCount} unarchived`}</Badge>
            <form method="post" action="/api/flush">
              <Button type="submit" variant="primary">
                Flush to R2 now
              </Button>
            </form>
          </Inline>
        </Inline>

        <Panel>
          {archives.length === 0 ? (
            <Text tone="muted">
              No R2 archives flushed yet. Click <strong>Flush to R2 now</strong>{" "}
              or wait for the next hourly Durable Object alarm.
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
    );
  };
}
