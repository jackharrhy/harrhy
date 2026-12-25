import { Button, Input } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourNews,
} from "../../orbs/harbour/store/index.ts";
import {
  buildEntityLookup,
  buildNewsEntityLogoMatcher,
  cleanWikiText,
  entityDetailHref,
  externalHostname,
  formatLongDate,
  formatShortDate,
  lookupEntityRef,
  normalizeExternalHref,
  resolveImageSrc,
  resolveNewsSourceIcon,
  resolveNewsSourceLabel,
} from "./helpers.ts";
import {
  ExternalLinkIcon,
  HarbourPaginationBar,
  HarbourRichText,
  HarbourShell,
  type HarbourPaginationInfo,
} from "./shell.tsx";
import {
  chipLinkStyles,
  clampThreeLinesStyles,
  clampTwoLinesStyles,
  directoryTabActiveStyles,
  directoryTabStyles,
  eventCoverImgStyles,
  eventCoverTintStyles,
  footerLinkStyles,
  inlineWikiLinkStyles,
  newsEntityLogoTileStyles,
  newsFallbackTileStyles,
  newsHeroCardStyles,
  newsHeroGridStyles,
  newsRowLinkStyles,
  newsSubHeroCardStyles,
  newsThumbWrapStyles,
  pageTitleStyles,
  primaryCtaButtonStyles,
  searchBarStyles,
  tagPillStyles,
  videoCoverWrapStyles,
} from "./styles.ts";

export interface HarbourNewsPageProps {
  items: readonly EnrichedHarbourNews[];
  allEntities?: readonly EnrichedHarbourEntity[];
  availableKinds?: readonly string[];
  activeTab?: "all" | "links" | "articles";
  pagination?: HarbourPaginationInfo;
  filters: {
    affiliation?: string;
    kind?: string;
    tag?: string;
    q?: string;
  };
}

export function NewsMetaLine(
  handle: Handle<{ item: EnrichedHarbourNews; showArticleBadge?: boolean }>,
) {
  return () => {
    const { item, showArticleBadge } = handle.props;
    const sourceLabel = resolveNewsSourceLabel(item);
    const sourceIcon = resolveNewsSourceIcon(item);
    const isArticle = item.news_kind === "article";
    return (
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem;font-size:0.8125rem;color:var(--hui-muted)">
        {sourceLabel ? (
          <span style="display:inline-flex;align-items:center;gap:0.35rem;font-weight:600;color:var(--hui-ink)">
            {sourceIcon ? (
              <img
                src={sourceIcon}
                alt=""
                loading="lazy"
                style="width:1rem;height:1rem;object-fit:contain;flex-shrink:0"
              />
            ) : null}
            <span>{sourceLabel}</span>
          </span>
        ) : null}
        {sourceLabel ? <span>·</span> : null}
        <span>{formatShortDate(item.published_at)}</span>
        {showArticleBadge && isArticle ? (
          <span mix={[tagPillStyles]}>Article</span>
        ) : null}
        {item.news_kind && item.news_kind !== "link" && !isArticle ? (
          <span mix={[tagPillStyles]}>{item.news_kind}</span>
        ) : null}
      </div>
    );
  };
}

const itemHref = (item: EnrichedHarbourNews) =>
  normalizeExternalHref(item.news_url) ?? `/news/${item.news_slug}`;
const isExternalItem = (item: EnrichedHarbourNews) =>
  Boolean(normalizeExternalHref(item.news_url));

