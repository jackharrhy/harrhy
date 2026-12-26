import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
} from "../../orbs/harbour/store/index.ts";
import {
  EventTile,
  FeaturedEventTile,
  MiniCalendar,
  RecurringEventTile,
} from "./events.tsx";
import {
  buildNewsEntityLogoMatcher,
  cleanWikiText,
  entityDetailHref,
  normalizeExternalHref,
  resolveImageSrc,
  resolveNewsSourceIcon,
  resolveNewsSourceLabel,
} from "./helpers.ts";
import { NewsMetaLine } from "./news.tsx";
import { HarbourShell, OrgLogo, WorkplaceBadge } from "./shell.tsx";
import {
  cardOutlineStyles,
  clampTwoLinesStyles,
  ctaBoxStyles,
  eventCoverImgStyles,
  eventCoverTintStyles,
  featuredListWrapStyles,
  footerLinkStyles,
  fourUpLogosStyles,
  jobRowLinkStyles,
  logoTileLinkStyles,
  mainColStyles,
  newsEntityLogoTileStyles,
  newsFallbackTileStyles,
  newsRowLinkStyles,
  newsThumbWrapStyles,
  sectionHeaderStyles,
  sectionHeadingStyles,
  sidebarStyles,
  twoColGridStyles,
  twoUpCardsStyles,
  viewAllLinkStyles,
} from "./styles.ts";

export interface HarbourHomeProps {
  counts: {
    jobs: number;
    entities: number;
    upcomingEvents: number;
    news: number;
  };
  latestJobs: readonly EnrichedHarbourJob[];
  upcomingEvents: readonly EnrichedHarbourEvent[];
  calendarEvents?: readonly EnrichedHarbourEvent[];
  recentNews: readonly EnrichedHarbourNews[];
  allEntities?: readonly EnrichedHarbourEntity[];
  featuredCompanies: readonly EnrichedHarbourEntity[];
  featuredProjects?: readonly EnrichedHarbourEntity[];
  monthParam?: string;
}

