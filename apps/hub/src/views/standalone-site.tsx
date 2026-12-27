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
import type { GuestbookEntryRow } from "../plugins/guestbook/orb.ts";
import {
  cameraDarkroomStyles,
  cameraGalleryStyles,
  cameraHomeProseStyles,
  cameraHomeStyles,
} from "../plugins/camera/styles.ts";
import type { CameraMediaDetail } from "../plugins/camera/ssr.tsx";
import type { PublicLettersData } from "../plugins/letters/ssr.tsx";
import { PublicPluginComponent } from "../plugins/registry.tsx";
import type { SlideDeckRow } from "../plugins/slides/orb.ts";
import { GardenPreview } from "./garden.tsx";

const steveOpenProseStyles = css({
  fontFamily:
    'var(--site-font-ui, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)',
  color: "var(--site-ink, #252525)",
  "& h1": {
    margin: "0 0 18px",
    textAlign: "center",
    fontFamily:
      'var(--site-font-display, ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif)',
    fontSize: "26px",
    fontWeight: 700,
    letterSpacing: "-0.03em",
    color: "var(--site-ink, #252525)",
  },
  "& img": {
    maxHeight: "270px",
    width: "auto",
  },
});

const steveClosedProseStyles = css({
  fontFamily:
    'var(--site-font-ui, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)',
  color: "var(--site-ink, #252525)",
  textAlign: "center",
  "& h1": {
    margin: "0 0 18px",
    textAlign: "center",
    fontFamily:
      'var(--site-font-display, ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif)',
    fontSize: "26px",
    fontWeight: 700,
    letterSpacing: "-0.03em",
    color: "var(--site-ink, #252525)",
  },
  "& p": {
    textAlign: "center",
  },
  "& img": {
    maxWidth: "80vw",
    maxHeight: "clamp(280px, 54dvh, 460px)",
    width: "auto",
  },
});

const rotundProseStyles = css({
  fontFamily: "var(--site-font-ui, Arial, Helvetica, sans-serif)",
  fontSize: "16px",
  color: "var(--site-ink, #171717)",
  lineHeight: 1.55,
  textAlign: "left",
  "& h1": {
    margin: "0 0 16px",
    fontSize: "22px",
    fontWeight: 700,
    fontFamily:
      "var(--site-font-display, var(--site-font-ui, Arial, Helvetica, sans-serif))",
    color: "var(--site-ink, #171717)",
  },
  "& h2": {
    fontSize: "18px",
    margin: "18px 0 10px",
  },
  "& p": {
    margin: "0 0 14px",
    color: "var(--site-ink, #171717)",
  },
  "& a": {
    color: "var(--site-accent, #171717)",
  },
});

