import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Input,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { harbourTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import type {
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  EnrichedHarbourOrg,
  HarbourPersonRow,
  HarbourProjectRow,
} from "../orbs/harbour-store.ts";

type HarbourNavSection = "home" | "jobs" | "events" | "directory" | "news";

const NAV_ITEMS: ReadonlyArray<{
  id: HarbourNavSection;
  label: string;
  href: string;
}> = [
  { id: "jobs", label: "Jobs", href: "/jobs" },
  { id: "events", label: "Events", href: "/events" },
  { id: "directory", label: "Directory", href: "/directory" },
  { id: "news", label: "News", href: "/news" },
];

const ORG_KINDS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All" },
  { value: "company", label: "Companies" },
  { value: "group", label: "Groups" },
  { value: "education", label: "Education" },
  { value: "partner", label: "Partners" },
];

const shellBodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  WebkitFontSmoothing: "antialiased",
});

const containerStyles = css({
  width: "min(68rem, 100%)",
  margin: "0 auto",
  padding: `${space(2.5)} ${space(2.5)} ${space(6)}`,
  boxSizing: "border-box",
  "@media (max-width: 720px)": {
    padding: `${space(1.75)} ${space(1.5)} ${space(4)}`,
  },
});

const mastheadStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: `${space(1.5)} ${space(3)}`,
  paddingBottom: space(2),
  borderBottom: `2px solid ${tokens.ink}`,
});

const brandBlockStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  gap: `${space(0.5)} ${space(1.75)}`,
});

const brandLinkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontSize: "1.35rem",
  fontWeight: 800,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  lineHeight: 1.1,
  "&:hover": {
    color: tokens.accent,
  },
});

const brandTaglineStyles = css({
  fontSize: "0.8125rem",
  color: tokens.muted,
  letterSpacing: "0.02em",
});

const navListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(0.5),
});

const navLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `${space(0.5)} ${space(1.25)}`,
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.875rem",
  fontWeight: 600,
  letterSpacing: "0.02em",
  border: `1px solid transparent`,
  "&:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.border,
  },
});

const navLinkActiveStyles = css({
  background: tokens.ink,
  color: tokens.onAccent,
  borderColor: tokens.ink,
  "&:hover": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
  },
});

const mainStyles = css({
  paddingTop: space(3),
  display: "flex",
  flexDirection: "column",
  gap: space(4),
});

const pageHeaderStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-end",
  justifyContent: "space-between",
  gap: `${space(1.25)} ${space(2)}`,
  paddingBottom: space(1.5),
  borderBottom: `1px solid ${tokens.border}`,
});

const pageTitleStyles = css({
  margin: 0,
  fontSize: "clamp(1.75rem, 3.2vw, 2.35rem)",
  fontWeight: 800,
  letterSpacing: "-0.025em",
  lineHeight: 1.08,
});

const pageSubtitleStyles = css({
  margin: `${space(0.75)} 0 0`,
  fontSize: "0.9375rem",
  color: tokens.muted,
  maxWidth: "56ch",
});

const summaryStripStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  borderTop: `1px solid ${tokens.ink}`,
  borderBottom: `1px solid ${tokens.ink}`,
  "@media (max-width: 720px)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
});

const summaryCellStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  padding: `${space(1.75)} ${space(2)}`,
  textDecoration: "none",
  color: tokens.ink,
  borderRight: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderRight: "none",
  },
  "&:hover": {
    background: tokens.hoverSurface,
  },
  "@media (max-width: 720px)": {
    padding: `${space(1.25)} ${space(1.5)}`,
    borderBottom: `1px solid ${tokens.border}`,
    "&:nth-child(2n)": {
      borderRight: "none",
    },
    "&:nth-last-child(-n+2)": {
      borderBottom: "none",
    },
  },
});

const summaryNumberStyles = css({
  fontSize: "clamp(1.75rem, 3vw, 2.5rem)",
  fontWeight: 800,
  letterSpacing: "-0.03em",
  lineHeight: 1,
  fontVariantNumeric: "tabular-nums",
});

const summaryLabelStyles = css({
  fontSize: "0.75rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: tokens.muted,
});

const sectionHeaderStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: space(1),
  paddingBottom: space(1),
  borderBottom: `2px solid ${tokens.ink}`,
});

const sectionHeadingStyles = css({
  margin: 0,
  fontSize: "0.875rem",
  fontWeight: 800,
  textTransform: "uppercase",
  letterSpacing: "0.1em",
});

const sectionLinkStyles = css({
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: tokens.ink,
  textDecoration: "none",
  "&:hover": {
    textDecoration: "underline",
  },
});

const filterBarStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  padding: `${space(1.75)} ${space(2)}`,
  background: tokens.elevated,
  border: `1px solid ${tokens.border}`,
});

const filterRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: `${space(0.75)} ${space(1)}`,
});

const filterGroupLabelStyles = css({
  fontSize: "0.6875rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.09em",
  color: tokens.muted,
  minWidth: "5.5rem",
});

const pillLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `${space(0.375)} ${space(1)}`,
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: tokens.ink,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  lineHeight: 1.2,
  "&:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.ink,
  },
});

const pillLinkActiveStyles = css({
  background: tokens.ink,
  color: tokens.onAccent,
  borderColor: tokens.ink,
  "&:hover": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
  },
});

const searchFormStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1),
  "& select": {
    height: tokens.control.height,
    padding: `0 ${space(1.25)}`,
    background: tokens.surface,
    color: tokens.ink,
    border: `1px solid ${tokens.control.border}`,
    borderRadius: 0,
    fontFamily: tokens.font.ui,
    fontSize: "0.875rem",
  },
});

const searchInputStyles = css({
  flex: "1 1 14rem",
  minWidth: "10rem",
  background: tokens.surface,
});

const ledgerListStyles = css({
  listStyle: "none",
  margin: 0,
  padding: 0,
  borderTop: `1px solid ${tokens.border}`,
});

const ledgerRowStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "start",
  gap: `${space(1)} ${space(2)}`,
  padding: `${space(1.5)} 0`,
  borderBottom: `1px solid ${tokens.border}`,
  "@media (max-width: 720px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const rowTitleLinkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "1.0625rem",
  fontWeight: 700,
  letterSpacing: "-0.01em",
  lineHeight: 1.3,
  "&:hover": {
    color: tokens.accent,
    textDecoration: "underline",
  },
});

const rowTitleTextStyles = css({
  fontSize: "1.0625rem",
  fontWeight: 700,
  letterSpacing: "-0.01em",
  lineHeight: 1.3,
});

const metaLineStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: `${space(0.375)} ${space(1)}`,
  fontSize: "0.875rem",
  color: tokens.muted,
});

const orgLinkStyles = css({
  color: tokens.ink,
  fontWeight: 600,
  textDecoration: "none",
  "&:hover": {
    textDecoration: "underline",
  },
});

const rowAsideStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
  gap: space(0.75),
  textAlign: "right",
  "@media (max-width: 720px)": {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    textAlign: "left",
  },
});

const tabularDateStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.muted,
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
});

const chipLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `2px ${space(0.75)}`,
  fontSize: "0.75rem",
  fontWeight: 600,
  color: tokens.selectedInk,
  background: tokens.selectedSurface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  lineHeight: 1.35,
  "&:hover": {
    borderColor: tokens.ink,
  },
});

const tagChipStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `2px ${space(0.625)}`,
  fontSize: "0.75rem",
  fontFamily: tokens.font.mono,
  color: tokens.muted,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  lineHeight: 1.35,
  "&:hover": {
    color: tokens.ink,
    borderColor: tokens.ink,
  },
});

const twoColGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(3.5),
  "@media (max-width: 820px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const directoryGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  borderTop: `1px solid ${tokens.border}`,
  borderLeft: `1px solid ${tokens.border}`,
  "@media (max-width: 720px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const directoryCellStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.875),
  padding: `${space(1.75)} ${space(2)}`,
  borderRight: `1px solid ${tokens.border}`,
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.surface,
});

const emptyStateStyles = css({
  padding: `${space(3)} ${space(2)}`,
  border: `1px solid ${tokens.border}`,
  background: tokens.elevated,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: space(1.25),
});

const rssLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.5),
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  fontWeight: 600,
  color: tokens.ink,
  textDecoration: "none",
  padding: `${space(0.375)} ${space(0.875)}`,
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  "&:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.ink,
  },
});

const footerStyles = css({
  marginTop: space(5),
  paddingTop: space(2),
  borderTop: `2px solid ${tokens.ink}`,
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: `${space(1)} ${space(2)}`,
  fontSize: "0.8125rem",
  color: tokens.muted,
});

const footerLinksStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1.5),
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
});

const footerLinkStyles = css({
  color: tokens.muted,
  textDecoration: "none",
  "&:hover": {
    color: tokens.ink,
    textDecoration: "underline",
  },
});

const descriptionTextStyles = css({
  margin: 0,
  fontSize: "0.875rem",
  color: tokens.muted,
  lineHeight: 1.45,
});

function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return null;
}

