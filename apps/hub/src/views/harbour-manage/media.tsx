import { Button, ButtonLink, Heading, Text } from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import type {
  HarbourManageSnapshot,
  HarbourMediaAsset,
} from "../../orbs/harbour/store/index.ts";
import { HarbourImageField } from "../../client/harbour-manage/media-cropper-field.tsx";
import {
  formatEntityKind,
  formatShortDate,
  paginateItems,
  type HarbourHrefBuilder,
} from "./helpers.ts";
import {
  HarbourBadge,
  HarbourPageHeader,
  HarbourPagination,
} from "./shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  flatRowStyles,
  inlineFormStyles,
  listCardHeaderStyles,
  listCardStyles,
  mediaCardLinkStyles,
  mediaGridStyles,
  rowActionsStyles,
  sectionHeadingStyles,
} from "./styles.ts";

function buildMediaUsageMap(
  snapshot: HarbourManageSnapshot,
  buildHref: HarbourHrefBuilder,
) {
  const usageByUrl = new Map<
    string,
    Array<{ kind: string; label: string; href: string }>
  >();
  const recordUsage = (
    url: string | null | undefined,
    entry: { kind: string; label: string; href: string },
  ) => {
    if (!url) return;
    const list = usageByUrl.get(url) ?? [];
    list.push(entry);
    usageByUrl.set(url, list);
  };

  for (const e of snapshot.entities) {
    recordUsage(e.entity_logo_r2_key, {
      kind: formatEntityKind(e.entity_kind),
      label: e.entity_name,
      href: buildHref({
        tab: "entities",
        kind: e.entity_kind,
        edit: e.entity_id,
      }),
    });
  }
  for (const ev of snapshot.events) {
    recordUsage(ev.cover_r2_key, {
      kind: "Event Cover",
      label: ev.event_title,
      href: buildHref({ tab: "events", edit: ev.event_id }),
    });
    recordUsage(ev.icon_r2_key, {
      kind: "Event Icon",
      label: ev.event_title,
      href: buildHref({ tab: "events", edit: ev.event_id }),
    });
  }
  for (const n of snapshot.news) {
    recordUsage(n.cover_r2_key, {
      kind: "News Cover",
      label: n.news_title,
      href: buildHref({ tab: "news", edit: n.news_id }),
    });
  }
  return usageByUrl;
}

export function MediaEditorDialog(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    mediaAssets: readonly HarbourMediaAsset[];
    mediaFilter: string;
    searchQuery?: string;
    editId?: string;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      mediaAssets,
      mediaFilter,
      searchQuery,
      editId,
      actionPath,
      buildHref,
    } = handle.props;

    const editingAsset = editId
      ? mediaAssets.find((a) => a.key === editId || a.url === editId)
      : undefined;
    if (!editingAsset) return null;

    const usageByUrl = buildMediaUsageMap(snapshot, buildHref);
    const activeMediaFilter =
      mediaFilter === "used" || mediaFilter === "unused" ? mediaFilter : "all";
    const usedBy = usageByUrl.get(editingAsset.url) ?? [];
    const isWideAsset =
      editingAsset.key.includes("/events/") ||
      editingAsset.key.includes("/news/");
    const fileName = editingAsset.key.split("/").pop() ?? editingAsset.key;
    const sizeKb = Math.max(1, Math.round(editingAsset.size / 1024));

    return (
      <StudioEditorDialog
        title={fileName}
        subtitle={`${sizeKb} KB - ${formatShortDate(editingAsset.uploadedAt)}`}
        closeHref={buildHref({
          tab: "media",
          filter: activeMediaFilter,
          q: searchQuery,
        })}
      >
        <HarbourImageField
          currentUrl={editingAsset.url}
          folder={
            editingAsset.key.includes("/events/")
              ? "events"
              : editingAsset.key.includes("/news/")
                ? "news"
                : "entities"
          }
          slug={fileName.replace(/\.[^.]+$/, "")}
          aspect={isWideAsset ? "wide" : "square"}
          previewMode={isWideAsset ? "event" : "company"}
          previewTitle={usedBy[0]?.label ?? fileName}
          previewMeta={usedBy[0]?.kind ?? editingAsset.url}
          replaceKey={editingAsset.key}
          defaultOpen
          label="Replace or Re-Crop In Place"
        />

        <div mix={listCardStyles}>
          <div mix={listCardHeaderStyles}>
            <Heading level={3} mix={sectionHeadingStyles}>
              Where It&apos;s Used
            </Heading>
            <HarbourBadge tone={usedBy.length > 0 ? "success" : "muted"}>
              {usedBy.length === 0
                ? "Unused"
                : `${usedBy.length} ${usedBy.length === 1 ? "place" : "places"}`}
            </HarbourBadge>
          </div>
          {usedBy.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                This image is not referenced by any listing, event, or story.
              </Text>
            </div>
          ) : (
            usedBy.map((u) => (
              <div key={`${u.kind}:${u.href}`} mix={flatRowStyles}>
                <div>
                  <strong style="font-size:0.86rem;font-weight:600">
                    {u.label}
                  </strong>
                  <div style="font-size:0.76rem;color:var(--hui-muted)">
                    {u.kind}
                  </div>
                </div>
                <div data-sh-actions="1" mix={rowActionsStyles}>
                  <ButtonLink href={u.href} variant="secondary">
                    Open
                  </ButtonLink>
                </div>
              </div>
            ))
          )}
        </div>

        <div mix={dialogFooterStyles}>
          <a
            href={editingAsset.url}
            target="_blank"
            rel="noreferrer"
            style="font-size:0.8rem;font-weight:500;color:var(--sh-heading);text-decoration:none"
          >
            Open raw file ↗
          </a>
          {usedBy.length === 0 ? (
            <form method="post" action={actionPath} mix={inlineFormStyles}>
              <input type="hidden" name="op" value="deleteMediaAsset" />
              <input type="hidden" name="tab" value="media" />
              <input type="hidden" name="filter" value={activeMediaFilter} />
              <input type="hidden" name="key" value={editingAsset.key} />
              <Button type="submit" variant="danger">
                Delete Unused Image
              </Button>
            </form>
          ) : (
            <Text tone="muted">
              Clear this image from the items above before deleting it.
            </Text>
          )}
        </div>
      </StudioEditorDialog>
    );
  };
}

