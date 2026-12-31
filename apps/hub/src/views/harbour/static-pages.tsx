import type { Handle } from "remix/component";
import { HarbourCopyButton } from "../../client/harbour-islands.tsx";
import { HarbourShell } from "./shell.tsx";
import {
  calendarCellClickableStyles,
  chipLinkStyles,
  comingSoonBoxStyles,
  footerLinkStyles,
  pageTitleStyles,
  proseHeadingStyles,
  proseSubheadingStyles,
  truncateLineStyles,
  urlCardStyles,
  urlCodeStyles,
} from "./styles.ts";

export function HarbourAboutPage() {
  return () => {
    const h2Style =
      "margin:1.75rem 0 0.5rem;font-size:1.35rem;font-weight:700;color:var(--hui-ink);letter-spacing:-0.015em";
    const h3Style =
      "margin:1.35rem 0 0.4rem;font-size:1.05rem;font-weight:600;color:var(--hui-ink)";
    const pStyle =
      "margin:0 0 0.9rem;font-size:0.975rem;color:var(--hui-ink);line-height:1.68";

    return (
      <HarbourShell title="About siliconharbour.dev" active="about">
        <article style="max-width:44rem;margin:0 auto">
          <h1 mix={[pageTitleStyles]} style="margin-bottom:1rem">
            About siliconharbour.dev
          </h1>

          <p style={pStyle}>
            siliconharbour.dev is a community directory for the tech scene in
            St. John&apos;s, Newfoundland and Labrador.
          </p>
          <p style={pStyle}>
            Our goal is to make it easier for people to discover and connect
            with the local technology community. Whether you&apos;re looking for
            events to attend, companies to work for, meetup groups to join, or
            just want to learn more about what&apos;s happening, this site aims
            to be a helpful resource.
          </p>

          <h2 style={h2Style}>Get Involved</h2>
          <p style={pStyle}>
            If you&apos;d like to add an event, suggest a correction, or
            contribute in any way, please get in touch with the site&apos;s
            creator,{" "}
            <a
              href="https://jackharrhy.dev/"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              Jack Harrhy
            </a>
            .
          </p>

          <h2 style={h2Style}>Contact</h2>
          <p style={pStyle}>
            For questions, suggestions, or to request / remove a listing, email
            us at:{" "}
            <a href="mailto:admin@siliconharbour.dev" mix={[footerLinkStyles]}>
              admin@siliconharbour.dev
            </a>
          </p>

          <hr style="border:none;border-top:1px solid var(--hui-border);margin:2rem 0" />

          <h2 style={h2Style}>Frequently Asked Questions</h2>

          <h3 style={h3Style}>Who is this for?</h3>
          <p style={pStyle}>
            This site is primarily for <strong>developers and builders</strong>{" "}
            - people who write code, ship products, and make things. Software
            engineers, web developers, data scientists, DevOps folks, designers
            who code, and anyone else who spends their days solving technical
            problems.
          </p>
          <p style={pStyle}>
            It&apos;s less focused on the startup/founder ecosystem, enterprise
            companies, or students just getting started. Those folks are welcome
            here, but the focus is more on building software than pitching to
            investors or learning the basics.
          </p>

          <h3 style={h3Style}>Why does this exist?</h3>
          <p style={pStyle}>
            There&apos;s a lot happening in the Newfoundland &amp; Labrador tech
            scene, but it can be hard to &apos;be in the know&apos;.
          </p>
          <p style={pStyle}>
            Events are scattered across Meetup, LinkedIn, Discord, etc. New
            people moving to the area, or even people who have been here for a
            while but aren&apos;t as &apos;online&apos;, have no easy way to
            discover what&apos;s on the go.
          </p>
          <p style={pStyle}>
            This site aims to be that central hub - a single place to discover
            events, companies, groups, and people in our local tech community.
          </p>

          <h3 style={h3Style}>Who built this?</h3>
          <p style={pStyle}>
            This site was created by{" "}
            <a
              href="https://jackharrhy.dev/"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              Jack Harrhy
            </a>
            , a software developer based in St. John&apos;s.
          </p>
          <p style={pStyle}>
            While I&apos;m the creator of this site, the goal isn&apos;t for me
            to be the forever{" "}
            <a
              href="https://en.wikipedia.org/wiki/Benevolent_dictator_for_life"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              BDFL
            </a>
            , but I do think I&apos;m well suited to launch it!
          </p>

          <h3 style={h3Style}>Will this always be kept up to date?</h3>
          <p style={pStyle}>
            That&apos;s the goal! The site is designed to be low-maintenance.
            It&apos;s actually built as a full web application rather than just
            a collection of markdown files or a WordPress site.
          </p>
          <p style={pStyle}>
            There&apos;s a bit of a bus factor on the site as it currently
            stands, but if it can function more like Wikipedia eventually, with
            some level of moderation / trusted admins, that should be less of an
            issue.
          </p>

          <h3 style={h3Style}>How can I add my company/event/group?</h3>
          <p style={pStyle}>
            Email us at{" "}
            <a href="mailto:admin@siliconharbour.dev" mix={[footerLinkStyles]}>
              admin@siliconharbour.dev
            </a>{" "}
            with the details you&apos;d like listed. Include as much information
            as possible: name, description, website, logo, and any relevant
            links.
          </p>
          <p style={pStyle}>
            We do reserve the right to say <em>no</em>, as the intent is for the
            content to be of high quality. See if you can maybe find some PMF
            before submitting your B2B SaaS ChatGPT wrapper.
          </p>

          <h3 style={h3Style}>How can I remove my listing?</h3>
          <p style={pStyle}>
            Email us at{" "}
            <a href="mailto:admin@siliconharbour.dev" mix={[footerLinkStyles]}>
              admin@siliconharbour.dev
            </a>{" "}
            and we&apos;ll remove it promptly. No questions asked - we respect
            your privacy and preferences.
          </p>

          <h3 style={h3Style}>
            Is this affiliated with TechNL, Genesis, or any other organization?
          </h3>
          <p style={pStyle}>
            No, this is an independent community project. While we reference
            companies and such from directories like TechNL and Genesis Centre
            (with appropriate attribution), we&apos;re not officially affiliated
            with any organization.
          </p>

          <h3 style={h3Style}>Is the site open source?</h3>
          <p style={pStyle}>
            Yes! The source code is available on{" "}
            <a
              href="https://github.com/jackharrhy/harrhy"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              GitHub
            </a>
            . Contributions, bug reports, and feature suggestions are welcome.
          </p>

          <h3 style={h3Style}>How is this funded?</h3>
          <p style={pStyle}>
            Currently, this is a personal project with minimal hosting costs.
            There are no ads, sponsorships, or paid listings.
          </p>
          <p style={pStyle}>
            I think opening this up to having a <em>light</em> sponsorship
            system for curated relevant ads on the website, and inclusions in
            newsletters, is in the future of this website.
          </p>
          <p style={pStyle}>
            If you&apos;re part of a company that would be interested in this
            sort of thing in the future, reach out!
          </p>

          <h3 style={h3Style}>Is this site vibe-coded?</h3>
          <p style={pStyle}>
            By the{" "}
            <a
              href="https://x.com/karpathy/status/1886192184808149383?lang=en"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              Andrej Karpathy
            </a>{" "}
            definition, <em>I don&apos;t think so</em>, but since it&apos;s
            mostly just a CRUD application, and I didn&apos;t want to spend a
            ton of time on it, or a ton of time maintaining it, AI coding tools
            were indeed used to help build it, in the hands of someone who could
            have built it without those tools, because it&apos;s 2026 and CRUD
            is solved.
          </p>
          <p style={pStyle}>
            The goal is for any textual copy / information / etc. on this
            website to however not at all be AI generated, this is the part I
            hope will take the longest amount of time, curating content,
            ensuring quality and quantity!
          </p>
        </article>
      </HarbourShell>
    );
  };
}

