import {
  Button,
  ButtonLink,
  Field,
  Text,
  type TagComboboxSuggestion,
} from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import { HarbourTagCombobox } from "../../client/harbour-islands.tsx";
import {
  formatTechCategory,
  getBundledTechIconSrc,
  TECH_CATEGORY_META,
} from "../../shared/harbour-tech-icons.ts";
import type {
  EnrichedHarbourEntity,
  HarbourManageSnapshot,
} from "../../orbs/harbour/store/index.ts";
import {
  HarbourEntityDescriptionField,
  HarbourEntityKindFields,
  type BuilderEntityOption,
} from "../../client/harbour-manage/entity-form-fields.tsx";
import { HarbourImageField } from "../../client/harbour-manage/media-cropper-field.tsx";
import {
  ENTITY_KIND_TABS,
  formatEntityKind,
  normalizeTabKind,
  paginateItems,
  resolveImageSrc,
  TECH_CATEGORY_SLUGS,
  type HarbourHrefBuilder,
} from "./helpers.ts";
import {
  HarbourBadge,
  HarbourPageHeader,
  HarbourPagination,
  RecordThumb,
} from "./shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  entityRowChevronStyles,
  entityRowLinkStyles,
  entityRowStaticStyles,
  formStackStyles,
  listCardStyles,
  manageTechCardStyles,
  manageTechCategoryHeaderStyles,
  manageTechGridStyles,
} from "./styles.ts";