export function HarbourHomePage(handle: Handle<HarbourHomeProps>) {
  return () => {
    const props = handle.props;
    const matchNewsEntityLogo = buildNewsEntityLogoMatcher(props.allEntities);
    const nowMs = Date.now();
    const weekAheadMs = nowMs + 7 * 86_400_000;
    const oneOffUpcoming = props.upcomingEvents.filter(
      (ev) => !ev.recurrence_rule,
    );
    const recurringEvents = props.upcomingEvents.filter((ev) =>
      Boolean(ev.recurrence_rule),
    );
    const thisWeekEvents = oneOffUpcoming.filter(
      (ev) => ev.starts_at <= weekAheadMs,
    );
    const thisWeekIds = new Set(thisWeekEvents.map((e) => e.event_id));
    const futureOneOffs = oneOffUpcoming.filter(
      (ev) => !thisWeekIds.has(ev.event_id),
    );
    const calendarEvents = props.calendarEvents ?? props.upcomingEvents;
    const featuredProjects = props.featuredProjects ?? [];

    return (
      <HarbourShell
        title="Silicon Harbour | St. John's Tech Jobs, Events and Companies"
        active="home"
      >
        <div mix={[twoColGridStyles]}>
          <div mix={[mainColStyles]}>
            {/* This Week — featured overlapping cover card (max-w-75% on desktop) */}
            {thisWeekEvents.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:1rem">
                <h2 mix={[sectionHeadingStyles]}>This Week</h2>
                <div mix={[featuredListWrapStyles]}>
                  {thisWeekEvents.slice(0, 3).map((ev) => (
                    <FeaturedEventTile key={ev.event_id} event={ev} />
                  ))}
                </div>
              </section>
            ) : null}

            {/* Upcoming Events — one-off cards first, then hairline divider + Recurring stacked cards */}
            {futureOneOffs.length > 0 || recurringEvents.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:1rem">
                <div mix={[sectionHeaderStyles]}>
                  <h2 mix={[sectionHeadingStyles]}>Upcoming Events</h2>
                  <a href="/events" mix={[viewAllLinkStyles]}>
                    View all
                  </a>
                </div>
                {futureOneOffs.length > 0 ? (
                  <div mix={[twoUpCardsStyles]}>
                    {futureOneOffs.slice(0, 4).map((ev) => (
                      <EventTile key={ev.event_id} event={ev} showStatus />
                    ))}
                  </div>
                ) : null}
                {recurringEvents.length > 0 ? (
                  <div
                    style={
                      futureOneOffs.length > 0
                        ? "border-top:1px solid color-mix(in oklab, var(--hui-border) 55%, transparent);padding-top:1rem;display:flex;flex-direction:column;gap:0.75rem"
                        : "display:flex;flex-direction:column;gap:0.75rem"
                    }
                  >
                    <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                      Recurring
                    </h3>
                    <div mix={[twoUpCardsStyles]}>
                      {recurringEvents.slice(0, 6).map((ev) => (
                        <RecurringEventTile key={ev.event_id} event={ev} />
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
            ) : thisWeekEvents.length === 0 ? (
              <div
                mix={[cardOutlineStyles]}
                style="padding:3rem;text-align:center"
              >
                <h2 mix={[sectionHeadingStyles]}>No upcoming events</h2>
                <p style="margin:0.5rem 0 0;color:var(--hui-muted);font-size:0.875rem">
                  Check back soon for new events!
                </p>
              </div>
            ) : null}

            {/* Latest News — uniform cards with publication iconography + cover/company logo */}
            {props.recentNews.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:1rem">
                <div mix={[sectionHeaderStyles]}>
                  <h2 mix={[sectionHeadingStyles]}>Latest News</h2>
                  <a href="/news" mix={[viewAllLinkStyles]}>
                    View all
                  </a>
                </div>
                <div style="display:flex;flex-direction:column;gap:0.75rem">
                  {props.recentNews.slice(0, 3).map((item) => {
                    const thumb = resolveImageSrc(item.cover_r2_key);
                    const mentionedEntity = thumb
                      ? null
                      : matchNewsEntityLogo(item);
                    const sourceIcon = resolveNewsSourceIcon(item);
                    const sourceLabel = resolveNewsSourceLabel(item);
                    const extHref = normalizeExternalHref(item.news_url);
                    return (
                      <a
                        key={item.news_id}
                        href={extHref ?? `/news/${item.news_slug}`}
                        target={extHref ? "_blank" : undefined}
                        rel={extHref ? "noopener noreferrer" : undefined}
                        mix={[newsRowLinkStyles]}
                      >
                        {thumb ? (
                          <div mix={[newsThumbWrapStyles]}>
                            <img
                              src={thumb}
                              alt=""
                              loading="lazy"
                              mix={[eventCoverImgStyles]}
                            />
                            <div mix={[eventCoverTintStyles]} />
                          </div>
                        ) : mentionedEntity ? (
                          <div
                            mix={[newsEntityLogoTileStyles]}
                            title={mentionedEntity.name}
                          >
                            <img
                              src={mentionedEntity.logo}
                              alt={mentionedEntity.name}
                              loading="lazy"
                              style="max-width:100%;max-height:100%;object-fit:contain"
                            />
                          </div>
                        ) : (
                          <div mix={[newsFallbackTileStyles]}>
                            {sourceIcon ? (
                              <img
                                src={sourceIcon}
                                alt=""
                                loading="lazy"
                                style="width:2rem;height:2rem;object-fit:contain"
                              />
                            ) : null}
                            {sourceLabel ? (
                              <span style="font-size:0.72rem;font-weight:600;color:var(--hui-muted);text-align:center;line-height:1.2">
                                {sourceLabel}
                              </span>
                            ) : null}
                          </div>
                        )}
                        <div style="display:flex;flex-direction:column;justify-content:center;gap:0.3rem;flex:1;min-width:0">
                          <NewsMetaLine item={item} />
                          <h3 style="margin:0;font-weight:600;font-size:1.05rem;line-height:1.35">
                            {item.news_title}
                          </h3>
                          {item.news_excerpt ? (
                            <p
                              mix={[clampTwoLinesStyles]}
                              style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.45"
                            >
                              {cleanWikiText(item.news_excerpt)}
                            </p>
                          ) : null}
                        </div>
                      </a>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* Companies Grid */}
            {props.featuredCompanies.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:1rem">
                <div mix={[sectionHeaderStyles]}>
                  <h2 mix={[sectionHeadingStyles]}>Companies</h2>
                  <a href="/directory/companies" mix={[viewAllLinkStyles]}>
                    View all
                  </a>
                </div>
                <div mix={[fourUpLogosStyles]}>
                  {props.featuredCompanies.slice(0, 4).map((company) => (
                    <a
                      key={company.entity_id}
                      href={entityDetailHref(company)}
                      mix={[logoTileLinkStyles]}
                    >
                      <OrgLogo
                        name={company.entity_name}
                        logo={company.entity_logo_r2_key}
                      />
                      <span
                        mix={[clampTwoLinesStyles]}
                        style="font-size:0.875rem;font-weight:500;text-align:center;line-height:1.3"
                      >
                        {company.entity_name}
                      </span>
                    </a>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Projects Grid (shown when projects exist) */}
            {featuredProjects.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:1rem">
                <div mix={[sectionHeaderStyles]}>
                  <h2 mix={[sectionHeadingStyles]}>Projects</h2>
                  <a href="/directory/projects" mix={[viewAllLinkStyles]}>
                    View all
                  </a>
                </div>
                <div mix={[fourUpLogosStyles]}>
                  {featuredProjects.slice(0, 4).map((project) => (
                    <a
                      key={project.entity_id}
                      href={entityDetailHref(project)}
                      mix={[logoTileLinkStyles]}
                    >
                      <OrgLogo
                        name={project.entity_name}
                        logo={project.entity_logo_r2_key}
                      />
                      <span
                        mix={[clampTwoLinesStyles]}
                        style="font-size:0.875rem;font-weight:500;text-align:center;line-height:1.3"
                      >
                        {project.entity_name}
                      </span>
                    </a>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Active Jobs */}
            {props.latestJobs.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:1rem">
                <div mix={[sectionHeaderStyles]}>
                  <h2 mix={[sectionHeadingStyles]}>Jobs</h2>
                  <a href="/jobs" mix={[viewAllLinkStyles]}>
                    View all
                  </a>
                </div>
                <div style="display:flex;flex-direction:column;gap:0.75rem">
                  {props.latestJobs.slice(0, 4).map((job) => {
                    const jobHref = normalizeExternalHref(job.job_url);
                    return (
                      <a
                        key={job.job_id}
                        href={
                          jobHref ||
                          `/jobs?entity=${encodeURIComponent(job.entity_slug)}`
                        }
                        target={jobHref ? "_blank" : undefined}
                        rel={jobHref ? "noopener noreferrer" : undefined}
                        mix={[cardOutlineStyles, jobRowLinkStyles]}
                      >
                        <div style="display:flex;align-items:center;gap:1rem;min-width:0">
                          <OrgLogo
                            name={job.entity_name || job.job_title}
                            logo={job.entity_logo_r2_key}
                            size="sm"
                          />
                          <div style="display:flex;flex-direction:column;gap:0.15rem;min-width:0">
                            <h3 style="margin:0;font-weight:600;font-size:0.95rem">
                              {job.job_title}
                            </h3>
                            <span style="font-size:0.875rem;color:var(--hui-muted)">
                              {job.entity_name}
                              {job.department ? ` · ${job.department}` : ""}
                            </span>
                          </div>
                        </div>
                        <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
                          <WorkplaceBadge workplaceType={job.workplace_type} />
                        </div>
                      </a>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>

          {/* Right Sidebar — MiniCalendar + Jack's clean Stay in the loop card */}
          <aside mix={[sidebarStyles]}>
            <MiniCalendar
              events={calendarEvents}
              monthParam={props.monthParam}
              basePath="/"
            />
            <div mix={[ctaBoxStyles]}>
              <div style="font-weight:600;font-size:0.9375rem">
                Stay in the loop
              </div>
              <p style="margin:0;font-size:0.8125rem;color:var(--hui-muted);line-height:1.45">
                Follow St. John&apos;s &amp; NL tech events, jobs, and news via
                calendar subscriptions and RSS feeds.
              </p>
              <div style="display:flex;flex-direction:column;gap:0.35rem;font-size:0.8125rem">
                <a
                  href="/stay-connected"
                  mix={[footerLinkStyles]}
                  style="font-weight:500;color:var(--hui-ink)"
                >
                  Calendar &amp; RSS feeds →
                </a>
                <a
                  href="/stay-connected#newsletter"
                  mix={[footerLinkStyles]}
                  style="font-size:0.75rem"
                >
                  Newsletter coming soon
                </a>
              </div>
            </div>
          </aside>
        </div>
      </HarbourShell>
    );
  };
}