function FeedUrlCard(
  handle: Handle<{
    label?: string;
    url: string;
    href?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <div mix={[urlCardStyles]}>
        {props.label ? (
          <span style="font-size:0.875rem;font-weight:500;color:var(--hui-ink);flex-shrink:0">
            {props.label}
          </span>
        ) : null}
        <code mix={[urlCodeStyles]}>{props.url}</code>
        <div style="display:flex;align-items:center;gap:0.4rem;flex-shrink:0">
          <HarbourCopyButton
            value={props.url}
            variant="primary"
            appearance="chip"
            style="min-height:0;font-size:0.8125rem;padding:0.35rem 0.75rem"
          />
          {props.href ? (
            <a
              href={props.href}
              mix={[chipLinkStyles]}
              style="font-size:0.8125rem;padding:0.35rem 0.65rem"
            >
              Open
            </a>
          ) : null}
        </div>
      </div>
    );
  };
}

export function HarbourStayConnectedPage() {
  return () => {
    const siteUrl = "https://siliconharbour.dev";
    return (
      <HarbourShell
        title="St. John's Tech Feeds and Updates | Silicon Harbour"
        active="stay-connected"
      >
        <div style="max-width:44rem;margin:0 auto;display:flex;flex-direction:column;gap:1.5rem">
          <div style="display:flex;flex-direction:column;gap:0.5rem">
            <h1 mix={[pageTitleStyles]}>Stay Connected</h1>
            <p style="margin:0;font-size:1.05rem;color:var(--hui-muted);line-height:1.6">
              There are a few ways to keep up with what&apos;s happening without
              having to check this site constantly.
            </p>
          </div>

          {/* Calendar */}
          <section
            id="calendar"
            style="display:flex;flex-direction:column;gap:0.75rem"
          >
            <h2 mix={[proseHeadingStyles]}>Calendar</h2>
            <p style="margin:0;color:var(--hui-muted);line-height:1.6">
              Subscribe to the calendar and local tech events will automatically
              show up in your calendar app. It updates automatically, so you
              don&apos;t have to do anything once it&apos;s set up.
            </p>
            <FeedUrlCard url={`${siteUrl}/calendar.ics`} href="/calendar.ics" />
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.55">
              Need help? See instructions for{" "}
              <a
                href="https://support.google.com/calendar/answer/37118"
                target="_blank"
                rel="noopener noreferrer"
                mix={[footerLinkStyles]}
              >
                Google Calendar
              </a>
              ,{" "}
              <a
                href="https://support.apple.com/en-ca/guide/calendar/icl1023/mac"
                target="_blank"
                rel="noopener noreferrer"
                mix={[footerLinkStyles]}
              >
                Apple Calendar
              </a>
              , or{" "}
              <a
                href="https://support.microsoft.com/en-us/office/import-calendars-into-outlook-8e8364e1-400e-4c0f-a573-fe76b5a2d379"
                target="_blank"
                rel="noopener noreferrer"
                mix={[footerLinkStyles]}
              >
                Outlook
              </a>
              .
            </p>
          </section>

          {/* RSS Feeds */}
          <section
            id="rss"
            style="display:flex;flex-direction:column;gap:0.85rem"
          >
            <h2 mix={[proseHeadingStyles]}>RSS Feeds</h2>
            <p style="margin:0;color:var(--hui-muted);line-height:1.6">
              If you&apos;re the type of person who uses RSS (and you should
              be!), we&apos;ve got feeds for everything. Not sure what RSS is?{" "}
              <a
                href="https://aboutfeeds.com/"
                target="_blank"
                rel="noopener noreferrer"
                mix={[footerLinkStyles]}
              >
                About Feeds
              </a>{" "}
              is a good explainer.
            </p>

            <div style="display:flex;flex-direction:column;gap:0.4rem">
              <h3 mix={[proseSubheadingStyles]}>All Updates</h3>
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                Everything from the site: events, news, jobs, and more.
              </p>
              <FeedUrlCard url={`${siteUrl}/feed.rss`} href="/feed.rss" />
            </div>

            <div style="display:flex;flex-direction:column;gap:0.4rem">
              <h3 mix={[proseSubheadingStyles]}>Events</h3>
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                Just meetups, talks, and other tech events.
              </p>
              <FeedUrlCard
                url={`${siteUrl}/events.rss`}
                href="/rss/events.xml"
              />
            </div>

            <div style="display:flex;flex-direction:column;gap:0.4rem">
              <h3 mix={[proseSubheadingStyles]}>News</h3>
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                News and updates from the local community.
              </p>
              <FeedUrlCard url={`${siteUrl}/news.rss`} href="/rss/news.xml" />
            </div>

            <div style="display:flex;flex-direction:column;gap:0.4rem">
              <h3 mix={[proseSubheadingStyles]}>Jobs</h3>
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                Job postings from tech companies in NL.
              </p>
              <FeedUrlCard url={`${siteUrl}/jobs.rss`} href="/rss/jobs.xml" />
            </div>
          </section>

          {/* Newsletter */}
          <section
            id="newsletter"
            style="display:flex;flex-direction:column;gap:0.75rem"
          >
            <h2 mix={[proseHeadingStyles]}>Newsletter</h2>
            <div mix={[comingSoonBoxStyles]}>
              <div style="font-size:0.875rem;color:var(--hui-muted)">
                Coming soon
              </div>
            </div>
          </section>

          {/* Social Media */}
          <section
            id="social"
            style="display:flex;flex-direction:column;gap:0.75rem"
          >
            <h2 mix={[proseHeadingStyles]}>Social Media</h2>
            <div mix={[comingSoonBoxStyles]}>
              <div style="font-size:0.875rem;color:var(--hui-muted)">
                Coming soon
              </div>
            </div>
          </section>

          {/* AI Assistant (MCP) */}
          <section
            id="mcp"
            style="display:flex;flex-direction:column;gap:0.75rem"
          >
            <h2 mix={[proseHeadingStyles]}>AI Assistant (MCP)</h2>
            <p style="margin:0;color:var(--hui-muted);line-height:1.6">
              If you use an AI assistant that supports{" "}
              <a
                href="https://modelcontextprotocol.io"
                target="_blank"
                rel="noopener noreferrer"
                mix={[footerLinkStyles]}
              >
                MCP
              </a>
              , you can connect it directly to siliconharbour.dev.
            </p>
            <p style="margin:0;font-size:0.9375rem;color:var(--hui-muted)">
              Add this to your MCP client config (Claude Desktop, OpenCode,
              Cursor, etc.):
            </p>
            <FeedUrlCard label="MCP endpoint" url={`${siteUrl}/mcp`} />
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.6">
              Public search and read tools work without signing in. See the{" "}
              <a href="/api" mix={[footerLinkStyles]}>
                API docs
              </a>{" "}
              or{" "}
              <a href="/llms.txt" mix={[footerLinkStyles]}>
                /llms.txt
              </a>{" "}
              for full details including example queries.
            </p>
          </section>
        </div>
      </HarbourShell>
    );
  };
}

