import { Button, Input } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
} from "../../orbs/harbour/store/index.ts";
import {
  buildEntityLookup,
  buildQueryUrl,
  cleanWikiText,
  daysInUtcMonth,
  describeRecurrence,
  entityDetailHref,
  eventStatusBadge,
  externalHostname,
  formatDateKeyLong,
  formatEventCardSchedule,
  formatMonthParam,
  formatOneOffDetailWhen,
  formatYmd,
  getStJohnsDateParts,
  lookupEntityRef,
  normalizeExternalHref,
  packCalendarSpans,
  pad2,
  parseDateKey,
  parseMonthParam,
  recurringEventMatchesYmd,
  resolveImageSrc,
  toStJohnsDateKey,
  upcomingRecurringOccurrences,
} from "./helpers.ts";
import {
  ExternalLinkIcon,
  HarbourPaginationBar,
  HarbourRichText,
  HarbourShell,
  type HarbourPaginationInfo,
} from "./shell.tsx";
import {
  activeGreenPillStyles,
  avatarImgStyles,
  bannerCoverWrapStyles,
  calendarBorderedWrapStyles,
  calendarBoxStyles,
  calendarCellBaseStyles,
  calendarCellClickableStyles,
  calendarDaysGridStyles,
  calendarHeaderGridStyles,
  calendarNavBtnStyles,
  cardOutlineStyles,
  cardStackBackStyles,
  cardStackMiddleStyles,
  cardStackStyles,
  chipActiveStyles,
  chipLinkStyles,
  clampTwoLinesStyles,
  compactIconBoxStyles,
  eventCardBodyStyles,
  eventCardLinkStyles,
  eventCardWithCoverStyles,
  eventCoverImgStyles,
  eventCoverTintStyles,
  eventIconBoxStyles,
  eventInsetBoxStyles,
  featuredEventCardStyles,
  featuredInsetBodyStyles,
  footerLinkStyles,
  inlineWikiLinkStyles,
  logoFallbackStyles,
  mainColStyles,
  pageTitleStyles,
  primaryCtaButtonStyles,
  recurringCardLinkStyles,
  searchBarStyles,
  sidebarStyles,
  tagPillStyles,
  truncateLineStyles,
  twoColGridStyles,
  twoUpCardsStyles,
} from "./styles.ts";

