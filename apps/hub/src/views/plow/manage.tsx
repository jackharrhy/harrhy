import {
  Badge,
  Button,
  ButtonLink,
  CopyButton,
  Field,
  Input,
  Notice,
  Stack,
} from "@harrhy/ui/native";
import {
  STUDIO_VIEW_TRANSITION_CSS,
  studioBodyStyles,
  studioFooterLinkStyles,
  StudioMainPane,
  StudioShell,
  studioSidebarFooterRowStyles,
  StudioSidebarNav,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import {
  cleanTheme,
  extendTheme,
  themeRoot,
  themeStyles,
  tokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { DomainSwitcher } from "../domain-switcher.tsx";
import type { ListWithCounts } from "../../orbs/lists/store.ts";
import type {
  PlowCapabilities,
  PlowManageSnapshot,
} from "../../orbs/plow/store.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { displayAccountLabel } from "../../shared/account-labels.ts";
import { SITE_TITLE, type PlowPublicSource } from "./shell.tsx";

export type PlowManageTab = "feeds" | "mailing-list" | "access" | "audit";

export function resolvePlowManageTab(
  raw: string | null | undefined,
  caps: PlowCapabilities,
): PlowManageTab {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "mailing-list" || clean === "list" || clean === "lists") {
    return "mailing-list";
  }
  if (clean === "access") {
    return caps.isSuperadmin ? "access" : "feeds";
  }
  if (clean === "audit") {
    return "audit";
  }
  return "feeds";
}

const plowStudioTheme = extendTheme(cleanTheme, {
  accent: "#1d4ed8",
  focus: "#2563eb",
  selectedSurface: "#e6eef8",
  selectedInk: "#1d4ed8",
});

const studioBrandLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.45rem",
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.mono,
  fontWeight: 650,
  fontSize: "0.84rem",
  letterSpacing: "-0.01em",
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.accent,
  },
});

const topMapLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  height: "1.8rem",
  padding: "0 0.6rem",
  borderRadius: "4px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.78rem",
  fontWeight: 550,
  whiteSpace: "nowrap",
  "&:hover": {
    background: tokens.canvas,
    borderColor: tokens.control.border,
  },
});

const handleChipStyles = css({
  display: "inline-flex",
  alignItems: "center",
  height: "1.8rem",
  padding: "0 0.55rem",
  borderRadius: "4px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.muted,
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  fontWeight: 550,
  maxWidth: "14rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const pageHeaderStyles = css({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "1rem",
  flexWrap: "wrap",
  paddingBottom: "0.9rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const pageTitleStyles = css({
  margin: 0,
  fontSize: "1.25rem",
  fontWeight: 700,
  letterSpacing: "-0.015em",
  lineHeight: 1.25,
});

const pageSubtitleStyles = css({
  margin: "0.25rem 0 0",
  fontSize: "0.85rem",
  color: tokens.muted,
});

const statGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(11rem, 1fr))",
  gap: "0.75rem",
});

const statCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.5rem",
  padding: "0.9rem 1.05rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
});

const statLabelStyles = css({
  fontSize: "0.73rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: tokens.muted,
});

const statValueStyles = css({
  fontSize: "1.45rem",
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
  lineHeight: 1.15,
});

const studioCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.5rem",
  padding: "1.1rem 1.25rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.9rem",
});

const studioCardHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
});

const sectionTitleStyles = css({
  margin: 0,
  fontSize: "0.96rem",
  fontWeight: 650,
  lineHeight: 1.3,
});

const formGridTwoColStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(15rem, 1fr))",
  gap: "0.85rem",
});

const tableCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.5rem",
  overflowX: "auto",
});

const dataTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.82rem",
  "& th, & td": {
    textAlign: "left",
    padding: "0.65rem 0.9rem",
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "middle",
  },
  "& th": {
    fontSize: "0.73rem",
    fontWeight: 600,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: tokens.muted,
    background: tokens.canvas,
    whiteSpace: "nowrap",
  },
  "& tbody tr:last-child td": {
    borderBottom: "none",
  },
});

const statusPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.14rem 0.48rem",
  borderRadius: "999px",
  fontSize: "0.72rem",
  fontWeight: 600,
  fontFamily: tokens.font.mono,
  lineHeight: 1.3,
  background: "#eef2f4",
  color: "#334155",
  "&[data-status='healthy'], &[data-status='confirmed'], &[data-status='live']":
    {
      background: "#dcfce7",
      color: "#166534",
    },
  "&[data-status='degraded'], &[data-status='pending'], &[data-status='outbox']":
    {
      background: "#fef3c7",
      color: "#92400e",
    },
  "&[data-status='down'], &[data-status='failed']": {
    background: "#fee2e2",
    color: "#991b1b",
  },
  "&[data-status='idle']": {
    background: "#f1f5f9",
    color: "#64748b",
  },
});

const SELECT_STYLE =
  "height:2.25rem;padding:0 0.65rem;font-size:0.84rem;font-family:var(--hui-font-ui);color:var(--hui-ink);background:var(--hui-surface);border:1px solid var(--hui-control-border);border-radius:var(--hui-control-radius);cursor:pointer;width:100%";

const RELATION_LABELS: Record<string, string> = {
  superadmin: "Superadmin",
  admin: "Admin",
  manage_subscribers: "Manage subscribers",
  send_campaigns: "Send campaigns",
  ingest_live: "Live feed poller",
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
  grantPlowRole: "Granted access role",
  revokePlowRole: "Revoked access role",
  subscribe: "Requested double opt-in",
  confirmSubscription: "Confirmed subscription",
  unsubscribe: "Unsubscribed",
  importSubscribers: "Imported legacy subscribers",
  sendCampaign: "Sent campaign",
  draftCampaign: "Saved campaign draft",
  deleteSubscriber: "Deleted subscriber",
};

function formatUtcTimestamp(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "-";
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16);
}

function formatRelationLabel(relation: string): string {
  return RELATION_LABELS[relation] ?? relation;
}

function formatAuditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}

function buildManageHref(tab: PlowManageTab): string {
  if (tab === "feeds") return plowRoutes.manage.href();
  return plowRoutes.manage.href(undefined, { searchParams: { tab } });
}

function StatusPill(handle: Handle<{ status: string; label?: string }>) {
  return () => (
    <span data-status={handle.props.status} mix={statusPillStyles}>
      {handle.props.label ?? handle.props.status}
    </span>
  );
}

function PlowManageDocument(
  handle: Handle<{ title: string; children: RemixNode }>,
) {
  return () => (
    <html lang="en" {...themeRoot} mix={themeStyles(plowStudioTheme)}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" type="image/png" href="/favicon.png" />
        <title>{handle.props.title}</title>
        <style>{STUDIO_VIEW_TRANSITION_CSS}</style>
      </head>
      <body mix={studioBodyStyles}>
        {handle.props.children}
        <script type="module" src="/assets/harbour-client.js" />
      </body>
    </html>
  );
}

export interface PlowManagePageProps {
  readonly actor: string;
  readonly actorDid?: string;
  readonly accountLabels?: Record<string, string>;
  readonly requestUrl?: URL;
  readonly activeTab: PlowManageTab;
  readonly listsOrigin: string;
  readonly plowList: ListWithCounts | null;
  readonly snapshot: PlowManageSnapshot;
  readonly sources: readonly PlowPublicSource[];
  readonly notice: string | null;
  readonly error: string | null;
}

