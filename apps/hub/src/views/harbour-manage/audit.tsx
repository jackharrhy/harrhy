import { Text } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import type { HarbourManageSnapshot } from "../../orbs/harbour/store/index.ts";
import {
  AUDIT_ACTION_LABELS,
  auditActionBadgeTone,
  detectAuditChannel,
  extractAuditChanges,
  formatAccountLabel,
  formatAuditChannelMeta,
  formatAuditTargetLabel,
  formatDateTime,
  paginateItems,
  resolveAuditTargetLinks,
  sanitizeAuditReason,
  type HarbourHrefBuilder,
} from "./helpers.ts";
import {
  HarbourBadge,
  HarbourPageHeader,
  HarbourPagination,
} from "./shell.tsx";
import {
  auditDetailsToggleStyles,
  auditDiffBoxStyles,
  auditRowStyles,
  emptyStateStyles,
  listCardStyles,
} from "./styles.ts";

const CHANNEL_TABS: ReadonlyArray<readonly [string, string]> = [
  ["all", "All"],
  ["mcp", "MCP"],
  ["web", "Web"],
  ["scraper", "Scraper"],
  ["public", "Public"],
];

export function AuditActivitySection(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    memberDirectory?: Record<string, { name: string; contact: string }>;
    searchQuery?: string;
    page?: number;
    channelFilter?: string;
    basePath: string;
    extraQueryParams?: Record<string, string | undefined>;
    buildHref: HarbourHrefBuilder;
    description: string;
  }>,
) {
  return () => {
    const {
      snapshot,
      memberDirectory,
      searchQuery,
      page = 1,
      channelFilter,
      basePath,
      extraQueryParams,
      buildHref,
      description,
    } = handle.props;
    const activeChannel =
      channelFilter === "mcp" ||
      channelFilter === "web" ||
      channelFilter === "scraper" ||
      channelFilter === "public"
        ? channelFilter
        : "all";

    const countsByChannel = new Map<string, number>([
      ["all", snapshot.auditLog.length],
      ["mcp", 0],
      ["web", 0],
      ["scraper", 0],
      ["public", 0],
    ]);
    for (const row of snapshot.auditLog) {
      const ch = detectAuditChannel(row);
      countsByChannel.set(ch, (countsByChannel.get(ch) ?? 0) + 1);
    }

    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredRows = snapshot.auditLog.filter((row) => {
      const ch = detectAuditChannel(row);
      if (activeChannel !== "all" && ch !== activeChannel) return false;
      if (!needle) return true;
      const actor = formatAccountLabel(row.actor_did, memberDirectory).primary;
      const target = formatAuditTargetLabel(
        row.entity_id,
        snapshot,
        memberDirectory,
      );
      const reason = sanitizeAuditReason(row.reason, memberDirectory);
      const actionLabel = AUDIT_ACTION_LABELS[row.action] ?? row.action;
      return (
        actor.toLowerCase().includes(needle) ||
        target.toLowerCase().includes(needle) ||
        reason.toLowerCase().includes(needle) ||
        actionLabel.toLowerCase().includes(needle) ||
        ch.includes(needle)
      );
    });
    const paged = paginateItems(filteredRows, page, 50);

    return (
      <>
        <HarbourPageHeader
          title="Activity"
          count={filteredRows.length}
          description={description}
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search activity..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "audit",
            status: activeChannel !== "all" ? activeChannel : undefined,
          }}
          pills={CHANNEL_TABS.map(([ch, label]) => ({
            label,
            href: buildHref({
              tab: "audit",
              status: ch === "all" ? undefined : ch,
              q: searchQuery,
            }),
            active: activeChannel === ch,
            count: countsByChannel.get(ch) ?? 0,
          }))}
        />
        <div mix={listCardStyles}>
          {filteredRows.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No matching activity entries.</Text>
            </div>
          ) : (
            paged.items.map((row) => {
              const channel = detectAuditChannel(row);
              const chMeta = formatAuditChannelMeta(channel);
              const actor = formatAccountLabel(row.actor_did, memberDirectory);
              const targetLabel = formatAuditTargetLabel(
                row.entity_id,
                snapshot,
                memberDirectory,
              );
              const links = resolveAuditTargetLinks(row, snapshot, buildHref);
              const reasonText = sanitizeAuditReason(
                row.reason,
                memberDirectory,
              );
              const changes = extractAuditChanges(
                row.before_json,
                row.after_json,
              );

              return (
                <div key={row.audit_id} mix={auditRowStyles}>
                  <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.65rem">
                    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem;min-width:0">
                      <HarbourBadge tone={auditActionBadgeTone(row.action)}>
                        {AUDIT_ACTION_LABELS[row.action] ?? row.action}
                      </HarbourBadge>
                      <HarbourBadge tone={chMeta.tone}>
                        {chMeta.label}
                      </HarbourBadge>
                      <span
                        style="font-size:0.86rem;font-weight:600;color:var(--hui-ink)"
                        title={
                          actor.secondary
                            ? `${actor.primary} (${actor.secondary})`
                            : actor.primary
                        }
                      >
                        {actor.primary}
                      </span>
                      <span style="font-size:0.84rem;color:var(--hui-muted)">
                        on
                      </span>
                      {links.editHref ? (
                        <a
                          href={links.editHref}
                          style="font-size:0.86rem;font-weight:600;color:var(--sh-heading);text-decoration:none"
                        >
                          {targetLabel}
                        </a>
                      ) : (
                        <span style="font-size:0.86rem;font-weight:500;color:var(--hui-ink)">
                          {targetLabel}
                        </span>
                      )}
                      {links.publicHref ? (
                        <a
                          href={links.publicHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          style="font-size:0.75rem;color:var(--hui-muted);text-decoration:none"
                          title="Open live page"
                        >
                          View ↗
                        </a>
                      ) : null}
                    </div>
                    <span
                      style="font-size:0.78rem;color:var(--hui-muted);white-space:nowrap;font-variant-numeric:tabular-nums"
                      title={new Date(row.created_at).toISOString()}
                    >
                      {formatDateTime(row.created_at)}
                    </span>
                  </div>

                  {reasonText ? (
                    <div style="font-size:0.81rem;color:var(--hui-muted)">
                      {reasonText}
                    </div>
                  ) : null}

                  <details>
                    <summary mix={auditDetailsToggleStyles}>
                      Inspect details
                      {changes.length > 0
                        ? ` (${changes.length} field${changes.length === 1 ? "" : "s"} changed)`
                        : ""}
                    </summary>
                    <div mix={auditDiffBoxStyles}>
                      {changes.length > 0 ? (
                        <div style="display:flex;flex-direction:column;gap:0.25rem">
                          {changes.map((c) => (
                            <div
                              key={c.field}
                              style="font-family:var(--hui-font-mono);font-size:0.74rem;line-height:1.45"
                            >
                              <span style="font-weight:600;color:var(--hui-ink)">
                                {c.field}
                              </span>
                              :{" "}
                              {c.before !== undefined ? (
                                <>
                                  <span style="color:var(--hui-muted);text-decoration:line-through">
                                    {c.before}
                                  </span>{" "}
                                  →{" "}
                                </>
                              ) : null}
                              <span style="color:var(--sh-heading)">
                                {c.after ?? "(cleared)"}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div style="color:var(--hui-muted)">
                          No field diff recorded.
                        </div>
                      )}
                      <div style="display:flex;flex-wrap:wrap;gap:0.85rem;padding-top:0.35rem;border-top:1px solid var(--hui-border);font-family:var(--hui-font-mono);font-size:0.71rem;color:var(--hui-muted)">
                        <span>Actor ID: {row.actor_did}</span>
                        <span>Target ID: {row.entity_id}</span>
                        <span>Channel: {chMeta.label}</span>
                      </div>
                    </div>
                  </details>
                </div>
              );
            })
          )}
        </div>
        <HarbourPagination
          page={paged.page}
          totalPages={paged.totalPages}
          totalItems={paged.totalItems}
          startIndex={paged.startIndex}
          endIndex={paged.endIndex}
          hrefForPage={(p) =>
            buildHref({
              tab: "audit",
              status: activeChannel === "all" ? undefined : activeChannel,
              q: searchQuery,
              page: String(p),
            })
          }
        />
      </>
    );
  };
}

export function AuditTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    memberDirectory?: Record<string, { name: string; contact: string }>;
    searchQuery?: string;
    page?: number;
    channelFilter?: string;
    basePath: string;
    extraQueryParams?: Record<string, string | undefined>;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => (
    <AuditActivitySection
      {...handle.props}
      description="Recent changes, MCP actions, and review decisions in your workspace."
    />
  );
}
