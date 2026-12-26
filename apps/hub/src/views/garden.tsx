import { sanitizeProseLinkHref } from "@harrhy/prose/markdown";
import { css, type Handle, type RemixNode } from "remix/component";
import { space } from "@harrhy/ui/spacing";
import { gardenTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { siteBrand } from "../brand.ts";
import { SocialMeta } from "./social-meta.tsx";
import {
  buildNoteIndex,
  deslugifyFeedId,
  getBreadcrumbs,
  getDisplayName,
  getFeedPosts,
  getFeedTree,
  getNoteRouteId,
  getNoteUrl,
  getRenderedTitle,
  shouldIncludeTitleInBreadcrumbs,
  type GardenNote,
} from "../shared/garden.ts";
import { extractRelMeLinks, renderMarkdown } from "../shared/markdown.tsx";
import { GardenMug, NowPlaying } from "../client/garden/islands.tsx";
import { PublicPluginComponent } from "../plugins/registry.tsx";

const gardenShellStyles = css({
  containerType: "inline-size",
  margin: 0,
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "space-between",
  background: "#fffcf0",
  color: "#100f0f",
  fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  "& [data-mug-slot]": {
    viewTransitionName: "mug",
  },
  "@media (prefers-reduced-motion: reduce)": {
    "&::view-transition-group(*)": {
      animationDuration: "0s",
    },
  },
});

const gardenColumnStyles = css({
  width: "100%",
  maxWidth: "65ch",
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "column",
  boxSizing: "border-box",
  fontSize: "1rem",
  lineHeight: 1.75,
  "@container (min-width: 768px)": {
    fontSize: "1.125rem",
    lineHeight: 1.7777778,
  },
  "@container (min-width: 1024px)": {
    fontSize: "1.25rem",
    lineHeight: 1.8,
  },
});

const gardenHeaderStyles = css({
  position: "relative",
  width: "100%",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "3rem 2rem 2.5rem",
  lineHeight: 1,
  fontSize: "1rem",
  "@container (min-width: 768px)": {
    fontSize: "1.125rem",
  },
  "@container (min-width: 1024px)": {
    fontSize: "1.25rem",
  },
  "& a": {
    color: "#100f0f",
    textDecoration: "none",
    fontWeight: 400,
  },
  "& a:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
});

const gardenNavLinksStyles = css({
  display: "flex",
  gap: "1rem",
});

const headerMugSlotStyles = css({
  position: "absolute",
  display: "none",
  top: "2rem",
  left: "9rem",
  "@container (min-width: 640px)": {
    display: "block",
  },
  "@container (min-width: 1024px)": {
    left: "-5rem",
  },
});

const homeMugSlotStyles = css({
  display: "flex",
  justifyContent: "center",
  "& canvas": {
    display: "block",
    margin: "4rem 0",
  },
});

const gardenMainStyles = css({
  flex: 1,
  width: "100%",
  boxSizing: "border-box",
  padding: "0 2rem 1.5rem",
  margin: "0 auto",
});

const gardenFooterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "1rem",
  width: "100%",
  paddingBottom: "2rem",
  fontSize: "0.875rem",
  color: "#878580",
});

const breadcrumbStyles = css({
  fontSize: "1.25rem",
  fontWeight: 500,
  marginBottom: "0.5rem",
  color: "#100f0f",
  "& a": {
    color: "#100f0f",
    textDecoration: "none",
  },
  "& a:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
});

const breadcrumbSepStyles = css({
  margin: "0 0.5rem",
});

const pageTitleStyles = css({
  fontSize: "2.25em",
  lineHeight: 1.111,
  fontWeight: 800,
  margin: "0 0 0.888em",
});

const pageSubtitleStyles = css({
  fontSize: "1.5rem",
  fontWeight: 500,
  lineHeight: 1.35,
  margin: "0 0 2.5rem",
  color: "#100f0f",
});

const feedTreeRootStyles = css({
  marginTop: space(1.5),
  "& summary": {
    cursor: "pointer",
    padding: `${space(0.75)} 0`,
    fontWeight: 500,
  },
  "& ul": {
    listStyle: "none",
    paddingLeft: space(3),
    margin: 0,
  },
});