function SitePreview(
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
    const siteRootMix =
      props.site.id === "steve"
        ? routeId === "closed"
          ? steveClosedProseStyles
          : steveOpenProseStyles
        : props.site.id === "rotund"
          ? rotundProseStyles
          : props.site.id === "camera" && routeId === "home"
            ? cameraHomeProseStyles
            : undefined;
    const renderedBody = renderMarkdown(markdown, {
      siteId: props.site.id,
      rootMix: siteRootMix,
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
        if (!linkBase) return "/";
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
                  <strong>{chrome?.siteTitle || props.site.name}</strong>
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
      const navItems = props.allNotes
        .map((n) => ({
          text: n.title,
          slug: getNoteRouteId(n),
        }))
        .filter((item) => item.slug !== "closed");

      return (
        <div
          mix={css({
            width: "min(100% - 32px, 600px)",
            margin: "0 auto",
            minHeight: props.isPreview ? "100%" : "100dvh",
            display: "flex",
            flexDirection: "column",
            padding: isClosedSplash ? "40px 0 24px" : "44px 0 28px",
            boxSizing: "border-box",
            fontFamily:
              'var(--site-font-ui, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)',
            fontSize: "16px",
            lineHeight: 1.6,
            color: "var(--site-ink, #252525)",
            "& .steve-nav": {
              display: "flex",
              justifyContent: "center",
              flexWrap: "wrap",
              gap: "1rem",
              marginBottom: "24px",
              fontSize: "0.9rem",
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
              display: isClosedSplash ? "flex" : "block",
              flexDirection: "column",
              alignItems: isClosedSplash ? "center" : undefined,
              justifyContent: isClosedSplash ? "center" : undefined,
            },
            "& main article.prose": {
              width: "100%",
            },
            "& main article.prose > div": {
              fontFamily: "inherit",
              color: "#252525",
            },
            "& main article.prose h1": {
              margin: "0 0 18px",
              textAlign: "center",
              fontFamily:
                'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
              fontSize: "26px",
              fontWeight: 700,
              letterSpacing: "-0.03em",
              color: "#252525",
            },
            "& main article.prose p": {
              textAlign: isClosedSplash ? "center" : undefined,
            },
            "& main article.prose p:has(> img)": {
              textAlign: "center",
              margin: isClosedSplash ? "0 auto" : "0 0 28px",
            },
            "& main article.prose img": {
              display: "block",
              width: "auto",
              maxWidth: "100%",
              maxHeight: isClosedSplash
                ? "clamp(280px, 54dvh, 460px)"
                : "270px",
              height: "auto",
              margin: "0 auto",
            },
            "& .steve-footer": {
              marginTop: "48px",
              textAlign: "center",
              opacity: 0.55,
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
          {!isClosedSplash && navItems.length > 1 && (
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

    if (props.site.id === "rotund") {
      return (
        <div
          mix={css({
            width: "calc(100% - 32px)",
            maxWidth: "360px",
            margin: "0 auto",
            padding: "28px 0 32px",
            boxSizing: "border-box",
            textAlign: "left",
            fontFamily: "var(--site-font-ui, Arial, Helvetica, sans-serif)",
            color: "var(--site-ink, #171717)",
          })}
        >
          <main id="content" aria-label="rotund.org">
            <article className="prose">{renderedBody}</article>
          </main>
        </div>
      );
    }

    if (props.site.id === "camera") {
      if (routeId === "home") {
        return (
          <div mix={cameraHomeStyles}>
            <main id="content" aria-label="jack.camera">
              {renderedBody}
            </main>
          </div>
        );
      }
      return (
        <main id="content" className="camera-gallery" mix={cameraGalleryStyles}>
          {renderedBody}
        </main>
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
              {chrome?.siteTitle || "luke blackmore | composer"}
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

const jackPreviewBodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: "#fffcf0",
  color: "#100f0f",
  padding: "0 1.5rem 2rem",
  fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  fontSize: "1.08rem",
  lineHeight: 1.78,
  boxSizing: "border-box",
});

const jackPreviewRootStyles = css({
  maxWidth: "65ch",
  minHeight: "100%",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  "& [data-mug-home='true'] canvas": { margin: "2rem 0" },
});

interface SitePreviewRenderProps {
  site: SiteKit;
  path: string;
  title: string;
  subtitle?: string;
  content: string;
  allNotes: GardenNote[];
  chrome?: SiteChrome;
  themeTokens?: SiteThemeTokens;
  origin: string;
  guestbookEntries?: GuestbookEntryRow[];
  slideDecks?: SlideDeckRow[];
  letters?: PublicLettersData;
}

export async function renderSitePreviewHtml(
  props: SitePreviewRenderProps,
): Promise<string> {
  return await renderToString(<SitePreview {...props} isPreview />);
}

export async function renderSitePreviewDocumentHtml(
  props: SitePreviewRenderProps,
): Promise<string> {
  const { site, themeTokens } = props;
  const themeVars = themeTokens ? siteThemeCssVars(themeTokens) : {};
  const bodyStyle = Object.keys(themeVars).length > 0 ? themeVars : undefined;
  const isJack = site.id === "jack";
  const bodyMix = isJack
    ? jackPreviewBodyStyles
    : css({
        margin: 0,
        minHeight: "100dvh",
        background: `var(--site-canvas, ${site.background})`,
        color: `var(--site-ink, ${site.ink})`,
      });
  const rootMix = isJack ? jackPreviewRootStyles : css({ minHeight: "100dvh" });

  const html = await renderToString(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <base target="_top" />
        {(site.fontStylesheets ?? []).map((href) => (
          <link key={href} rel="stylesheet" href={href} />
        ))}
      </head>
      <body style={bodyStyle} mix={bodyMix}>
        <div
          id="page-preview-body"
          data-site-theme-tokens={JSON.stringify(themeTokens ?? {})}
          mix={rootMix}
        >
          <SitePreview {...props} isPreview />
        </div>
      </body>
    </html>,
  );
  return `<!doctype html>${html}`;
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
    const routeId = path.replace(/^\/+|\/+$/g, "").toLowerCase() || "home";
    const docTitle =
      (site.id === "steve" && (routeId === "home" || routeId === "closed")) ||
      (site.id === "rotund" && routeId === "home") ||
      (site.id === "camera" && routeId === "home")
        ? site.name
        : `${title} | ${site.name}`;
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

export function CameraDarkroomPage(
  handle: Handle<{
    site: SiteKit;
    gallerySlug: string;
    galleryTitle: string;
    media: CameraMediaDetail;
  }>,
) {
  return () => {
    const { site, gallerySlug, galleryTitle, media } = handle.props;
    const docTitle = `${galleryTitle} - ${media.alt} | ${site.name}`;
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
            description={media.exif ?? `${galleryTitle} — ${site.name}`}
            image={media.src}
            card="summary_large_image"
          />
          {(site.fontStylesheets ?? []).map((href) => (
            <link key={href} rel="stylesheet" href={href} />
          ))}
        </head>
        <body
          mix={css({
            margin: 0,
            minHeight: "100dvh",
            backgroundColor: "#000000",
            color: "rgba(255, 255, 255, 0.6)",
          })}
        >
          <main mix={cameraDarkroomStyles}>
            <a className="camera-darkroom-back" href={`/${gallerySlug}`}>
              ← {galleryTitle}
            </a>
            <img
              src={media.src}
              alt={media.alt}
              decoding="async"
              width={media.width}
              height={media.height}
            />
            {media.exif ? <p>{media.exif}</p> : null}
          </main>
        </body>
      </html>
    );
  };
}
