import type { HarbourEntityAccessPolicy } from "@harrhy/spec/rebac";
import { Button, ButtonLink, Field, Input, Text } from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  HarbourEntityRelationRow,
  HarbourManageSnapshot,
} from "../../../orbs/harbour/store/index.ts";
import { HarbourEntityPicker } from "../../harbour/entity-picker.tsx";
import { HarbourImageField } from "../../../client/harbour-manage/media-cropper-field.tsx";
import { HarbourRichEditor } from "../../../client/harbour-manage/prose-editor.tsx";
import {
  formatEntityKind,
  paginateItems,
  resolveImageSrc,
  truncateText,
  type HarbourHrefBuilder,
} from "../helpers.ts";
import {
  HarbourBadge,
  HarbourPageHeader,
  HarbourPagination,
  RecordThumb,
} from "../shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  fadedFlatRowStyles,
  flatRowStyles,
  formCardStyles,
  formGridStyles,
  formStackStyles,
  inlineFormStyles,
  inlineOneFieldBarStyles,
  listCardStyles,
  rowActionsStyles,
  sectionHeadingStyles,
} from "../styles.ts";

export function PortalAffiliationsTab(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    policy: HarbourEntityAccessPolicy;
    snapshot: HarbourManageSnapshot;
    portalAffiliations: readonly HarbourEntityRelationRow[];
    basePath: string;
    actionPath: string;
  }>,
) {
  return () => {
    const {
      portalEntity,
      policy,
      snapshot,
      portalAffiliations,
      basePath,
      actionPath,
    } = handle.props;

    const entityById = new Map(snapshot.entities.map((e) => [e.entity_id, e]));
    const linkableTargets = snapshot.entities.filter(
      (e) =>
        e.entity_id !== portalEntity.entity_id &&
        (policy.kind === "person"
          ? e.entity_kind === "company" ||
            e.entity_kind === "group" ||
            e.entity_kind === "education"
          : e.entity_kind === "person"),
    );

    return (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Affiliations`}
          count={portalAffiliations.length}
          description="Link or unlink affiliations. Linking never grants edit access to the other listing."
        />

        {linkableTargets.length > 0 && (
          <div mix={formCardStyles}>
            <h2 mix={sectionHeadingStyles}>Add Affiliation</h2>
            <form method="post" action={actionPath}>
              <input type="hidden" name="op" value="setEntityRelation" />
              <input type="hidden" name="return_to" value={basePath} />
              <input type="hidden" name="tab" value="affiliations" />
              <input
                type="hidden"
                name="relation_kind"
                value={policy.kind === "person" ? "affiliated" : "member"}
              />
              <input
                type="hidden"
                name={
                  policy.kind === "person" ? "entity_id" : "related_entity_id"
                }
                value={portalEntity.entity_id}
              />
              <div mix={inlineOneFieldBarStyles}>
                <Field
                  id="paff-target"
                  label={
                    policy.kind === "person"
                      ? "Company, Group, or School"
                      : "Person"
                  }
                >
                  <HarbourEntityPicker
                    id="paff-target"
                    name={
                      policy.kind === "person"
                        ? "related_entity_id"
                        : "entity_id"
                    }
                    entities={linkableTargets}
                    required
                    showKind
                    searchPlaceholder={
                      policy.kind === "person"
                        ? "Search companies, groups, or schools..."
                        : "Search people..."
                    }
                    ariaLabel={
                      policy.kind === "person"
                        ? "Company, Group, or School"
                        : "Person"
                    }
                    resolveLogoSrc={resolveImageSrc}
                  />
                </Field>
                <div>
                  <Button type="submit" variant="primary">
                    Link Affiliation
                  </Button>
                </div>
              </div>
            </form>
          </div>
        )}

        <div mix={listCardStyles}>
          {portalAffiliations.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No affiliations linked yet.</Text>
            </div>
          ) : (
            portalAffiliations.map((rel) => {
              const otherId =
                rel.entity_id === portalEntity.entity_id
                  ? rel.related_entity_id
                  : rel.entity_id;
              const other = entityById.get(otherId);
              return (
                <div
                  key={`${rel.entity_id}:${rel.related_entity_id}:${rel.relation_kind}`}
                  mix={flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                    <RecordThumb
                      src={other?.entity_logo_r2_key}
                      name={other?.entity_name ?? otherId}
                      cover={other?.entity_kind === "person"}
                    />
                    <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                      <strong style="font-size:0.88rem;font-weight:600">
                        {other?.entity_name ?? otherId}
                      </strong>
                      {other && (
                        <HarbourBadge tone="soft">
                          {formatEntityKind(other.entity_kind)}
                        </HarbourBadge>
                      )}
                      <HarbourBadge tone="default">
                        {rel.relation_kind}
                      </HarbourBadge>
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    <form
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input
                        type="hidden"
                        name="op"
                        value="removeEntityRelation"
                      />
                      <input type="hidden" name="return_to" value={basePath} />
                      <input type="hidden" name="tab" value="affiliations" />
                      <input
                        type="hidden"
                        name="entity_id"
                        value={rel.entity_id}
                      />
                      <input
                        type="hidden"
                        name="related_entity_id"
                        value={rel.related_entity_id}
                      />
                      <input
                        type="hidden"
                        name="relation_kind"
                        value={rel.relation_kind}
                      />
                      <Button type="submit" variant="quiet">
                        Unlink
                      </Button>
                    </form>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </>
    );
  };
}

export function PortalMemberEditorDialog(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    memberIds: ReadonlySet<string>;
    memberFilter: "members" | "non-members" | "all";
    searchQuery?: string;
    editId?: string;
    basePath: string;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      memberIds,
      memberFilter,
      searchQuery,
      editId,
      basePath,
      actionPath,
      buildHref,
    } = handle.props;

    const allCompanies =
      snapshot.publicCompanies.length > 0
        ? snapshot.publicCompanies
        : snapshot.entities.filter((e) => e.entity_kind === "company");
    const editingMember =
      editId && memberIds.has(editId)
        ? allCompanies.find((c) => c.entity_id === editId)
        : undefined;
    if (!editingMember) return null;

    const closeMembersHref = buildHref({
      tab: "members",
      filter: memberFilter,
      q: searchQuery,
    });

    return (
      <StudioEditorDialog
        title={`Edit ${editingMember.entity_name}`}
        subtitle={`siliconharbour.dev/directory/${editingMember.entity_slug}`}
        closeHref={closeMembersHref}
      >
        <form method="post" action={actionPath} mix={formStackStyles}>
          <input type="hidden" name="op" value="upsertEntity" />
          <input type="hidden" name="return_to" value={basePath} />
          <input type="hidden" name="tab" value="members" />
          <input type="hidden" name="filter" value={memberFilter} />
          {searchQuery && <input type="hidden" name="q" value={searchQuery} />}
          <input
            type="hidden"
            name="entity_id"
            value={editingMember.entity_id}
          />
          <input
            type="hidden"
            name="entity_slug"
            value={editingMember.entity_slug}
          />
          <input
            type="hidden"
            name="entity_kind"
            value={editingMember.entity_kind}
          />
          <HarbourImageField
            inputName="entity_logo_r2_key"
            currentUrl={editingMember.entity_logo_r2_key}
            folder="entities"
            slug={editingMember.entity_slug}
            aspect="square"
            previewMode="company"
            previewTitle={editingMember.entity_name}
          />
          <div mix={formGridStyles}>
            <Field id="mem-name" label="Name">
              <Input
                id="mem-name"
                name="entity_name"
                required
                value={editingMember.entity_name}
              />
            </Field>
            <Field id="mem-website" label="Website">
              <Input
                id="mem-website"
                name="entity_website"
                type="url"
                value={editingMember.entity_website ?? ""}
                placeholder="https://..."
              />
            </Field>
          </div>
          <Field id="mem-desc" label="Description">
            <HarbourRichEditor
              id="mem-desc"
              name="entity_description"
              rows={3}
              value={editingMember.entity_description ?? ""}
              placeholder="Company description, products, and technologies."
            />
          </Field>
          <div mix={dialogFooterStyles}>
            <div style="display:flex;align-items:center;gap:0.5rem">
              <Button type="submit" variant="primary">
                Save Changes
              </Button>
              <ButtonLink href={closeMembersHref} variant="quiet">
                Cancel
              </ButtonLink>
            </div>
          </div>
        </form>
      </StudioEditorDialog>
    );
  };
}

export function PortalMembersTab(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    snapshot: HarbourManageSnapshot;
    memberIds: ReadonlySet<string>;
    memberFilter: "members" | "non-members" | "all";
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
      portalEntity,
      snapshot,
      memberIds,
      memberFilter,
      searchQuery,
      page = 1,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
    } = handle.props;

    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const allCompanies =
      snapshot.publicCompanies.length > 0
        ? snapshot.publicCompanies
        : snapshot.entities.filter((e) => e.entity_kind === "company");
    const searchMatched = allCompanies.filter(
      (c) =>
        !needle ||
        c.entity_name.toLowerCase().includes(needle) ||
        (c.entity_description ?? "").toLowerCase().includes(needle),
    );
    const memberCount = searchMatched.filter((c) =>
      memberIds.has(c.entity_id),
    ).length;
    const nonMemberCount = searchMatched.length - memberCount;

    const filteredCompanies = searchMatched
      .filter((c) => {
        const isMem = memberIds.has(c.entity_id);
        if (memberFilter === "members") return isMem;
        if (memberFilter === "non-members") return !isMem;
        return true;
      })
      .toSorted((a, b) => {
        const aMem = memberIds.has(a.entity_id) ? 0 : 1;
        const bMem = memberIds.has(b.entity_id) ? 0 : 1;
        if (aMem !== bMem) return aMem - bMem;
        return a.entity_name.localeCompare(b.entity_name);
      });
    const paged = paginateItems(filteredCompanies, page, 50);

    return (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Member Companies`}
          count={filteredCompanies.length}
          description={`Mark which companies belong to ${portalEntity.entity_name} so their jobs appear in your review queue and feed.`}
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search companies..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "members",
            filter: memberFilter,
          }}
          pills={[
            {
              label: "Members",
              href: buildHref({
                tab: "members",
                filter: "members",
                q: searchQuery,
              }),
              active: memberFilter === "members",
              count: memberCount,
            },
            {
              label: "Non-Members",
              href: buildHref({
                tab: "members",
                filter: "non-members",
                q: searchQuery,
              }),
              active: memberFilter === "non-members",
              count: nonMemberCount,
            },
            {
              label: "All",
              href: buildHref({
                tab: "members",
                filter: "all",
                q: searchQuery,
              }),
              active: memberFilter === "all",
              count: searchMatched.length,
            },
          ]}
        />

        <div mix={listCardStyles}>
          {filteredCompanies.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                {memberFilter === "members"
                  ? `No companies are marked as ${portalEntity.entity_name} members yet.`
                  : "No companies matched your filter."}
              </Text>
              {memberFilter === "members" && (
                <ButtonLink
                  href={buildHref({
                    tab: "members",
                    filter: "non-members",
                    q: searchQuery,
                  })}
                  variant="secondary"
                >
                  Browse Non-Members
                </ButtonLink>
              )}
            </div>
          ) : (
            paged.items.map((company) => {
              const isMember = memberIds.has(company.entity_id);
              const isFaded = !isMember && memberFilter === "all";
              return (
                <div
                  key={company.entity_id}
                  data-vt-row="1"
                  mix={isFaded ? fadedFlatRowStyles : flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.85rem;min-width:0;flex:1">
                    <RecordThumb
                      src={company.entity_logo_r2_key}
                      name={company.entity_name}
                    />
                    <div style="display:flex;flex-direction:column;gap:0.16rem;min-width:0;flex:1">
                      <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                        <strong style="font-size:0.9rem;font-weight:600">
                          {company.entity_name}
                        </strong>
                        {isMember && memberFilter === "all" && (
                          <HarbourBadge tone="success">Member</HarbourBadge>
                        )}
                      </div>
                      {company.entity_description && (
                        <div style="font-size:0.79rem;color:var(--hui-muted)">
                          {truncateText(company.entity_description)}
                        </div>
                      )}
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    {isMember && (
                      <ButtonLink
                        href={buildHref({
                          tab: "members",
                          filter: memberFilter,
                          q: searchQuery,
                          edit: company.entity_id,
                        })}
                        data-vt-hero="1"
                        variant="quiet"
                      >
                        Edit
                      </ButtonLink>
                    )}
                    <form
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input
                        type="hidden"
                        name="op"
                        value={
                          isMember
                            ? "removeEntityRelation"
                            : "setEntityRelation"
                        }
                      />
                      <input type="hidden" name="return_to" value={basePath} />
                      <input type="hidden" name="tab" value="members" />
                      <input type="hidden" name="filter" value={memberFilter} />
                      {searchQuery && (
                        <input type="hidden" name="q" value={searchQuery} />
                      )}
                      {paged.page > 1 && (
                        <input
                          type="hidden"
                          name="page"
                          value={String(paged.page)}
                        />
                      )}
                      <input
                        type="hidden"
                        name="entity_id"
                        value={company.entity_id}
                      />
                      <input
                        type="hidden"
                        name="related_entity_id"
                        value={portalEntity.entity_id}
                      />
                      <input
                        type="hidden"
                        name="relation_kind"
                        value="member"
                      />
                      <Button
                        type="submit"
                        variant={isMember ? "secondary" : "primary"}
                      >
                        {isMember ? "Remove Member" : "Make Member"}
                      </Button>
                    </form>
                  </div>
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
              tab: "members",
              filter: memberFilter,
              q: searchQuery,
              page: String(p),
            })
          }
        />
      </>
    );
  };
}
