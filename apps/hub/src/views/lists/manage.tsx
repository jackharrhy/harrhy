import {
  Badge,
  Button,
  ButtonLink,
  Checkbox,
  Field,
  Input,
  Notice,
  Stack,
  Textarea,
} from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import {
  StudioAccessDenied,
  StudioCard,
  studioDataTableStyles,
  StudioDocument,
  studioFooterLinkStyles,
  StudioMainPane,
  StudioPageHeader,
  StudioShell,
  studioSidebarFooterRowStyles,
  StudioSidebarNav,
  StudioStatCard,
  StudioStatGrid,
  StudioStatusPill,
  StudioTableCard,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import { cleanTheme } from "@harrhy/ui/theme";
import type { Handle, RemixNode } from "remix/component";
import { campaignBodyToBlockHtml } from "../../shared/nightmail.ts";
import { CopyButtonIsland as HarbourCopyButton } from "../../client/ui-islands.tsx";
import { DomainSwitcher } from "../domain-switcher.tsx";
import type {
  EnrichedListSubscription,
  ListsCapabilities,
  ListsManageSnapshot,
  ListWithCounts,
} from "../../orbs/lists/store.ts";
import { displayAccountLabel } from "../../shared/account-labels.ts";
import {
  COMPACT_SELECT_STYLE,
  filterPillLinkStyles,
  filterPillStripStyles,
  filterToolbarStyles,
  formGridTwoColStyles,
  htmlPreviewBoxStyles,
  outboxItemStyles,
  sectionTitleStyles,
  SELECT_STYLE,
  studioBrandLinkStyles,
  studioCardHeaderStyles,
} from "./styles.ts";

export type ListsManageTab =
  | "overview"
  | "lists"
  | "subscribers"
  | "campaigns"
  | "access"
  | "audit";

export type ListsSubscriberStateFilter =
  | "all"
  | "confirmed"
  | "pending"
  | "unsubscribed";

export function resolveListsManageTab(
  raw: string | null | undefined,
  caps: ListsCapabilities,
): ListsManageTab {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "lists") return "lists";
  if (clean === "subscribers") return "subscribers";
  if (clean === "campaigns") return "campaigns";
  if (clean === "access") return caps.isSuperadmin ? "access" : "overview";
  if (clean === "audit") return "audit";
  return "overview";
}

export function resolveSubscriberStateFilter(
  raw: string | null | undefined,
): ListsSubscriberStateFilter {
  const clean = (raw ?? "").trim().toLowerCase();
  if (
    clean === "confirmed" ||
    clean === "pending" ||
    clean === "unsubscribed"
  ) {
    return clean;
  }
  return "all";
}

function formatUtcTimestamp(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "-";
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16);
}

function nightmailListUrl(nightmailListId: string): string {
  return `https://nightmail.dev/audience/lists/${encodeURIComponent(nightmailListId)}`;
}

function buildManageHref(params: {
  tab?: ListsManageTab;
  list?: string | null;
  state?: ListsSubscriberStateFilter | null;
  q?: string | null;
  edit?: string | null;
}): string {
  const sp = new URLSearchParams();
  if (params.tab && params.tab !== "overview") sp.set("tab", params.tab);
  if (params.list) sp.set("list", params.list);
  if (params.state && params.state !== "all") sp.set("state", params.state);
  if (params.q) sp.set("q", params.q);
  if (params.edit) sp.set("edit", params.edit);
  const qs = sp.toString();
  return qs ? `/manage?${qs}` : "/manage";
}

export interface ListsManagePageProps {
  readonly actorDid: string;
  readonly actorHandle: string;
  readonly accountLabels?: Record<string, string>;
  readonly origin: string;
  readonly activeTab: ListsManageTab;
  readonly selectedListId: string | null;
  readonly stateFilter: ListsSubscriberStateFilter;
  readonly searchQuery: string;
  readonly editListId: string | null;
  readonly snapshot: ListsManageSnapshot;
  readonly notice: string | null;
  readonly error: string | null;
}

function filterSubscriptions(
  subscriptions: readonly EnrichedListSubscription[],
  stateFilter: ListsSubscriberStateFilter,
  query: string,
): EnrichedListSubscription[] {
  const needle = query.trim().toLowerCase();
  return subscriptions.filter((sub) => {
    if (stateFilter !== "all" && sub.state !== stateFilter) return false;
    if (!needle) return true;
    return (
      sub.email.toLowerCase().includes(needle) ||
      (sub.display_name ?? "").toLowerCase().includes(needle) ||
      (sub.note ?? "").toLowerCase().includes(needle) ||
      sub.list_id.toLowerCase().includes(needle)
    );
  });
}

