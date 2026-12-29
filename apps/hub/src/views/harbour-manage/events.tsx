import { Button, ButtonLink, Field, Input, Text } from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import type { HarbourManageSnapshot } from "../../orbs/harbour/store/index.ts";
import { HarbourEntityPicker } from "../harbour/entity-picker.tsx";
import { HarbourImageField } from "../../client/harbour-manage/media-cropper-field.tsx";
import {
  formatDateTime,
  paginateItems,
  resolveImageSrc,
  toDatetimeLocalValue,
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

export function EventEditorDialog(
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

    const editingEvent = editId
      ? snapshot.events.find((ev) => ev.event_id === editId)
      : undefined;
    if (!editingEvent && !isNew) return null;

    const closeEventsHref = buildHref({ tab: "events", q: searchQuery });

    return (
      <StudioEditorDialog
        title={editingEvent ? `Edit ${editingEvent.event_title}` : "New Event"}
        subtitle={
          editingEvent
            ? `siliconharbour.dev/events/${editingEvent.event_slug}`
            : undefined
        }
        closeHref={closeEventsHref}
      >
        <form method="post" action={actionPath} mix={formStackStyles}>
          <input type="hidden" name="op" value="upsertEvent" />
          <input type="hidden" name="tab" value="events" />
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
            <Field id="ev-title" label="Title">
              <Input
                id="ev-title"
                name="event_title"
                required
                value={editingEvent?.event_title ?? ""}
                placeholder="NL Rust Meetup"
              />
            </Field>
            <Field id="ev-slug" label="URL Path">
              <Input
                id="ev-slug"
                name="event_slug"
                required
                value={editingEvent?.event_slug ?? ""}
                placeholder="nl-rust-meetup"
              />
            </Field>
            <Field id="ev-org" label="Organizer">
              <HarbourEntityPicker
                id="ev-org"
                name="organizer_entity_id"
                entities={snapshot.entities}
                selectedId={editingEvent?.organizer_entity_id}
                emptyLabel="Independent"
                placeholder="Independent"
                showKind
                searchPlaceholder="Search organizers..."
                ariaLabel="Organizer"
                resolveLogoSrc={resolveImageSrc}
              />
            </Field>
            <Field id="ev-starts" label="Starts At">
              <Input
                id="ev-starts"
                name="starts_at"
                type="datetime-local"
                required
                value={toDatetimeLocalValue(editingEvent?.starts_at)}
              />
            </Field>
            <Field id="ev-loc" label="Location">
              <Input
                id="ev-loc"
                name="event_location"
                value={editingEvent?.event_location ?? ""}
                placeholder="St. John's, NL"
              />
            </Field>
            <Field id="ev-url" label="Event Link">
              <Input
                id="ev-url"
                name="event_url"
                type="url"
                value={editingEvent?.event_url ?? ""}
                placeholder="https://..."
              />
            </Field>
          </div>
          <div mix={dialogFooterStyles}>
            <div style="display:flex;align-items:center;gap:0.5rem">
              <Button type="submit" variant="primary">
                Save Event
              </Button>
              <ButtonLink href={closeEventsHref} variant="quiet">
                Cancel
              </ButtonLink>
            </div>
            {editingEvent && capabilities.canManageEvents && (
              <Button type="submit" form="delete-event-form" variant="danger">
                Delete Event
              </Button>
            )}
          </div>
        </form>
        {editingEvent && capabilities.canManageEvents && (
          <form
            id="delete-event-form"
            method="post"
            action={actionPath}
            style="display:none"
          >
            <input type="hidden" name="op" value="deleteEvent" />
            <input type="hidden" name="tab" value="events" />
            <input
              type="hidden"
              name="event_id"
              value={editingEvent.event_id}
            />
          </form>
        )}
      </StudioEditorDialog>
    );
  };
}

export function EventsTab(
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
    const filteredEvents = snapshot.events.filter(
      (ev) =>
        !needle ||
        ev.event_title.toLowerCase().includes(needle) ||
        (ev.organizer_name ?? "").toLowerCase().includes(needle) ||
        (ev.event_location ?? "").toLowerCase().includes(needle),
    );
    const paged = paginateItems(filteredEvents, page, 50);

    return (
      <>
        <HarbourPageHeader
          title="Events"
          count={filteredEvents.length}
          description="Local meetups and recurring events."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search events..."
          hiddenFields={{ ...extraQueryParams, tab: "events" }}
          createHref={buildHref({ tab: "events", new: "1" })}
          createLabel="+ New Event"
        />

        {filteredEvents.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">No events found.</Text>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Organizer</th>
                  <th scope="col">Date</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map((ev) => (
                  <tr key={ev.event_id} data-vt-row="1">
                    <td>
                      <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                        <RecordThumb
                          cover
                          src={ev.cover_r2_key ?? ev.icon_r2_key}
                          name={ev.event_title}
                        />
                        <div style="min-width:0">
                          <strong style="font-size:0.88rem;font-weight:600">
                            {ev.event_title}
                          </strong>
                          {ev.event_location && (
                            <div style="font-size:0.78rem;color:var(--hui-muted)">
                              {ev.event_location}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>{ev.organizer_name ?? "Independent"}</td>
                    <td style="white-space:nowrap">
                      {formatDateTime(ev.starts_at)}
                    </td>
                    <td data-align="right">
                      <div data-sh-actions="1" mix={rowActionsStyles}>
                        <ButtonLink
                          href={buildHref({
                            tab: "events",
                            q: searchQuery,
                            edit: ev.event_id,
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
              tab: "events",
              q: searchQuery,
              page: String(p),
            })
          }
        />
      </>
    );
  };
}