export interface HarbourSitemapSection {
  title: string;
  entries: ReadonlyArray<{ path: string; label?: string }>;
}

export function HarbourSitemapPage(
  handle: Handle<{
    sections: readonly HarbourSitemapSection[];
  }>,
) {
  return () => {
    const props = handle.props;
    const total = props.sections.reduce((acc, s) => acc + s.entries.length, 0);
    return (
      <HarbourShell title="Sitemap | Silicon Harbour" active="sitemap">
        <div style="max-width:56rem;margin:0 auto;display:flex;flex-direction:column;gap:2rem">
          <div>
            <h1 mix={[pageTitleStyles]} style="font-size:1.5rem">
              Sitemap
            </h1>
            <p style="margin:0.25rem 0 0;font-size:0.875rem;color:var(--hui-muted)">
              {total} URLs -{" "}
              <a href="/sitemap.xml" mix={[footerLinkStyles]}>
                sitemap.xml
              </a>
            </p>
          </div>

          {props.sections.map((sec) =>
            sec.entries.length > 0 ? (
              <section
                key={sec.title}
                style="display:flex;flex-direction:column;gap:0.75rem"
              >
                <h2 style="margin:0;font-size:0.8125rem;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--hui-muted);padding-bottom:0.5rem;border-bottom:1px solid color-mix(in oklab, var(--hui-border) 45%, transparent)">
                  {sec.title}
                  <span style="margin-left:0.5rem;font-weight:400;text-transform:none;letter-spacing:normal">
                    ({sec.entries.length})
                  </span>
                </h2>
                <ul style="list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(20rem,1fr));gap:0.25rem">
                  {sec.entries.map((entry) => (
                    <li key={entry.path}>
                      <a
                        href={entry.path}
                        style="display:flex;align-items:baseline;justify-content:space-between;gap:0.75rem;padding:0.25rem 0.5rem;font-size:0.875rem;color:var(--hui-ink);text-decoration:none"
                        mix={[calendarCellClickableStyles]}
                      >
                        <span mix={[truncateLineStyles]}>{entry.path}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}
        </div>
      </HarbourShell>
    );
  };
}