function OverviewTab(handle: Handle<ListsManagePageProps>) {
  return () => {
    const { snapshot, selectedListId, origin } = handle.props;
    const scopedLists = selectedListId
      ? snapshot.lists.filter((l) => l.list_id === selectedListId)
      : snapshot.lists;

    let confirmedTotal = 0;
    let pendingTotal = 0;
    let unsubscribedTotal = 0;
    for (const list of scopedLists) {
      confirmedTotal += list.counts.confirmed;
      pendingTotal += list.counts.pending;
      unsubscribedTotal += list.counts.unsubscribed;
    }
    const sentCampaigns = snapshot.campaigns.filter(
      (c) => c.state === "sent",
    ).length;

    return (
      <>
        <StudioPageHeader
          title="Overview"
          description="Unified mailing list directory, double opt-in subscriptions, and Nightmail campaign gateway."
          actions={
            snapshot.capabilities.canSendAny ? (
              <ButtonLink
                href={buildManageHref({
                  tab: "campaigns",
                  list: selectedListId,
                })}
                variant="primary"
              >
                Compose campaign
              </ButtonLink>
            ) : undefined
          }
        />

        <StudioStatGrid>
          <StudioStatCard label="Confirmed" value={confirmedTotal} />
          <StudioStatCard label="Pending opt-in" value={pendingTotal} />
          <StudioStatCard label="Unsubscribed" value={unsubscribedTotal} />
          <StudioStatCard label="Campaigns sent" value={sentCampaigns} />
        </StudioStatGrid>

        <StudioCard>
          <div mix={studioCardHeaderStyles}>
            <h2 mix={sectionTitleStyles}>Lists ({scopedLists.length})</h2>
            {snapshot.capabilities.isSuperadmin ? (
              <ButtonLink
                href={buildManageHref({ tab: "lists" })}
                variant="secondary"
              >
                Configure lists
              </ButtonLink>
            ) : null}
          </div>
          <StudioTableCard>
            <table mix={studioDataTableStyles}>
              <thead>
                <tr>
                  <th>List</th>
                  <th>Sender</th>
                  <th>Delivery</th>
                  <th>Subscribers</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {scopedLists.map((list) => {
                  const publicUrl = `${origin}/${list.list_id}`;
                  return (
                    <tr key={list.list_id}>
                      <td>
                        <div style="font-weight:600">{list.name}</div>
                        <div style="font-size:0.76rem;color:var(--hui-muted);font-family:var(--hui-font-mono)">
                          /{list.list_id}
                        </div>
                      </td>
                      <td>
                        <div>{list.from_name}</div>
                        <div style="font-size:0.76rem;color:var(--hui-muted);font-family:var(--hui-font-mono)">
                          {list.from_email}
                        </div>
                      </td>
                      <td>
                        {list.nightmail_list_id ? (
                          <a
                            href={nightmailListUrl(list.nightmail_list_id)}
                            target="_blank"
                            rel="noreferrer"
                            title={`Open ${list.name} in Nightmail (${list.nightmail_list_id})`}
                            style="text-decoration:none"
                          >
                            <StudioStatusPill
                              status="live"
                              label="Nightmail ↗"
                            />
                          </a>
                        ) : (
                          <StudioStatusPill
                            status="outbox"
                            label="local / outbox"
                          />
                        )}
                      </td>
                      <td>
                        <span style="font-weight:600">
                          {list.counts.confirmed}
                        </span>{" "}
                        confirmed · {list.counts.pending} pending ·{" "}
                        {list.counts.unsubscribed} unsub
                      </td>
                      <td>
                        <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap">
                          <ButtonLink
                            href={buildManageHref({
                              tab: "subscribers",
                              list: list.list_id,
                            })}
                            variant="secondary"
                          >
                            Subscribers
                          </ButtonLink>
                          <HarbourCopyButton
                            value={publicUrl}
                            label="Copy link"
                            copiedLabel="Copied"
                            variant="quiet"
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </StudioTableCard>
        </StudioCard>

        {snapshot.outbox ? <OutboxPanel outbox={snapshot.outbox} /> : null}
      </>
    );
  };
}

function ListsTab(handle: Handle<ListsManagePageProps>) {
  return () => {
    const { snapshot, editListId } = handle.props;
    const editing = editListId
      ? (snapshot.lists.find((l) => l.list_id === editListId) ?? null)
      : null;

    const showSync = snapshot.capabilities.isSuperadmin && !snapshot.outbox;

    return (
      <>
        <StudioPageHeader
          title="Lists"
          description="Sender identities, public signup availability, default consent sources, and Nightmail list bindings."
          actions={
            showSync || editing ? (
              <>
                {showSync ? (
                  <form method="post" action="/manage/action">
                    <input type="hidden" name="intent" value="sync_nightmail" />
                    <Button type="submit" variant="secondary">
                      Sync to Nightmail
                    </Button>
                  </form>
                ) : null}
                {editing ? (
                  <ButtonLink
                    href={buildManageHref({ tab: "lists" })}
                    variant="secondary"
                  >
                    New list
                  </ButtonLink>
                ) : null}
              </>
            ) : undefined
          }
        />

        <StudioTableCard>
          <table mix={studioDataTableStyles}>
            <thead>
              <tr>
                <th>Slug</th>
                <th>Name &amp; Description</th>
                <th>Sender</th>
                <th>Nightmail</th>
                <th>Signup</th>
                <th>Confirmed</th>
                {snapshot.capabilities.isSuperadmin ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {snapshot.lists.map((list) => (
                <tr key={list.list_id}>
                  <td style="font-family:var(--hui-font-mono);font-weight:600">
                    {list.list_id}
                  </td>
                  <td>
                    <div style="font-weight:600">{list.name}</div>
                    {list.description ? (
                      <div style="color:var(--hui-muted);font-size:0.78rem;margin-top:0.15rem">
                        {list.description}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <div>{list.from_name}</div>
                    <div style="font-family:var(--hui-font-mono);font-size:0.76rem;color:var(--hui-muted)">
                      {list.from_email}
                    </div>
                  </td>
                  <td>
                    {list.nightmail_list_id ? (
                      <a
                        href={nightmailListUrl(list.nightmail_list_id)}
                        target="_blank"
                        rel="noreferrer"
                        title={`Open ${list.name} in Nightmail (${list.nightmail_list_id})`}
                        style="text-decoration:none"
                      >
                        <StudioStatusPill
                          status="live"
                          label={`${list.name} ↗`}
                        />
                      </a>
                    ) : (
                      <StudioStatusPill status="outbox" label="Not linked" />
                    )}
                  </td>
                  <td>
                    {list.public_signup === 1 ? (
                      <StudioStatusPill status="confirmed" label="public" />
                    ) : (
                      <StudioStatusPill status="unsubscribed" label="private" />
                    )}
                  </td>
                  <td style="font-variant-numeric:tabular-nums">
                    {list.counts.confirmed}
                  </td>
                  {snapshot.capabilities.isSuperadmin ? (
                    <td>
                      <ButtonLink
                        href={buildManageHref({
                          tab: "lists",
                          edit: list.list_id,
                        })}
                        variant="secondary"
                      >
                        Edit
                      </ButtonLink>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </StudioTableCard>

        {snapshot.capabilities.isSuperadmin ? (
          <StudioCard>
            <h2 mix={sectionTitleStyles}>
              {editing
                ? `Edit list: ${editing.name}`
                : "Create or update a list"}
            </h2>
            <form method="post" action="/manage/action">
              <input type="hidden" name="intent" value="upsert_list" />
              <Stack>
                <div mix={formGridTwoColStyles}>
                  <Field id="list-slug" label="List ID (slug)">
                    <Input
                      name="list_id"
                      required
                      value={editing?.list_id ?? ""}
                      readOnly={Boolean(editing)}
                      placeholder="e.g. plow"
                    />
                  </Field>
                  <Field id="list-name" label="Display name">
                    <Input
                      name="name"
                      required
                      value={editing?.name ?? ""}
                      placeholder="Where the Plow"
                    />
                  </Field>
                </div>
                <Field id="list-desc" label="Description">
                  <Textarea
                    name="description"
                    rows={2}
                    value={editing?.description ?? ""}
                    placeholder="Short public description shown on lists.harrhy.xyz"
                  />
                </Field>
                <div mix={formGridTwoColStyles}>
                  <Field id="list-from-name" label="From name">
                    <Input
                      name="from_name"
                      required
                      value={editing?.from_name ?? ""}
                      placeholder="Where the Plow"
                    />
                  </Field>
                  <Field id="list-from-email" label="From email">
                    <Input
                      type="email"
                      name="from_email"
                      required
                      value={editing?.from_email ?? ""}
                      placeholder="plow@harrhy.xyz"
                    />
                  </Field>
                </div>
                <div mix={formGridTwoColStyles}>
                  <Field
                    id="list-nightmail-id"
                    label="Nightmail list ID (optional)"
                  >
                    <Input
                      name="nightmail_list_id"
                      value={editing?.nightmail_list_id ?? ""}
                      placeholder="list_..."
                    />
                  </Field>
                  <Field id="list-consent" label="Default consent source">
                    <Input
                      name="default_consent_source"
                      required
                      value={
                        editing?.default_consent_source ??
                        "Double opt-in signup on lists.harrhy.xyz"
                      }
                    />
                  </Field>
                </div>
                <label mix={checkboxLabelStyles}>
                  <Checkbox
                    name="public_signup"
                    checked={editing ? editing.public_signup === 1 : true}
                  />
                  <span>
                    Allow public double opt-in signups on lists.harrhy.xyz
                  </span>
                </label>
                <div style="display:flex;align-items:center;gap:0.6rem">
                  <Button type="submit" variant="primary">
                    {editing ? "Save changes" : "Save list"}
                  </Button>
                  {editing ? (
                    <ButtonLink
                      href={buildManageHref({ tab: "lists" })}
                      variant="quiet"
                    >
                      Cancel
                    </ButtonLink>
                  ) : null}
                </div>
              </Stack>
            </form>
          </StudioCard>
        ) : null}
      </>
    );
  };
}

interface LogicalSubscriber {
  readonly subscriber_id: string;
  readonly email: string;
  readonly display_name: string | null;
  readonly memberships: EnrichedListSubscription[];
  readonly primaryState: "confirmed" | "pending" | "unsubscribed";
  readonly consentSources: string[];
  readonly notes: string[];
  readonly firstJoinedAt: number;
  readonly lastConfirmedAt: number | null;
  readonly lastUnsubscribedAt: number | null;
}

function groupLogicalSubscribers(
  subscriptions: readonly EnrichedListSubscription[],
): LogicalSubscriber[] {
  const bySubscriber = new Map<string, EnrichedListSubscription[]>();
  for (const sub of subscriptions) {
    const key = sub.subscriber_id || sub.email.toLowerCase();
    const bucket = bySubscriber.get(key);
    if (bucket) bucket.push(sub);
    else bySubscriber.set(key, [sub]);
  }

  const result: LogicalSubscriber[] = [];
  for (const [subscriber_id, rawMemberships] of bySubscriber.entries()) {
    const memberships = [...rawMemberships].toSorted((a, b) =>
      a.list_id.localeCompare(b.list_id),
    );
    const first = memberships[0]!;
    const displayName =
      memberships.find((m) => m.display_name)?.display_name ?? null;
    const hasConfirmed = memberships.some((m) => m.state === "confirmed");
    const hasPending = memberships.some((m) => m.state === "pending");
    const primaryState = hasConfirmed
      ? "confirmed"
      : hasPending
        ? "pending"
        : "unsubscribed";

    const consentSet = new Set<string>();
    const noteSet = new Set<string>();
    let firstJoinedAt = first.created_at;
    let lastConfirmedAt: number | null = null;
    let lastUnsubscribedAt: number | null = null;

    for (const m of memberships) {
      if (m.consent_source?.trim()) consentSet.add(m.consent_source.trim());
      if (m.note?.trim()) noteSet.add(m.note.trim());
      if (m.created_at < firstJoinedAt) firstJoinedAt = m.created_at;
      if (
        m.confirmed_at &&
        (lastConfirmedAt === null || m.confirmed_at > lastConfirmedAt)
      ) {
        lastConfirmedAt = m.confirmed_at;
      }
      if (
        m.unsubscribed_at &&
        (lastUnsubscribedAt === null || m.unsubscribed_at > lastUnsubscribedAt)
      ) {
        lastUnsubscribedAt = m.unsubscribed_at;
      }
    }

    result.push({
      subscriber_id,
      email: first.email,
      display_name: displayName,
      memberships,
      primaryState,
      consentSources: [...consentSet],
      notes: [...noteSet],
      firstJoinedAt,
      lastConfirmedAt,
      lastUnsubscribedAt,
    });
  }

  return result.toSorted((a, b) => b.firstJoinedAt - a.firstJoinedAt);
}

function SubscribersTab(handle: Handle<ListsManagePageProps>) {
  return () => {
    const { snapshot, selectedListId, stateFilter, searchQuery } = handle.props;
    const listNamesById = new Map(
      snapshot.lists.map((l) => [l.list_id, l.name]),
    );

    const allLogical = groupLogicalSubscribers(snapshot.subscriptions);
    const filteredSubs = filterSubscriptions(
      snapshot.subscriptions,
      stateFilter,
      searchQuery,
    );
    const filteredLogical = groupLogicalSubscribers(filteredSubs);

    const totalByState = {
      all: allLogical.length,
      confirmed: 0,
      pending: 0,
      unsubscribed: 0,
    };
    for (const person of allLogical) {
      if (person.memberships.some((m) => m.state === "confirmed")) {
        totalByState.confirmed += 1;
      }
      if (person.memberships.some((m) => m.state === "pending")) {
        totalByState.pending += 1;
      }
      if (person.memberships.some((m) => m.state === "unsubscribed")) {
        totalByState.unsubscribed += 1;
      }
    }

    const statePills: Array<{
      key: ListsSubscriberStateFilter;
      label: string;
      count: number;
    }> = [
      { key: "all", label: "All", count: totalByState.all },
      { key: "confirmed", label: "Confirmed", count: totalByState.confirmed },
      { key: "pending", label: "Pending", count: totalByState.pending },
      {
        key: "unsubscribed",
        label: "Unsubscribed",
        count: totalByState.unsubscribed,
      },
    ];

    return (
      <>
        <StudioPageHeader
          title={`Subscribers (${filteredLogical.length})`}
          description="Unique subscribers deduplicated by email across your lists."
        />

        <div mix={filterToolbarStyles}>
          <div mix={filterPillStripStyles}>
            {statePills.map((pill) => (
              <a
                key={pill.key}
                href={buildManageHref({
                  tab: "subscribers",
                  list: selectedListId,
                  state: pill.key,
                  q: searchQuery || null,
                })}
                data-active={stateFilter === pill.key ? "true" : undefined}
                mix={filterPillLinkStyles}
              >
                <span>{pill.label}</span>
                <span style="opacity:0.75;font-family:var(--hui-font-mono);font-size:0.72rem">
                  {pill.count}
                </span>
              </a>
            ))}
          </div>

          <form
            method="get"
            action="/manage"
            style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap"
          >
            <input type="hidden" name="tab" value="subscribers" />
            {stateFilter !== "all" ? (
              <input type="hidden" name="state" value={stateFilter} />
            ) : null}
            <select
              name="list"
              aria-label="Filter by list"
              data-hui-autosubmit=""
              style={SELECT_STYLE}
            >
              <option value="" selected={!selectedListId}>
                All lists
              </option>
              {snapshot.lists.map((list) => (
                <option
                  key={list.list_id}
                  value={list.list_id}
                  selected={selectedListId === list.list_id}
                >
                  {list.name}
                </option>
              ))}
            </select>
            <Input
              name="q"
              value={searchQuery}
              placeholder="Search email or name..."
              aria-label="Search subscribers"
              style="width:14rem"
            />
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </form>
        </div>

        {filteredLogical.length === 0 ? (
          <StudioCard>
            <p style="margin:0;color:var(--hui-muted)">
              No subscribers match the current filters.
            </p>
          </StudioCard>
        ) : (
          <StudioTableCard>
            <table mix={studioDataTableStyles}>
              <thead>
                <tr>
                  <th>Subscriber</th>
                  <th>Lists</th>
                  <th>State</th>
                  <th>Consent &amp; Notes</th>
                  <th>Timestamps (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogical.map((person) => (
                  <tr key={person.subscriber_id}>
                    <td>
                      <div style="font-weight:600">{person.email}</div>
                      {person.display_name ? (
                        <div style="font-size:0.76rem;color:var(--hui-muted)">
                          {person.display_name}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div style="display:flex;flex-wrap:wrap;gap:0.35rem;align-items:center">
                        {person.memberships.map((m) => {
                          const listName =
                            listNamesById.get(m.list_id) ?? m.list_id;
                          return (
                            <span
                              key={m.subscription_id}
                              style="display:inline-flex;align-items:center;gap:0.25rem;padding:0.15rem 0.45rem;border:1px solid var(--hui-border);border-radius:4px;font-size:0.76rem;background:var(--hui-surface)"
                              title={`${listName}: ${m.state}`}
                            >
                              <span
                                style={
                                  m.state === "unsubscribed"
                                    ? "text-decoration:line-through;color:var(--hui-muted)"
                                    : m.state === "pending"
                                      ? "color:var(--hui-muted)"
                                      : "font-weight:500"
                                }
                              >
                                {listName}
                              </span>
                              <form
                                method="post"
                                action="/manage/action"
                                style="display:inline;margin:0"
                              >
                                <input
                                  type="hidden"
                                  name="intent"
                                  value="delete_subscription"
                                />
                                <input
                                  type="hidden"
                                  name="subscription_id"
                                  value={m.subscription_id}
                                />
                                {selectedListId ? (
                                  <input
                                    type="hidden"
                                    name="return_list"
                                    value={selectedListId}
                                  />
                                ) : null}
                                {stateFilter !== "all" ? (
                                  <input
                                    type="hidden"
                                    name="return_state"
                                    value={stateFilter}
                                  />
                                ) : null}
                                {searchQuery ? (
                                  <input
                                    type="hidden"
                                    name="return_q"
                                    value={searchQuery}
                                  />
                                ) : null}
                                <button
                                  type="submit"
                                  title={`Remove from ${listName}`}
                                  aria-label={`Remove ${person.email} from ${listName}`}
                                  style="border:none;background:none;padding:0 0.1rem;cursor:pointer;color:var(--hui-muted);font-size:0.85rem;line-height:1"
                                >
                                  ×
                                </button>
                              </form>
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td>
                      <StudioStatusPill status={person.primaryState} />
                    </td>
                    <td style="max-width:18rem">
                      {person.consentSources.map((src) => (
                        <div key={src} style="font-size:0.78rem">
                          {src}
                        </div>
                      ))}
                      {person.notes.map((note) => (
                        <div
                          key={note}
                          style="font-size:0.75rem;color:var(--hui-muted);margin-top:0.2rem"
                        >
                          Note: {note}
                        </div>
                      ))}
                    </td>
                    <td style="font-family:var(--hui-font-mono);font-size:0.75rem;white-space:nowrap">
                      <div>
                        Joined: {formatUtcTimestamp(person.firstJoinedAt)}
                      </div>
                      {person.lastConfirmedAt ? (
                        <div>
                          Confirmed:{" "}
                          {formatUtcTimestamp(person.lastConfirmedAt)}
                        </div>
                      ) : null}
                      {person.lastUnsubscribedAt ? (
                        <div>
                          Unsub: {formatUtcTimestamp(person.lastUnsubscribedAt)}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StudioTableCard>
        )}
      </>
    );
  };
}

function OutboxPanel(
  handle: Handle<{ outbox: NonNullable<ListsManageSnapshot["outbox"]> }>,
) {
  return () => {
    const { outbox } = handle.props;
    return (
      <StudioCard>
        <div mix={studioCardHeaderStyles}>
          <h2 mix={sectionTitleStyles}>
            Dev Outbox ({outbox.length} captured, Nightmail API key not set)
          </h2>
        </div>
        {outbox.length === 0 ? (
          <p style="margin:0;color:var(--hui-muted);font-size:0.84rem">
            No messages captured yet.
          </p>
        ) : (
          <div style="display:flex;flex-direction:column;gap:0.5rem">
            {[...outbox]
              .toReversed()
              .slice(0, 25)
              .map((msg, idx) => (
                <details key={`${msg.at}-${idx}`} mix={outboxItemStyles}>
                  <summary>
                    [{msg.kind}] {msg.listId ? `(${msg.listId}) ` : ""}
                    {msg.to ?? ""} {msg.subject ? `· ${msg.subject}` : ""} ·{" "}
                    {formatUtcTimestamp(msg.at)}
                  </summary>
                  <pre>{msg.body}</pre>
                </details>
              ))}
          </div>
        )}
      </StudioCard>
    );
  };
}

function CampaignsTab(handle: Handle<ListsManagePageProps>) {
  return () => {
    const { snapshot, selectedListId } = handle.props;
    const sendableSet = new Set(snapshot.sendableListIds);
    const sendableLists = snapshot.lists.filter((l) =>
      sendableSet.has(l.list_id),
    );
    const listById = new Map<string, ListWithCounts>(
      snapshot.lists.map((l) => [l.list_id, l]),
    );
    const defaultComposeList =
      (selectedListId && sendableSet.has(selectedListId)
        ? listById.get(selectedListId)
        : null) ??
      sendableLists[0] ??
      null;

    const unsentCampaigns = snapshot.campaigns.filter(
      (c) => c.state === "draft" || c.state === "failed",
    );

    return (
      <>
        <StudioPageHeader
          title="Campaigns"
          description="Draft plain-text dispatches, preview block HTML, and deliver via Nightmail to confirmed subscribers."
        />

        {sendableLists.length > 0 ? (
          <StudioCard>
            <h2 mix={sectionTitleStyles}>Compose draft</h2>
            <form method="post" action="/manage/action">
              <input type="hidden" name="intent" value="draft_campaign" />
              <Stack>
                <div mix={formGridTwoColStyles}>
                  <Field id="campaign-list" label="Target list">
                    <select
                      id="campaign-list"
                      name="list_id"
                      required
                      style={SELECT_STYLE}
                    >
                      {sendableLists.map((list) => (
                        <option
                          key={list.list_id}
                          value={list.list_id}
                          selected={
                            defaultComposeList?.list_id === list.list_id
                          }
                        >
                          {list.name} ({list.counts.confirmed} confirmed)
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    id="campaign-consent"
                    label="Consent source (optional override)"
                  >
                    <Input
                      name="consent_source"
                      value={defaultComposeList?.default_consent_source ?? ""}
                      placeholder="Where subscriber consent was collected"
                    />
                  </Field>
                </div>
                <Field id="campaign-subject" label="Subject">
                  <Input
                    name="subject"
                    required
                    placeholder="Dispatches from the harbour"
                  />
                </Field>
                <Field
                  id="campaign-body"
                  label="Body (plain text; blank lines separate paragraphs)"
                >
                  <Textarea
                    name="body"
                    required
                    rows={7}
                    placeholder="Write your message here..."
                  />
                </Field>
                <div>
                  <Button type="submit" variant="secondary">
                    Save draft
                  </Button>
                </div>
              </Stack>
            </form>
          </StudioCard>
        ) : null}

        {unsentCampaigns.map((campaign) => {
          const list = listById.get(campaign.list_id);
          const canSendThis = sendableSet.has(campaign.list_id);
          return (
            <StudioCard key={campaign.campaign_id}>
              <div mix={studioCardHeaderStyles}>
                <div>
                  <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
                    <h2 mix={sectionTitleStyles}>{campaign.subject}</h2>
                    <Badge>{list?.name ?? campaign.list_id}</Badge>
                    <StudioStatusPill status={campaign.state} />
                  </div>
                  <div style="font-size:0.78rem;color:var(--hui-muted);margin-top:0.2rem">
                    Target: {list?.counts.confirmed ?? 0} confirmed subscribers
                    · From {list?.from_name ?? campaign.list_id} &lt;
                    {list?.from_email ?? ""}&gt;
                  </div>
                </div>
              </div>

              {campaign.last_error ? (
                <Notice tone="danger">Last error: {campaign.last_error}</Notice>
              ) : null}

              <div>
                <div style="font-size:0.75rem;font-weight:600;color:var(--hui-muted);margin-bottom:0.3rem">
                  Message preview
                </div>
                <div mix={htmlPreviewBoxStyles}>{campaign.body}</div>
                <details style="margin-top:0.4rem">
                  <summary style="cursor:pointer;font-size:0.76rem;color:var(--hui-muted)">
                    View generated Nightmail HTML
                  </summary>
                  <pre style="margin:0.4rem 0 0;padding:0.6rem;background:var(--hui-canvas);border:1px solid var(--hui-border);border-radius:4px;font-size:0.76rem;white-space:pre-wrap">
                    {campaignBodyToBlockHtml(campaign.body)}
                  </pre>
                </details>
              </div>

              {canSendThis ? (
                <form method="post" action="/manage/action">
                  <input type="hidden" name="intent" value="send_campaign" />
                  <input
                    type="hidden"
                    name="campaign_id"
                    value={campaign.campaign_id}
                  />
                  <Stack>
                    <Field
                      id={`consent-${campaign.campaign_id}`}
                      label="Consent evidence"
                    >
                      <Input
                        name="consent_source"
                        required
                        value={
                          campaign.consent_source ??
                          list?.default_consent_source ??
                          ""
                        }
                      />
                    </Field>
                    <label mix={checkboxLabelStyles}>
                      <Checkbox name="confirm_send" />
                      <span>
                        Every recipient on {list?.name ?? campaign.list_id}{" "}
                        opted in to receive this mail. Send campaign now.
                      </span>
                    </label>
                    <div>
                      <Button type="submit" variant="primary">
                        Send via Nightmail
                      </Button>
                    </div>
                  </Stack>
                </form>
              ) : null}
            </StudioCard>
          );
        })}

        <StudioCard>
          <h2 mix={sectionTitleStyles}>
            Campaign history ({snapshot.campaigns.length})
          </h2>
          {snapshot.campaigns.length === 0 ? (
            <p style="margin:0;color:var(--hui-muted);font-size:0.84rem">
              No campaigns created yet.
            </p>
          ) : (
            <StudioTableCard>
              <table mix={studioDataTableStyles}>
                <thead>
                  <tr>
                    <th>List</th>
                    <th>Subject</th>
                    <th>State</th>
                    <th>Recipients</th>
                    <th>Nightmail ID</th>
                    <th>Sent (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.campaigns.map((c) => (
                    <tr key={c.campaign_id}>
                      <td>
                        <Badge>{c.list_id}</Badge>
                      </td>
                      <td style="font-weight:600">{c.subject}</td>
                      <td>
                        <StudioStatusPill status={c.state} />
                        {c.last_error ? (
                          <div style="font-size:0.74rem;color:var(--hui-danger);margin-top:0.2rem">
                            {c.last_error}
                          </div>
                        ) : null}
                      </td>
                      <td style="font-variant-numeric:tabular-nums">
                        {c.recipient_count === null
                          ? "-"
                          : String(c.recipient_count)}
                      </td>
                      <td style="font-family:var(--hui-font-mono);font-size:0.75rem">
                        {c.nightmail_campaign_id ?? "-"}
                      </td>
                      <td style="font-family:var(--hui-font-mono);font-size:0.75rem">
                        {formatUtcTimestamp(c.sent_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </StudioTableCard>
          )}
        </StudioCard>

        {snapshot.outbox ? <OutboxPanel outbox={snapshot.outbox} /> : null}
      </>
    );
  };
}

function AccessTab(handle: Handle<ListsManagePageProps>) {
  return () => {
    const props = handle.props;
    const { snapshot } = props;
    const grantableTuples = snapshot.access;

    return (
      <>
        <StudioPageHeader
          title="Access Control"
          description="Delegate subscriber management or campaign sending per list or globally across lists.harrhy.xyz."
        />

        <StudioCard>
          <h2 mix={sectionTitleStyles}>Grant access</h2>
          <form method="post" action="/manage/action">
            <input type="hidden" name="intent" value="grant" />
            <Stack>
              <div mix={formGridTwoColStyles}>
                <Field id="grant-did" label="Account">
                  <Input
                    name="subject_did"
                    required
                    placeholder="e.g. jack.harrhy.xyz"
                  />
                </Field>
                <Field id="grant-relation" label="Permission">
                  <select
                    id="grant-relation"
                    name="relation"
                    style={SELECT_STYLE}
                  >
                    <option value="manage_subscribers">
                      Manage subscribers
                    </option>
                    <option value="send_campaigns">Send campaigns</option>
                  </select>
                </Field>
              </div>
              <Field id="grant-scope" label="List scope">
                <select id="grant-scope" name="list_id" style={SELECT_STYLE}>
                  <option value="">Global (all lists)</option>
                  {snapshot.lists.map((list) => (
                    <option key={list.list_id} value={list.list_id}>
                      {list.name} ({list.list_id})
                    </option>
                  ))}
                </select>
              </Field>
              <div>
                <Button type="submit" variant="primary">
                  Grant permission
                </Button>
              </div>
            </Stack>
          </form>
        </StudioCard>

        <StudioCard>
          <h2 mix={sectionTitleStyles}>
            Active permissions ({grantableTuples.length})
          </h2>
          {grantableTuples.length === 0 ? (
            <p style="margin:0;color:var(--hui-muted);font-size:0.84rem">
              No delegated permissions configured.
            </p>
          ) : (
            <StudioTableCard>
              <table mix={studioDataTableStyles}>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Permission</th>
                    <th>Scope</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {grantableTuples.map((tuple) => {
                    const isRevocable =
                      tuple.relation === "manage_subscribers" ||
                      tuple.relation === "send_campaigns";
                    const scopeList =
                      tuple.object_type === "list"
                        ? snapshot.lists.find(
                            (l) => l.list_id === tuple.object_id,
                          )
                        : null;
                    const scopeLabel =
                      tuple.object_type === "list"
                        ? (scopeList?.name ?? tuple.object_id)
                        : "All lists";
                    const permLabel =
                      tuple.relation === "manage_subscribers"
                        ? "Manage subscribers"
                        : tuple.relation === "send_campaigns"
                          ? "Send campaigns"
                          : tuple.relation === "admin"
                            ? "Admin"
                            : tuple.relation;
                    const accountLabel = displayAccountLabel(
                      tuple.subject_id,
                      props.accountLabels,
                    );
                    return (
                      <tr
                        key={`${tuple.object_type}:${tuple.object_id}:${tuple.relation}:${tuple.subject_id}`}
                      >
                        <td>
                          <span
                            title={tuple.subject_id}
                            style="font-weight:500"
                          >
                            {accountLabel}
                          </span>
                        </td>
                        <td>
                          <Badge>{permLabel}</Badge>
                        </td>
                        <td style="font-size:0.84rem;color:var(--hui-muted)">
                          {scopeLabel}
                        </td>
                        <td>
                          {isRevocable ? (
                            <form method="post" action="/manage/action">
                              <input
                                type="hidden"
                                name="intent"
                                value="revoke"
                              />
                              <input
                                type="hidden"
                                name="subject_did"
                                value={tuple.subject_id}
                              />
                              <input
                                type="hidden"
                                name="relation"
                                value={tuple.relation}
                              />
                              {tuple.object_type === "list" ? (
                                <input
                                  type="hidden"
                                  name="list_id"
                                  value={tuple.object_id}
                                />
                              ) : null}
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
            </StudioTableCard>
          )}
        </StudioCard>
      </>
    );
  };
}

function AuditTab(handle: Handle<ListsManagePageProps>) {
  return () => {
    const props = handle.props;
    const { snapshot } = props;
    return (
      <>
        <StudioPageHeader
          title="Audit Log"
          description="Append-only record of list changes, signups, confirmations, unsubscribes, campaign sends, and access grants."
        />

        {snapshot.audit.length === 0 ? (
          <StudioCard>
            <p style="margin:0;color:var(--hui-muted)">
              No audit log entries recorded yet.
            </p>
          </StudioCard>
        ) : (
          <StudioTableCard>
            <table mix={studioDataTableStyles}>
              <thead>
                <tr>
                  <th>Time (UTC)</th>
                  <th>List</th>
                  <th>Action</th>
                  <th>Actor</th>
                  <th>Target</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.audit.map((entry) => (
                  <tr key={entry.audit_id}>
                    <td style="font-family:var(--hui-font-mono);font-size:0.75rem;white-space:nowrap">
                      {formatUtcTimestamp(entry.created_at)}
                    </td>
                    <td>
                      {entry.list_id ? <Badge>{entry.list_id}</Badge> : "-"}
                    </td>
                    <td style="font-family:var(--hui-font-mono);font-weight:600;font-size:0.78rem">
                      {entry.action}
                    </td>
                    <td style="font-size:0.82rem">
                      <span title={entry.actor_did}>
                        {displayAccountLabel(
                          entry.actor_did,
                          props.accountLabels,
                        )}
                      </span>
                    </td>
                    <td style="font-size:0.82rem;color:var(--hui-muted)">
                      {entry.target_id ? (
                        <span title={entry.target_id}>
                          {entry.target_id.startsWith("did:")
                            ? displayAccountLabel(
                                entry.target_id,
                                props.accountLabels,
                              )
                            : entry.target_id}
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td style="font-family:var(--hui-font-mono);font-size:0.74rem;color:var(--hui-muted);max-width:20rem;word-break:break-word">
                      {entry.detail_json ?? "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StudioTableCard>
        )}
      </>
    );
  };
}

export function ListsManagePage(handle: Handle<ListsManagePageProps>) {
  return () => {
    const props = handle.props;
    const { snapshot, activeTab, selectedListId } = props;
    const caps = snapshot.capabilities;

    const uniqueConfirmedSubscribers = new Set(
      snapshot.subscriptions
        .filter((s) => s.state === "confirmed")
        .map((s) => s.subscriber_id || s.email.toLowerCase()),
    ).size;
    const draftCount = snapshot.campaigns.filter(
      (c) => c.state === "draft",
    ).length;

    const navSections: StudioNavSection[] = [
      {
        title: "Mailing Lists",
        items: [
          {
            id: "overview",
            label: "Overview",
            href: buildManageHref({ tab: "overview", list: selectedListId }),
            active: activeTab === "overview",
          },
          {
            id: "lists",
            label: "Lists",
            href: buildManageHref({ tab: "lists", list: selectedListId }),
            active: activeTab === "lists",
            badge: snapshot.lists.length,
          },
          {
            id: "subscribers",
            label: "Subscribers",
            href: buildManageHref({ tab: "subscribers", list: selectedListId }),
            active: activeTab === "subscribers",
            badge: uniqueConfirmedSubscribers,
          },
          {
            id: "campaigns",
            label: "Campaigns",
            href: buildManageHref({ tab: "campaigns", list: selectedListId }),
            active: activeTab === "campaigns",
            badge: draftCount > 0 ? draftCount : null,
            badgeTone: "accent",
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
                  href: buildManageHref({
                    tab: "access",
                    list: selectedListId,
                  }),
                  active: activeTab === "access",
                },
              ]
            : []),
          {
            id: "audit",
            label: "Audit Log",
            href: buildManageHref({ tab: "audit", list: selectedListId }),
            active: activeTab === "audit",
          },
        ],
      },
    ];

    let tabContent: RemixNode;
    switch (activeTab) {
      case "lists":
        tabContent = <ListsTab {...props} />;
        break;
      case "subscribers":
        tabContent = <SubscribersTab {...props} />;
        break;
      case "campaigns":
        tabContent = <CampaignsTab {...props} />;
        break;
      case "access":
        tabContent = <AccessTab {...props} />;
        break;
      case "audit":
        tabContent = <AuditTab {...props} />;
        break;
      default:
        tabContent = <OverviewTab {...props} />;
        break;
    }

    return (
      <StudioDocument
        title="Manage · lists.harrhy.xyz"
        theme={cleanTheme}
        clientScript="/assets/harbour-client.js"
      >
        <StudioShell
          topLeft={
            <>
              <DomainSwitcher
                currentId="hub:lists"
                requestUrl={props.origin}
                enabled={caps.isSuperadmin}
                homeHref="/manage"
              />
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>Manage</span>
              {snapshot.lists.length > 1 ? (
                <form
                  method="get"
                  action="/manage"
                  style="margin:0 0 0 0.45rem;display:inline-flex;align-items:center"
                >
                  {activeTab !== "overview" ? (
                    <input type="hidden" name="tab" value={activeTab} />
                  ) : null}
                  <select
                    name="list"
                    aria-label="Scope list"
                    data-hui-autosubmit=""
                    style={COMPACT_SELECT_STYLE}
                  >
                    <option value="" selected={!selectedListId}>
                      All lists
                    </option>
                    {snapshot.lists.map((list) => (
                      <option
                        key={list.list_id}
                        value={list.list_id}
                        selected={selectedListId === list.list_id}
                      >
                        {list.name}
                      </option>
                    ))}
                  </select>
                </form>
              ) : null}
            </>
          }
          topRight={
            <div style="display:flex;align-items:center;gap:0.45rem">
              <StudioStatusPill
                status={snapshot.outbox ? "outbox" : "live"}
                label={snapshot.outbox ? "Dev outbox" : "Nightmail live"}
              />
              <Badge>{caps.isSuperadmin ? "Superadmin" : "Manager"}</Badge>
            </div>
          }
          sidebar={
            <StudioSidebarNav
              sections={navSections}
              footer={
                <div mix={studioSidebarFooterRowStyles}>
                  <span style="font-size:0.74rem;color:var(--hui-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                    {props.actorHandle}
                  </span>
                  <div style="display:flex;align-items:center;gap:0.55rem;flex-shrink:0">
                    <a href="/" data-rmx-document mix={studioFooterLinkStyles}>
                      Directory
                    </a>
                    <form
                      method="post"
                      action="/logout"
                      data-rmx-document=""
                      style="display:inline;margin:0"
                    >
                      <button
                        type="submit"
                        mix={studioFooterLinkStyles}
                        style="background:none;border:none;padding:0;cursor:pointer"
                      >
                        Sign out
                      </button>
                    </form>
                  </div>
                </div>
              }
            />
          }
        >
          <StudioMainPane>
            {props.notice ? (
              <Notice tone="success">{props.notice}</Notice>
            ) : null}
            {props.error ? <Notice tone="danger">{props.error}</Notice> : null}
            {tabContent}
          </StudioMainPane>
        </StudioShell>
      </StudioDocument>
    );
  };
}

export function ListsManageForbidden(
  handle: Handle<{
    actorDid: string;
    actorHandle?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <StudioAccessDenied
        title="Access Denied · lists.harrhy.xyz"
        theme={cleanTheme}
        clientScript="/assets/harbour-client.js"
        topLeft={
          <>
            <a href="/" mix={studioBrandLinkStyles}>
              lists.harrhy.xyz
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>Manage</span>
          </>
        }
        message={`Account ${props.actorHandle ?? props.actorDid} does not have permission to manage mailing lists on lists.harrhy.xyz.`}
        action={
          <div style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap">
            <ButtonLink href="/" variant="secondary">
              Back to mailing lists
            </ButtonLink>
            <form
              method="post"
              action="/logout"
              data-rmx-document=""
              style="display:inline;margin:0"
            >
              <Button type="submit" variant="quiet">
                Sign out
              </Button>
            </form>
          </div>
        }
      />
    );
  };
}
