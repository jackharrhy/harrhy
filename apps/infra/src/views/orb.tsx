import type {
  OrbSummary,
  SqlInspectResult,
  TableRows,
} from "@harrhy/orbit/inspect";
import type { OrbManifest, OrbOperationDescriptor } from "@harrhy/orbit/rpc";
import {
  formatBytes,
  formatDuration,
  formatIsoShort,
  formatRelativeTime,
} from "@harrhy/orbit/std";
import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { BRANDS } from "@harrhy/spec/brand";
import type { InspectResult } from "../hub-inspect.ts";
import type { OrbCatalogEntry } from "@harrhy/spec/catalog";
import type { TelemetryEventRow } from "../otlp.ts";
import type { SystemNode } from "../system.ts";
import { TelemetryEventsPane } from "../components/events-table.tsx";
import { TelemetryIsland } from "../components/island.tsx";
import { tableStyles } from "../components/events-table.tsx";

const PAGE = 50;

const gridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(20rem, 1fr))",
  gap: "0.9rem",
  alignItems: "start",
});

const metaStyles = css({
  display: "grid",
  gridTemplateColumns: "max-content 1fr",
  gap: "0.25rem 0.9rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  "& dt": { color: tokens.muted },
  "& dd": { margin: 0, overflowWrap: "anywhere" },
});