export function EntityEditorDialog(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    isAnyAdmin: boolean;
    entityKindFilter?: string;
    searchQuery?: string;
    editId?: string;
    isNew?: boolean;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      isAnyAdmin,
      entityKindFilter,
      searchQuery,
      editId,
      isNew,
      actionPath,
      buildHref,
    } = handle.props;
    const { capabilities } = snapshot;

    const canEditAny = capabilities.canManageEntities || isAnyAdmin;
    const activeKind = normalizeTabKind(entityKindFilter || "company");
    const editingEntity =
      canEditAny && editId
        ? snapshot.entities.find((e) => e.entity_id === editId)
        : undefined;
    const showNew = capabilities.canManageEntities && Boolean(isNew);
    if (!editingEntity && !showNew) return null;

    const closeEntitiesHref = buildHref({
      tab: "entities",
      kind: activeKind,
      q: searchQuery,
    });
    const initialKind = editingEntity?.entity_kind ?? activeKind;
    const existingTags = editingEntity?.tags ?? [];
    const isTechCompany = existingTags.includes("tech-company");
    const existingTechCategory =
      existingTags.find((t) => TECH_CATEGORY_SLUGS.has(t)) ?? "";
    const extraTags = existingTags.filter(
      (t) => t !== "tech-company" && !TECH_CATEGORY_SLUGS.has(t),
    );
    const tagCountsByKind = new Map<string, Map<string, number>>();
    for (const ent of snapshot.entities) {
      const k = ent.entity_kind;
      let kindMap = tagCountsByKind.get(k);
      if (!kindMap) {
        kindMap = new Map();
        tagCountsByKind.set(k, kindMap);
      }
      for (const t of ent.tags) {
        if (t === "tech-company" || TECH_CATEGORY_SLUGS.has(t)) continue;
        kindMap.set(t, (kindMap.get(t) ?? 0) + 1);
      }
    }
    const suggestionsByKind: Record<string, TagComboboxSuggestion[]> =
      Object.fromEntries(
        Array.from(tagCountsByKind.entries()).map(([k, map]) => [
          k,
          Array.from(map.entries())
            .map(([slug, count]) => ({ slug, count }))
            .toSorted(
              (a, b) => b.count - a.count || a.slug.localeCompare(b.slug),
            ),
        ]),
      );
    const existingBuiltBy = editingEntity
      ? (snapshot.relations.find(
          (r) =>
            r.entity_id === editingEntity.entity_id &&
            r.relation_kind === "built_by",
        )?.related_entity_id ?? "")
      : "";
    const builderEntities: BuilderEntityOption[] = snapshot.entities
      .filter(
        (e) =>
          e.entity_kind === "company" ||
          e.entity_kind === "group" ||
          e.entity_kind === "education",
      )
      .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name))
      .map((e) => ({
        entity_id: e.entity_id,
        entity_name: e.entity_name,
        entity_kind: e.entity_kind,
        entity_logo_r2_key: e.entity_logo_r2_key ?? null,
      }));
    const recordKey = editingEntity?.entity_id ?? `new-${activeKind}`;

    return (
      <StudioEditorDialog
        title={
          editingEntity
            ? `Edit ${editingEntity.entity_name}`
            : `New ${formatEntityKind(initialKind)}`
        }
        subtitle={
          editingEntity
            ? `siliconharbour.dev/directory/${editingEntity.entity_slug}`
            : `Add a ${formatEntityKind(initialKind).toLowerCase()} to the Silicon Harbour directory`
        }
        closeHref={closeEntitiesHref}
      >
        <form
          key={recordKey}
          method="post"
          action={actionPath}
          mix={formStackStyles}
        >
          <input type="hidden" name="op" value="upsertEntity" />
          <input type="hidden" name="tab" value="entities" />
          <input type="hidden" name="kind" value={activeKind} />
          <input type="hidden" name="entity_tags_submitted" value="1" />
          {searchQuery && <input type="hidden" name="q" value={searchQuery} />}
          {editingEntity && (
            <input
              type="hidden"
              name="entity_id"
              value={editingEntity.entity_id}
            />
          )}
          <HarbourImageField
            inputName="entity_logo_r2_key"
            currentUrl={
              editingEntity?.entity_logo_r2_key ??
              (editingEntity?.entity_kind === "technology"
                ? getBundledTechIconSrc(editingEntity.entity_slug)
                : null)
            }
            folder="entities"
            slug={editingEntity?.entity_slug ?? "listing"}
            aspect="square"
            previewMode={initialKind === "person" ? "person" : "company"}
            previewTitle={
              editingEntity?.entity_name ?? formatEntityKind(initialKind)
            }
          />
          <HarbourEntityKindFields
            recordKey={recordKey}
            initialKind={initialKind}
            entityName={editingEntity?.entity_name ?? ""}
            entitySlug={editingEntity?.entity_slug ?? ""}
            entityWebsite={editingEntity?.entity_website ?? ""}
            isTechCompany={isTechCompany}
            existingTechCategory={existingTechCategory}
            existingBuiltBy={existingBuiltBy}
            builderEntities={builderEntities}
          />

          <Field id="e-tags-entry" label="Tags">
            <HarbourTagCombobox
              id="e-tags-entry"
              name="entity_tags_csv"
              defaultTags={extraTags}
              suggestionsByKind={suggestionsByKind}
              initialKind={initialKind}
              kindSelectSelector="[data-entity-kind-select]"
              placeholder="Select or type a tag..."
            />
          </Field>

          <HarbourEntityDescriptionField
            recordKey={recordKey}
            initialKind={initialKind}
            value={editingEntity?.entity_description ?? ""}
          />
          <div mix={dialogFooterStyles}>
            <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
              <Button type="submit" variant="primary">
                Save Changes
              </Button>
              {editingEntity && capabilities.isSuperadmin && (
                <ButtonLink
                  href={buildHref({
                    tab: "access",
                    entity: editingEntity.entity_id,
                  })}
                  variant="secondary"
                >
                  Manage Access
                </ButtonLink>
              )}
            </div>
            {editingEntity && capabilities.canManageEntities && (
              <Button type="submit" form="delete-entity-form" variant="danger">
                Delete Listing
              </Button>
            )}
          </div>
        </form>
        {editingEntity && capabilities.canManageEntities && (
          <form
            id="delete-entity-form"
            method="post"
            action={actionPath}
            style="display:none"
          >
            <input type="hidden" name="op" value="deleteEntity" />
            <input type="hidden" name="tab" value="entities" />
            <input type="hidden" name="kind" value={activeKind} />
            <input
              type="hidden"
              name="entity_id"
              value={editingEntity.entity_id}
            />
          </form>
        )}
      </StudioEditorDialog>
    );
  };
}