const feedTreeYearSummaryStyles = css({
  borderTop: `2px dashed ${tokens.border}`,
});

const feedTreeYearBodyStyles = css({
  marginLeft: space(3),
  borderTop: `2px dashed ${tokens.border}`,
});

const feedTreeMonthStyles = css({
  borderBottom: `2px dashed ${tokens.border}`,
});

const feedTreeItemStyles = css({
  borderBottom: `2px dashed ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

const feedTreeLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(2),
  padding: `${space(0.6)} 0`,
  color: tokens.ink,
  textDecoration: "none",
  "&:hover": {
    textDecoration: "underline",
  },
});

const feedTreeDayStyles = css({
  color: tokens.accent,
  textDecoration: "underline",
  textUnderlineOffset: "3px",
  whiteSpace: "nowrap",
});

const feedTreeDescStyles = css({
  fontSize: "0.92rem",
  textAlign: "right",
  color: tokens.ink,
});

const rssIconLinkStyles = css({
  display: "inline-block",
  color: tokens.accent,
  textDecoration: "none",
  fontSize: "1.25rem",
  marginBottom: space(1),
});

const projectCardBaseStyles = css({
  width: "12rem",
  flexDirection: "column",
  verticalAlign: "top",
  color: `${tokens.ink} !important`,
  textDecoration: "none !important",
  padding: space(1),
  marginRight: space(1),
  marginBottom: space(1.5),
  "&:hover": {
    textDecoration: "underline !important",
  },
  "& img": {
    width: "100%",
    aspectRatio: "12 / 9",
    objectFit: "cover",
    border: `1px solid ${tokens.border}`,
    marginBottom: space(1),
    marginTop: space(0.5),
    display: "block",
  },
  "& p": {
    margin: "0 !important",
    lineHeight: 1.35,
  },
});

const projectNameStyles = css({
  fontWeight: 600,
  fontSize: "1.05em",
});

const projectDescStyles = css({
  fontSize: "0.88em",
});

const projectDateStyles = css({
  fontSize: "0.85em",
  fontStyle: "italic",
  color: tokens.muted,
});

const previewHeaderStyles = css({
  position: "relative",
  width: "100%",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "2.25rem 0 2rem",
  lineHeight: 1,
  fontSize: "1.08rem",
  "& a": {
    color: "#100f0f",
    textDecoration: "none",
    fontWeight: 400,
  },
  "& a:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
});

const previewHeaderBrandStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
});

const previewFooterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "1rem",
  width: "100%",
  padding: "2.5rem 0 1rem",
  marginTop: "auto",
  fontSize: "0.875rem",
  color: "#878580",
});

function PreviewMugView(handle: Handle<{ home: boolean }>) {
  return () => {
    const props = handle.props;
    return (
      <div
        data-mug-slot="true"
        data-mug-home={props.home ? "true" : "false"}
        mix={props.home ? homeMugSlotStyles : undefined}
      >
        <canvas
          width={props.home ? 250 : 100}
          height={props.home ? 180 : 50}
          aria-label="Spinning tea mug"
        />
      </div>
    );
  };
}

function encodeAssetSrc(raw: string): string {
  if (!raw.startsWith("/asset/")) return raw;
  const tail = raw.slice("/asset/".length);
  return `/asset/${tail
    .split("/")
    .map((seg) => encodeURIComponent(decodeURIComponent(seg)))
    .join("/")}`;
}

function GardenComponent(
  handle: Handle<{
    name: string;
    props: Record<string, string>;
    notes: GardenNote[];
    isHome: boolean;
    routeId: string;
    origin: string;
    hydrate?: boolean;
  }>,
) {
  return () => {
    const {
      name,
      props,
      notes,
      isHome,
      routeId,
      origin,
      hydrate = true,
    } = handle.props;
    switch (name) {
      case "Mug":
        return hydrate ? (
          <GardenMug home={isHome} />
        ) : (
          <PreviewMugView home={isHome} />
        );

      case "NowPlaying":
        return hydrate ? (
          <NowPlaying debug={props.debug === "true"} routeKey={routeId} />
        ) : (
          <div data-now-playing="true" />
        );

      case "Letterbird":
        return (
          <div mix={css({ margin: `${space(3)} 0` })}>
            <iframe
              src="https://letterbird.co/jackharrhy"
              mix={css({ width: "100%", height: "400px", border: 0 })}
              title="Contact form"
            />
          </div>
        );

      case "Project": {
        const variant = props.variant ?? "default";
        const href = props.link
          ? (sanitizeProseLinkHref(props.link) ?? "#")
          : "#";
        const external =
          href.startsWith("http://") || href.startsWith("https://");
        return (
          <a
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noopener noreferrer" : undefined}
            mix={[
              projectCardBaseStyles,
              css({
                display: variant === "block" ? "flex" : "inline-flex",
                fontSize: variant === "small" ? "0.84rem" : "1rem",
              }),
            ]}
          >
            {props.image && (
              <img src={encodeAssetSrc(props.image)} alt="" loading="lazy" />
            )}
            {props.name && <p mix={projectNameStyles}>{props.name}</p>}
            {props.description && (
              <p mix={projectDescStyles}>{props.description}</p>
            )}
            {props.date && <p mix={projectDateStyles}>{props.date}</p>}
          </a>
        );
      }

      case "Feed": {
        const source = props.source ?? "linkblog";
        const limit = Number(props.limit) || undefined;
        const items = getFeedPosts(notes, source).slice(0, limit);
        return (
          <ul>
            {items.map((item) => {
              const id = getNoteRouteId(item);
              return (
                <li key={item.uri}>
                  <p>
                    <a href={getNoteUrl(item)}>{deslugifyFeedId(id)}</a>
                    {item.subtitle && <> {item.subtitle}</>}
                  </p>
                </li>
              );
            })}
          </ul>
        );
      }

      case "FeedTree": {
        const source = props.source ?? "linkblog";
        const tree = getFeedTree(notes, source);
        const years = Object.entries(tree).toSorted((a, b) =>
          b[0].localeCompare(a[0]),
        );
        return (
          <div>
            <a
              href={`${origin}/${source}/rss.xml`}
              aria-label="RSS feed"
              data-rmx-document
              mix={rssIconLinkStyles}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4 11a9 9 0 0 1 9 9" />
                <path d="M4 4a16 16 0 0 1 16 16" />
                <circle cx="5" cy="19" r="1" fill="currentColor" />
              </svg>
            </a>
            <div mix={feedTreeRootStyles}>
              {years.map(([year, months]) => (
                <details key={year} open>
                  <summary mix={feedTreeYearSummaryStyles}>{year}</summary>
                  <div mix={feedTreeYearBodyStyles}>
                    {Object.entries(months)
                      .toSorted((a, b) => b[0].localeCompare(a[0]))
                      .map(([month, days]) => (
                        <details
                          key={`${year}-${month}`}
                          open
                          mix={feedTreeMonthStyles}
                        >
                          <summary>{month}</summary>
                          <ul>
                            {Object.entries(days)
                              .toSorted((a, b) => b[0].localeCompare(a[0]))
                              .map(([day, post]) => (
                                <li key={post.uri} mix={feedTreeItemStyles}>
                                  <a
                                    href={getNoteUrl(post)}
                                    mix={feedTreeLinkStyles}
                                  >
                                    <span mix={feedTreeDayStyles}>{day}</span>
                                    {post.subtitle && (
                                      <span mix={feedTreeDescStyles}>
                                        {post.subtitle}
                                      </span>
                                    )}
                                  </a>
                                </li>
                              ))}
                          </ul>
                        </details>
                      ))}
                  </div>
                </details>
              ))}
            </div>
          </div>
        );
      }

      default:
        return (
          <PublicPluginComponent name={name} props={props} ctx={{ routeId }} />
        );
    }
  };
}

function GardenDocument(
  handle: Handle<{
    title?: string;
    description?: string;
    origin: string;
    relMeLinks?: string[];
    noFooter?: boolean;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    const docTitle = props.title
      ? `${props.title.replaceAll("/", " / ")} · Jack Harrhy`
      : "Jack Harrhy";
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{docTitle}</title>
          <SocialMeta
            title={docTitle}
            description={props.description ?? siteBrand("hub:jack").description}
            image="/og.png"
          />
          {["linkblog", "posts", "devblog"].map((source) => (
            <link
              key={source}
              rel="alternate"
              type="application/rss+xml"
              href={`${props.origin}/${source}/rss.xml`}
              title={`${source === "devblog" ? "Devblog" : source === "linkblog" ? "Linkblog" : "Posts"} - Jack Harrhy`}
            />
          ))}
          {(props.relMeLinks ?? []).map((href) => (
            <link key={href} href={href} rel="me" />
          ))}
          <script type="module" src="/assets/garden-client.js" />
        </head>
        <body mix={[themeStyles(gardenTheme), themeRoot, gardenShellStyles]}>
          <div data-garden-shell="true" mix={gardenColumnStyles}>
            <header mix={gardenHeaderStyles}>
              {props.title && (
                <div mix={headerMugSlotStyles}>
                  <GardenMug home={false} />
                </div>
              )}
              <a href="/">Jack Harrhy</a>
              <nav aria-label="Primary" mix={gardenNavLinksStyles}>
                <a href="/about">About</a>
                <a href="/projects">Projects</a>
                <a href="/now">Now</a>
              </nav>
            </header>
            <main mix={gardenMainStyles}>{props.children}</main>
            {!props.noFooter && (
              <footer mix={gardenFooterStyles}>
                <span>Made with 🫖</span>
              </footer>
            )}
          </div>
        </body>
      </html>
    );
  };
}

export function GardenPage(
  handle: Handle<{
    note: GardenNote;
    allNotes: GardenNote[];
    origin: string;
  }>,
) {
  return () => {
    const { note, allNotes, origin } = handle.props;
    const routeId = getNoteRouteId(note);
    const isHome = routeId === "home";
    const displayName = getDisplayName(note);
    const index = buildNoteIndex(allNotes);
    const breadcrumbs = getBreadcrumbs(
      note,
      displayName,
      new Set(index.byRouteId.keys()),
    );
    const renderedTitle = getRenderedTitle(note, displayName);
    const relMeLinks = extractRelMeLinks(note.content);

    const isStandaloneLayout =
      note.customLayout === "fullpage" ||
      note.customLayout === "standalone" ||
      note.customLayout === "bare";

    const body = renderMarkdown(note.content, {
      resolveLink: (target) => index.resolveLink(target),
      renderComponent: (name, compProps) => (
        <GardenComponent
          name={name}
          props={compProps}
          notes={allNotes}
          isHome={isHome}
          routeId={routeId}
          origin={origin}
          hydrate={!isStandaloneLayout}
        />
      ),
    });

    if (isStandaloneLayout) {
      return (
        <html lang="en">
          <head>
            <meta charSet="utf-8" />
            <meta
              name="viewport"
              content="width=device-width,initial-scale=1"
            />
            <title>{`${displayName} · Jack Harrhy`}</title>
            {note.subtitle && (
              <meta name="description" content={note.subtitle} />
            )}
          </head>
          <body style={{ margin: 0, minHeight: "100dvh" }}>{body}</body>
        </html>
      );
    }

    return (
      <GardenDocument
        title={isHome ? undefined : displayName}
        description={note.subtitle}
        origin={origin}
        relMeLinks={relMeLinks}
        noFooter={isHome}
      >
        {!isHome && (
          <>
            {breadcrumbs.length > 0 && (
              <div mix={breadcrumbStyles}>
                {breadcrumbs.map((crumb, idx) => (
                  <span key={`${crumb.name}-${idx}`}>
                    {crumb.path ? (
                      <a href={crumb.path}>{crumb.name}</a>
                    ) : (
                      <span>{crumb.name}</span>
                    )}
                    {idx < breadcrumbs.length - 1 && (
                      <span mix={breadcrumbSepStyles}>/</span>
                    )}
                  </span>
                ))}
              </div>
            )}
            <h1 mix={pageTitleStyles}>{renderedTitle}</h1>
          </>
        )}
        {!isHome &&
          note.subtitle &&
          !shouldIncludeTitleInBreadcrumbs(routeId) && (
            <p mix={pageSubtitleStyles}>{note.subtitle}</p>
          )}
        {body}
      </GardenDocument>
    );
  };
}

export function GardenNotFound(
  handle: Handle<{
    allNotes: GardenNote[];
    origin: string;
  }>,
) {
  return () => {
    const props = handle.props;
    const index = buildNoteIndex(props.allNotes);
    const custom404 = index.byRouteId.get("404");
    if (custom404) {
      return (
        <GardenPage
          note={custom404}
          allNotes={props.allNotes}
          origin={props.origin}
        />
      );
    }
    return (
      <GardenDocument title="Not Found" origin={props.origin}>
        <h1 mix={pageTitleStyles}>Not Found</h1>
        <p>
          Nothing at this path. <a href="/">Back home</a>.
        </p>
      </GardenDocument>
    );
  };
}

export function GardenPreview(
  handle: Handle<{
    path: string;
    title: string;
    subtitle?: string;
    content: string;
    allNotes: GardenNote[];
    origin: string;
  }>,
) {
  return () => {
    const props = handle.props;
    const index = buildNoteIndex(props.allNotes);
    const routeId =
      props.path.replace(/^\/+|\/+$/g, "").toLowerCase() || "home";
    const isHome = routeId === "home";
    const syntheticNote: GardenNote = {
      uri: `preview://${routeId}`,
      cid: "preview",
      rkey: routeId.replace(/\//g, "-"),
      path: routeId,
      title: props.title || routeId,
      subtitle: props.subtitle || undefined,
      content: props.content,
      createdAt: new Date().toISOString(),
      visibility: "public",
    };
    const displayName = getDisplayName(syntheticNote);
    const breadcrumbs = getBreadcrumbs(
      syntheticNote,
      displayName,
      new Set([...index.byRouteId.keys(), routeId]),
    );
    const renderedTitle = getRenderedTitle(syntheticNote, displayName);

    return (
      <>
        <header mix={previewHeaderStyles}>
          <span mix={previewHeaderBrandStyles}>
            {!isHome && <PreviewMugView home={false} />}
            <a href="/">Jack Harrhy</a>
          </span>
          <nav aria-label="Preview navigation" mix={gardenNavLinksStyles}>
            <a href="/about">About</a>
            <a href="/projects">Projects</a>
            <a href="/now">Now</a>
          </nav>
        </header>
        <div mix={css({ flex: 1 })}>
          {!isHome && breadcrumbs.length > 0 && (
            <div mix={breadcrumbStyles}>
              {breadcrumbs.map((crumb, idx) => (
                <span key={`${crumb.name}-${idx}`}>
                  {crumb.path ? (
                    <a href={crumb.path}>{crumb.name}</a>
                  ) : (
                    <span>{crumb.name}</span>
                  )}
                  {idx < breadcrumbs.length - 1 && (
                    <span mix={breadcrumbSepStyles}>/</span>
                  )}
                </span>
              ))}
            </div>
          )}
          {!isHome && renderedTitle && (
            <h1 mix={pageTitleStyles}>{renderedTitle}</h1>
          )}
          {!isHome &&
            props.subtitle &&
            !shouldIncludeTitleInBreadcrumbs(routeId) && (
              <p mix={pageSubtitleStyles}>{props.subtitle}</p>
            )}
          {renderMarkdown(props.content, {
            resolveLink: (target) => index.resolveLink(target),
            renderComponent: (name, compProps) => (
              <GardenComponent
                name={name}
                props={compProps}
                notes={props.allNotes}
                isHome={isHome}
                routeId={routeId}
                origin={props.origin}
                hydrate={false}
              />
            ),
          })}
        </div>
        {!isHome && (
          <footer mix={previewFooterStyles}>
            <span>Made with 🫖</span>
          </footer>
        )}
      </>
    );
  };
}