export function MiniCalendar(
  handle: Handle<{
    events: readonly EnrichedHarbourEvent[];
    monthParam?: string;
    basePath?: string;
    alwaysFilterByDate?: boolean;
    preserveParams?: Record<string, string | undefined>;
  }>,
) {
  return () => {
    const props = handle.props;
    const today = getStJohnsDateParts(new Date());
    const todayKey = formatYmd(today.year, today.month, today.day);
    const { year, month } = parseMonthParam(props.monthParam);
    const currentMonthParam = formatMonthParam(year, month);

    const displayDate = new Date(Date.UTC(year, month, 1, 12, 0, 0));
    const monthLabel = displayDate.toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });

    const prevDate = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0));
    const nextDate = new Date(Date.UTC(year, month + 1, 1, 12, 0, 0));
    const basePath = props.basePath ?? "/";
    const preserved = props.preserveParams ?? {};
    const prevHref = buildQueryUrl(basePath, {
      ...preserved,
      month: formatMonthParam(
        prevDate.getUTCFullYear(),
        prevDate.getUTCMonth(),
      ),
    });
    const nextHref = buildQueryUrl(basePath, {
      ...preserved,
      month: formatMonthParam(
        nextDate.getUTCFullYear(),
        nextDate.getUTCMonth(),
      ),
    });

    const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const totalDaysInMonth = daysInUtcMonth(year, month);
    const monthStartKey = formatYmd(year, month, 1);
    const monthEndKey = formatYmd(year, month, totalDaysInMonth);

    // Static 42-cell (6-week) grid matching production siliconharbour.dev
    const cells: Array<{
      dateKey: string;
      dayLabel: string;
      fullDateLabel: string;
      inCurrentMonth: boolean;
    }> = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(Date.UTC(year, month, 1 - firstDow + i, 12, 0, 0));
      const cy = d.getUTCFullYear();
      const cm = d.getUTCMonth();
      const cd = d.getUTCDate();
      cells.push({
        dateKey: formatYmd(cy, cm, cd),
        dayLabel: pad2(cd),
        fullDateLabel: d.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        }),
        inCurrentMonth: cy === year && cm === month,
      });
    }

    const eventsByDateKey = new Map<string, EnrichedHarbourEvent[]>();
    const rawSpans: Array<{
      start: string;
      end: string;
      event: EnrichedHarbourEvent;
    }> = [];

    const addEventOnDate = (dateKey: string, ev: EnrichedHarbourEvent) => {
      const list = eventsByDateKey.get(dateKey) ?? [];
      if (!list.some((x) => x.event_id === ev.event_id)) {
        list.push(ev);
        eventsByDateKey.set(dateKey, list);
      }
    };

    for (const ev of props.events) {
      if (ev.recurrence_rule) {
        for (let d = 1; d <= totalDaysInMonth; d += 1) {
          if (recurringEventMatchesYmd(ev, year, month, d)) {
            addEventOnDate(formatYmd(year, month, d), ev);
          }
        }
      } else {
        const startKey = toStJohnsDateKey(ev.starts_at);
        const endKey =
          ev.ends_at && ev.ends_at > ev.starts_at
            ? toStJohnsDateKey(ev.ends_at)
            : startKey;
        if (endKey < monthStartKey || startKey > monthEndKey) continue;

        if (endKey > startKey) {
          rawSpans.push({ start: startKey, end: endKey, event: ev });
        }
        const clampStart = startKey < monthStartKey ? monthStartKey : startKey;
        const clampEnd = endKey > monthEndKey ? monthEndKey : endKey;
        const sp = parseDateKey(clampStart);
        const ep = parseDateKey(clampEnd);
        if (sp && ep) {
          for (let d = sp.day; d <= ep.day; d += 1) {
            addEventOnDate(formatYmd(year, month, d), ev);
          }
        }
      }
    }

    const { spans: packedSpans, totalLanes } = packCalendarSpans(rawSpans);

    return (
      <div mix={[calendarBoxStyles]}>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:1rem">
          <h2 style="margin:0;font-size:1.125rem;font-weight:600;color:var(--hui-ink)">
            {monthLabel}
          </h2>
          <div style="display:flex;align-items:center;gap:0.25rem">
            <a
              href={prevHref}
              aria-label="Previous month"
              mix={[calendarNavBtnStyles]}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M15 19l-7-7 7-7" />
              </svg>
            </a>
            <a
              href={nextHref}
              aria-label="Next month"
              mix={[calendarNavBtnStyles]}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M9 5l7 7-7 7" />
              </svg>
            </a>
          </div>
        </div>

        <div mix={[calendarHeaderGridStyles]}>
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} style="padding:0.35rem 0">
              {d}
            </div>
          ))}
        </div>

        <div mix={[calendarDaysGridStyles]}>
          {cells.map((cell) => {
            const dayEvents = cell.inCurrentMonth
              ? (eventsByDateKey.get(cell.dateKey) ?? [])
              : [];
            const hasEvents = dayEvents.length > 0;
            const isToday = cell.dateKey === todayKey;
            const activeSpans = cell.inCurrentMonth
              ? packedSpans.filter(
                  (s) => s.start <= cell.dateKey && s.end >= cell.dateKey,
                )
              : [];
            const singleDayEvents = dayEvents.filter(
              (ev) =>
                !activeSpans.some((s) => s.event.event_id === ev.event_id),
            );

            const colorCss = !cell.inCurrentMonth
              ? "color:color-mix(in oklab, var(--hui-border) 65%, transparent);"
              : hasEvents || isToday
                ? "color:var(--hui-ink);"
                : "color:var(--hui-muted);";
            const todayCss = isToday
              ? "background:var(--hui-elevated);font-weight:600;"
              : "";
            const minHeightCss =
              totalLanes > 0
                ? `min-height:calc(2.5rem + ${(totalLanes * 0.375).toFixed(3)}rem);`
                : "";

            const innerContent = (
              <>
                <span>{cell.dayLabel}</span>
                {totalLanes > 0 ? (
                  <div
                    aria-hidden="true"
                    style="width:100%;margin-top:0.25rem;display:flex;flex-direction:column;gap:2px"
                  >
                    {Array.from({ length: totalLanes }, (_, laneIdx) => {
                      const spanInLane = cell.inCurrentMonth
                        ? activeSpans.find((s) => s.lane === laneIdx)
                        : undefined;
                      return (
                        <div key={laneIdx} style="height:4px;width:100%">
                          {spanInLane ? (
                            <div
                              title={spanInLane.event.event_title}
                              style={`height:100%;background:color-mix(in oklab, var(--hui-accent) 25%, transparent);margin-left:${spanInLane.start === cell.dateKey ? "3px" : "0"};margin-right:${spanInLane.end === cell.dateKey ? "3px" : "0"}`}
                            />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {singleDayEvents.length > 0 && cell.inCurrentMonth ? (
                  <div
                    aria-hidden="true"
                    style="display:flex;gap:2px;margin-top:0.25rem;flex-wrap:wrap;justify-content:center;align-items:center"
                  >
                    {singleDayEvents.slice(0, 3).map((ev) => (
                      <div
                        key={ev.event_id}
                        title={ev.event_title}
                        style={
                          ev.recurrence_rule
                            ? "width:6px;height:6px;box-sizing:border-box;border:1px solid var(--hui-accent)"
                            : "width:6px;height:6px;background:var(--hui-accent)"
                        }
                      />
                    ))}
                    {singleDayEvents.length > 3 ? (
                      <span style="font-size:0.625rem;line-height:1;color:var(--hui-muted)">
                        +{singleDayEvents.length - 3}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </>
            );

            if (hasEvents && cell.inCurrentMonth) {
              const href =
                !props.alwaysFilterByDate && dayEvents.length === 1
                  ? `/events/${dayEvents[0]!.event_slug}`
                  : buildQueryUrl("/events", {
                      filter: "all",
                      date: cell.dateKey,
                      month: currentMonthParam,
                      q: preserved.q,
                    });
              const titleText = dayEvents.map((e) => e.event_title).join(", ");
              return (
                <a
                  key={cell.dateKey}
                  href={href}
                  title={titleText}
                  aria-label={`${cell.fullDateLabel}: ${titleText}`}
                  mix={[calendarCellBaseStyles, calendarCellClickableStyles]}
                  style={`${colorCss}${todayCss}${minHeightCss}`}
                >
                  {innerContent}
                </a>
              );
            }

            return (
              <div
                key={cell.dateKey}
                mix={[calendarCellBaseStyles]}
                style={`${colorCss}${todayCss}${minHeightCss}`}
              >
                {innerContent}
              </div>
            );
          })}
        </div>
      </div>
    );
  };
}

export function FeaturedEventTile(
  handle: Handle<{ event: EnrichedHarbourEvent }>,
) {
  return () => {
    const ev = handle.props.event;
    const cover = resolveImageSrc(ev.cover_r2_key);
    const icon = resolveImageSrc(ev.icon_r2_key);
    const status = eventStatusBadge(ev);
    const excerpt = ev.event_description
      ? cleanWikiText(ev.event_description)
      : "";
    return (
      <a href={`/events/${ev.event_slug}`} mix={[featuredEventCardStyles]}>
        {cover ? (
          <div mix={[bannerCoverWrapStyles]}>
            <img
              src={cover}
              alt={ev.event_title}
              loading="lazy"
              mix={[eventCoverImgStyles]}
            />
            <div mix={[eventCoverTintStyles]} />
          </div>
        ) : null}
        <div mix={[cover ? featuredInsetBodyStyles : eventCardBodyStyles]}>
          <div style="display:flex;align-items:flex-start;gap:0.75rem">
            {icon ? (
              <div mix={[eventIconBoxStyles]}>
                <img src={icon} alt="" loading="lazy" mix={[avatarImgStyles]} />
              </div>
            ) : null}
            <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.15rem">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem">
                <h3 style="margin:0;font-weight:600;font-size:1.125rem;line-height:1.25">
                  {ev.event_title}
                </h3>
                {status ? (
                  <span
                    mix={[
                      status.active ? activeGreenPillStyles : tagPillStyles,
                    ]}
                  >
                    {status.label}
                  </span>
                ) : null}
              </div>
              {ev.organizer_name ? (
                <div style="font-size:0.875rem;color:var(--hui-muted)">
                  {ev.organizer_name}
                </div>
              ) : null}
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.35rem">
            <div style="display:flex;flex-wrap:wrap;column-gap:0.75rem;row-gap:0.25rem;font-size:0.875rem;color:var(--hui-muted)">
              <span>{formatEventCardSchedule(ev)}</span>
              {ev.event_location ? (
                <span mix={[truncateLineStyles]}>{ev.event_location}</span>
              ) : null}
            </div>
            {excerpt ? (
              <p
                mix={[clampTwoLinesStyles]}
                style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.45"
              >
                {excerpt}
              </p>
            ) : null}
          </div>
        </div>
      </a>
    );
  };
}

export function EventTile(
  handle: Handle<{ event: EnrichedHarbourEvent; showStatus?: boolean }>,
) {
  return () => {
    const ev = handle.props.event;
    const cover = resolveImageSrc(ev.cover_r2_key);
    const icon = resolveImageSrc(ev.icon_r2_key);
    const isRecurring = Boolean(ev.recurrence_rule);
    const recLabel = describeRecurrence(ev.recurrence_rule);
    const nextOcc = isRecurring ? upcomingRecurringOccurrences(ev, 1)[0] : null;
    const status = handle.props.showStatus ? eventStatusBadge(ev) : null;

    const card = (
      <a
        href={`/events/${ev.event_slug}`}
        mix={
          cover
            ? [eventCardLinkStyles, eventCardWithCoverStyles]
            : [eventCardLinkStyles]
        }
      >
        {cover ? (
          <div mix={[bannerCoverWrapStyles]}>
            <img
              src={cover}
              alt={ev.event_title}
              loading="lazy"
              mix={[eventCoverImgStyles]}
            />
            <div mix={[eventCoverTintStyles]} />
          </div>
        ) : null}
        <div mix={[cover ? eventInsetBoxStyles : eventCardBodyStyles]}>
          <div style="display:flex;align-items:flex-start;gap:0.75rem">
            {icon ? (
              <div mix={[eventIconBoxStyles]}>
                <img src={icon} alt="" loading="lazy" mix={[avatarImgStyles]} />
              </div>
            ) : null}
            <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.15rem">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem">
                <h3 style="margin:0;font-weight:600;font-size:1rem;line-height:1.25">
                  {ev.event_title}
                </h3>
                {isRecurring ? (
                  <span mix={[tagPillStyles]}>Recurring</span>
                ) : null}
                {status ? (
                  <span
                    mix={[
                      status.active ? activeGreenPillStyles : tagPillStyles,
                    ]}
                  >
                    {status.label}
                  </span>
                ) : null}
              </div>
              {ev.organizer_name ? (
                <div style="font-size:0.875rem;color:var(--hui-muted);line-height:1.3">
                  {ev.organizer_name}
                </div>
              ) : null}
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.2rem;font-size:0.875rem;color:var(--hui-muted)">
            {isRecurring ? (
              <div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:0.5rem">
                {recLabel ? <span>{recLabel}</span> : null}
                {nextOcc ? (
                  <span style="font-size:0.75rem">
                    Next: {nextOcc.shortLabel}
                  </span>
                ) : null}
              </div>
            ) : (
              <div>{formatEventCardSchedule(ev)}</div>
            )}
            {ev.event_location ? (
              <div mix={[truncateLineStyles]}>{ev.event_location}</div>
            ) : null}
          </div>
        </div>
      </a>
    );

    if (isRecurring) {
      return (
        <div mix={[cardStackStyles]}>
          <div aria-hidden="true" mix={[cardStackBackStyles]} />
          <div aria-hidden="true" mix={[cardStackMiddleStyles]} />
          <div style="position:relative;min-width:0">{card}</div>
        </div>
      );
    }
    return card;
  };
}

export function RecurringEventTile(
  handle: Handle<{ event: EnrichedHarbourEvent }>,
) {
  return () => {
    const ev = handle.props.event;
    const icon = resolveImageSrc(ev.icon_r2_key);
    const recLabel = describeRecurrence(ev.recurrence_rule);
    const nextOcc = upcomingRecurringOccurrences(ev, 1)[0];
    return (
      <div mix={[cardStackStyles]}>
        <div aria-hidden="true" mix={[cardStackBackStyles]} />
        <div aria-hidden="true" mix={[cardStackMiddleStyles]} />
        <a href={`/events/${ev.event_slug}`} mix={[recurringCardLinkStyles]}>
          <div mix={[compactIconBoxStyles]}>
            {icon ? (
              <img src={icon} alt="" loading="lazy" mix={[avatarImgStyles]} />
            ) : (
              <div mix={[logoFallbackStyles]}>
                {ev.event_title.charAt(0).toUpperCase()}
              </div>
            )}
          </div>
          <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.2rem">
            <h3 style="margin:0;font-weight:600;font-size:0.875rem;line-height:1.25">
              {ev.event_title}
            </h3>
            <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.75rem;color:var(--hui-muted)">
              {recLabel ? <span>{recLabel}</span> : null}
              {nextOcc ? <span>Next: {nextOcc.shortLabel}</span> : null}
            </div>
            {ev.event_location ? (
              <div
                mix={[truncateLineStyles]}
                style="font-size:0.75rem;color:var(--hui-muted)"
              >
                {ev.event_location}
              </div>
            ) : null}
          </div>
        </a>
      </div>
    );
  };
}

export type HarbourEventsFilterMode = "upcoming" | "past" | "all";

export interface HarbourEventsPageProps {
  events: readonly EnrichedHarbourEvent[];
  calendarEvents?: readonly EnrichedHarbourEvent[];
  monthParam?: string;
  pagination?: HarbourPaginationInfo;
  filters: {
    filter?: HarbourEventsFilterMode;
    upcoming?: boolean;
    date?: string;
    q?: string;
    affiliation?: string;
    tag?: string;
  };
}

export function HarbourEventsPage(handle: Handle<HarbourEventsPageProps>) {
  return () => {
    const props = handle.props;
    const filterMode: HarbourEventsFilterMode =
      props.filters.filter ??
      (props.filters.upcoming ? "upcoming" : "upcoming");
    const dateFilter = props.filters.date;
    const dateLabel = dateFilter ? formatDateKeyLong(dateFilter) : null;
    const searchQuery = props.filters.q;
    const calendarEvents = props.calendarEvents ?? props.events;

    const filterHref = (mode: HarbourEventsFilterMode) =>
      buildQueryUrl("/events", {
        filter: mode,
        q: searchQuery,
        affiliation: props.filters.affiliation,
        tag: props.filters.tag,
        month: props.monthParam,
      });

    const emptyMessage = searchQuery
      ? "No events match your search."
      : dateLabel
        ? `No events on ${dateLabel}.`
        : filterMode === "upcoming"
          ? "No upcoming events at the moment."
          : filterMode === "past"
            ? "No past events found."
            : "No events listed yet.";

    return (
      <HarbourShell
        title="Tech Events in St. John's, NL | Silicon Harbour"
        active="events"
      >
        <div mix={[twoColGridStyles]}>
          <div mix={[mainColStyles]}>
            <div style="display:flex;flex-direction:column;gap:1rem">
              <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:1rem">
                <div>
                  <h1 mix={[pageTitleStyles]}>Events</h1>
                  <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
                    Tech events in the community
                  </p>
                </div>
                <div style="display:flex;gap:1rem;font-size:0.875rem">
                  <a href="/calendar.ics" mix={[footerLinkStyles]}>
                    ICS
                  </a>
                  <a href="/rss/events.xml" mix={[footerLinkStyles]}>
                    RSS
                  </a>
                </div>
              </div>

              <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
                <a
                  href={filterHref("upcoming")}
                  mix={[
                    chipLinkStyles,
                    filterMode === "upcoming" && !dateFilter
                      ? chipActiveStyles
                      : undefined,
                  ]}
                >
                  Upcoming
                </a>
                <a
                  href={filterHref("past")}
                  mix={[
                    chipLinkStyles,
                    filterMode === "past" && !dateFilter
                      ? chipActiveStyles
                      : undefined,
                  ]}
                >
                  Past
                </a>
                <a
                  href={filterHref("all")}
                  mix={[
                    chipLinkStyles,
                    filterMode === "all" && !dateFilter
                      ? chipActiveStyles
                      : undefined,
                  ]}
                >
                  All
                </a>
                {dateFilter && dateLabel ? (
                  <span mix={[chipLinkStyles, chipActiveStyles]}>
                    <span>{dateLabel}</span>
                    <a
                      href={filterHref(filterMode)}
                      title="Clear date filter"
                      aria-label="Clear date filter"
                      style="color:inherit;text-decoration:none;display:inline-flex;align-items:center;opacity:0.85"
                    >
                      ×
                    </a>
                  </span>
                ) : null}
              </div>

              <form method="get" action="/events" mix={[searchBarStyles]}>
                <input type="hidden" name="filter" value={filterMode} />
                {dateFilter ? (
                  <input type="hidden" name="date" value={dateFilter} />
                ) : null}
                {props.monthParam ? (
                  <input type="hidden" name="month" value={props.monthParam} />
                ) : null}
                {props.filters.affiliation ? (
                  <input
                    type="hidden"
                    name="affiliation"
                    value={props.filters.affiliation}
                  />
                ) : null}
                <Input
                  name="q"
                  value={searchQuery ?? ""}
                  placeholder="Search events..."
                  style="flex:1 1 16rem"
                />
                <Button type="submit" variant="primary">
                  Search
                </Button>
                {searchQuery ? (
                  <a
                    href={buildQueryUrl("/events", {
                      filter: filterMode,
                      date: dateFilter,
                      month: props.monthParam,
                      affiliation: props.filters.affiliation,
                    })}
                    mix={[chipLinkStyles]}
                  >
                    Clear
                  </a>
                ) : null}
              </form>

              {searchQuery || dateLabel ? (
                <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                  {props.pagination?.total ?? props.events.length} event
                  {(props.pagination?.total ?? props.events.length) === 1
                    ? ""
                    : "s"}
                  {searchQuery ? ` matching "${searchQuery}"` : ""}
                  {dateLabel ? ` on ${dateLabel}` : ""}
                </p>
              ) : null}
            </div>

            <HarbourPaginationBar info={props.pagination} placement="top" />

            {props.events.length > 0 ? (
              <div mix={[twoUpCardsStyles]}>
                {props.events.map((ev) => (
                  <EventTile key={ev.event_id} event={ev} />
                ))}
              </div>
            ) : (
              <p style="margin:0;color:var(--hui-muted)">{emptyMessage}</p>
            )}
            <HarbourPaginationBar info={props.pagination} />
          </div>

          <aside mix={[sidebarStyles]}>
            <div mix={[calendarBorderedWrapStyles]}>
              <MiniCalendar
                events={calendarEvents}
                monthParam={
                  props.monthParam ??
                  (dateFilter ? dateFilter.slice(0, 7) : undefined)
                }
                basePath="/events"
                alwaysFilterByDate
                preserveParams={{
                  filter: filterMode,
                  q: searchQuery,
                }}
              />
            </div>
          </aside>
        </div>
      </HarbourShell>
    );
  };
}

export function HarbourEventDetailPage(
  handle: Handle<{
    event: EnrichedHarbourEvent;
    allEntities?: readonly EnrichedHarbourEntity[];
  }>,
) {
  return () => {
    const props = handle.props;
    const { event } = props;
    const lookup = buildEntityLookup(props.allEntities);
    const cover = resolveImageSrc(event.cover_r2_key);
    const icon = resolveImageSrc(event.icon_r2_key);
    const isRecurring = Boolean(event.recurrence_rule);
    const recDesc = describeRecurrence(event.recurrence_rule);
    const occurrences = isRecurring
      ? upcomingRecurringOccurrences(event, 4)
      : [];
    const externalUrl = normalizeExternalHref(event.event_url);
    const externalHost = externalUrl ? externalHostname(externalUrl) : null;

    // Resolve comma-separated organizers (e.g. "Org Name, Jack Harrhy") to directory links
    const organizerTokens = (event.organizer_name ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name, idx) => {
        const matched =
          lookupEntityRef(name, lookup) ??
          (idx === 0 && event.organizer_slug
            ? lookupEntityRef(event.organizer_slug, lookup)
            : undefined);
        return {
          name: matched?.entity_name ?? name,
          href: matched
            ? entityDetailHref(matched)
            : idx === 0 && event.organizer_slug
              ? `/directory/${event.organizer_slug}`
              : null,
        };
      });

    return (
      <HarbourShell
        title={`${event.event_title} | Silicon Harbour`}
        active="events"
      >
        <div style="display:flex;flex-direction:column;gap:1.5rem">
          {cover ? (
            <div style="max-width:56rem;width:100%;margin:0 auto">
              <div mix={[bannerCoverWrapStyles]}>
                <img
                  src={cover}
                  alt={event.event_title}
                  mix={[eventCoverImgStyles]}
                />
              </div>
            </div>
          ) : null}

          <article
            style={`max-width:60ch;width:100%;margin:${cover ? "-3rem auto 0" : "0 auto"};position:relative;z-index:2;display:flex;flex-direction:column;gap:1.5rem`}
          >
            <div
              mix={[cardOutlineStyles]}
              style="padding:1.25rem;display:flex;flex-direction:column;gap:1rem;background:var(--hui-surface)"
            >
              <div style="display:flex;align-items:flex-start;gap:1rem">
                {icon ? (
                  <div style="width:5rem;height:5rem;flex-shrink:0;overflow:hidden">
                    <img src={icon} alt="" mix={[avatarImgStyles]} />
                  </div>
                ) : null}
                <div style="flex:1;min-width:0">
                  <h1 mix={[pageTitleStyles]}>{event.event_title}</h1>
                  {organizerTokens.length > 0 ? (
                    <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
                      Organized by{" "}
                      {organizerTokens.map((org, idx) => (
                        <span key={`${org.name}-${idx}`}>
                          {idx > 0 ? ", " : null}
                          {org.href ? (
                            <a href={org.href} mix={[inlineWikiLinkStyles]}>
                              {org.name}
                            </a>
                          ) : (
                            <span>{org.name}</span>
                          )}
                        </span>
                      ))}
                    </p>
                  ) : null}
                  {event.tags.length > 0 ? (
                    <div style="margin-top:0.5rem;display:flex;flex-wrap:wrap;gap:0.4rem">
                      {event.tags.map((t) => (
                        <span key={t} mix={[tagPillStyles]}>
                          {t}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>

              {isRecurring && recDesc ? (
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem">
                  <span style="display:inline-flex;align-items:center;gap:0.35rem;padding:0.25rem 0.6rem;background:var(--hui-selected-surface);color:var(--hui-ink);font-size:0.875rem;font-weight:500">
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    <span>Recurring Event</span>
                  </span>
                  <span style="font-size:0.9375rem">{recDesc}</span>
                </div>
              ) : null}

              <div style="display:flex;gap:0.5rem;align-items:baseline;font-size:0.9375rem">
                <span style="color:var(--hui-muted);flex-shrink:0">When:</span>
                <div style="display:flex;flex-direction:column;gap:0.25rem">
                  {isRecurring ? (
                    occurrences.length > 0 ? (
                      <>
                        {occurrences.slice(0, 3).map((occ) => (
                          <div key={occ.dateKey} style="font-weight:600">
                            {occ.fullLabel}
                          </div>
                        ))}
                        {occurrences.length > 3 ? (
                          <span style="color:var(--hui-muted)">…</span>
                        ) : null}
                      </>
                    ) : (
                      <span style="color:var(--hui-muted)">
                        No upcoming dates scheduled
                      </span>
                    )
                  ) : (
                    <div style="font-weight:600">
                      {formatOneOffDetailWhen(event)}
                    </div>
                  )}
                </div>
              </div>

              {event.event_location ? (
                <div style="display:flex;gap:0.5rem;align-items:baseline;font-size:0.9375rem">
                  <span style="color:var(--hui-muted);flex-shrink:0">
                    Where:
                  </span>
                  <span style="font-weight:600">{event.event_location}</span>
                </div>
              ) : null}

              {externalUrl ? (
                <div>
                  <a
                    href={externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    mix={[primaryCtaButtonStyles]}
                  >
                    <span>View event on {externalHost}</span>
                    <ExternalLinkIcon />
                  </a>
                </div>
              ) : null}
            </div>

            {event.event_description ? (
              <HarbourRichText raw={event.event_description} lookup={lookup} />
            ) : null}

            <div>
              <a
                href="/events"
                mix={[footerLinkStyles]}
                style="font-size:0.875rem"
              >
                ← Back to Events
              </a>
            </div>
          </article>
        </div>
      </HarbourShell>
    );
  };
}
