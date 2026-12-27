import type { HarbourEntityAccessPolicy } from "@harrhy/spec/rebac";
import { Button, ButtonLink, Field, Input, Text } from "@harrhy/ui/native";
import { StudioEditorDialog, type StudioNavSection } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
} from "../../../orbs/harbour/store/index.ts";
import { HarbourImageField } from "../../../client/harbour-manage/media-cropper-field.tsx";
import { HarbourRichEditor } from "../../../client/harbour-manage/prose-editor.tsx";
import {
  formatDateTime,
  toDatetimeLocalValue,
  type HarbourHrefBuilder,
  type HarbourPortalTab,
} from "../helpers.ts";
import { HarbourPageHeader, RecordThumb } from "../shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  formCardStyles,
  formGridStyles,
  formStackStyles,
  harbourTableStyles,
  listCardStyles,
  rowActionsStyles,
  tableCardStyles,
} from "../styles.ts";

export function buildPortalNavSections(params: {
  portalEntity: EnrichedHarbourEntity;
  policy: HarbourEntityAccessPolicy;
  isPortalAdmin: boolean;
  activeTab: HarbourPortalTab;
  pendingJobsCount: number;
  extraNavSections: readonly StudioNavSection[];
  buildHref: HarbourHrefBuilder;
}): StudioNavSection[] {
  const {
    portalEntity,
    policy,
    isPortalAdmin,
    activeTab,
    pendingJobsCount,
    extraNavSections,
    buildHref,
  } = params;

  return [
    {
      title: portalEntity.entity_name,
      items: [
        ...(policy.reviewMemberJobs || policy.manageJobs
          ? [
              {
                id: "jobs",
                label: policy.reviewMemberJobs ? "Review Queue" : "Jobs",
                href: buildHref({ tab: "jobs" }),
                active: activeTab === "jobs",
                badge:
                  policy.reviewMemberJobs && pendingJobsCount > 0
                    ? pendingJobsCount
                    : null,
                badgeTone: "accent" as const,
              },
            ]
          : []),
        ...(policy.manageEvents
          ? [
              {
                id: "events",
                label: "Events",
                href: buildHref({ tab: "events" }),
                active: activeTab === "events",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.manageCompanies
          ? [
              {
                id: "members",
                label: "Member Companies",
                href: buildHref({ tab: "members" }),
                active: activeTab === "members",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.manageAffiliations
          ? [
              {
                id: "affiliations",
                label: "Affiliations",
                href: buildHref({ tab: "affiliations" }),
                active: activeTab === "affiliations",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.editSelf
          ? [
              {
                id: "profile",
                label: "Profile",
                href: buildHref({ tab: "profile" }),
                active: activeTab === "profile",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.manageTeam
          ? [
              {
                id: "team",
                label: "Team",
                href: buildHref({ tab: "team" }),
                active: activeTab === "team",
              },
            ]
          : []),
        {
          id: "audit",
          label: "Activity",
          href: buildHref({ tab: "audit" }),
          active: activeTab === "audit",
        },
      ],
    },
    ...extraNavSections,
  ];
}

export function PortalProfileTab(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    basePath: string;
    actionPath: string;
  }>,
) {
  return () => {
    const { portalEntity, basePath, actionPath } = handle.props;

    return (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Profile`}
          description={`Update how ${portalEntity.entity_name} appears on Silicon Harbour.`}
        />
        <div mix={formCardStyles}>
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertEntity" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="profile" />
            <input
              type="hidden"
              name="entity_id"
              value={portalEntity.entity_id}
            />
            <input
              type="hidden"
              name="entity_slug"
              value={portalEntity.entity_slug}
            />
            <input
              type="hidden"
              name="entity_kind"
              value={portalEntity.entity_kind}
            />
            <HarbourImageField
              inputName="entity_logo_r2_key"
              currentUrl={portalEntity.entity_logo_r2_key}
              folder="entities"
              slug={portalEntity.entity_slug}
              aspect="square"
              previewMode={
                portalEntity.entity_kind === "person" ? "person" : "company"
              }
              previewTitle={portalEntity.entity_name}
            />
            <div mix={formGridStyles}>
              <Field id="prof-name" label="Name">
                <Input
                  id="prof-name"
                  name="entity_name"
                  required
                  value={portalEntity.entity_name}
                />
              </Field>
              <Field id="prof-website" label="Website">
                <Input
                  id="prof-website"
                  name="entity_website"
                  type="url"
                  value={portalEntity.entity_website ?? ""}
                  placeholder="https://..."
                />
              </Field>
            </div>
            <Field id="prof-desc" label="About">
              <HarbourRichEditor
                id="prof-desc"
                name="entity_description"
                rows={4}
                value={portalEntity.entity_description ?? ""}
                placeholder="About this listing."
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <Button type="submit" variant="primary">
                Save Profile
              </Button>
            </div>
          </form>
        </div>
      </>
    );
  };
}

export function PortalEventEditorDialog(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    portalEvents: readonly EnrichedHarbourEvent[];
    editId?: string;
    isNew?: boolean;
    basePath: string;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      portalEntity,
      portalEvents,
      editId,
      isNew,
      basePath,
      actionPath,
      buildHref,
    } = handle.props;

    const editingEvent = editId
      ? portalEvents.find((ev) => ev.event_id === editId)
      : undefined;
    if (!editingEvent && !isNew) return null;

    const closeEventsHref = buildHref({ tab: "events" });

    return (
      <StudioEditorDialog
        title={
          editingEvent ? `Edit ${editingEvent.event_title}` : "Post an Event"
        }
        subtitle={portalEntity.entity_name}
        closeHref={closeEventsHref}
      >
        <form method="post" action={actionPath} mix={formStackStyles}>
          <input type="hidden" name="op" value="upsertEvent" />
          <input type="hidden" name="return_to" value={basePath} />
          <input type="hidden" name="tab" value="events" />
          <input
            type="hidden"
            name="organizer_entity_id"
            value={portalEntity.entity_id}
          />
          <input
            type="hidden"
            name="organizer_name"
            value={portalEntity.entity_name}
          />
          {editingEvent && (
            <input
              type="hidden"
              name="event_id"
              value={editingEvent.event_id}
            />
          )}
          <HarbourImageField
            inputName="cover_r2_key"
            currentUrl={editingEvent?.cover_r2_key ?? null}
            folder="events"
            slug={editingEvent?.event_slug ?? "event"}
            aspect="wide"
            previewMode="event"
            previewTitle={editingEvent?.event_title ?? "Community Event"}
          />
          <div mix={formGridStyles}>
            <Field id="pev-title" label="Title">
              <Input
                id="pev-title"
                name="event_title"
                required
                value={editingEvent?.event_title ?? ""}
                placeholder="Monthly Tech Meetup"
              />
            </Field>
            <Field id="pev-slug" label="URL Slug">
              <Input
                id="pev-slug"
                name="event_slug"
                required
                value={editingEvent?.event_slug ?? ""}
                placeholder="monthly-tech-meetup"
              />
            </Field>
            <Field id="pev-start" label="Starts At">
              <Input
                id="pev-start"
                name="starts_at"
                type="datetime-local"
                required
                value={toDatetimeLocalValue(editingEvent?.starts_at)}
              />
            </Field>
            <Field id="pev-location" label="Location">
              <Input
                id="pev-location"
                name="event_location"
                value={editingEvent?.event_location ?? ""}
                placeholder="St. John's, NL"
              />
            </Field>
          </div>
          <Field id="pev-url" label="External Link">
            <Input
              id="pev-url"
              name="event_url"
              type="url"
              value={editingEvent?.event_url ?? ""}
              placeholder="https://..."
            />
          </Field>
          <Field id="pev-desc" label="Description">
            <HarbourRichEditor
              id="pev-desc"
              name="event_description"
              rows={3}
              value={editingEvent?.event_description ?? ""}
              placeholder="Event details, schedule, and speakers."
            />
          </Field>
          <div mix={dialogFooterStyles}>
            <div style="display:flex;align-items:center;gap:0.5rem">
              <Button type="submit" variant="primary">
                {editingEvent ? "Save Changes" : "Publish"}
              </Button>
              <ButtonLink href={closeEventsHref} variant="quiet">
                Cancel
              </ButtonLink>
            </div>
          </div>
        </form>
      </StudioEditorDialog>
    );
  };
}

export function PortalEventsTab(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    portalEvents: readonly EnrichedHarbourEvent[];
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const { portalEntity, portalEvents, buildHref } = handle.props;

    return (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Events`}
          count={portalEvents.length}
          description="Events organized by this listing publish directly to Silicon Harbour."
          createHref={buildHref({ tab: "events", new: "1" })}
          createLabel="+ New Event"
        />
        {portalEvents.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">No events scheduled yet.</Text>
              <ButtonLink
                href={buildHref({ tab: "events", new: "1" })}
                variant="secondary"
              >
                + New Event
              </ButtonLink>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Date</th>
                  <th scope="col">Location</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {portalEvents.map((ev) => (
                  <tr key={ev.event_id} data-vt-row="1">
                    <td>
                      <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                        <RecordThumb
                          cover
                          src={ev.cover_r2_key ?? ev.icon_r2_key}
                          name={ev.event_title}
                        />
                        <strong style="font-size:0.88rem;font-weight:600">
                          {ev.event_title}
                        </strong>
                      </div>
                    </td>
                    <td>{formatDateTime(ev.starts_at)}</td>
                    <td style="color:var(--hui-muted)">
                      {ev.event_location ?? "TBD"}
                    </td>
                    <td data-align="right">
                      <div data-sh-actions="1" mix={rowActionsStyles}>
                        <ButtonLink
                          href={buildHref({ tab: "events", edit: ev.event_id })}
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
      </>
    );
  };
}
