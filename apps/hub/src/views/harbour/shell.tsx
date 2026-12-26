import {
  createOffsetPageHrefBuilder,
  Pagination,
  type PaginationPlacement,
} from "@harrhy/ui/native";
import { harbourTheme, themeRoot, themeStyles } from "@harrhy/ui/theme";
import type { Handle, RemixNode } from "remix/component";
import { siteBrand } from "../../brand.ts";
import { SocialMeta } from "../social-meta.tsx";
import {
  entityDetailHref,
  NAV_ITEMS,
  normalizeExternalHref,
  parseWikiBracketContent,
  resolveImageSrc,
  type EntityLookupMap,
  type HarbourNavSection,
} from "./helpers.ts";
import {
  avatarBoxLgStyles,
  avatarImgStyles,
  brandLinkStyles,
  brandLogoStyles,
  footerInnerStyles,
  footerLinkGroupStyles,
  footerLinkStyles,
  footerStyles,
  headerBarStyles,
  headerInnerStyles,
  hybridPillStyles,
  inlineWikiLinkStyles,
  logoBoxBorderedMdStyles,
  logoBoxLgStyles,
  logoBoxMdStyles,
  logoBoxSmStyles,
  logoFallbackStyles,
  logoImgStyles,
  mainStyles,
  navLinkActiveStyles,
  navLinkStyles,
  navListStyles,
  onsitePillStyles,
  proseContainerStyles,
  remotePillStyles,
  shellBodyStyles,
} from "./styles.ts";

export interface HarbourPaginationInfo {
  total: number;
  limit: number;
  offset: number;
  basePath: string;
  query?: Record<string, string | readonly string[] | undefined>;
}

export function HarbourPaginationBar(
  handle: Handle<{
    info?: HarbourPaginationInfo;
    placement?: PaginationPlacement;
  }>,
) {
  return (): RemixNode => {
    const { info, placement = "bottom" } = handle.props;
    if (!info || info.total <= info.limit) return null;
    return (
      <Pagination
        total={info.total}
        limit={info.limit}
        offset={info.offset}
        placement={placement}
        buildHref={createOffsetPageHrefBuilder({
          basePath: info.basePath,
          limit: info.limit,
          query: info.query,
        })}
      />
    );
  };
}

export function ExternalLinkIcon() {
  return () => (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      style="flex-shrink:0"
    >
      <path d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
    </svg>
  );
}

