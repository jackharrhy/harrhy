import { getHarbourEntityAccessPolicy } from "@harrhy/orbit/rebac";
import {
  Button,
  ButtonLink,
  Field,
  Heading,
  Input,
  Text,
} from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import type { HarbourManageSnapshot } from "../../orbs/harbour/store/index.ts";
import { HarbourEntityPicker } from "../harbour/entity-picker.tsx";
import {
  describeEntityAccessPolicy,
  formatAccountLabel,
  formatEntityKind,
  normalizeTabKind,
  resolveImageSrc,
  type HarbourHrefBuilder,
} from "./helpers.ts";
import { HarbourBadge, HarbourPageHeader, RecordThumb } from "./shell.tsx";
import {
  emptyStateStyles,
  flatRowStyles,
  formCardStyles,
  formStackStyles,
  inlineFormStyles,
  inlineTwoFieldBarStyles,
  listCardHeaderStyles,
  listCardStyles,
  rowActionsStyles,
  sectionHeadingStyles,
} from "./styles.ts";

const ACCESS_KINDS: ReadonlyArray<readonly [string, string]> = [
  ["company", "Companies"],
  ["group", "Groups"],
  ["education", "Education"],
  ["person", "People"],
];

export function AccessTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    entityKindFilter?: string;
    selectedEntityId?: string;
    actionPath: string;
    portalHrefForEntity: (slug: string) => string;
    memberDirectory?: Record<string, { name: string; contact: string }>;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      entityKindFilter,
      selectedEntityId,
      actionPath,
      portalHrefForEntity,
      memberDirectory,
      buildHref,
    } = handle.props;
    const { capabilities } = snapshot;

    const entityById = new Map(snapshot.entities.map((e) => [e.entity_id, e]));
    const sortedGrants = snapshot.roleTuples.toSorted((a, b) => {
      const ea = entityById.get(a.entity_id)?.entity_name ?? a.entity_id;
      const eb = entityById.get(b.entity_id)?.entity_name ?? b.entity_id;
      return ea.localeCompare(eb) || a.subject_did.localeCompare(b.subject_did);
    });
    const countsByKind = new Map<string, number>();
    for (const e of snapshot.entities) {
      const k = normalizeTabKind(e.entity_kind);
      countsByKind.set(k, (countsByKind.get(k) ?? 0) + 1);
    }
    const selectedEntity = selectedEntityId
      ? entityById.get(selectedEntityId)
      : undefined;
    const defaultAccessKind = "company";
    const activeAccessKind = entityKindFilter
      ? normalizeTabKind(entityKindFilter)
      : selectedEntity
        ? normalizeTabKind(selectedEntity.entity_kind)
        : defaultAccessKind;
    const filteredEntities = snapshot.entities
      .filter((e) => normalizeTabKind(e.entity_kind) === activeAccessKind)
      .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name));
    const activePolicy = getHarbourEntityAccessPolicy(activeAccessKind);

    return (
      <>
        <HarbourPageHeader
          title="Access"
          count={sortedGrants.length}
          description="Pick an entity type first, then grant someone access. What they can do is determined by the entity's kind."
          pills={ACCESS_KINDS.filter(
            ([k]) => (countsByKind.get(k) ?? 0) > 0,
          ).map(([k, label]) => ({
            label,
            href: buildHref({ tab: "access", kind: k }),
            active: k === activeAccessKind,
            count: countsByKind.get(k) ?? 0,
          }))}
        />

        {capabilities.isSuperadmin && (
          <div mix={formCardStyles}>
            <h2 mix={sectionHeadingStyles}>Grant Entity Access</h2>
            <form method="post" action={actionPath} mix={formStackStyles}>
              <input type="hidden" name="op" value="grantRole" />
              <input type="hidden" name="tab" value="access" />
              <input type="hidden" name="kind" value={activeAccessKind} />
              <input type="hidden" name="relation" value="admin" />
              <div mix={inlineTwoFieldBarStyles}>
                <Field id="grant-account" label="Account">
                  <Input
                    id="grant-account"
                    name="subject_did"
                    required
                    placeholder="e.g. sarah.technl.ca"
                  />
                </Field>
                <Field
                  id="grant-entity"
                  label={formatEntityKind(activeAccessKind)}
                >
                  <HarbourEntityPicker
                    id="grant-entity"
                    name="entity_id"
                    entities={filteredEntities}
                    selectedId={selectedEntityId}
                    required
                    searchPlaceholder={`Search ${formatEntityKind(activeAccessKind).toLowerCase()}...`}
                    ariaLabel={formatEntityKind(activeAccessKind)}
                    resolveLogoSrc={resolveImageSrc}
                  />
                </Field>
                <div>
                  <Button type="submit" variant="primary">
                    Add Access
                  </Button>
                </div>
              </div>
              <div style="padding:0.55rem 0.8rem;background:var(--sh-soft);color:var(--sh-heading);font-size:0.8rem;line-height:1.4">
                <strong>{activePolicy.label} access includes:</strong>{" "}
                {describeEntityAccessPolicy(activePolicy)}
              </div>
            </form>
          </div>
        )}

        <div mix={listCardStyles}>
          <div mix={listCardHeaderStyles}>
            <Heading level={3} mix={sectionHeadingStyles}>
              Who has access
            </Heading>
            <HarbourBadge tone="default">
              {sortedGrants.length}{" "}
              {sortedGrants.length === 1 ? "grant" : "grants"}
            </HarbourBadge>
          </div>
          {sortedGrants.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                No one has been granted entity access yet.
              </Text>
            </div>
          ) : (
            sortedGrants.map((grant) => {
              const ent = entityById.get(grant.entity_id);
              const display = formatAccountLabel(
                grant.subject_did,
                memberDirectory,
              );
              const entPolicy = ent
                ? getHarbourEntityAccessPolicy(ent.entity_kind)
                : null;
              const canRemove =
                capabilities.isSuperadmin || grant.relation === "moderator";
              return (
                <div
                  key={`${grant.entity_id}:${grant.subject_did}:${grant.relation}`}
                  mix={flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.85rem;min-width:0;flex:1">
                    <RecordThumb
                      src={ent?.entity_logo_r2_key}
                      name={ent?.entity_name ?? display.primary}
                      cover={ent?.entity_kind === "person"}
                    />
                    <div style="display:flex;flex-direction:column;gap:0.18rem;min-width:0">
                      <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                        <strong style="font-size:0.88rem;font-weight:600">
                          {display.primary}
                        </strong>
                        <span style="font-size:0.78rem;color:var(--hui-muted)">
                          →
                        </span>
                        <strong style="font-size:0.88rem;font-weight:600;color:var(--sh-heading)">
                          {ent?.entity_name ?? grant.entity_id}
                        </strong>
                        {ent && (
                          <HarbourBadge tone="soft">
                            {formatEntityKind(ent.entity_kind)}
                          </HarbourBadge>
                        )}
                        <HarbourBadge
                          tone={grant.relation === "admin" ? "default" : "soft"}
                        >
                          {grant.relation === "admin" ? "Admin" : "Moderator"}
                        </HarbourBadge>
                      </div>
                      {entPolicy && (
                        <span style="font-size:0.76rem;color:var(--hui-muted)">
                          {describeEntityAccessPolicy(entPolicy)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    {ent && (
                      <ButtonLink
                        href={portalHrefForEntity(ent.entity_slug)}
                        variant="secondary"
                      >
                        /manage/{ent.entity_slug}
                      </ButtonLink>
                    )}
                    {canRemove && (
                      <form
                        method="post"
                        action={actionPath}
                        mix={inlineFormStyles}
                      >
                        <input type="hidden" name="op" value="revokeRole" />
                        <input type="hidden" name="tab" value="access" />
                        <input
                          type="hidden"
                          name="entity_id"
                          value={grant.entity_id}
                        />
                        <input
                          type="hidden"
                          name="relation"
                          value={grant.relation}
                        />
                        <input
                          type="hidden"
                          name="subject_did"
                          value={grant.subject_did}
                        />
                        <Button type="submit" variant="quiet">
                          Remove
                        </Button>
                      </form>
                    )}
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