export function EntitiesTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    isAnyAdmin: boolean;
    entityKindFilter?: string;
    searchQuery?: string;
    page?: number;
    basePath: string;
    extraQueryParams?: Record<string, string>;
    buildHref: HarbourHrefBuilder;
    formatAffLabel: (slug: string) => string;
  }>,
) {
  return () => {
    const {
      snapshot,
      isAnyAdmin,
      entityKindFilter,
      searchQuery,
      page = 1,
      basePath,
      extraQueryParams,
      buildHref,
      formatAffLabel,
    } = handle.props;
    const { capabilities } = snapshot;

    const canEditAny = capabilities.canManageEntities || isAnyAdmin;
    const activeKind = normalizeTabKind(entityKindFilter || "company");
    const countsByKind = new Map<string, number>();
    for (const e of snapshot.entities) {
      const k = normalizeTabKind(e.entity_kind);
      countsByKind.set(k, (countsByKind.get(k) ?? 0) + 1);
    }
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredEntities = snapshot.entities.filter((e) => {
      if (normalizeTabKind(e.entity_kind) !== activeKind) return false;
      if (!needle) return true;
      return (
        e.entity_name.toLowerCase().includes(needle) ||
        e.entity_slug.toLowerCase().includes(needle) ||
        (e.entity_description ?? "").toLowerCase().includes(needle)
      );
    });

    return (
      <>
        <HarbourPageHeader
          title="Directory Listings"
          count={filteredEntities.length}
          description={
            capabilities.canManageEntities
              ? "Companies, groups, schools, people, and projects."
              : "Listings in your organization."
          }
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search listings..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "entities",
            kind: activeKind,
          }}
          pills={ENTITY_KIND_TABS.map(([k, label]) => ({
            label,
            href: buildHref({
              tab: "entities",
              kind: k,
              q: searchQuery,
            }),
            active: activeKind === k,
            count: countsByKind.get(k) ?? 0,
          }))}
          createHref={
            capabilities.canManageEntities
              ? buildHref({
                  tab: "entities",
                  kind: activeKind,
                  q: searchQuery,
                  new: "1",
                })
              : undefined
          }
          createLabel={`+ New ${formatEntityKind(activeKind)}`}
        />

        {activeKind === "technology" ? (
          <TechnologyGrid
            snapshot={snapshot}
            filteredEntities={filteredEntities}
            activeKind={activeKind}
            searchQuery={searchQuery}
            canEditAny={canEditAny}
            buildHref={buildHref}
          />
        ) : (
          <EntityList
            filteredEntities={filteredEntities}
            activeKind={activeKind}
            searchQuery={searchQuery}
            page={page}
            canEditAny={canEditAny}
            buildHref={buildHref}
            formatAffLabel={formatAffLabel}
          />
        )}
      </>
    );
  };
}