export function HarbourShell(
  handle: Handle<{
    title: string;
    active?: HarbourNavSection;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{props.title}</title>
          <SocialMeta
            title={props.title}
            description={siteBrand("hub:siliconharbour").description}
            image="/og.png"
          />
          <link rel="icon" href="/siliconharbour.svg" type="image/svg+xml" />
          <link
            rel="alternate"
            type="application/rss+xml"
            title="Silicon Harbour All Updates"
            href="/feed.rss"
          />
          <link
            rel="alternate"
            type="application/rss+xml"
            title="Silicon Harbour Jobs"
            href="/rss/jobs.xml"
          />
          <link
            rel="alternate"
            type="application/rss+xml"
            title="Silicon Harbour Events"
            href="/rss/events.xml"
          />
          <link
            rel="alternate"
            type="application/rss+xml"
            title="Silicon Harbour News"
            href="/rss/news.xml"
          />
        </head>
        <body mix={[themeStyles(harbourTheme), themeRoot, shellBodyStyles]}>
          <header mix={[headerBarStyles]}>
            <div mix={[headerInnerStyles]}>
              <a href="/" mix={[brandLinkStyles]}>
                <img
                  src="/siliconharbour.svg"
                  alt="Silicon Harbour"
                  mix={[brandLogoStyles]}
                />
                <span>siliconharbour.dev</span>
              </a>
              <nav aria-label="Primary" mix={[navListStyles]}>
                {NAV_ITEMS.map((item) => (
                  <a
                    key={item.id}
                    href={item.href}
                    mix={
                      props.active === item.id
                        ? [navLinkStyles, navLinkActiveStyles]
                        : [navLinkStyles]
                    }
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            </div>
          </header>

          <main mix={[mainStyles]}>{props.children}</main>

          <footer mix={[footerStyles]}>
            <div mix={[footerInnerStyles]}>
              <div mix={[footerLinkGroupStyles]}>
                <a href="/stay-connected" mix={[footerLinkStyles]}>
                  Stay Connected
                </a>
              </div>
              <div mix={[footerLinkGroupStyles]}>
                <a href="/about" mix={[footerLinkStyles]}>
                  About
                </a>
                <a href="/api" mix={[footerLinkStyles]}>
                  API
                </a>
                <a href="/sitemap" mix={[footerLinkStyles]}>
                  Sitemap
                </a>
                <a href="/manage" mix={[footerLinkStyles]}>
                  Admin
                </a>
              </div>
            </div>
          </footer>
          <script type="module" src="/assets/harbour-client.js" />
        </body>
      </html>
    );
  };
}

export function OrgLogo(
  handle: Handle<{
    name: string;
    logo: string | null | undefined;
    size?: "sm" | "md" | "lg" | "avatar-lg";
    bordered?: boolean;
    cover?: boolean;
  }>,
) {
  return () => {
    const props = handle.props;
    const src = resolveImageSrc(props.logo);
    const boxStyle =
      props.size === "avatar-lg"
        ? avatarBoxLgStyles
        : props.size === "lg"
          ? logoBoxLgStyles
          : props.size === "sm"
            ? logoBoxSmStyles
            : props.bordered && src
              ? logoBoxBorderedMdStyles
              : logoBoxMdStyles;
    const fallbackFontSize =
      props.size === "avatar-lg"
        ? "2rem"
        : props.size === "lg"
          ? "1.75rem"
          : props.size === "sm"
            ? "0.875rem"
            : "1.125rem";
    return (
      <div mix={[boxStyle]}>
        {src ? (
          <img
            src={src}
            alt={`${props.name} logo`}
            loading="lazy"
            mix={[props.cover ? avatarImgStyles : logoImgStyles]}
          />
        ) : (
          <div
            mix={[logoFallbackStyles]}
            style={`font-size:${fallbackFontSize}`}
          >
            {props.name.charAt(0).toUpperCase()}
          </div>
        )}
      </div>
    );
  };
}

export function WorkplaceBadge(
  handle: Handle<{ workplaceType: string | null }>,
) {
  return () => {
    const wt = handle.props.workplaceType?.toLowerCase();
    if (wt === "remote") return <span mix={[remotePillStyles]}>Remote</span>;
    if (wt === "hybrid") return <span mix={[hybridPillStyles]}>Hybrid</span>;
    if (wt === "onsite") return <span mix={[onsitePillStyles]}>Onsite</span>;
    return null;
  };
}

function InlineRichSegments(
  handle: Handle<{
    text: string;
    lookup: EntityLookupMap;
    keyPrefix: string;
  }>,
) {
  return () => {
    const { text, lookup, keyPrefix } = handle.props;
    const nodes: RemixNode[] = [];
    const tokenRe =
      /\[\[([^\]]+)\]\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    let seq = 0;

    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > lastIdx) {
        nodes.push(text.slice(lastIdx, match.index));
      }
      const key = `${keyPrefix}-${seq++}`;
      if (match[1] !== undefined) {
        const parsed = parseWikiBracketContent(match[1], lookup);
        const linkNode = parsed.targetEntity ? (
          <a
            key={`${key}-link`}
            href={entityDetailHref(parsed.targetEntity)}
            mix={[inlineWikiLinkStyles]}
          >
            {parsed.targetEntity.entity_name}
          </a>
        ) : (
          <strong key={`${key}-strong`}>{parsed.targetText}</strong>
        );
        if (parsed.role && parsed.prep) {
          nodes.push(`${parsed.role} ${parsed.prep} `, linkNode);
        } else {
          nodes.push(linkNode);
        }
      } else if (match[2] !== undefined && match[3] !== undefined) {
        const label = match[2];
        const rawHref = match[3].trim();
        const isInternal = rawHref.startsWith("/") && !rawHref.startsWith("//");
        const safeHref = isInternal
          ? rawHref
          : rawHref.startsWith("mailto:")
            ? rawHref
            : normalizeExternalHref(rawHref);
        if (safeHref) {
          nodes.push(
            <a
              key={key}
              href={safeHref}
              target={isInternal ? undefined : "_blank"}
              rel={isInternal ? undefined : "noopener noreferrer"}
              mix={[inlineWikiLinkStyles]}
            >
              {label}
            </a>,
          );
        } else {
          nodes.push(label);
        }
      } else if (match[4] !== undefined) {
        nodes.push(<strong key={key}>{match[4]}</strong>);
      } else if (match[5] !== undefined) {
        nodes.push(
          <code
            key={key}
            style="font-family:var(--hui-font-mono);font-size:0.875em;background:var(--hui-elevated);padding:0.1rem 0.35rem"
          >
            {match[5]}
          </code>,
        );
      } else if (match[6] !== undefined) {
        nodes.push(<em key={key}>{match[6]}</em>);
      }
      lastIdx = match.index + match[0].length;
    }

    if (lastIdx < text.length) {
      nodes.push(text.slice(lastIdx));
    }
    return <>{nodes}</>;
  };
}

export function HarbourRichText(
  handle: Handle<{
    raw: string | null | undefined;
    lookup?: EntityLookupMap;
  }>,
) {
  return () => {
    const { raw, lookup = new Map() } = handle.props;
    if (!raw || !raw.trim()) return null;
    const blocks = raw
      .replace(/\r\n/g, "\n")
      .trim()
      .split(/\n{2,}/);

    return (
      <div mix={[proseContainerStyles]}>
        {blocks.map((block, bIdx) => {
          const lines = block
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean);
          if (lines.length === 0) return null;
          const allBullets = lines.every((l) => /^[-*]\s+/.test(l));
          if (allBullets) {
            return (
              <ul
                key={`b-${bIdx}`}
                style="margin:0;padding-left:1.35rem;display:flex;flex-direction:column;gap:0.35rem"
              >
                {lines.map((line, lIdx) => (
                  <li key={`li-${lIdx}`}>
                    <InlineRichSegments
                      text={line.replace(/^[-*]\s+/, "")}
                      lookup={lookup}
                      keyPrefix={`b${bIdx}-l${lIdx}`}
                    />
                  </li>
                ))}
              </ul>
            );
          }
          return (
            <p key={`b-${bIdx}`} style="margin:0;white-space:pre-line">
              {lines.map((line, lIdx) => (
                <span key={`ln-${lIdx}`}>
                  {lIdx > 0 ? "\n" : null}
                  <InlineRichSegments
                    text={line}
                    lookup={lookup}
                    keyPrefix={`b${bIdx}-l${lIdx}`}
                  />
                </span>
              ))}
            </p>
          );
        })}
      </div>
    );
  };
}
