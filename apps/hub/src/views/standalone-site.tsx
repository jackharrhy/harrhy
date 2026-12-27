import { css, type Handle } from "remix/component";
import { renderToString } from "remix/component/server";
import { siteThemeCssVars, type SiteThemeTokens } from "@harrhy/ui/theme";
import { BRANDS } from "@harrhy/spec/brand";
import { getNoteRouteId, type GardenNote } from "../shared/garden.ts";
import { extractFirstSiteImage, SocialMeta } from "./social-meta.tsx";
import { renderMarkdown } from "../shared/markdown.tsx";
import {
  adornmentStyles,
  andrewSiteStyles,
  lukeSiteStyles,
  risoStyles,
} from "../shared/site-styles.ts";
import {
  ensureMarkdownContent,
  type SiteChrome,
  type SiteKit,
} from "../shared/sites.ts";
import {
  PublicPluginComponent,
  type GuestbookEntryRow,
  type PublicLettersData,
  type SlideDeckRow,
} from "../plugins/registry.tsx";
import { GardenPreview } from "./garden.tsx";

export function SitePreview(
  handle: Handle<{
    site: SiteKit;
    path: string;
    title: string;
    subtitle?: string;
    content: string;
    allNotes: GardenNote[];
    chrome?: SiteChrome;
    themeTokens?: SiteThemeTokens;
    linkBase?: string;
    origin: string;
    searchParams?: URLSearchParams;
    guestbookEntries?: GuestbookEntryRow[];
    slideDecks?: SlideDeckRow[];
    letters?: PublicLettersData;
    isPreview?: boolean;
  }>,
) {
  return () => {
    const props = handle.props;
    if (props.site.id === "jack") {
      return <GardenPreview {...props} />;
    }
    const markdown = ensureMarkdownContent(props.content);
    const routeId =
      props.path.replace(/^\/+|\/+$/g, "").toLowerCase() || "home";
    const linkBase = props.linkBase ?? `/${props.site.id}/edit`;
    const renderedBody = renderMarkdown(markdown, {
      renderComponent: (name, componentProps) => (
        <PublicPluginComponent
          name={name}
          props={componentProps}
          ctx={{
            routeId,
            searchParams: props.searchParams,
            guestbookEntries: props.guestbookEntries,
            slideDecks: props.slideDecks,
            letters: props.letters,
            isPreview: props.isPreview,
          }}
        />
      ),
    });
    const pageHref = (slug: string) => {
      const clean = slug.replace(/^\/+|\/+$/g, "");
      if (!clean || clean === "home") {
        return linkBase.startsWith("/preview/") ? linkBase : `${linkBase}/home`;
      }
      return `${linkBase}/${clean}`;
    };

    if (props.site.id === "andrew") {
      const chrome = props.chrome;
      const categories =
        chrome?.categories && chrome.categories.length > 0
          ? chrome.categories
          : [
              {
                title: "Pages",
                items: props.allNotes.map((n) => ({
                  text: n.title,
                  slug: getNoteRouteId(n),
                })),
              },
            ];

      return (
        <div mix={[andrewSiteStyles, adornmentStyles, risoStyles]}>
          <div className="site-layout">
            <nav className="site-sidebar" aria-label="Main navigation">
              <a
                href={pageHref("home")}
                aria-label="Andrew Gosse Composer homepage"
              >
                {chrome?.portraitUrl ? (
                  <img
                    className="site-portrait"
                    src={chrome.portraitUrl}
                    alt="Andrew Gosse portrait"
                  />
                ) : (
                  <strong>Andrew Gosse</strong>
                )}
              </a>
              <details className="site-menu" open>
                <summary>Menu</summary>
                <div>
                  {categories.map((cat, cIdx) => (
                    <section key={`${cat.title}-${cIdx}`}>
                      <h2
                        style={
                          cat.backgroundImageUrl
                            ? {
                                backgroundImage: `url(${cat.backgroundImageUrl})`,
                              }
                            : undefined
                        }
                      >
                        {cat.title}
                      </h2>
                      <ul>
                        {cat.items.map((item) => {
                          const slug = item.slug || "home";
                          return (
                            <li key={`${cIdx}-${slug}`}>
                              <a
                                href={pageHref(slug)}
                                aria-current={
                                  routeId === slug ? "page" : undefined
                                }
                              >
                                {item.text}
                              </a>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))}
                  <a className="contact-link" href={pageHref("contact")}>
                    Contact Me
                  </a>
                  {chrome?.socialLinks && chrome.socialLinks.length > 0 && (
                    <div className="social-links">
                      {chrome.socialLinks.map((link) => (
                        <a
                          key={link.url}
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {link.service}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            </nav>
            <main className="site-content">
              <article className="prose">{renderedBody}</article>
            </main>
          </div>
        </div>
      );
    }

    if (props.site.id === "steve") {
      const studioHref = "https://teacms.harrhy.xyz/steve";
      const isClosedSplash = routeId === "closed";

      if (isClosedSplash) {
        return (
          <div
            mix={css({
              display: "grid",
              minHeight: "100dvh",
              padding: "24px 16px 18px",
              gridTemplateRows: "minmax(0, 1fr) auto",
              boxSizing: "border-box",
              fontFamily:
                'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
              "& main": {
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
                padding: "18px 0",
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
              },
              "& main article.prose > div": {
                fontFamily: "inherit",
                color: "#252525",
              },
              "& main article.prose img": {
                display: "block",
                width: "auto",
                maxWidth: "80vw",
                height: "clamp(280px, 58dvh, 520px)",
                margin: "0 auto",
              },
              "& footer": {
                textAlign: "center",
                opacity: 0.58,
              },
              "& footer a": {
                color: "inherit",
                fontSize: "13px",
                textDecoration: "none",
              },
              "& footer a:hover": {
                textDecoration: "underline",
              },
            })}
          >
            <main>
              <article className="prose">{renderedBody}</article>
            </main>
            <footer>
              <a href={studioHref}>steve login</a>
            </footer>
          </div>
        );
      }

      const navItems = props.allNotes
        .map((n) => ({
          text: n.title,
          slug: getNoteRouteId(n),
        }))
        .filter((item) => item.slug !== "closed");
      return (
        <div
          mix={css({
            width: "min(100% - 32px, 680px)",
            margin: "0 auto",
            minHeight: "100dvh",
            display: "flex",
            flexDirection: "column",
            padding: "34px 0 24px",
            boxSizing: "border-box",
            fontFamily:
              'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            fontSize: "16px",
            lineHeight: 1.55,
            "& .steve-nav": {
              display: "flex",
              justifyContent: "center",
              flexWrap: "wrap",
              gap: "1rem",
              marginBottom: "24px",
              fontSize: "0.92rem",
            },
            "& .steve-nav a": {
              color: "#184b9d",
              textDecoration: "none",
            },
            "& .steve-nav a[aria-current='page']": {
              textDecoration: "underline",
              textUnderlineOffset: "3px",
            },
            "& main": {
              flex: 1,
            },
            "& main article.prose > div": {
              fontFamily: "inherit",
              color: "#252525",
            },
            "& main article.prose h1": {
              margin: "0 0 16px",
              textAlign: "center",
              fontFamily:
                'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
              fontSize: "28px",
              fontWeight: 700,
              letterSpacing: "-0.04em",
            },
            "& main article.prose p:has(> img)": {
              textAlign: "center",
              margin: "0 0 36px",
            },
            "& main article.prose img": {
              display: "block",
              width: "auto",
              maxWidth: "100%",
              maxHeight: "280px",
              height: "auto",
              margin: "0 auto",
            },
            "& .steve-footer": {
              marginTop: "48px",
              textAlign: "center",
              opacity: 0.58,
            },
            "& .steve-footer a": {
              color: "inherit",
              fontSize: "13px",
              textDecoration: "none",
            },
            "& .steve-footer a:hover": {
              textDecoration: "underline",
            },
          })}
        >
          {navItems.length > 1 && (
            <nav className="steve-nav" aria-label="Main navigation">
              {navItems.map((item) => {
                const slug = item.slug || "home";
                return (
                  <a
                    key={slug}
                    href={pageHref(slug)}
                    aria-current={routeId === slug ? "page" : undefined}
                  >
                    {item.text}
                  </a>
                );
              })}
            </nav>
          )}
          <main id="content">
            <article className="prose">{renderedBody}</article>
          </main>
          <footer className="steve-footer">
            <a href={studioHref}>steve login</a>
          </footer>
        </div>
      );
    }

    // Luke Blackmore 1-to-1 dark composer site
    const chrome = props.chrome;
    const isHome = routeId === "home";
    const navItems =
      chrome?.categories?.[0]?.items && chrome.categories[0].items.length > 0
        ? chrome.categories[0].items
        : props.allNotes.map((n) => ({
            text: getNoteRouteId(n),
            slug: getNoteRouteId(n),
          }));
    const socials = chrome?.socialLinks ?? [];
    const email = chrome?.footerEmail ?? "luke.blackmore.composer@gmail.com";

    return (
      <div mix={lukeSiteStyles}>
        <div
          className={isHome ? "home-stage" : "page-stage"}
          style={
            isHome && chrome?.homeBackgroundUrl
              ? { backgroundImage: `url(${chrome.homeBackgroundUrl})` }
              : undefined
          }
        >
          <header className="site-header">
            <a className="site-title" href={pageHref("home")}>
              luke blackmore | composer
            </a>
            {socials.length > 0 && (
              <div className="header-socials">
                <div className="social-links">
                  {socials.map((s) => (
                    <a
                      key={s.url}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={s.service}
                    >
                      {s.iconUrl ? (
                        <img
                          src={s.iconUrl}
                          alt={s.service}
                          width={22}
                          height={22}
                        />
                      ) : (
                        s.service
                      )}
                    </a>
                  ))}
                </div>
              </div>
            )}
            <details className="site-menu" open>
              <summary aria-label="Toggle navigation">
                <span className="menu-label">Menu</span>
              </summary>
              <nav aria-label="Main navigation">
                {navItems.map((item) => {
                  const slug = item.slug || "home";
                  return (
                    <a
                      key={slug}
                      href={pageHref(slug)}
                      aria-current={routeId === slug ? "page" : undefined}
                    >
                      {item.text}
                    </a>
                  );
                })}
              </nav>
            </details>
          </header>
          <main id="content" className={`site-content page-${routeId}`}>
            <article className="prose">{renderedBody}</article>
          </main>
        </div>
        <footer className="site-footer">
          {socials.length > 0 && (
            <div className="social-links">
              {socials.map((s) => (
                <a
                  key={`foot-${s.url}`}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={s.service}
                >
                  {s.iconUrl ? (
                    <img
                      src={s.iconUrl}
                      alt={s.service}
                      width={22}
                      height={22}
                    />
                  ) : (
                    s.service
                  )}
                </a>
              ))}
            </div>
          )}
          <a href={`mailto:${email}`}>{email}</a>
        </footer>
      </div>
    );
  };
}

export async function renderSitePreviewHtml(props: {
  site: SiteKit;
  path: string;
  title: string;
  subtitle?: string;
  content: string;
  allNotes: GardenNote[];
  chrome?: SiteChrome;
  themeTokens?: SiteThemeTokens;
  origin: string;
  letters?: PublicLettersData;
}): Promise<string> {
  return await renderToString(<SitePreview {...props} isPreview />);
}

export function StandaloneSitePage(
  handle: Handle<{
    site: SiteKit;
    path: string;
    title: string;
    content: string;
    allNotes: GardenNote[];
    chrome?: SiteChrome;
    themeTokens?: SiteThemeTokens;
    linkBase: string;
    searchParams?: URLSearchParams;
    guestbookEntries?: GuestbookEntryRow[];
    slideDecks?: SlideDeckRow[];
    letters?: PublicLettersData;
    isPreview?: boolean;
  }>,
) {
  return () => {
    const {
      site,
      path,
      title,
      content,
      allNotes,
      chrome,
      themeTokens,
      linkBase,
      searchParams,
      guestbookEntries,
      slideDecks,
      letters,
    } = handle.props;
    const themeVars = themeTokens ? siteThemeCssVars(themeTokens) : {};
    const bodyStyle = Object.keys(themeVars).length > 0 ? themeVars : undefined;
    const brand = BRANDS[`hub:${site.id}`];
    const ogImage =
      extractFirstSiteImage(content, allNotes) ??
      chrome?.portraitUrl ??
      chrome?.homeBackgroundUrl ??
      "/og.png";
    const docTitle = `${title} | ${site.name}`;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{docTitle}</title>
          <link rel="icon" type="image/png" href="/favicon.png" />
          <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
          <SocialMeta
            title={docTitle}
            description={brand?.description ?? site.name}
            image={ogImage}
            card={ogImage === "/og.png" ? "summary" : "summary_large_image"}
          />
          {(site.fontStylesheets ?? []).map((href) => (
            <link key={href} rel="stylesheet" href={href} />
          ))}
        </head>
        <body
          style={bodyStyle}
          mix={css({
            margin: 0,
            minHeight: "100dvh",
            background: `var(--site-canvas, ${site.background})`,
            color: `var(--site-ink, ${site.ink})`,
          })}
        >
          <SitePreview
            site={site}
            path={path}
            title={title}
            content={content}
            allNotes={allNotes}
            chrome={chrome}
            themeTokens={themeTokens}
            linkBase={linkBase}
            origin=""
            searchParams={searchParams}
            guestbookEntries={guestbookEntries}
            slideDecks={slideDecks}
            letters={letters}
          />
        </body>
      </html>
    );
  };
}