function MailingListCard(
  handle: Handle<{
    listsOrigin: string;
    plowList: ListWithCounts | null;
    compact?: boolean;
  }>,
) {
  return () => {
    const props = handle.props;
    const manageListUrl = `${props.listsOrigin}/manage?list=plow`;
    const campaignsUrl = `${props.listsOrigin}/manage?tab=campaigns&list=plow`;
    const publicListUrl = `${props.listsOrigin}/plow`;
    const { plowList } = props;

    return (
    <div mix={studioCardStyles}>
      <div mix={studioCardHeaderStyles}>
        <div>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            <h2 mix={sectionTitleStyles}>
              {plowList ? plowList.name : "Where the Plow"} Mailing List
            </h2>
            {plowList ? (
              <StatusPill
                status={plowList.nightmail_list_id ? "live" : "outbox"}
                label={
                  plowList.nightmail_list_id
                    ? `nightmail:${plowList.nightmail_list_id}`
                    : "local / outbox"
                }
              />
            ) : null}
          </div>
          <p style="margin:0.25rem 0 0;font-size:0.83rem;color:var(--hui-muted)">
            {plowList
              ? `${plowList.counts.confirmed} confirmed · ${plowList.counts.pending} pending opt-in · ${plowList.counts.unsubscribed} unsubscribed`
              : "Double opt-in subscriptions, subscriber directory, and Nightmail dispatches live on lists.harrhy.xyz."}
          </p>
        </div>
        <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
          {!props.compact ? (
            <ButtonLink href={campaignsUrl} variant="secondary">
              Compose campaign ↗
            </ButtonLink>
          ) : null}
          <ButtonLink href={manageListUrl} variant="primary">
            Manage on Lists ↗
          </ButtonLink>
        </div>
      </div>

      {!props.compact ? (
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;padding-top:0.75rem;border-top:1px solid var(--hui-border);font-size:0.8rem;color:var(--hui-muted)">
          <div>
            {plowList ? (
              <span>
                Sender:{" "}
                <strong style="color:var(--hui-ink)">
                  {plowList.from_name}
                </strong>{" "}
                <span style="font-family:var(--hui-font-mono)">
                  &lt;{plowList.from_email}&gt;
                </span>
              </span>
            ) : (
              <span>List slug: /plow</span>
            )}
          </div>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            <a
              href={publicListUrl}
              style="color:var(--hui-accent);text-decoration:none;font-weight:550"
            >
              Public signup page ↗
            </a>
            <CopyButton
              value={publicListUrl}
              label="Copy signup URL"
              copiedLabel="Copied"
              variant="quiet"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
  };
}

function FeedsTab(handle: Handle<PlowManagePageProps>) {
  return () => {
    const props = handle.props;
    let healthyCount = 0;
  let unhealthyCount = 0;
  let totalVehicles = 0;
  for (const s of props.sources) {
    totalVehicles += s.vehicleCount;
    if (s.health === "healthy") healthyCount += 1;
    else if (s.health === "degraded" || s.health === "down") {
      unhealthyCount += 1;
    }
  }

  return (
    <>
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>Feeds</h1>
          <p mix={pageSubtitleStyles}>
            Live AVL snowplow telemetry polling health and active fleet counts
            across Newfoundland.
          </p>
        </div>
      </div>

      <div mix={statGridStyles}>
        <div mix={statCardStyles}>
          <span mix={statLabelStyles}>Healthy feeds</span>
          <span mix={statValueStyles}>
            {healthyCount} / {props.sources.length}
          </span>
        </div>
        <div mix={statCardStyles}>
          <span mix={statLabelStyles}>Vehicles (last poll)</span>
          <span mix={statValueStyles}>{totalVehicles}</span>
        </div>
        <div mix={statCardStyles}>
          <span mix={statLabelStyles}>Degraded or down</span>
          <span mix={statValueStyles}>{unhealthyCount}</span>
        </div>
        {props.plowList ? (
          <div mix={statCardStyles}>
            <span mix={statLabelStyles}>Confirmed subscribers</span>
            <span mix={statValueStyles}>{props.plowList.counts.confirmed}</span>
          </div>
        ) : null}
      </div>

      <div mix={tableCardStyles}>
        <table mix={dataTableStyles}>
          <thead>
            <tr>
              <th>Source</th>
              <th>Feed ID</th>
              <th>Health</th>
              <th>Vehicles (last poll)</th>
              <th>Last success (UTC)</th>
            </tr>
          </thead>
          <tbody>
            {props.sources.map((source) => (
              <tr key={source.id}>
                <td>
                  <div style="font-weight:600">{source.name}</div>
                  {source.homepage ? (
                    <a
                      href={source.homepage}
                      target="_blank"
                      rel="noreferrer"
                      style="font-size:0.74rem;color:var(--hui-muted);text-decoration:none"
                    >
                      Upstream map ↗
                    </a>
                  ) : null}
                </td>
                <td style="font-family:var(--hui-font-mono);font-size:0.78rem;color:var(--hui-muted)">
                  {source.id}
                </td>
                <td>
                  <StatusPill status={source.health} />
                </td>
                <td style="font-variant-numeric:tabular-nums;font-weight:600">
                  {source.vehicleCount}
                </td>
                <td style="font-family:var(--hui-font-mono);font-size:0.78rem">
                  {formatUtcTimestamp(source.lastSuccessAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <MailingListCard
        listsOrigin={props.listsOrigin}
        plowList={props.plowList}
        compact
      />
    </>
  );
  };
}

function MailingListTab(handle: Handle<PlowManagePageProps>) {
  return () => {
    const { plowList, listsOrigin } = handle.props;

  return (
    <>
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>Mailing List</h1>
          <p mix={pageSubtitleStyles}>
            Public signups on plow.harrhy.xyz delegate directly to ListsOrb for
            unified double opt-in and Nightmail delivery.
          </p>
        </div>
        <ButtonLink href={`${listsOrigin}/manage?list=plow`} variant="primary">
          Open Lists Studio ↗
        </ButtonLink>
      </div>

      {plowList ? (
        <div mix={statGridStyles}>
          <div mix={statCardStyles}>
            <span mix={statLabelStyles}>Confirmed</span>
            <span mix={statValueStyles}>{plowList.counts.confirmed}</span>
          </div>
          <div mix={statCardStyles}>
            <span mix={statLabelStyles}>Pending opt-in</span>
            <span mix={statValueStyles}>{plowList.counts.pending}</span>
          </div>
          <div mix={statCardStyles}>
            <span mix={statLabelStyles}>Unsubscribed</span>
            <span mix={statValueStyles}>{plowList.counts.unsubscribed}</span>
          </div>
        </div>
      ) : null}

      <MailingListCard
        listsOrigin={listsOrigin}
        plowList={plowList}
        compact={false}
      />
    </>
  );
  };
}

function AccessTab(handle: Handle<PlowManagePageProps>) {
  return () => {
    const props = handle.props;
    const tuples = props.snapshot.access;

  return (
    <>
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>Access</h1>
          <p mix={pageSubtitleStyles}>
            Grant or revoke delegated management access on Where the Plow.
          </p>
        </div>
      </div>

      <div mix={studioCardStyles}>
        <h2 mix={sectionTitleStyles}>Grant role</h2>
        <form method="post" action={plowRoutes.manageAction.href()}>
          <input type="hidden" name="intent" value="grant" />
          <Stack>
            <div mix={formGridTwoColStyles}>
              <Field id="plow-grant-did" label="Account">
                <Input
                  id="plow-grant-did"
                  name="did"
                  required
                  placeholder="e.g. jack.harrhy.xyz"
                />
              </Field>
              <Field id="plow-grant-role" label="Role">
                <select
                  id="plow-grant-role"
                  name="relation"
                  style={SELECT_STYLE}
                >
                  <option value="manage_subscribers">Manage subscribers</option>
                  <option value="send_campaigns">Send campaigns</option>
                </select>
              </Field>
            </div>
            <div>
              <Button type="submit" variant="primary">
                Grant access
              </Button>
            </div>
          </Stack>
        </form>
      </div>

      <div mix={studioCardStyles}>
        <h2 mix={sectionTitleStyles}>Active roles ({tuples.length})</h2>
        {tuples.length === 0 ? (
          <p style="margin:0;color:var(--hui-muted);font-size:0.84rem">
            No delegated roles configured.
          </p>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={dataTableStyles}>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Grant type</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tuples.map((tuple) => {
                  const isRevocable =
                    (tuple.relation === "manage_subscribers" ||
                      tuple.relation === "send_campaigns") &&
                    tuple.subject_id !== props.actorDid;
                  const isSystemGrant =
                    tuple.relation === "superadmin" ||
                    tuple.relation === "ingest_live";
                  const accountLabel = displayAccountLabel(
                    tuple.subject_id,
                    props.accountLabels,
                  );
                  return (
                    <tr
                      key={`${tuple.object_type}:${tuple.object_id}:${tuple.relation}:${tuple.subject_id}`}
                    >
                      <td>
                        <span title={tuple.subject_id} style="font-weight:500">
                          {accountLabel}
                        </span>
                      </td>
                      <td>
                        <Badge>{formatRelationLabel(tuple.relation)}</Badge>
                      </td>
                      <td style="font-size:0.78rem;color:var(--hui-muted)">
                        {isSystemGrant ? "System" : "Delegated"}
                      </td>
                      <td>
                        {isRevocable ? (
                          <form
                            method="post"
                            action={plowRoutes.manageAction.href()}
                          >
                            <input type="hidden" name="intent" value="revoke" />
                            <input
                              type="hidden"
                              name="did"
                              value={tuple.subject_id}
                            />
                            <input
                              type="hidden"
                              name="relation"
                              value={tuple.relation}
                            />
                            <Button type="submit" variant="quiet">
                              Revoke
                            </Button>
                          </form>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
  };
}

function AuditTab(handle: Handle<PlowManagePageProps>) {
  return () => {
    const props = handle.props;
    const entries = props.snapshot.audit;

  return (
    <>
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>Audit Log</h1>
          <p mix={pageSubtitleStyles}>
            Recent administrative actions recorded on Where the Plow.
          </p>
        </div>
      </div>

      {entries.length === 0 ? (
        <div mix={studioCardStyles}>
          <p style="margin:0;color:var(--hui-muted);font-size:0.84rem">
            No audit log entries recorded yet.
          </p>
        </div>
      ) : (
        <div mix={tableCardStyles}>
          <table mix={dataTableStyles}>
            <thead>
              <tr>
                <th>Time (UTC)</th>
                <th>Action</th>
                <th>Actor</th>
                <th>Category</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, idx) => (
                <tr key={`${entry.created_at}-${entry.action}-${idx}`}>
                  <td style="font-family:var(--hui-font-mono);font-size:0.75rem;white-space:nowrap">
                    {formatUtcTimestamp(entry.created_at)}
                  </td>
                  <td>
                    <div style="font-weight:600">
                      {formatAuditActionLabel(entry.action)}
                    </div>
                    <div style="font-family:var(--hui-font-mono);font-size:0.73rem;color:var(--hui-muted)">
                      {entry.action}
                    </div>
                  </td>
                  <td style="font-size:0.82rem">
                    <span title={entry.actor_did}>
                      {displayAccountLabel(
                        entry.actor_did,
                        props.accountLabels,
                      )}
                    </span>
                  </td>
                  <td>
                    <Badge>{entry.entity_kind}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
  };
}

export function PlowManagePage(handle: Handle<PlowManagePageProps>) {
  return () => {
    const props = handle.props;
    const { snapshot, activeTab } = props;
  const caps = snapshot.capabilities;

  const navSections: StudioNavSection[] = [
    {
      title: "Operations",
      items: [
        {
          id: "feeds",
          label: "Feeds",
          href: buildManageHref("feeds"),
          active: activeTab === "feeds",
          badge: props.sources.length,
        },
        {
          id: "mailing-list",
          label: "Mailing List",
          href: buildManageHref("mailing-list"),
          active: activeTab === "mailing-list",
          badge: props.plowList ? props.plowList.counts.confirmed : null,
        },
      ],
    },
    {
      title: "Governance",
      items: [
        ...(caps.isSuperadmin
          ? [
              {
                id: "access",
                label: "Access",
                href: buildManageHref("access"),
                active: activeTab === "access",
              },
            ]
          : []),
        {
          id: "audit",
          label: "Audit Log",
          href: buildManageHref("audit"),
          active: activeTab === "audit",
        },
      ],
    },
  ];

  let tabContent: RemixNode;
  switch (activeTab) {
    case "mailing-list":
      tabContent = <MailingListTab {...props} />;
      break;
    case "access":
      tabContent = <AccessTab {...props} />;
      break;
    case "audit":
      tabContent = <AuditTab {...props} />;
      break;
    default:
      tabContent = <FeedsTab {...props} />;
      break;
  }

  return (
    <PlowManageDocument title={`Manage · ${SITE_TITLE}`}>
      <StudioShell
        topLeft={
          <>
            <DomainSwitcher
              currentId="hub:plow"
              requestUrl={props.requestUrl}
              enabled={caps.isSuperadmin}
              homeHref={plowRoutes.manage.href()}
            />
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>Manage</span>
          </>
        }
        topRight={
          <div style="display:flex;align-items:center;gap:0.45rem">
            <a
              href={plowRoutes.home.href()}
              data-rmx-document
              mix={topMapLinkStyles}
            >
              View Map ↗
            </a>
            <span mix={handleChipStyles} title={props.actor}>
              {props.actor}
            </span>
          </div>
        }
        sidebar={
          <StudioSidebarNav
            sections={navSections}
            footer={
              <div mix={studioSidebarFooterRowStyles}>
                <span style="font-size:0.74rem;color:var(--hui-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  {props.actor}
                </span>
                <a
                  href={plowRoutes.home.href()}
                  data-rmx-document
                  mix={studioFooterLinkStyles}
                >
                  View Map ↗
                </a>
              </div>
            }
          />
        }
        main={
          <StudioMainPane>
            {props.notice ? (
              <Notice tone="success">{props.notice}</Notice>
            ) : null}
            {props.error ? <Notice tone="danger">{props.error}</Notice> : null}
            {tabContent}
          </StudioMainPane>
        }
      />
    </PlowManageDocument>
  );
  };
}

export function PlowManageForbidden(
  handle: Handle<{
    actorDid: string;
    actorHandle?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <PlowManageDocument title={`Access Denied · ${SITE_TITLE}`}>
        <StudioShell
          hideSidebar
          topLeft={
            <>
              <a href={plowRoutes.home.href()} mix={studioBrandLinkStyles}>
                plow.harrhy.xyz
              </a>
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>Manage</span>
            </>
          }
          topRight={
            <a
              href={plowRoutes.home.href()}
              data-rmx-document
              mix={topMapLinkStyles}
            >
              View Map ↗
            </a>
          }
          main={
            <StudioMainPane maxWidth="36rem">
              <div mix={studioCardStyles}>
                <h1 mix={pageTitleStyles}>Access denied</h1>
                <Notice tone="danger">
                  Signed in as {props.actorHandle ?? props.actorDid}, which does
                  not have permission to manage Where the Plow.
                </Notice>
                <div>
                  <ButtonLink href={plowRoutes.home.href()} variant="secondary">
                    Back to the map
                  </ButtonLink>
                </div>
              </div>
            </StudioMainPane>
          }
        />
      </PlowManageDocument>
    );
  };
}
