import { Button, ButtonLink, Input, Notice, Textarea } from "@harrhy/ui/native";
import {
  STUDIO_VIEW_TRANSITION_CSS,
  studioBodyStyles,
  studioFooterLinkStyles,
  StudioMainPane,
  StudioShell,
  studioSidebarFooterRowStyles,
  StudioSidebarNav,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import { themeRoot, themeStyles } from "@harrhy/ui/theme";
import type { Handle, RemixNode } from "remix/component";
import { DomainSwitcher } from "../domain-switcher.tsx";
import type {
  EnrichedHarbourEntity,
  HarbourActorCapabilities,
} from "../../orbs/harbour/store/index.ts";
import {
  formatAccountLabel,
  formatRoleLabel,
  resolveImageSrc,
  type HarbourHrefBuilder,
  type HarbourManagePageProps,
  type HarbourManageTab,
  type HarbourPortalTab,
} from "./helpers.ts";
import {
  brandLinkStyles,
  compactHarbourTheme,
  formCardStyles,
  harbourBadgeStyles,
  harbourSearchFormStyles,
  inlineFormStyles,
  pageDescStyles,
  pageHeaderActionsStyles,
  pageHeaderTopRowStyles,
  pageHeaderWrapStyles,
  pageHeadingStyles,
  pageTitleGroupStyles,
  STUDIO_RESET_CSS,
  thumbBoxStyles,
  thumbHeroBoxStyles,
  thumbLargeBoxStyles,
  topRightBarStyles,
  underlineTabBarStyles,
  underlineTabCountStyles,
  underlineTabStyles,
  type HarbourBadgeTone,
  type HarbourFilterPill,
} from "./styles.ts";

export function HarbourBadge(
  handle: Handle<{
    tone?: HarbourBadgeTone;
    children: RemixNode;
  }>,
) {
  return () => (
    <span
      data-sh-badge={handle.props.tone ?? "default"}
      mix={harbourBadgeStyles}
    >
      {handle.props.children}
    </span>
  );
}

export function HarbourPageHeader(
  handle: Handle<{
    title: string;
    count?: number;
    description?: string;
    searchAction?: string;
    searchQuery?: string;
    searchPlaceholder?: string;
    hiddenFields?: Record<string, string | undefined>;
    pills?: readonly HarbourFilterPill[];
    createHref?: string;
    createLabel?: string;
    rightSlot?: RemixNode;
  }>,
) {
  return () => {
    const p = handle.props;
    const hasPills = Boolean(p.pills && p.pills.length > 0);
    const inlineSearchInTopRow = !hasPills && Boolean(p.searchAction);
    const hasTopRight = Boolean(
      inlineSearchInTopRow || p.rightSlot || p.createHref,
    );

    const searchFormNode = p.searchAction ? (
      <form
        method="get"
        action={p.searchAction}
        mix={harbourSearchFormStyles}
        style={hasPills ? "width:100%" : undefined}
      >
        {Object.entries(p.hiddenFields ?? {}).map(([k, v]) =>
          v ? <input key={k} type="hidden" name={k} value={v} /> : null,
        )}
        <Input
          name="q"
          value={p.searchQuery ?? ""}
          placeholder={p.searchPlaceholder ?? "Search..."}
          data-harbour-live-search=""
          style={
            hasPills
              ? "flex:1 1 16rem;min-height:2.25rem;height:2.25rem;padding:0.32rem 0.7rem;font-size:0.86rem"
              : "width:15rem;min-width:10.5rem;min-height:2.15rem;height:2.15rem;padding:0.28rem 0.65rem;font-size:0.82rem"
          }
        />
        <Button
          type="submit"
          variant={hasPills ? "primary" : "secondary"}
          style="min-height:2.25rem;height:2.25rem;padding:0 0.9rem;font-size:0.82rem"
        >
          Search
        </Button>
      </form>
    ) : null;

    return (
      <div mix={pageHeaderWrapStyles}>
        <div mix={pageHeaderTopRowStyles}>
          <div style="min-width:0">
            <div mix={pageTitleGroupStyles}>
              <h1 mix={pageHeadingStyles}>{p.title}</h1>
              {p.count !== undefined && (
                <HarbourBadge tone="default">{p.count}</HarbourBadge>
              )}
            </div>
            {p.description && <p mix={pageDescStyles}>{p.description}</p>}
          </div>
          {hasTopRight && (
            <div mix={pageHeaderActionsStyles}>
              {inlineSearchInTopRow && searchFormNode}
              {p.rightSlot}
              {p.createHref && (
                <ButtonLink href={p.createHref} variant="primary">
                  {p.createLabel ?? "+ New"}
                </ButtonLink>
              )}
            </div>
          )}
        </div>

        {hasPills && (
          <nav aria-label={`${p.title} categories`} mix={underlineTabBarStyles}>
            {p.pills!.map((pill) => (
              <a
                key={pill.label}
                href={pill.href}
                data-active={pill.active ? "true" : undefined}
                aria-current={pill.active ? "page" : undefined}
                mix={underlineTabStyles}
              >
                <span>{pill.label}</span>
                {pill.count !== undefined && pill.count > 0 && (
                  <span mix={underlineTabCountStyles}>{pill.count}</span>
                )}
              </a>
            ))}
          </nav>
        )}

        {hasPills && searchFormNode ? (
          <div style="display:flex;align-items:center;gap:0.5rem">
            {searchFormNode}
          </div>
        ) : null}
      </div>
    );
  };
}

export function RecordThumb(
  handle: Handle<{
    src?: string | null;
    name: string;
    cover?: boolean;
    hero?: boolean;
    size?: "md" | "lg";
  }>,
) {
  return () => {
    const { src, name, cover, hero, size = "md" } = handle.props;
    const resolved = resolveImageSrc(src);
    const boxMix = hero
      ? thumbHeroBoxStyles
      : size === "lg"
        ? thumbLargeBoxStyles
        : thumbBoxStyles;
    const vtStyle = hero
      ? "view-transition-name:studio-record-hero"
      : undefined;
    if (resolved) {
      return (
        <span
          mix={boxMix}
          data-vt-thumb={hero ? undefined : "1"}
          style={
            vtStyle
              ? `${vtStyle};background:${cover ? "var(--sh-soft)" : "#fff"}`
              : `background:${cover ? "var(--sh-soft)" : "#fff"}`
          }
        >
          <img
            src={resolved}
            alt={name}
            loading="lazy"
            style={
              cover
                ? "width:100%;height:100%;object-fit:cover;display:block"
                : "width:100%;height:100%;object-fit:contain;padding:3px;display:block"
            }
          />
        </span>
      );
    }
    return (
      <span mix={boxMix} data-vt-thumb={hero ? undefined : "1"} style={vtStyle}>
        <span style="font-size:0.74rem;font-weight:600;color:var(--sh-heading)">
          {(name || "SH").slice(0, 2).toUpperCase()}
        </span>
      </span>
    );
  };
}

export function ViewAsSwitcher(
  handle: Handle<{
    viewAs: HarbourManagePageProps["viewAs"];
  }>,
) {
  return () => {
    const { viewAs } = handle.props;
    if (!viewAs) return null;
    return (
      <div style="display:inline-flex;align-items:center;gap:0.45rem">
        <form
          method="post"
          action="/manage/view-as"
          style="display:inline-flex;align-items:center;gap:0.4rem;margin:0"
        >
          <input type="hidden" name="return_to" value={viewAs.returnTo} />
          <label
            for="harbour-view-as"
            style="font-size:0.74rem;color:var(--hui-muted);white-space:nowrap"
          >
            View as
          </label>
          <select
            id="harbour-view-as"
            name="as_did"
            data-harbour-autosubmit=""
            style="padding:0.26rem 0.55rem;line-height:1.25;font-size:0.78rem;border:1px solid var(--hui-control-border);background:var(--hui-surface);color:var(--hui-ink);max-width:17rem;cursor:pointer"
          >
            <option value="" selected={!viewAs.activeDid}>
              Yourself (Superadmin)
            </option>
            {viewAs.options.map((opt) => (
              <option
                key={opt.did}
                value={opt.did}
                selected={viewAs.activeDid === opt.did}
              >
                {opt.label}
              </option>
            ))}
          </select>
          <noscript>
            <Button type="submit" variant="secondary">
              Switch
            </Button>
          </noscript>
        </form>
        {viewAs.activeDid ? (
          <form method="post" action="/manage/view-as" mix={inlineFormStyles}>
            <input type="hidden" name="as_did" value="" />
            <input type="hidden" name="return_to" value="/manage" />
            <button
              type="submit"
              title="Previewing in read-only mode. Click to exit."
              style="display:inline-flex;align-items:center;gap:0.3rem;padding:0.22rem 0.55rem;font-size:0.74rem;font-weight:600;border:1px solid var(--hui-accent);background:var(--hui-elevated);color:var(--hui-accent);cursor:pointer;line-height:1.25"
            >
              Preview · Exit
            </button>
          </form>
        ) : null}
      </div>
    );
  };
}

export function HarbourRichEditor(
  handle: Handle<{
    id: string;
    name: string;
    value?: string | null;
    placeholder?: string;
    rows?: number;
  }>,
) {
  return () => {
    const props = handle.props;
    const initial = props.value ?? "";
    return (
      <div
        class="sh-prose-wrap"
        data-harbour-prose=""
        data-placeholder={
          props.placeholder ??
          "Write a description or link Silicon Harbour listings."
        }
      >
        <div class="sh-prose-toolbar">
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="bold"
            title="Bold"
          >
            B
          </button>
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="italic"
            title="Italic"
            style="font-style:italic"
          >
            I
          </button>
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="code"
            title="Inline code"
            style="font-family:var(--hui-font-mono)"
          >
            {"</>"}
          </button>
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="link"
            title="Insert external link"
          >
            Link
          </button>
          <button
            type="button"
            class="sh-prose-btn sh-prose-btn-wiki"
            data-prose-cmd="wikilink"
            title="Link a Silicon Harbour listing"
          >
            + Link Listing
          </button>
        </div>
        <div class="sh-wiki-popover" data-wiki-popover="" style="display:none">
          <div class="sh-wiki-results" data-wiki-results="" />
        </div>
        <div class="sh-prose-surface" data-prose-mount="" />
        <Textarea
          id={props.id}
          name={props.name}
          rows={props.rows ?? 4}
          value={initial}
          placeholder={props.placeholder}
          data-prose-input=""
        />
      </div>
    );
  };
}

export function ManageDocument(
  handle: Handle<{ title: string; children: RemixNode }>,
) {
  return () => (
    <html lang="en" {...themeRoot} mix={themeStyles(compactHarbourTheme)}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{handle.props.title}</title>
        <style>{`${STUDIO_RESET_CSS}${STUDIO_VIEW_TRANSITION_CSS}`}</style>
      </head>
      <body mix={studioBodyStyles}>
        {handle.props.children}
        <script type="module" src="/assets/harbour-manage-client.js" />
      </body>
    </html>
  );
}

export function buildManageNavSections(params: {
  activeTab: HarbourManageTab | HarbourPortalTab;
  allowedSet: ReadonlySet<HarbourManageTab>;
  pendingJobsCount: number;
  activeAccessEntities: readonly EnrichedHarbourEntity[];
  extraNavSections?: readonly StudioNavSection[];
  buildHref: HarbourHrefBuilder;
}): StudioNavSection[] {
  const {
    activeTab,
    allowedSet,
    pendingJobsCount,
    activeAccessEntities,
    extraNavSections = [],
    buildHref,
  } = params;

  return [
    {
      title: "Home",
      items: [
        {
          id: "overview",
          label: "Dashboard",
          href: buildHref({ tab: "overview" }),
          active: activeTab === "overview",
        },
        {
          id: "jobs",
          label: "Job Review",
          href: buildHref({ tab: "jobs" }),
          active: activeTab === "jobs",
          badge: pendingJobsCount > 0 ? pendingJobsCount : null,
          badgeTone: "accent",
        },
      ],
    },
    {
      title: "Directory",
      items: [
        ...(allowedSet.has("entities")
          ? [
              {
                id: "entities",
                label: "Listings",
                href: buildHref({ tab: "entities" }),
                active: activeTab === "entities",
              },
            ]
          : []),
        ...(allowedSet.has("events")
          ? [
              {
                id: "events",
                label: "Events",
                href: buildHref({ tab: "events" }),
                active: activeTab === "events",
              },
            ]
          : []),
        ...(allowedSet.has("news")
          ? [
              {
                id: "news",
                label: "News",
                href: buildHref({ tab: "news" }),
                active: activeTab === "news",
              },
            ]
          : []),
        ...(allowedSet.has("media")
          ? [
              {
                id: "media",
                label: "Media",
                href: buildHref({ tab: "media" }),
                active: activeTab === "media",
              },
            ]
          : []),
      ],
    },
    ...(allowedSet.has("access") ||
    allowedSet.has("imports") ||
    allowedSet.has("analytics") ||
    allowedSet.has("audit")
      ? [
          {
            title: "Operations",
            items: [
              ...(allowedSet.has("access")
                ? [
                    {
                      id: "access",
                      label: "Access",
                      href: buildHref({
                        tab: "access",
                        entity: activeAccessEntities[0]?.entity_id,
                      }),
                      active: activeTab === "access",
                    },
                  ]
                : []),
              ...(allowedSet.has("imports")
                ? [
                    {
                      id: "imports",
                      label: "Imports",
                      href: buildHref({ tab: "imports" }),
                      active: activeTab === "imports",
                    },
                  ]
                : []),
              ...(allowedSet.has("analytics")
                ? [
                    {
                      id: "analytics",
                      label: "Analytics",
                      href: buildHref({ tab: "analytics" }),
                      active: activeTab === "analytics",
                    },
                  ]
                : []),
              ...(allowedSet.has("audit")
                ? [
                    {
                      id: "audit",
                      label: "Activity",
                      href: buildHref({ tab: "audit" }),
                      active: activeTab === "audit",
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
    ...extraNavSections,
  ];
}

export function ManageStudioFrame(
  handle: Handle<{
    homeHref: string;
    navSections: readonly StudioNavSection[];
    capabilities: HarbourActorCapabilities;
    displayUser: string;
    liveSiteHref: string;
    requestUrl?: URL;
    viewAs?: HarbourManagePageProps["viewAs"];
    topRightSlot?: RemixNode;
    notice?: string | null;
    error?: string | null;
    editorDialog?: RemixNode;
    children: RemixNode;
  }>,
) {
  return () => {
    const {
      homeHref,
      navSections,
      capabilities,
      displayUser,
      liveSiteHref,
      requestUrl,
      viewAs,
      topRightSlot,
      notice,
      error,
      editorDialog,
      children,
    } = handle.props;

    return (
      <ManageDocument title="Manage | Silicon Harbour">
        <StudioShell
          topLeft={
            <>
              <DomainSwitcher
                currentId="hub:siliconharbour"
                requestUrl={requestUrl}
                enabled={capabilities.isSuperadmin || Boolean(viewAs)}
                homeHref={homeHref}
                icon={
                  <img
                    src="/siliconharbour.svg"
                    alt=""
                    style="height:1.2rem;width:auto;display:block"
                  />
                }
              />
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>Manage</span>
            </>
          }
          topRight={
            topRightSlot ?? (
              <div mix={topRightBarStyles}>
                <ViewAsSwitcher viewAs={viewAs} />
                <HarbourBadge tone="default">
                  {formatRoleLabel(capabilities)}
                </HarbourBadge>
              </div>
            )
          }
          sidebar={
            <StudioSidebarNav
              sections={navSections}
              footer={
                <div mix={studioSidebarFooterRowStyles}>
                  <span style="font-size:0.74rem;color:var(--hui-muted)">
                    {displayUser}
                  </span>
                  <a
                    href={liveSiteHref}
                    data-rmx-document
                    mix={studioFooterLinkStyles}
                  >
                    Live site
                  </a>
                </div>
              }
            />
          }
          main={
            <StudioMainPane dialog={editorDialog ?? null}>
              {notice && <Notice tone="success">{notice}</Notice>}
              {error && <Notice tone="danger">{error}</Notice>}
              {children}
            </StudioMainPane>
          }
        />
      </ManageDocument>
    );
  };
}

export function HarbourManageForbidden(
  handle: Handle<{
    actorDid: string;
    actorHandle?: string;
  }>,
) {
  return () => {
    const { actorDid, actorHandle } = handle.props;
    return (
      <ManageDocument title="Access Denied | Silicon Harbour">
        <StudioShell
          hideSidebar
          topLeft={
            <>
              <a href="/" mix={brandLinkStyles}>
                <img
                  src="/siliconharbour.svg"
                  alt=""
                  style="height:1.35rem;width:auto;display:block"
                />
                <span>siliconharbour.dev</span>
              </a>
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>Manage</span>
            </>
          }
          main={
            <StudioMainPane maxWidth="38rem">
              <div mix={formCardStyles}>
                <h1 mix={pageHeadingStyles}>Access Denied</h1>
                <Notice tone="danger">
                  You don&apos;t have permission to access Silicon Harbour
                  Manage with this account (
                  {actorHandle ?? formatAccountLabel(actorDid).primary}).
                </Notice>
                <div>
                  <ButtonLink href="/" variant="secondary">
                    Back to Silicon Harbour
                  </ButtonLink>
                </div>
              </div>
            </StudioMainPane>
          }
        />
      </ManageDocument>
    );
  };
}