export function MediaTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    mediaAssets: readonly HarbourMediaAsset[];
    mediaFilter: string;
    searchQuery?: string;
    page?: number;
    basePath: string;
    actionPath: string;
    extraQueryParams?: Record<string, string>;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      mediaAssets,
      mediaFilter,
      searchQuery,
      page = 1,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
    } = handle.props;

    const usageByUrl = buildMediaUsageMap(snapshot, buildHref);
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const searchMatched = mediaAssets.filter((a) => {
      if (!needle) return true;
      const used = usageByUrl.get(a.url) ?? [];
      return (
        a.key.toLowerCase().includes(needle) ||
        used.some((u) => u.label.toLowerCase().includes(needle))
      );
    });

    const inUseCount = searchMatched.filter(
      (a) => (usageByUrl.get(a.url)?.length ?? 0) > 0,
    ).length;
    const unusedCount = searchMatched.length - inUseCount;
    const activeMediaFilter =
      mediaFilter === "used" || mediaFilter === "unused" ? mediaFilter : "all";

    const filteredAssets = searchMatched.filter((a) => {
      const used = (usageByUrl.get(a.url)?.length ?? 0) > 0;
      if (activeMediaFilter === "used") return used;
      if (activeMediaFilter === "unused") return !used;
      return true;
    });
    const paged = paginateItems(filteredAssets, page, 48);

    return (
      <>
        <HarbourPageHeader
          title="Media Library"
          count={filteredAssets.length}
          description="Uploaded logos and cover images. Click an image to see where it's used, re-crop it, or remove unused files."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search filenames or listings..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "media",
            filter: activeMediaFilter,
          }}
          pills={[
            {
              label: "All",
              href: buildHref({ tab: "media", filter: "all", q: searchQuery }),
              active: activeMediaFilter === "all",
              count: searchMatched.length,
            },
            {
              label: "In Use",
              href: buildHref({ tab: "media", filter: "used", q: searchQuery }),
              active: activeMediaFilter === "used",
              count: inUseCount,
            },
            {
              label: "Unused",
              href: buildHref({
                tab: "media",
                filter: "unused",
                q: searchQuery,
              }),
              active: activeMediaFilter === "unused",
              count: unusedCount,
            },
          ]}
          rightSlot={
            unusedCount > 0 ? (
              <form method="post" action={actionPath} mix={inlineFormStyles}>
                <input type="hidden" name="op" value="pruneUnusedMedia" />
                <input type="hidden" name="tab" value="media" />
                <input type="hidden" name="filter" value={activeMediaFilter} />
                <Button type="submit" variant="danger">
                  Prune {unusedCount} Unused
                </Button>
              </form>
            ) : undefined
          }
        />

        {filteredAssets.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                {mediaAssets.length === 0
                  ? "No uploaded images yet. Upload a logo or cover from any listing, event, or story edit dialog."
                  : "No images match this filter."}
              </Text>
            </div>
          </div>
        ) : (
          <div mix={mediaGridStyles}>
            {paged.items.map((asset) => {
              const usedBy = usageByUrl.get(asset.url) ?? [];
              const fileName = asset.key.split("/").pop() ?? asset.key;
              const sizeKb = Math.max(1, Math.round(asset.size / 1024));
              return (
                <a
                  key={asset.key}
                  href={buildHref({
                    tab: "media",
                    filter: activeMediaFilter,
                    q: searchQuery,
                    edit: asset.key,
                  })}
                  data-vt-row="1"
                  data-vt-hero="1"
                  mix={mediaCardLinkStyles}
                >
                  <div
                    data-vt-thumb="1"
                    style="aspect-ratio:4/3;background:var(--sh-soft);display:flex;align-items:center;justify-content:center;overflow:hidden;border-bottom:1px solid var(--hui-border)"
                  >
                    <img
                      src={asset.url}
                      alt={fileName}
                      loading="lazy"
                      style="width:100%;height:100%;object-fit:contain;padding:0.5rem;display:block"
                    />
                  </div>
                  <div style="padding:0.65rem 0.75rem;display:flex;flex-direction:column;gap:0.35rem">
                    <strong style="font-size:0.82rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                      {usedBy[0]?.label ?? fileName}
                    </strong>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;font-size:0.74rem;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                      <span>{sizeKb} KB</span>
                      <HarbourBadge
                        tone={usedBy.length > 0 ? "success" : "muted"}
                      >
                        {usedBy.length === 0
                          ? "Unused"
                          : `Used (${usedBy.length})`}
                      </HarbourBadge>
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        )}
        <HarbourPagination
          page={paged.page}
          totalPages={paged.totalPages}
          totalItems={paged.totalItems}
          startIndex={paged.startIndex}
          endIndex={paged.endIndex}
          hrefForPage={(p) =>
            buildHref({
              tab: "media",
              filter: activeMediaFilter,
              q: searchQuery,
              page: String(p),
            })
          }
        />
      </>
    );
  };
}