function TechnologyGrid(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    filteredEntities: readonly EnrichedHarbourEntity[];
    activeKind: string;
    searchQuery?: string;
    canEditAny: boolean;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      filteredEntities,
      activeKind,
      searchQuery,
      canEditAny,
      buildHref,
    } = handle.props;

    const techUsageCount = new Map<string, number>();
    for (const rel of snapshot.relations) {
      if (rel.relation_kind !== "uses_technology") continue;
      techUsageCount.set(
        rel.related_entity_id,
        (techUsageCount.get(rel.related_entity_id) ?? 0) + 1,
      );
    }
    const byCategory = new Map<string, EnrichedHarbourEntity[]>();
    for (const tech of filteredEntities) {
      const cat = tech.tags[0] || "specialized";
      const list = byCategory.get(cat) ?? [];
      list.push(tech);
      byCategory.set(cat, list);
    }
    const categories = Array.from(byCategory.entries()).toSorted(([a], [b]) => {
      const oa = TECH_CATEGORY_META[a]?.order ?? 50;
      const ob = TECH_CATEGORY_META[b]?.order ?? 50;
      return oa !== ob ? oa - ob : a.localeCompare(b);
    });
    if (categories.length === 0) {
      return (
        <div mix={listCardStyles}>
          <div mix={emptyStateStyles}>
            <Text tone="muted">No technologies matched your search.</Text>
          </div>
        </div>
      );
    }
    return (
      <div style="display:flex;flex-direction:column;gap:1.65rem">
        {categories.map(([cat, list]) => {
          const sorted = list.toSorted((a, b) => {
            const ca = techUsageCount.get(a.entity_id) ?? 0;
            const cb = techUsageCount.get(b.entity_id) ?? 0;
            return cb !== ca
              ? cb - ca
              : a.entity_name.localeCompare(b.entity_name);
          });
          return (
            <section
              key={cat}
              style="display:flex;flex-direction:column;gap:0.75rem"
            >
              <h2 mix={manageTechCategoryHeaderStyles} style="margin:0">
                <span>{formatTechCategory(cat)}</span>
                <span style="font-size:0.8rem;font-weight:400;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                  ({sorted.length})
                </span>
              </h2>
              <div mix={manageTechGridStyles}>
                {sorted.map((tech) => {
                  const editHref = buildHref({
                    tab: "entities",
                    kind: activeKind,
                    q: searchQuery,
                    edit: tech.entity_id,
                  });
                  const count = techUsageCount.get(tech.entity_id) ?? 0;
                  const iconSrc =
                    resolveImageSrc(tech.entity_logo_r2_key) ??
                    getBundledTechIconSrc(tech.entity_slug);
                  const cardInner = (
                    <>
                      {iconSrc ? (
                        <img
                          src={iconSrc}
                          alt=""
                          loading="lazy"
                          style="width:1.4rem;height:1.4rem;object-fit:contain;flex-shrink:0"
                        />
                      ) : (
                        <span style="width:1.4rem;height:1.4rem;display:inline-flex;align-items:center;justify-content:center;background:var(--sh-tint);color:var(--hui-muted);font-size:0.7rem;font-weight:600;flex-shrink:0">
                          {tech.entity_name.charAt(0).toUpperCase()}
                        </span>
                      )}
                      <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.08rem">
                        <span style="font-size:0.86rem;font-weight:600;color:var(--hui-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                          {tech.entity_name}
                        </span>
                        <span style="font-size:0.72rem;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                          {count === 1 ? "1 company" : `${count} companies`}
                        </span>
                      </div>
                    </>
                  );
                  return canEditAny ? (
                    <a
                      key={tech.entity_id}
                      href={editHref}
                      data-rmx-prefetch="intent"
                      aria-label={`Edit ${tech.entity_name}`}
                      mix={manageTechCardStyles}
                      style={count === 0 ? "opacity:0.65" : undefined}
                    >
                      {cardInner}
                    </a>
                  ) : (
                    <div
                      key={tech.entity_id}
                      mix={manageTechCardStyles}
                      style={count === 0 ? "opacity:0.65" : undefined}
                    >
                      {cardInner}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    );
  };
}

function EntityList(
  handle: Handle<{
    filteredEntities: readonly EnrichedHarbourEntity[];
    activeKind: string;
    searchQuery?: string;
    page?: number;
    canEditAny: boolean;
    buildHref: HarbourHrefBuilder;
    formatAffLabel: (slug: string) => string;
  }>,
) {
  return () => {
    const {
      filteredEntities,
      activeKind,
      searchQuery,
      page = 1,
      canEditAny,
      buildHref,
      formatAffLabel,
    } = handle.props;
    const paged = paginateItems(filteredEntities, page, 50);

    return (
      <>
        <div mix={listCardStyles}>
          {filteredEntities.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No listings matched your search.</Text>
            </div>
          ) : (
            paged.items.map((entity) => {
              const editHref = buildHref({
                tab: "entities",
                kind: activeKind,
                q: searchQuery,
                page: paged.page > 1 ? String(paged.page) : undefined,
                edit: entity.entity_id,
              });
              const domain = entity.entity_website
                ? entity.entity_website
                    .replace(/^https?:\/\//, "")
                    .replace(/\/$/, "")
                : null;
              const rowContent = (
                <>
                  <div style="display:flex;align-items:center;gap:0.9rem;min-width:0;flex:1">
                    <RecordThumb
                      src={entity.entity_logo_r2_key}
                      name={entity.entity_name}
                      cover={entity.entity_kind === "person"}
                      size="lg"
                    />
                    <div style="display:flex;flex-direction:column;gap:0.14rem;min-width:0">
                      <div style="font-size:0.92rem;font-weight:600;color:var(--hui-ink);line-height:1.3">
                        {entity.entity_name}
                      </div>
                      {(domain || entity.entity_description) && (
                        <div style="font-size:0.79rem;color:var(--hui-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:44rem">
                          {domain}
                          {domain && entity.entity_description ? " - " : ""}
                          {entity.entity_description ?? ""}
                        </div>
                      )}
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:0.5rem;flex-shrink:0">
                    {entity.affiliations.map((aff) => (
                      <HarbourBadge key={aff} tone="default">
                        {formatAffLabel(aff)}
                      </HarbourBadge>
                    ))}
                    {canEditAny && (
                      <span aria-hidden="true" mix={entityRowChevronStyles}>
                        ›
                      </span>
                    )}
                  </div>
                </>
              );

              return canEditAny ? (
                <a
                  key={entity.entity_id}
                  href={editHref}
                  data-vt-row="1"
                  data-vt-hero="1"
                  data-rmx-prefetch="intent"
                  aria-label={`Edit ${entity.entity_name}`}
                  mix={entityRowLinkStyles}
                >
                  {rowContent}
                </a>
              ) : (
                <div key={entity.entity_id} mix={entityRowStaticStyles}>
                  {rowContent}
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
              tab: "entities",
              kind: activeKind,
              q: searchQuery,
              page: String(p),
            })
          }
        />
      </>
    );
  };
}
