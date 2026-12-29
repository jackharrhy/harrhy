import { Button, ButtonLink, Field, Input, Text } from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import type { HarbourManageSnapshot } from "../../orbs/harbour/store/index.ts";
import { HarbourEntityPicker } from "../harbour/entity-picker.tsx";
import { HarbourImageField } from "../../client/harbour-manage/media-cropper-field.tsx";
import {
  formatShortDate,
  paginateItems,
  resolveImageSrc,
  type HarbourHrefBuilder,
} from "./helpers.ts";
import { HarbourPageHeader, HarbourPagination, RecordThumb } from "./shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  formGridStyles,
  formStackStyles,
  harbourTableStyles,
  listCardStyles,
  rowActionsStyles,
  tableCardStyles,
} from "./styles.ts";

export function NewsEditorDialog(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    searchQuery?: string;
    editId?: string;
    isNew?: boolean;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const { snapshot, searchQuery, editId, isNew, actionPath, buildHref } =
      handle.props;
    const { capabilities } = snapshot;

    const editingNews = editId
      ? snapshot.news.find((n) => n.news_id === editId)
      : undefined;
    if (!editingNews && !isNew) return null;

    const closeNewsHref = buildHref({ tab: "news", q: searchQuery });

    return (
      <StudioEditorDialog
        title={editingNews ? `Edit ${editingNews.news_title}` : "New Story"}
        closeHref={closeNewsHref}
      >
        <form method="post" action={actionPath} mix={formStackStyles}>
          <input type="hidden" name="op" value="upsertNewsItem" />
          <input type="hidden" name="tab" value="news" />
          {editingNews && (
            <input type="hidden" name="news_id" value={editingNews.news_id} />
          )}
          <HarbourImageField
            inputName="cover_r2_key"
            currentUrl={editingNews?.cover_r2_key ?? null}
            folder="news"
            slug={editingNews?.news_slug ?? "story"}
            aspect="wide"
            previewMode="news"
            previewTitle={editingNews?.news_title ?? "Community Story"}
          />
          <div mix={formGridStyles}>
            <Field id="n-title" label="Headline">
              <Input
                id="n-title"
                name="news_title"
                required
                value={editingNews?.news_title ?? ""}
                placeholder="CoLab Announces Milestone"
              />
            </Field>
            <Field id="n-slug" label="URL Path">
              <Input
                id="n-slug"
                name="news_slug"
                required
                value={editingNews?.news_slug ?? ""}
                placeholder="colab-milestone"
              />
            </Field>
            <Field id="n-entity" label="Related Listing">
              <HarbourEntityPicker
                id="n-entity"
                name="entity_id"
                entities={snapshot.entities}
                selectedId={editingNews?.entity_id}
                emptyLabel="Community-wide"
                placeholder="Community-wide"
                showKind
                searchPlaceholder="Search directory..."
                ariaLabel="Related Listing"
                resolveLogoSrc={resolveImageSrc}
              />
            </Field>
            <Field id="n-url" label="Article Link">
              <Input
                id="n-url"
                name="news_url"
                type="url"
                value={editingNews?.news_url ?? ""}
                placeholder="https://..."
              />
            </Field>
          </div>
          <div mix={dialogFooterStyles}>
            <div style="display:flex;align-items:center;gap:0.5rem">
              <Button type="submit" variant="primary">
                Save Story
              </Button>
              <ButtonLink href={closeNewsHref} variant="quiet">
                Cancel
              </ButtonLink>
            </div>
            {editingNews && capabilities.canManageNews && (
              <Button type="submit" form="delete-news-form" variant="danger">
                Delete Story
              </Button>
            )}
          </div>
        </form>
        {editingNews && capabilities.canManageNews && (
          <form
            id="delete-news-form"
            method="post"
            action={actionPath}
            style="display:none"
          >
            <input type="hidden" name="op" value="deleteNewsItem" />
            <input type="hidden" name="tab" value="news" />
            <input type="hidden" name="news_id" value={editingNews.news_id} />
          </form>
        )}
      </StudioEditorDialog>
    );
  };
}

export function NewsTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    searchQuery?: string;
    page?: number;
    basePath: string;
    extraQueryParams?: Record<string, string>;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      searchQuery,
      page = 1,
      basePath,
      extraQueryParams,
      buildHref,
    } = handle.props;

    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredNews = snapshot.news.filter(
      (n) =>
        !needle ||
        n.news_title.toLowerCase().includes(needle) ||
        (n.entity_name ?? "").toLowerCase().includes(needle),
    );
    const paged = paginateItems(filteredNews, page, 50);

    return (
      <>
        <HarbourPageHeader
          title="News"
          count={filteredNews.length}
          description="Announcements and local tech stories."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search news..."
          hiddenFields={{ ...extraQueryParams, tab: "news" }}
          createHref={buildHref({ tab: "news", new: "1" })}
          createLabel="+ New Story"
        />

        {filteredNews.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">No stories found.</Text>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Headline</th>
                  <th scope="col">Organization</th>
                  <th scope="col">Published</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map((n) => (
                  <tr key={n.news_id} data-vt-row="1">
                    <td>
                      <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                        <RecordThumb
                          cover
                          src={n.cover_r2_key}
                          name={n.news_title}
                        />
                        <strong style="font-size:0.88rem;font-weight:600">
                          {n.news_title}
                        </strong>
                      </div>
                    </td>
                    <td>{n.entity_name ?? "Community"}</td>
                    <td style="white-space:nowrap">
                      {formatShortDate(n.published_at)}
                    </td>
                    <td data-align="right">
                      <div data-sh-actions="1" mix={rowActionsStyles}>
                        <ButtonLink
                          href={buildHref({
                            tab: "news",
                            q: searchQuery,
                            edit: n.news_id,
                          })}
                          data-vt-hero="1"
                          variant="secondary"
                        >
                          Edit
                        </ButtonLink>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
              tab: "news",
              q: searchQuery,
              page: String(p),
            })
          }
        />
      </>
    );
  };
}