function formatIsoDate(epochMs: number | null | undefined): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return "—";
  const d = new Date(epochMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatEventDateTime(epochMs: number | null | undefined): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return "TBA";
  const d = new Date(epochMs);
  const datePart = formatIsoDate(epochMs);
  const hours = String(d.getUTCHours()).padStart(2, "0");
  const mins = String(d.getUTCMinutes()).padStart(2, "0");
  if (hours === "00" && mins === "00") return datePart;
  return `${datePart} ${hours}:${mins} UTC`;
}

function buildHref(
  basePath: string,
  params: Record<string, string | undefined>,
): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value && value.trim()) {
      sp.set(key, value.trim());
    }
  }
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function partnerLabelMap(partners: readonly EnrichedHarbourOrg[]) {
  const map = new Map<string, string>();
  for (const partner of partners) {
    map.set(partner.org_slug, partner.org_name);
  }
  return map;
}

function HarbourDocument(
  handle: Handle<{
    title: string;
    active: HarbourNavSection;
    rssFeedHref?: string;
    rssFeedTitle?: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const { title, active, rssFeedHref, rssFeedTitle, children } = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{title}</title>
          {rssFeedHref && (
            <link
              rel="alternate"
              type="application/rss+xml"
              title={rssFeedTitle ?? "Silicon Harbour RSS"}
              href={rssFeedHref}
            />
          )}
        </head>
        <body mix={[themeStyles(harbourTheme), themeRoot, shellBodyStyles]}>
          <div mix={containerStyles}>
            <header mix={mastheadStyles}>
              <div mix={brandBlockStyles}>
                <a href="/" mix={brandLinkStyles}>
                  Silicon Harbour
                </a>
                <span mix={brandTaglineStyles}>
                  Newfoundland &amp; Labrador Tech Directory
                </span>
              </div>
              <nav aria-label="Primary" mix={navListStyles}>
                {NAV_ITEMS.map((item) => (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={active === item.id ? "page" : undefined}
                    mix={[
                      navLinkStyles,
                      active === item.id ? navLinkActiveStyles : undefined,
                    ]}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            </header>

            <main mix={mainStyles}>{children}</main>

            <footer mix={footerStyles}>
              <span>
                Silicon Harbour · Open tech directory for Newfoundland &amp;
                Labrador
              </span>
              <div mix={footerLinksStyles}>
                <a href="/api" mix={footerLinkStyles}>
                  /api
                </a>
                <a href="/api/jobs" mix={footerLinkStyles}>
                  /api/jobs
                </a>
                <a href="/rss/jobs.xml" mix={footerLinkStyles}>
                  /rss/jobs.xml
                </a>
                <a href="/mcp" mix={footerLinkStyles}>
                  /mcp
                </a>
              </div>
            </footer>
          </div>
        </body>
      </html>
    );
  };
}

function JobRow(
  handle: Handle<{
    job: EnrichedHarbourJob;
    partnerNames: ReadonlyMap<string, string>;
  }>,
) {
  return () => {
    const { job, partnerNames } = handle.props;
    const applyUrl = safeExternalUrl(job.job_url);
    return (
      <li mix={ledgerRowStyles}>
        <Stack>
          {applyUrl ? (
            <a
              href={applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              mix={rowTitleLinkStyles}
            >
              {job.job_title}
            </a>
          ) : (
            <span mix={rowTitleTextStyles}>{job.job_title}</span>
          )}
          <div mix={metaLineStyles}>
            <a
              href={buildHref("/jobs", { org: job.org_slug })}
              mix={orgLinkStyles}
            >
              {job.org_name}
            </a>
            {job.department && <span>· {job.department}</span>}
            {job.workplace_type && <span>· {job.workplace_type}</span>}
          </div>
          {(job.affiliations.length > 0 || job.tags.length > 0) && (
            <Inline>
              {job.affiliations.map((slug) => (
                <a
                  key={`aff-${slug}`}
                  href={buildHref("/jobs", { affiliation: slug })}
                  mix={chipLinkStyles}
                >
                  {partnerNames.get(slug) ?? slug}
                </a>
              ))}
              {job.tags.map((tag) => (
                <a
                  key={`tag-${tag}`}
                  href={buildHref("/jobs", { tag })}
                  mix={tagChipStyles}
                >
                  #{tag}
                </a>
              ))}
            </Inline>
          )}
        </Stack>
        <div mix={rowAsideStyles}>
          <span mix={tabularDateStyles}>{formatIsoDate(job.posted_at)}</span>
          {applyUrl && (
            <ButtonLink
              href={applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              variant="secondary"
            >
              Apply ↗
            </ButtonLink>
          )}
        </div>
      </li>
    );
  };
}

function EventRow(handle: Handle<{ event: EnrichedHarbourEvent }>) {
  return () => {
    const { event } = handle.props;
    const eventUrl = safeExternalUrl(event.event_url);
    return (
      <li mix={ledgerRowStyles}>
        <Stack>
          {eventUrl ? (
            <a
              href={eventUrl}
              target="_blank"
              rel="noopener noreferrer"
              mix={rowTitleLinkStyles}
            >
              {event.event_title}
            </a>
          ) : (
            <span mix={rowTitleTextStyles}>{event.event_title}</span>
          )}
          <div mix={metaLineStyles}>
            {event.organizer_name && (
              <span mix={orgLinkStyles}>{event.organizer_name}</span>
            )}
            {event.event_location && (
              <span>
                {event.organizer_name ? "· " : ""}
                {event.event_location}
              </span>
            )}
          </div>
          {event.tags.length > 0 && (
            <Inline>
              {event.tags.map((tag) => (
                <a
                  key={tag}
                  href={buildHref("/events", { tag })}
                  mix={tagChipStyles}
                >
                  #{tag}
                </a>
              ))}
            </Inline>
          )}
        </Stack>
        <div mix={rowAsideStyles}>
          <span mix={tabularDateStyles}>
            {formatEventDateTime(event.starts_at)}
          </span>
          {eventUrl && (
            <ButtonLink
              href={eventUrl}
              target="_blank"
              rel="noopener noreferrer"
              variant="quiet"
            >
              Details ↗
            </ButtonLink>
          )}
        </div>
      </li>
    );
  };
}

function NewsRow(handle: Handle<{ item: EnrichedHarbourNews }>) {
  return () => {
    const { item } = handle.props;
    const newsUrl = safeExternalUrl(item.news_url);
    return (
      <li mix={ledgerRowStyles}>
        <Stack>
          {newsUrl ? (
            <a
              href={newsUrl}
              target="_blank"
              rel="noopener noreferrer"
              mix={rowTitleLinkStyles}
            >
              {item.news_title}
            </a>
          ) : (
            <span mix={rowTitleTextStyles}>{item.news_title}</span>
          )}
          <div mix={metaLineStyles}>
            {item.org_name && <span mix={orgLinkStyles}>{item.org_name}</span>}
            <Badge>{item.news_kind}</Badge>
          </div>
          {item.tags.length > 0 && (
            <Inline>
              {item.tags.map((tag) => (
                <a
                  key={tag}
                  href={buildHref("/news", { tag })}
                  mix={tagChipStyles}
                >
                  #{tag}
                </a>
              ))}
            </Inline>
          )}
        </Stack>
        <div mix={rowAsideStyles}>
          <span mix={tabularDateStyles}>
            {formatIsoDate(item.published_at)}
          </span>
          {newsUrl && (
            <ButtonLink
              href={newsUrl}
              target="_blank"
              rel="noopener noreferrer"
              variant="quiet"
            >
              Read ↗
            </ButtonLink>
          )}
        </div>
      </li>
    );
  };
}

function AffiliationPills(
  handle: Handle<{
    partners: readonly EnrichedHarbourOrg[];
    activeAffiliation?: string;
    hrefFor: (affiliation: string | undefined) => string;
  }>,
) {
  return () => {
    const { partners, activeAffiliation, hrefFor } = handle.props;
    if (partners.length === 0) return null;
    return (
      <div mix={filterRowStyles}>
        <span mix={filterGroupLabelStyles}>Partner</span>
        <a
          href={hrefFor(undefined)}
          mix={[
            pillLinkStyles,
            !activeAffiliation ? pillLinkActiveStyles : undefined,
          ]}
        >
          All
        </a>
        {partners.map((partner) => {
          const isActive = activeAffiliation === partner.org_slug;
          return (
            <a
              key={partner.org_id}
              href={hrefFor(partner.org_slug)}
              mix={[
                pillLinkStyles,
                isActive ? pillLinkActiveStyles : undefined,
              ]}
            >
              {partner.org_name}
            </a>
          );
        })}
      </div>
    );
  };
}

export function renderHarbourHomePage(props: {
  counts: {
    jobs: number;
    organizations: number;
    upcomingEvents: number;
    news: number;
  };
  latestJobs: readonly EnrichedHarbourJob[];
  upcomingEvents: readonly EnrichedHarbourEvent[];
  recentNews: readonly EnrichedHarbourNews[];
  partners: readonly EnrichedHarbourOrg[];
}): RemixNode {
  const partnerNames = partnerLabelMap(props.partners);
  return (
    <HarbourDocument
      title="Silicon Harbour — Newfoundland & Labrador Tech Directory"
      active="home"
      rssFeedHref="/rss/jobs.xml"
      rssFeedTitle="Silicon Harbour Jobs"
    >
      <section aria-label="Directory summary" mix={summaryStripStyles}>
        <a href="/jobs" mix={summaryCellStyles}>
          <span mix={summaryNumberStyles}>{props.counts.jobs}</span>
          <span mix={summaryLabelStyles}>Published Jobs</span>
        </a>
        <a href="/directory" mix={summaryCellStyles}>
          <span mix={summaryNumberStyles}>{props.counts.organizations}</span>
          <span mix={summaryLabelStyles}>Organizations</span>
        </a>
        <a href="/events?upcoming=true" mix={summaryCellStyles}>
          <span mix={summaryNumberStyles}>{props.counts.upcomingEvents}</span>
          <span mix={summaryLabelStyles}>Upcoming Events</span>
        </a>
        <a href="/news" mix={summaryCellStyles}>
          <span mix={summaryNumberStyles}>{props.counts.news}</span>
          <span mix={summaryLabelStyles}>News Items</span>
        </a>
      </section>

      <section>
        <div mix={sectionHeaderStyles}>
          <h2 mix={sectionHeadingStyles}>Latest Jobs</h2>
          <a href="/jobs" mix={sectionLinkStyles}>
            View all jobs →
          </a>
        </div>
        {props.latestJobs.length > 0 ? (
          <ul mix={ledgerListStyles}>
            {props.latestJobs.map((job) => (
              <JobRow key={job.job_id} job={job} partnerNames={partnerNames} />
            ))}
          </ul>
        ) : (
          <div mix={emptyStateStyles}>
            <Text tone="muted">No published jobs yet.</Text>
          </div>
        )}
      </section>

      <div mix={twoColGridStyles}>
        <section>
          <div mix={sectionHeaderStyles}>
            <h2 mix={sectionHeadingStyles}>Upcoming Events</h2>
            <a href="/events" mix={sectionLinkStyles}>
              All events →
            </a>
          </div>
          {props.upcomingEvents.length > 0 ? (
            <ul mix={ledgerListStyles}>
              {props.upcomingEvents.map((ev) => (
                <EventRow key={ev.event_id} event={ev} />
              ))}
            </ul>
          ) : (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No upcoming events scheduled.</Text>
            </div>
          )}
        </section>

        <section>
          <div mix={sectionHeaderStyles}>
            <h2 mix={sectionHeadingStyles}>Recent News</h2>
            <a href="/news" mix={sectionLinkStyles}>
              All news →
            </a>
          </div>
          {props.recentNews.length > 0 ? (
            <ul mix={ledgerListStyles}>
              {props.recentNews.map((item) => (
                <NewsRow key={item.news_id} item={item} />
              ))}
            </ul>
          ) : (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No news items published yet.</Text>
            </div>
          )}
        </section>
      </div>
    </HarbourDocument>
  );
}

export function renderHarbourJobsPage(props: {
  jobs: readonly EnrichedHarbourJob[];
  partners: readonly EnrichedHarbourOrg[];
  organizations: readonly EnrichedHarbourOrg[];
  filters: {
    q?: string;
    affiliation?: string;
    org?: string;
    tag?: string;
  };
}): RemixNode {
  const { jobs, partners, organizations, filters } = props;
  const partnerNames = partnerLabelMap(partners);
  const rssHref = buildHref("/rss/jobs.xml", {
    affiliation: filters.affiliation,
  });
  const hasFilters = Boolean(
    filters.q || filters.affiliation || filters.org || filters.tag,
  );

  return (
    <HarbourDocument
      title="Jobs — Silicon Harbour"
      active="jobs"
      rssFeedHref={rssHref}
      rssFeedTitle="Silicon Harbour Jobs RSS"
    >
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>Jobs</h1>
          <p mix={pageSubtitleStyles}>
            {jobs.length} published {jobs.length === 1 ? "role" : "roles"}{" "}
            across Newfoundland &amp; Labrador
            {filters.affiliation
              ? ` · ${partnerNames.get(filters.affiliation) ?? filters.affiliation}`
              : ""}
            .
          </p>
        </div>
        <a href={rssHref} mix={rssLinkStyles}>
          RSS Feed ↗
        </a>
      </div>

      <section aria-label="Filter jobs" mix={filterBarStyles}>
        <AffiliationPills
          partners={partners}
          activeAffiliation={filters.affiliation}
          hrefFor={(aff) =>
            buildHref("/jobs", {
              affiliation: aff,
              q: filters.q,
              org: filters.org,
              tag: filters.tag,
            })
          }
        />

        <form method="get" action="/jobs" mix={searchFormStyles}>
          {filters.affiliation && (
            <input
              type="hidden"
              name="affiliation"
              value={filters.affiliation}
            />
          )}
          <Input
            type="search"
            name="q"
            value={filters.q ?? ""}
            placeholder="Search role, company, or department..."
            aria-label="Search jobs"
            mix={searchInputStyles}
          />
          <select name="org" aria-label="Filter by organization">
            <option value="">All organizations</option>
            {organizations.map((org) => (
              <option
                key={org.org_id}
                value={org.org_slug}
                selected={filters.org === org.org_slug}
              >
                {org.org_name}
              </option>
            ))}
          </select>
          <Input
            type="text"
            name="tag"
            value={filters.tag ?? ""}
            placeholder="Tag (e.g. rust)"
            aria-label="Filter by tag"
          />
          <Button type="submit" variant="primary">
            Filter
          </Button>
          {hasFilters && (
            <ButtonLink href="/jobs" variant="quiet">
              Reset
            </ButtonLink>
          )}
        </form>
      </section>

      {jobs.length > 0 ? (
        <ul mix={ledgerListStyles}>
          {jobs.map((job) => (
            <JobRow key={job.job_id} job={job} partnerNames={partnerNames} />
          ))}
        </ul>
      ) : (
        <div mix={emptyStateStyles}>
          <Text>No published jobs match the current filters.</Text>
          {hasFilters && (
            <ButtonLink href="/jobs" variant="secondary">
              Clear all filters
            </ButtonLink>
          )}
        </div>
      )}
    </HarbourDocument>
  );
}

export function renderHarbourEventsPage(props: {
  events: readonly EnrichedHarbourEvent[];
  partners: readonly EnrichedHarbourOrg[];
  filters: {
    upcoming: boolean;
    affiliation?: string;
    tag?: string;
  };
}): RemixNode {
  const { events, partners, filters } = props;
  const rssHref = buildHref("/rss/events.xml", {
    upcoming: filters.upcoming ? "true" : undefined,
    affiliation: filters.affiliation,
  });
  const hasFilters = Boolean(
    filters.upcoming || filters.affiliation || filters.tag,
  );

  return (
    <HarbourDocument
      title="Events — Silicon Harbour"
      active="events"
      rssFeedHref={rssHref}
      rssFeedTitle="Silicon Harbour Events RSS"
    >
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>Events</h1>
          <p mix={pageSubtitleStyles}>
            {events.length} {filters.upcoming ? "upcoming " : ""}community{" "}
            {events.length === 1 ? "event" : "events"}.
          </p>
        </div>
        <a href={rssHref} mix={rssLinkStyles}>
          RSS Feed ↗
        </a>
      </div>

      <section aria-label="Filter events" mix={filterBarStyles}>
        <div mix={filterRowStyles}>
          <span mix={filterGroupLabelStyles}>Window</span>
          <a
            href={buildHref("/events", {
              upcoming: "true",
              affiliation: filters.affiliation,
              tag: filters.tag,
            })}
            mix={[
              pillLinkStyles,
              filters.upcoming ? pillLinkActiveStyles : undefined,
            ]}
          >
            Upcoming
          </a>
          <a
            href={buildHref("/events", {
              affiliation: filters.affiliation,
              tag: filters.tag,
            })}
            mix={[
              pillLinkStyles,
              !filters.upcoming ? pillLinkActiveStyles : undefined,
            ]}
          >
            All
          </a>
        </div>

        <AffiliationPills
          partners={partners}
          activeAffiliation={filters.affiliation}
          hrefFor={(aff) =>
            buildHref("/events", {
              upcoming: filters.upcoming ? "true" : undefined,
              affiliation: aff,
              tag: filters.tag,
            })
          }
        />

        <form method="get" action="/events" mix={searchFormStyles}>
          {filters.upcoming && (
            <input type="hidden" name="upcoming" value="true" />
          )}
          {filters.affiliation && (
            <input
              type="hidden"
              name="affiliation"
              value={filters.affiliation}
            />
          )}
          <Input
            type="text"
            name="tag"
            value={filters.tag ?? ""}
            placeholder="Filter by tag..."
            aria-label="Filter events by tag"
          />
          <Button type="submit" variant="primary">
            Filter
          </Button>
          {hasFilters && (
            <ButtonLink href="/events" variant="quiet">
              Reset
            </ButtonLink>
          )}
        </form>
      </section>

      {events.length > 0 ? (
        <ul mix={ledgerListStyles}>
          {events.map((ev) => (
            <EventRow key={ev.event_id} event={ev} />
          ))}
        </ul>
      ) : (
        <div mix={emptyStateStyles}>
          <Text>No events match the current filters.</Text>
          {hasFilters && (
            <ButtonLink href="/events" variant="secondary">
              View all events
            </ButtonLink>
          )}
        </div>
      )}
    </HarbourDocument>
  );
}

export function renderHarbourDirectoryPage(props: {
  organizations: readonly EnrichedHarbourOrg[];
  partners: readonly EnrichedHarbourOrg[];
  people: readonly HarbourPersonRow[];
  projects: readonly HarbourProjectRow[];
  filters: {
    kind?: string;
    affiliation?: string;
    q?: string;
  };
}): RemixNode {
  const { organizations, partners, people, projects, filters } = props;
  const partnerNames = partnerLabelMap(partners);
  const hasFilters = Boolean(filters.kind || filters.affiliation || filters.q);

  return (
    <HarbourDocument title="Directory — Silicon Harbour" active="directory">
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>Directory</h1>
          <p mix={pageSubtitleStyles}>
            Organizations, people, and projects across Newfoundland &amp;
            Labrador&apos;s technology sector.
          </p>
        </div>
      </div>

      <section aria-label="Filter directory" mix={filterBarStyles}>
        <div mix={filterRowStyles}>
          <span mix={filterGroupLabelStyles}>Kind</span>
          {ORG_KINDS.map((kind) => {
            const isActive = (filters.kind ?? "") === kind.value;
            return (
              <a
                key={kind.value || "all"}
                href={buildHref("/directory", {
                  kind: kind.value || undefined,
                  affiliation: filters.affiliation,
                  q: filters.q,
                })}
                mix={[
                  pillLinkStyles,
                  isActive ? pillLinkActiveStyles : undefined,
                ]}
              >
                {kind.label}
              </a>
            );
          })}
        </div>

        <AffiliationPills
          partners={partners}
          activeAffiliation={filters.affiliation}
          hrefFor={(aff) =>
            buildHref("/directory", {
              kind: filters.kind,
              affiliation: aff,
              q: filters.q,
            })
          }
        />

        <form method="get" action="/directory" mix={searchFormStyles}>
          {filters.kind && (
            <input type="hidden" name="kind" value={filters.kind} />
          )}
          {filters.affiliation && (
            <input
              type="hidden"
              name="affiliation"
              value={filters.affiliation}
            />
          )}
          <Input
            type="search"
            name="q"
            value={filters.q ?? ""}
            placeholder="Search organizations, people, or projects..."
            aria-label="Search directory"
            mix={searchInputStyles}
          />
          <Button type="submit" variant="primary">
            Filter
          </Button>
          {hasFilters && (
            <ButtonLink href="/directory" variant="quiet">
              Reset
            </ButtonLink>
          )}
        </form>
      </section>

      <section>
        <div mix={sectionHeaderStyles}>
          <h2 mix={sectionHeadingStyles}>
            Organizations ({organizations.length})
          </h2>
        </div>
        {organizations.length > 0 ? (
          <div mix={directoryGridStyles}>
            {organizations.map((org) => {
              const website = safeExternalUrl(org.org_website);
              return (
                <article key={org.org_id} mix={directoryCellStyles}>
                  <Inline>
                    {website ? (
                      <a
                        href={website}
                        target="_blank"
                        rel="noopener noreferrer"
                        mix={rowTitleLinkStyles}
                      >
                        {org.org_name} ↗
                      </a>
                    ) : (
                      <span mix={rowTitleTextStyles}>{org.org_name}</span>
                    )}
                    <Badge>{org.org_kind}</Badge>
                  </Inline>
                  {org.org_description && (
                    <p mix={descriptionTextStyles}>{org.org_description}</p>
                  )}
                  <Inline>
                    {org.affiliations.map((slug) => (
                      <a
                        key={`aff-${slug}`}
                        href={buildHref("/directory", { affiliation: slug })}
                        mix={chipLinkStyles}
                      >
                        {partnerNames.get(slug) ?? slug}
                      </a>
                    ))}
                    {org.tags.map((tag) => (
                      <span key={`tag-${tag}`} mix={tagChipStyles}>
                        #{tag}
                      </span>
                    ))}
                    <a
                      href={buildHref("/jobs", { org: org.org_slug })}
                      mix={sectionLinkStyles}
                    >
                      Jobs →
                    </a>
                  </Inline>
                </article>
              );
            })}
          </div>
        ) : (
          <div mix={emptyStateStyles}>
            <Text tone="muted">
              No organizations match the current filters.
            </Text>
          </div>
        )}
      </section>

      <div mix={twoColGridStyles}>
        <section>
          <div mix={sectionHeaderStyles}>
            <h2 mix={sectionHeadingStyles}>People ({people.length})</h2>
          </div>
          {people.length > 0 ? (
            <ul mix={ledgerListStyles}>
              {people.map((person) => {
                const website = safeExternalUrl(person.person_website);
                return (
                  <li key={person.person_id} mix={ledgerRowStyles}>
                    <Stack>
                      {website ? (
                        <a
                          href={website}
                          target="_blank"
                          rel="noopener noreferrer"
                          mix={rowTitleLinkStyles}
                        >
                          {person.person_name} ↗
                        </a>
                      ) : (
                        <span mix={rowTitleTextStyles}>
                          {person.person_name}
                        </span>
                      )}
                      {person.person_bio && (
                        <p mix={descriptionTextStyles}>{person.person_bio}</p>
                      )}
                    </Stack>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No people listed yet.</Text>
            </div>
          )}
        </section>

        <section>
          <div mix={sectionHeaderStyles}>
            <h2 mix={sectionHeadingStyles}>Projects ({projects.length})</h2>
          </div>
          {projects.length > 0 ? (
            <ul mix={ledgerListStyles}>
              {projects.map((project) => {
                const url = safeExternalUrl(project.project_url);
                return (
                  <li key={project.project_id} mix={ledgerRowStyles}>
                    <Stack>
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          mix={rowTitleLinkStyles}
                        >
                          {project.project_name} ↗
                        </a>
                      ) : (
                        <span mix={rowTitleTextStyles}>
                          {project.project_name}
                        </span>
                      )}
                      {project.project_description && (
                        <p mix={descriptionTextStyles}>
                          {project.project_description}
                        </p>
                      )}
                    </Stack>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No projects listed yet.</Text>
            </div>
          )}
        </section>
      </div>
    </HarbourDocument>
  );
}

export function renderHarbourNewsPage(props: {
  items: readonly EnrichedHarbourNews[];
  partners: readonly EnrichedHarbourOrg[];
  availableKinds: readonly string[];
  filters: {
    kind?: string;
    affiliation?: string;
    tag?: string;
  };
}): RemixNode {
  const { items, partners, availableKinds, filters } = props;
  const rssHref = buildHref("/rss/news.xml", {
    affiliation: filters.affiliation,
    kind: filters.kind,
  });
  const hasFilters = Boolean(
    filters.kind || filters.affiliation || filters.tag,
  );

  return (
    <HarbourDocument
      title="News — Silicon Harbour"
      active="news"
      rssFeedHref={rssHref}
      rssFeedTitle="Silicon Harbour News RSS"
    >
      <div mix={pageHeaderStyles}>
        <div>
          <h1 mix={pageTitleStyles}>News</h1>
          <p mix={pageSubtitleStyles}>
            Community announcements, releases, and milestones from Newfoundland
            &amp; Labrador.
          </p>
        </div>
        <a href={rssHref} mix={rssLinkStyles}>
          RSS Feed ↗
        </a>
      </div>

      <section aria-label="Filter news" mix={filterBarStyles}>
        {availableKinds.length > 0 && (
          <div mix={filterRowStyles}>
            <span mix={filterGroupLabelStyles}>Type</span>
            <a
              href={buildHref("/news", {
                affiliation: filters.affiliation,
                tag: filters.tag,
              })}
              mix={[
                pillLinkStyles,
                !filters.kind ? pillLinkActiveStyles : undefined,
              ]}
            >
              All
            </a>
            {availableKinds.map((kind) => {
              const isActive = filters.kind === kind;
              return (
                <a
                  key={kind}
                  href={buildHref("/news", {
                    kind,
                    affiliation: filters.affiliation,
                    tag: filters.tag,
                  })}
                  mix={[
                    pillLinkStyles,
                    isActive ? pillLinkActiveStyles : undefined,
                  ]}
                >
                  {kind}
                </a>
              );
            })}
          </div>
        )}

        <AffiliationPills
          partners={partners}
          activeAffiliation={filters.affiliation}
          hrefFor={(aff) =>
            buildHref("/news", {
              kind: filters.kind,
              affiliation: aff,
              tag: filters.tag,
            })
          }
        />

        {hasFilters && (
          <div mix={filterRowStyles}>
            <ButtonLink href="/news" variant="quiet">
              Reset filters
            </ButtonLink>
          </div>
        )}
      </section>

      {items.length > 0 ? (
        <ul mix={ledgerListStyles}>
          {items.map((item) => (
            <NewsRow key={item.news_id} item={item} />
          ))}
        </ul>
      ) : (
        <div mix={emptyStateStyles}>
          <Text>No news items match the current filters.</Text>
          {hasFilters && (
            <ButtonLink href="/news" variant="secondary">
              View all news
            </ButtonLink>
          )}
        </div>
      )}
    </HarbourDocument>
  );
}