const cellStyles = css({
  maxWidth: "28rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const scrollStyles = css({ overflow: "auto", maxWidth: "100%" });

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "∅";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

function instancing(entry: OrbCatalogEntry): string {
  const i = entry.instancing;
  if (i.kind === "singleton") return `singleton "${i.name}"`;
  if (i.kind === "keyed") return `keyed "${i.prefix}<${i.param}>"`;
  return "custom";
}

function orbHref(
  entry: OrbCatalogEntry,
  instance: string,
  extra: Record<string, string> = {},
): string {
  const qs = new URLSearchParams({ instance, ...extra });
  return `/orbs/${encodeURIComponent(entry.nodeId)}?${qs}`;
}

function OrbError(handle: Handle<{ error: string }>) {
  return () => (
    <Text tone="muted">{`Couldn't read this Orb: ${handle.props.error}`}</Text>
  );
}

function OrbSchedule(
  handle: Handle<{ entry: OrbCatalogEntry; summary: OrbSummary | null }>,
) {
  return () => {
    const { entry, summary } = handle.props;
    if (entry.schedule === "none") return null;
    const kv = new Map(summary?.kv.map((e) => [e.key, e.value]) ?? []);
    return (
      <Panel>
        <Stack mix={css({ gap: "0.5rem" })}>
          <Inline mix={css({ justifyContent: "space-between" })}>
            <strong>Schedule</strong>
            <span
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.72rem",
                color: tokens.muted,
              })}
            >
              {summary?.alarmAt
                ? `next alarm ${formatIsoShort(summary.alarmAt)} (${formatRelativeTime(summary.alarmAt) ?? "never"})`
                : "no alarm set"}
            </span>
          </Inline>
          {entry.jobs.length === 0 ? (
            <Text tone="muted">Runs its own alarm loop.</Text>
          ) : (
            <table mix={tableStyles}>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Every</th>
                  <th>Calls</th>
                  <th>Last success</th>
                </tr>
              </thead>
              <tbody>
                {entry.jobs.map((j) => {
                  const at = kv.get(`${j.name}_at`);
                  return (
                    <tr key={j.name}>
                      <td>{j.name}</td>
                      <td>{formatDuration(j.everyMs)}</td>
                      <td>{j.calls ?? "-"}</td>
                      <td
                        title={typeof at === "number" ? formatIsoShort(at) : ""}
                      >
                        {(typeof at === "number"
                          ? formatRelativeTime(at)
                          : null) ?? "never"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Stack>
      </Panel>
    );
  };
}

function OrbTables(
  handle: Handle<{
    entry: OrbCatalogEntry;
    instance: string;
    summary: OrbSummary;
    selected: string | null;
  }>,
) {
  return () => {
    const { entry, instance, summary, selected } = handle.props;
    const declared = new Set(entry.tables.map((t) => t.name));
    return (
      <Panel>
        <Stack mix={css({ gap: "0.5rem" })}>
          <Inline mix={css({ justifyContent: "space-between" })}>
            <strong>Data</strong>
            <span
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.72rem",
                color: tokens.muted,
              })}
            >
              {formatBytes(summary.sizeBytes)}
            </span>
          </Inline>
          <table mix={tableStyles}>
            <thead>
              <tr>
                <th>Table</th>
                <th>Rows</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {summary.tables.map((t) => (
                <tr
                  key={t.name}
                  data-active={selected === t.name ? "true" : "false"}
                >
                  <td>
                    <a href={orbHref(entry, instance, { table: t.name })}>
                      {t.name}
                    </a>
                  </td>
                  <td>{t.rows.toLocaleString("en-CA")}</td>
                  <td>
                    {declared.has(t.name) ? null : <Badge>internal</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {summary.kv.length > 0 && (
            <>
              <strong mix={css({ fontSize: "0.8rem" })}>Key-value</strong>
              <dl mix={metaStyles}>
                {summary.kv.map((e) => (
                  <>
                    <dt key={`k${e.key}`}>{e.key}</dt>
                    <dd key={`v${e.key}`}>{cellText(e.value)}</dd>
                  </>
                ))}
              </dl>
            </>
          )}
        </Stack>
      </Panel>
    );
  };
}

function OrbRows(
  handle: Handle<{
    entry: OrbCatalogEntry;
    instance: string;
    rows: InspectResult<TableRows>;
  }>,
) {
  return () => {
    const { entry, instance, rows } = handle.props;
    if (!rows.ok) {
      return (
        <Panel>
          <OrbError error={rows.error} />
        </Panel>
      );
    }
    const r = rows.data;
    const last = Math.min(r.offset + r.rows.length, r.total);
    return (
      <Panel>
        <Stack mix={css({ gap: "0.5rem" })}>
          <Inline
            mix={css({ justifyContent: "space-between", alignItems: "center" })}
          >
            <strong>{r.table}</strong>
            <Inline mix={css({ gap: "0.4rem", alignItems: "center" })}>
              <span
                mix={css({
                  fontFamily: tokens.font.mono,
                  fontSize: "0.72rem",
                  color: tokens.muted,
                })}
              >
                {r.total === 0
                  ? "empty"
                  : `${r.offset + 1}–${last} of ${r.total.toLocaleString("en-CA")} - newest first`}
              </span>
              {r.offset > 0 && (
                <ButtonLink
                  variant="quiet"
                  href={orbHref(entry, instance, {
                    table: r.table,
                    offset: String(Math.max(0, r.offset - PAGE)),
                  })}
                >
                  Newer
                </ButtonLink>
              )}
              {last < r.total && (
                <ButtonLink
                  variant="quiet"
                  href={orbHref(entry, instance, {
                    table: r.table,
                    offset: String(r.offset + PAGE),
                  })}
                >
                  Older
                </ButtonLink>
              )}
            </Inline>
          </Inline>
          <div mix={scrollStyles}>
            <table mix={tableStyles}>
              <thead>
                <tr>
                  {r.columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j} mix={cellStyles} title={cellText(v)}>
                        {cellText(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Stack>
      </Panel>
    );
  };
}

function formatCliCommand(
  entry: OrbCatalogEntry,
  instance: string | null,
  op: OrbOperationDescriptor,
): string {
  const alias = entry.pluginId ?? entry.telemetryId;
  const needsInstance =
    entry.instancing.kind !== "singleton" &&
    instance &&
    instance !== entry.telemetryId;
  const instFlag = needsInstance ? ` --instance ${instance}` : "";
  const props =
    op.inputSchema &&
    typeof op.inputSchema === "object" &&
    "properties" in op.inputSchema &&
    op.inputSchema.properties &&
    typeof op.inputSchema.properties === "object"
      ? Object.keys(op.inputSchema.properties as Record<string, unknown>)
      : [];
  const flags = props
    .slice(0, 3)
    .map((k) => `--${k} <val>`)
    .join(" ");
  const topCmd =
    entry.cliCommand ??
    (entry.instancing.kind === "singleton" ? entry.telemetryId : null);
  const prefix = topCmd
    ? `harrhy ${topCmd} ${op.name}${instFlag}`
    : `harrhy orb ${alias} ${op.name}${instFlag}`;
  return flags ? `${prefix} ${flags}` : prefix;
}

function OrbOperations(
  handle: Handle<{
    entry: OrbCatalogEntry;
    instance: string | null;
    ops: InspectResult<OrbManifest> | null;
  }>,
) {
  return () => {
    const { entry, instance, ops } = handle.props;
    if (!entry.callable || !ops) return null;
    if (!ops.ok) {
      return (
        <Panel>
          <Stack mix={css({ gap: "0.4rem" })}>
            <strong>RPC &amp; CLI Operations</strong>
            <OrbError error={ops.error} />
          </Stack>
        </Panel>
      );
    }
    const list = ops.data.operations;
    return (
      <Panel>
        <Stack mix={css({ gap: "0.55rem" })}>
          <Inline
            mix={css({
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.4rem",
            })}
          >
            <strong>{`RPC & CLI Operations (${list.length})`}</strong>
            <span
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.72rem",
                color: tokens.muted,
              })}
            >
              {`harrhy orb ops ${entry.pluginId ?? entry.telemetryId}`}
            </span>
          </Inline>
          {list.length === 0 ? (
            <Text tone="muted">No operations declared on this Orb.</Text>
          ) : (
            <div mix={css({ overflowX: "auto" })}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>Operation</th>
                    <th>Kind</th>
                    <th>Description</th>
                    <th>CLI</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((op) => (
                    <tr key={op.name}>
                      <td
                        mix={css({
                          fontFamily: tokens.font.mono,
                          fontWeight: 600,
                          whiteSpace: "nowrap",
                        })}
                      >
                        {op.name}
                      </td>
                      <td>
                        <Badge>{op.readOnly ? "query" : op.kind}</Badge>
                      </td>
                      <td>{op.description}</td>
                      <td
                        mix={css({
                          fontFamily: tokens.font.mono,
                          fontSize: "0.72rem",
                          color: tokens.muted,
                          whiteSpace: "nowrap",
                        })}
                      >
                        {formatCliCommand(entry, instance, op)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Stack>
      </Panel>
    );
  };
}

export interface OrbViewProps {
  entry: OrbCatalogEntry;
  node: SystemNode | null;
  instances: InspectResult<string[]>;
  instance: string | null;
  summary: InspectResult<OrbSummary> | null;
  rows: InspectResult<TableRows> | null;
  sqlQuery?: string | null;
  sqlResult?: InspectResult<SqlInspectResult> | null;
  ops?: InspectResult<OrbManifest> | null;
  selectedTable: string | null;
  events: TelemetryEventRow[];
  windowId: string;
}

const sqlTextareaStyles = css({
  width: "100%",
  minHeight: "4.5rem",
  padding: "0.55rem 0.7rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.78rem",
  lineHeight: 1.45,
  color: tokens.ink,
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  resize: "vertical",
  boxSizing: "border-box",
});

function OrbSqlConsole(
  handle: Handle<{
    entry: OrbCatalogEntry;
    instance: string;
    sqlQuery: string | null;
    sqlResult: InspectResult<SqlInspectResult> | null;
  }>,
) {
  return () => {
    const { entry, instance, sqlQuery, sqlResult } = handle.props;
    if (entry.nodeId === "do:AuthStoreOrbObject") return null;
    return (
      <Panel>
        <Stack mix={css({ gap: "0.6rem" })}>
          <Inline
            mix={css({ justifyContent: "space-between", flexWrap: "wrap" })}
          >
            <Inline mix={css({ gap: "0.5rem" })}>
              <strong>SQL Console</strong>
              <Badge>Read-only</Badge>
            </Inline>
            <Text tone="muted">
              Use `harrhy orb sql --write` in the CLI for mutations.
            </Text>
          </Inline>
          <form
            method="get"
            action={`/orbs/${encodeURIComponent(entry.nodeId)}`}
          >
            <input type="hidden" name="instance" value={instance} />
            <Stack mix={css({ gap: "0.5rem" })}>
              <textarea
                name="sql"
                mix={sqlTextareaStyles}
                placeholder="SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
                value={sqlQuery ?? ""}
              />
              <Inline
                mix={css({ justifyContent: "space-between", flexWrap: "wrap" })}
              >
                <Inline mix={css({ gap: "0.5rem" })}>
                  <Button type="submit" variant="primary">
                    Run query
                  </Button>
                  {sqlQuery ? (
                    <ButtonLink variant="quiet" href={orbHref(entry, instance)}>
                      Clear
                    </ButtonLink>
                  ) : null}
                </Inline>
                {sqlResult?.ok ? (
                  <span
                    mix={css({
                      fontFamily: tokens.font.mono,
                      fontSize: "0.72rem",
                      color: tokens.muted,
                    })}
                  >
                    {`${sqlResult.data.rows.length} row(s)${sqlResult.data.truncated ? " (truncated)" : ""} in ${sqlResult.data.durationMs}ms`}
                  </span>
                ) : null}
              </Inline>
            </Stack>
          </form>
          {sqlResult && !sqlResult.ok ? (
            <Text tone="muted">{`SQL error: ${sqlResult.error}`}</Text>
          ) : null}
          {sqlResult?.ok && sqlResult.data.columns.length > 0 ? (
            <div mix={scrollStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    {sqlResult.data.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sqlResult.data.rows.map((row, idx) => (
                    <tr key={idx}>
                      {row.map((val, cIdx) => {
                        const text = cellText(val);
                        return (
                          <td key={cIdx} mix={cellStyles} title={text}>
                            {text}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Stack>
      </Panel>
    );
  };
}

export function OrbView(handle: Handle<OrbViewProps>) {
  return () => {
    const props = handle.props;
    const { entry, node, instance } = props;
    const brand = BRANDS[entry.nodeId];
    const summary = props.summary?.ok ? props.summary.data : null;
    return (
      <Stack mix={css({ gap: "0.9rem" })}>
        <Inline
          mix={css({ alignItems: "center", gap: "0.6rem", flexWrap: "wrap" })}
        >
          <span mix={css({ fontSize: "1.6rem" })}>{brand?.emoji ?? "🔮"}</span>
          <strong mix={css({ fontSize: "1.1rem" })}>{entry.label}</strong>
          <Badge>{entry.worker}</Badge>
          {node && (
            <span
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.74rem",
                color: tokens.muted,
              })}
            >
              {node.requests === 0
                ? `idle in the last ${props.windowId}`
                : `${node.requests} events - ${node.errors} errors - p95 ${node.p95Ms}ms in the last ${props.windowId}`}
            </span>
          )}
        </Inline>
        {entry.doc && <Text tone="muted">{entry.doc}</Text>}

        <div mix={gridStyles}>
          <Panel>
            <dl mix={metaStyles}>
              <dt>class</dt>
              <dd>{entry.className}</dd>
              <dt>binding</dt>
              <dd>{entry.binding}</dd>
              <dt>instances</dt>
              <dd>{instancing(entry)}</dd>
              <dt>storage</dt>
              <dd>{entry.sqliteScope}</dd>
              <dt>telemetry</dt>
              <dd>{entry.telemetryId ? `orb.${entry.telemetryId}.*` : "-"}</dd>
            </dl>
            {props.instances.ok ? (
              props.instances.data.length > 1 && (
                <Inline
                  mix={css({
                    gap: "0.35rem",
                    flexWrap: "wrap",
                    marginTop: "0.6rem",
                  })}
                >
                  {props.instances.data.map((id) => (
                    <ButtonLink
                      key={id}
                      variant={id === instance ? "primary" : "quiet"}
                      href={orbHref(entry, id)}
                    >
                      {id}
                    </ButtonLink>
                  ))}
                </Inline>
              )
            ) : (
              <OrbError error={props.instances.error} />
            )}
          </Panel>
          <OrbSchedule entry={entry} summary={summary} />
        </div>

        {props.summary && !props.summary.ok && (
          <Panel>
            <OrbError error={props.summary.error} />
          </Panel>
        )}
        {summary && instance && (
          <div mix={gridStyles}>
            <OrbTables
              entry={entry}
              instance={instance}
              summary={summary}
              selected={props.selectedTable}
            />
          </div>
        )}
        {props.rows && instance && (
          <OrbRows entry={entry} instance={instance} rows={props.rows} />
        )}
        {instance && (
          <OrbSqlConsole
            entry={entry}
            instance={instance}
            sqlQuery={props.sqlQuery ?? null}
            sqlResult={props.sqlResult ?? null}
          />
        )}
        <OrbOperations
          entry={entry}
          instance={instance}
          ops={props.ops ?? null}
        />

        <Panel>
          <Stack mix={css({ gap: "0.5rem" })}>
            <strong>{`Recent events (${props.events.length})`}</strong>
            {props.events.length === 0 ? (
              <Text tone="muted">
                Nothing logged for this Orb in this window.
              </Text>
            ) : (
              <TelemetryIsland
                kind="events-pane"
                props={{
                  initialEvents: props.events,
                  expandable: false,
                  liveStream: false,
                }}
              >
                <TelemetryEventsPane
                  initialEvents={props.events}
                  expandable={false}
                  liveStream={false}
                />
              </TelemetryIsland>
            )}
          </Stack>
        </Panel>
      </Stack>
    );
  };
}