export function HarbourNewsPage(handle: Handle<HarbourNewsPageProps>) {
  return () => {
    const props = handle.props;
    const activeTab =
      props.activeTab ??
      (props.filters.kind === "link"
        ? "links"
        : props.filters.kind === "article"
          ? "articles"
          : "all");
    const searchQuery = props.filters.q;
    const tabBasePath =
      activeTab === "links"
        ? "/news/links"
        : activeTab === "articles"
          ? "/news/articles"
          : "/news";

    // Feature up to 3 recent stories with real cover images at the top on page 1 when unfiltered
    const itemsWithCover = props.items.filter((it) =>
      Boolean(resolveImageSrc(it.cover_r2_key)),
    );
    const isFirstPage = (props.pagination?.offset ?? 0) === 0;
    const useHeadlineLayout =
      isFirstPage &&
      activeTab !== "articles" &&
      !searchQuery &&
      itemsWithCover.length >= 1;

    const heroItem = useHeadlineLayout ? itemsWithCover[0]! : null;
    const subHeroItems = useHeadlineLayout ? itemsWithCover.slice(1, 3) : [];
    const featuredIds = new Set(
      [heroItem, ...subHeroItems]
        .filter((x): x is EnrichedHarbourNews => Boolean(x))
        .map((x) => x.news_id),
    );
    const listItems = useHeadlineLayout
      ? props.items.filter((it) => !featuredIds.has(it.news_id))
      : props.items;

    const matchEntityLogo = buildNewsEntityLogoMatcher(props.allEntities);

    return (
      <HarbourShell
        title="NL Tech News & Updates | Silicon Harbour"
        active="news"
      >
        <div style="display:flex;flex-direction:column;gap:1.5rem">
          <div style="display:flex;flex-direction:column;gap:0.35rem">
            <h1 mix={[pageTitleStyles]}>News</h1>
            <p style="margin:0;color:var(--hui-muted);font-size:0.95rem">
              Local tech news, funding rounds, and community updates from
              Newfoundland &amp; Labrador.
            </p>
          </div>

          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:1rem;border-bottom:1px solid var(--hui-border)">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.25rem">
              {[
                { id: "all" as const, label: "All", href: "/news" },
                { id: "links" as const, label: "Links", href: "/news/links" },
                {
                  id: "articles" as const,
                  label: "Articles",
                  href: "/news/articles",
                },
              ].map((tab) => (
                <a
                  key={tab.id}
                  href={tab.href}
                  mix={[
                    directoryTabStyles,
                    activeTab === tab.id ? directoryTabActiveStyles : undefined,
                  ]}
                >
                  {tab.label}
                </a>
              ))}
            </div>
            <a
              href="/rss/news.xml"
              mix={[footerLinkStyles]}
              style="font-size:0.875rem;padding-bottom:0.5rem"
            >
              RSS feed
            </a>
          </div>

          <form method="get" action={tabBasePath} mix={[searchBarStyles]}>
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
              placeholder="Search news..."
              style="flex:1 1 16rem"
            />
            <Button type="submit" variant="primary">
              Search
            </Button>
            {searchQuery ? (
              <a href={tabBasePath} mix={[chipLinkStyles]}>
                Clear
              </a>
            ) : null}
          </form>

          {searchQuery ? (
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
              {props.items.length} result{props.items.length === 1 ? "" : "s"}{" "}
              for &ldquo;{searchQuery}&rdquo;
            </p>
          ) : null}

          <HarbourPaginationBar info={props.pagination} placement="top" />

          {props.items.length > 0 ? (
            <div style="display:flex;flex-direction:column;gap:1.5rem">
              {heroItem ? (
                <div style="display:flex;flex-direction:column;gap:1.25rem">
                  <a
                    href={itemHref(heroItem)}
                    target={isExternalItem(heroItem) ? "_blank" : undefined}
                    rel={
                      isExternalItem(heroItem)
                        ? "noopener noreferrer"
                        : undefined
                    }
                    mix={[newsHeroCardStyles]}
                  >
                    <div mix={[videoCoverWrapStyles]}>
                      <img
                        src={resolveImageSrc(heroItem.cover_r2_key)!}
                        alt=""
                        loading="lazy"
                        mix={[eventCoverImgStyles]}
                      />
                      <div mix={[eventCoverTintStyles]} />
                    </div>
                    <div style="display:flex;flex-direction:column;justify-content:center;gap:0.65rem">
                      <NewsMetaLine
                        item={heroItem}
                        showArticleBadge={activeTab === "all"}
                      />
                      <h2 style="margin:0;font-size:1.5rem;font-weight:700;line-height:1.25">
                        {heroItem.news_title}
                      </h2>
                      {heroItem.news_excerpt ? (
                        <p
                          mix={[clampThreeLinesStyles]}
                          style="margin:0;font-size:0.95rem;color:var(--hui-muted);line-height:1.55"
                        >
                          {cleanWikiText(heroItem.news_excerpt)}
                        </p>
                      ) : null}
                    </div>
                  </a>

                  {subHeroItems.length > 0 ? (
                    <div mix={[newsHeroGridStyles]}>
                      {subHeroItems.map((sub) => {
                        const subCover = resolveImageSrc(sub.cover_r2_key);
                        const ext = isExternalItem(sub);
                        return (
                          <a
                            key={sub.news_id}
                            href={itemHref(sub)}
                            target={ext ? "_blank" : undefined}
                            rel={ext ? "noopener noreferrer" : undefined}
                            mix={[newsSubHeroCardStyles]}
                          >
                            {subCover ? (
                              <div mix={[videoCoverWrapStyles]}>
                                <img
                                  src={subCover}
                                  alt=""
                                  loading="lazy"
                                  mix={[eventCoverImgStyles]}
                                />
                                <div mix={[eventCoverTintStyles]} />
                              </div>
                            ) : null}
                            <div style="display:flex;flex-direction:column;gap:0.35rem">
                              <NewsMetaLine
                                item={sub}
                                showArticleBadge={activeTab === "all"}
                              />
                              <h3 style="margin:0;font-size:1.125rem;font-weight:600;line-height:1.3">
                                {sub.news_title}
                              </h3>
                              {sub.news_excerpt ? (
                                <p
                                  mix={[clampTwoLinesStyles]}
                                  style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.45"
                                >
                                  {cleanWikiText(sub.news_excerpt)}
                                </p>
                              ) : null}
                            </div>
                          </a>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {listItems.length > 0 ? (
                <div style="display:flex;flex-direction:column;gap:0.75rem">
                  {listItems.map((item) => {
                    const thumb = resolveImageSrc(item.cover_r2_key);
                    const mentionedEntity = thumb
                      ? null
                      : matchEntityLogo(item);
                    const sourceIcon = resolveNewsSourceIcon(item);
                    const sourceLabel = resolveNewsSourceLabel(item);
                    const ext = isExternalItem(item);
                    return (
                      <a
                        key={item.news_id}
                        href={itemHref(item)}
                        target={ext ? "_blank" : undefined}
                        rel={ext ? "noopener noreferrer" : undefined}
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
                          <NewsMetaLine
                            item={item}
                            showArticleBadge={activeTab === "all"}
                          />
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
              ) : null}
            </div>
          ) : (
            <p style="margin:0;color:var(--hui-muted)">
              {searchQuery ? "No news matches your search." : "No news yet."}
            </p>
          )}
          <HarbourPaginationBar info={props.pagination} />
        </div>
      </HarbourShell>
    );
  };
}

export function HarbourNewsDetailPage(
  handle: Handle<{
    item: EnrichedHarbourNews;
    allEntities?: readonly EnrichedHarbourEntity[];
  }>,
) {
  return () => {
    const props = handle.props;
    const { item } = props;
    const lookup = buildEntityLookup(props.allEntities);
    const sourceLabel = resolveNewsSourceLabel(item);
    const externalUrl = normalizeExternalHref(item.news_url);
    const cover = resolveImageSrc(item.cover_r2_key);
    const sourceEntity = item.entity_slug
      ? lookupEntityRef(item.entity_slug, lookup)
      : undefined;

    return (
      <HarbourShell
        title={`${item.news_title} | Silicon Harbour`}
        active="news"
      >
        <div style="max-width:60ch;margin:0 auto;display:flex;flex-direction:column;gap:1.5rem">
          <article style="display:flex;flex-direction:column;gap:1.25rem">
            {cover && item.news_kind === "article" ? (
              <div mix={[videoCoverWrapStyles]}>
                <img src={cover} alt="" mix={[eventCoverImgStyles]} />
                <div mix={[eventCoverTintStyles]} />
              </div>
            ) : null}

            <div style="display:flex;flex-direction:column;gap:0.45rem">
              <h1 mix={[pageTitleStyles]}>{item.news_title}</h1>
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem;color:var(--hui-muted);font-size:0.9375rem">
                {sourceLabel ? (
                  sourceEntity ? (
                    <a
                      href={entityDetailHref(sourceEntity)}
                      mix={[inlineWikiLinkStyles]}
                    >
                      {sourceLabel}
                    </a>
                  ) : (
                    <span style="font-weight:500">{sourceLabel}</span>
                  )
                ) : null}
                {sourceLabel ? <span>·</span> : null}
                <span>{formatLongDate(item.published_at)}</span>
              </div>
            </div>

            {item.news_excerpt ? (
              <HarbourRichText raw={item.news_excerpt} lookup={lookup} />
            ) : null}

            {externalUrl ? (
              <div>
                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[primaryCtaButtonStyles]}
                >
                  <span>
                    Read on {sourceLabel ?? externalHostname(externalUrl)}
                  </span>
                  <ExternalLinkIcon />
                </a>
              </div>
            ) : null}
          </article>

          <div style="padding-top:1rem;border-top:1px solid color-mix(in oklab, var(--hui-border) 55%, transparent)">
            <a href="/news" mix={[footerLinkStyles]} style="font-size:0.875rem">
              ← Back to News
            </a>
          </div>
        </div>
      </HarbourShell>
    );
  };
}
