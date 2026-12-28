import {
  clientEntry,
  css,
  navigate,
  on,
  ref,
  type Handle,
  type RemixNode,
} from "remix/component";
import { Badge, Button, ButtonLink, Input, Notice } from "./components.tsx";
import { dismissOnOutsideOrEscape } from "./primitives.tsx";
import { themeRoot, themeStyles, tokens, type ThemeTokens } from "./theme.ts";

export const HUI_STUDIO_CLIENT_MODULE_URL = "/@harrhy/ui/studio.js";

function isMobileStudioViewport(ownerDoc?: Document | null): boolean {
  const win =
    ownerDoc?.defaultView ??
    (typeof window !== "undefined" ? window : undefined);
  return (
    typeof win?.matchMedia === "function" &&
    win.matchMedia("(max-width: 52rem)").matches
  );
}

export const studioBodyStyles = css({
  margin: 0,
  height: "100dvh",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  fontSize: "0.875rem",
});

export const studioTopBarStyles = css({
  height: "2.75rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0 0.75rem",
  background: tokens.surface,
  borderBottom: `1px solid ${tokens.border}`,
  minWidth: 0,
});

export const studioTopGroupStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  minWidth: 0,
});

export const studioIconBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  borderRadius: "4px",
  width: "1.85rem",
  height: "1.85rem",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  flexShrink: 0,
  "&:hover": {
    background: tokens.canvas,
  },
});

export function StudioSidebarToggleIcon(_handle: Handle) {
  return () => (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.5 3.5h11v9h-11v-9ZM6 3.5v9"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const studioTopSlashStyles = css({
  color: tokens.border,
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  lineHeight: 1.2,
  userSelect: "none",
  flexShrink: 0,
});

export const studioTopCrumbStyles = css({
  color: tokens.muted,
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  lineHeight: 1.2,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export interface StudioDomainItem {
  id: string;
  domain: string;
  label: string;
  href: string;
  iconUrl?: string;
  current?: boolean;
}

export interface StudioDomainSwitcherProps {
  /** The domain the user is currently on (e.g. `infra.harrhy.xyz`, `plow.harrhy.xyz`). */
  currentDomain: string;
  /** Fallback link href when no multi-domain menu is shown. Defaults to `/`. */
  homeHref?: string;
  /** Optional leading icon/mark shown before the domain text. */
  icon?: RemixNode;
  /** Domains available to switch to. Renders a dropdown when 2+ items are present. */
  items?: readonly StudioDomainItem[];
}

const studioDomainLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.4rem",
  padding: "0.18rem 0.35rem",
  borderRadius: "4px",
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontWeight: 650,
  fontSize: "0.85rem",
  letterSpacing: "-0.015em",
  lineHeight: 1.2,
  whiteSpace: "nowrap",
  "&:hover": {
    background: tokens.canvas,
  },
});

const studioDomainDetailsStyles = css({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  "&[open] > summary": {
    background: tokens.canvas,
    boxShadow: `inset 0 0 0 1px ${tokens.border}`,
  },
  "&[open] > summary svg[data-domain-chevron]": {
    transform: "rotate(180deg)",
  },
});

const studioDomainSummaryStyles = css({
  listStyle: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.2rem 0.42rem",
  borderRadius: "4px",
  color: tokens.ink,
  fontFamily: tokens.font.display,
  fontWeight: 650,
  fontSize: "0.85rem",
  letterSpacing: "-0.015em",
  lineHeight: 1.2,
  whiteSpace: "nowrap",
  cursor: "pointer",
  userSelect: "none",
  "&::-webkit-details-marker": {
    display: "none",
  },
  "&:hover": {
    background: tokens.canvas,
  },
});

const studioDomainChevronStyles = css({
  color: tokens.muted,
  flexShrink: 0,
  transition: "transform 120ms ease",
});

const studioDomainMenuStyles = css({
  position: "absolute",
  top: "calc(100% + 0.32rem)",
  left: 0,
  zIndex: 80,
  minWidth: "15.5rem",
  maxWidth: "min(20rem, calc(100vw - 1.5rem))",
  maxHeight: "min(26rem, calc(100dvh - 4rem))",
  overflowY: "auto",
  padding: "0.28rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  boxShadow: "0 10px 28px rgb(0 0 0 / 0.14)",
  display: "flex",
  flexDirection: "column",
  gap: "0.1rem",
});

const studioDomainItemStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.55rem",
  padding: "0.38rem 0.48rem",
  borderRadius: "4px",
  color: tokens.ink,
  textDecoration: "none",
  "&:hover": {
    background: tokens.canvas,
  },
  "&[aria-current='page']": {
    background: tokens.canvas,
  },
});

const studioDomainIconStyles = css({
  width: "1.45rem",
  height: "1.45rem",
  borderRadius: "4px",
  objectFit: "contain",
  flexShrink: 0,
  display: "block",
});

const studioDomainTextStyles = css({
  display: "flex",
  flexDirection: "column",
  minWidth: 0,
  flex: 1,
  gap: "0.06rem",
});

const studioDomainHostStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.77rem",
  fontWeight: 600,
  lineHeight: 1.2,
  color: tokens.ink,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const studioDomainLabelStyles = css({
  fontFamily: tokens.font.ui,
  fontSize: "0.69rem",
  lineHeight: 1.2,
  color: tokens.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const studioDomainCheckStyles = css({
  color: tokens.muted,
  fontSize: "0.75rem",
  fontWeight: 600,
  flexShrink: 0,
});

export const StudioDomainSwitcher = clientEntry(
  `${HUI_STUDIO_CLIENT_MODULE_URL}#StudioDomainSwitcher`,
  function StudioDomainSwitcher(handle: Handle<StudioDomainSwitcherProps>) {
    let isOpen = false;
    let detailsEl: HTMLDetailsElement | null = null;
    let summaryEl: HTMLElement | null = null;

    function closeMenu(): void {
      if (!isOpen && !detailsEl?.open) return;
      isOpen = false;
      detailsEl?.removeAttribute("open");
      handle.update();
    }

    return () => {
      const props = handle.props;
      const items = props.items ?? [];
      if (items.length <= 1) {
        return (
          <a href={props.homeHref ?? "/"} mix={studioDomainLinkStyles}>
            {props.icon}
            <span>{props.currentDomain}</span>
          </a>
        );
      }
      return (
        <details
          data-hui-domain-switcher=""
          open={isOpen || undefined}
          mix={[
            studioDomainDetailsStyles,
            ref((node, signal) => {
              detailsEl = node;
              signal.addEventListener(
                "abort",
                () => {
                  if (detailsEl === node) detailsEl = null;
                },
                { once: true },
              );
            }),
            dismissOnOutsideOrEscape({
              isOpen: () => isOpen || Boolean(detailsEl?.open),
              returnFocusTo: () => summaryEl,
              onDismiss: closeMenu,
            }),
            on("toggle", (event) => {
              if (isOpen !== event.currentTarget.open) {
                isOpen = event.currentTarget.open;
                handle.update();
              }
            }),
          ]}
        >
          <summary
            aria-label={`Switch domain (current: ${props.currentDomain})`}
            mix={[
              studioDomainSummaryStyles,
              ref((node, signal) => {
                summaryEl = node;
                signal.addEventListener(
                  "abort",
                  () => {
                    if (summaryEl === node) summaryEl = null;
                  },
                  { once: true },
                );
              }),
            ]}
          >
            {props.icon}
            <span>{props.currentDomain}</span>
            <svg
              data-domain-chevron=""
              width="11"
              height="11"
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden="true"
              mix={studioDomainChevronStyles}
            >
              <path
                d="M3 4.5 6 7.5 9 4.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </summary>
          <div
            role="menu"
            aria-label="Switch domain"
            mix={studioDomainMenuStyles}
          >
            {items.map((item) => (
              <a
                key={item.id}
                role="menuitem"
                href={item.href}
                data-rmx-document=""
                aria-current={item.current ? "page" : undefined}
                mix={studioDomainItemStyles}
              >
                {item.iconUrl ? (
                  <img
                    src={item.iconUrl}
                    alt=""
                    width={24}
                    height={24}
                    loading="lazy"
                    decoding="async"
                    aria-hidden="true"
                    mix={studioDomainIconStyles}
                  />
                ) : null}
                <span mix={studioDomainTextStyles}>
                  <span mix={studioDomainHostStyles}>{item.domain}</span>
                  <span mix={studioDomainLabelStyles}>{item.label}</span>
                </span>
                {item.current ? (
                  <span aria-hidden="true" mix={studioDomainCheckStyles}>
                    ✓
                  </span>
                ) : null}
              </a>
            ))}
          </div>
        </details>
      );
    };
  },
);

export const studioWorkspaceGridStyles = css({
  flex: 1,
  minHeight: 0,
  position: "relative",
  display: "grid",
  gridTemplateColumns: "15.5rem minmax(0, 1fr)",
  "&[data-sidebar-collapsed='true']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "@media (max-width: 52rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

export const studioSidebarStyles = css({
  width: "15.5rem",
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: tokens.canvas,
  borderRight: `1px solid ${tokens.border}`,
  "&[data-collapsed='true'], [data-sidebar-collapsed='true'] > &": {
    display: "none",
  },
  "@media (max-width: 52rem)": {
    "&[data-collapsed='true'], [data-sidebar-collapsed='true'] > &": {
      display: "flex",
    },
    position: "fixed",
    top: "var(--hui-studio-drawer-top, 2.75rem)",
    bottom: 0,
    left: 0,
    width: "min(17.5rem, 85vw)",
    zIndex: 40,
    boxShadow: "0 12px 36px rgb(0 0 0 / 0.18)",
    transform: "translateX(-100%)",
    transition: "transform 160ms ease",
  },
  "&[data-open='true'], [data-sidebar-open='true'] > &": {
    "@media (max-width: 52rem)": {
      transform: "translateX(0)",
    },
  },
});

export const studioSidebarBackdropStyles = css({
  display: "none",
  "@media (max-width: 52rem)": {
    position: "fixed",
    inset: "var(--hui-studio-drawer-top, 2.75rem) 0 0 0",
    background: "rgb(29 27 25 / 0.3)",
    zIndex: 35,
  },
  "&[data-open='true'], [data-sidebar-open='true'] > &": {
    "@media (max-width: 52rem)": {
      display: "block",
    },
  },
});

export interface StudioSidebarDrawerProps {
  id?: string;
  backdropId?: string;
  ariaLabel?: string;
  open?: boolean;
  collapsed?: boolean;
  /** Top offset on mobile viewports (defaults to `"2.75rem"`; pass `"0"` for full-height panes). */
  mobileTop?: string;
  onClose?: () => void;
  children: RemixNode;
}

export function StudioSidebarDrawer(handle: Handle<StudioSidebarDrawerProps>) {
  return () => {
    const {
      id = "studio-sidebar",
      backdropId = "studio-sidebar-backdrop",
      ariaLabel,
      open = false,
      collapsed = false,
      mobileTop,
      onClose,
      children,
    } = handle.props;
    const topStyle = mobileTop
      ? `--hui-studio-drawer-top:${mobileTop}`
      : undefined;

    return (
      <>
        <div
          id={backdropId}
          data-studio-sidebar-backdrop=""
          data-open={open ? "true" : "false"}
          style={topStyle}
          mix={[
            studioSidebarBackdropStyles,
            on("click", () => {
              onClose?.();
            }),
          ]}
        />
        <aside
          id={id}
          data-studio-sidebar=""
          aria-label={ariaLabel}
          data-open={open ? "true" : "false"}
          data-collapsed={collapsed ? "true" : "false"}
          style={topStyle}
          mix={[
            studioSidebarStyles,
            ref((node, signal) => {
              const ownerDoc = node.ownerDocument;
              if (!ownerDoc) return;
              ownerDoc.addEventListener(
                "keydown",
                (event) => {
                  if (
                    event.key !== "Escape" ||
                    event.defaultPrevented ||
                    !handle.props.open ||
                    !handle.props.onClose
                  ) {
                    return;
                  }
                  event.preventDefault();
                  event.stopImmediatePropagation();
                  handle.props.onClose();
                },
                { signal },
              );
            }),
          ]}
        >
          {children}
        </aside>
      </>
    );
  };
}

export const studioSidebarFooterStyles = css({
  flexShrink: 0,
  padding: "0.45rem 0.65rem",
  borderTop: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
});

export const studioSidebarFooterRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
  minWidth: 0,
});

export const studioFooterLinkStyles = css({
  color: tokens.muted,
  textDecoration: "none",
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  lineHeight: 1.2,
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.ink,
  },
});

export interface StudioShellProps {
  topLeft: RemixNode;
  topRight?: RemixNode;
  sidebar?: RemixNode;
  children?: RemixNode;
  workspaceId?: string;
  workspaceAttrs?: Record<string, string | undefined>;
  hideSidebar?: boolean;
  /** Optional `sessionStorage` key used to persist desktop sidebar collapse state. */
  storageKey?: string;
  sidebarToggleId?: string;
  sidebarBackdropId?: string;
  sidebarToggleLabel?: string;
}

export const StudioShell = clientEntry(
  `${HUI_STUDIO_CLIENT_MODULE_URL}#StudioShell`,
  function StudioShell(handle: Handle<StudioShellProps>) {
    let desktopCollapsed = false;
    let mobileOpen = false;
    let storageHydrated = false;

    return () => {
      const props = handle.props;
      const toggleId = props.sidebarToggleId ?? "studio-sidebar-toggle";
      const backdropId = props.sidebarBackdropId ?? "studio-sidebar-backdrop";
      const toggleLabel = props.sidebarToggleLabel ?? "Toggle sidebar";

      if (!storageHydrated && props.storageKey) {
        handle.queueTask(() => {
          if (storageHydrated) return;
          storageHydrated = true;
          if (!isMobileStudioViewport() && handle.props.storageKey) {
            try {
              if (
                sessionStorage.getItem(handle.props.storageKey) === "true" &&
                !desktopCollapsed
              ) {
                desktopCollapsed = true;
                handle.update();
              }
            } catch {
              // Ignore storage quota/privacy restrictions
            }
          }
        });
      }

      const collapsed = Boolean(props.hideSidebar) || desktopCollapsed;
      const expanded = isMobileStudioViewport() ? mobileOpen : !collapsed;

      return (
        <>
          <header mix={studioTopBarStyles}>
            <div mix={studioTopGroupStyles}>
              {!props.hideSidebar && (
                <button
                  id={toggleId}
                  type="button"
                  data-studio-sidebar-toggle=""
                  aria-label={toggleLabel}
                  title={toggleLabel}
                  aria-expanded={expanded}
                  mix={[
                    studioIconBtnStyles,
                    on("click", (event) => {
                      const ownerDoc = event.currentTarget.ownerDocument;
                      if (isMobileStudioViewport(ownerDoc)) {
                        mobileOpen = !mobileOpen;
                      } else {
                        desktopCollapsed = !desktopCollapsed;
                        if (handle.props.storageKey) {
                          try {
                            sessionStorage.setItem(
                              handle.props.storageKey,
                              String(desktopCollapsed),
                            );
                          } catch {
                            // Ignore storage restrictions
                          }
                        }
                      }
                      handle.update();
                    }),
                  ]}
                >
                  <StudioSidebarToggleIcon />
                </button>
              )}
              {props.topLeft}
            </div>
            {props.topRight && (
              <div mix={studioTopGroupStyles}>{props.topRight}</div>
            )}
          </header>

          <div
            id={props.workspaceId}
            data-workspace-grid="true"
            data-sidebar-collapsed={collapsed ? "true" : "false"}
            data-sidebar-open={mobileOpen ? "true" : "false"}
            {...props.workspaceAttrs}
            mix={[
              studioWorkspaceGridStyles,
              ref((node, signal) => {
                const ownerDoc = node.ownerDocument;
                if (!ownerDoc) return;
                ownerDoc.addEventListener(
                  "keydown",
                  (event) => {
                    if (
                      event.key !== "Escape" ||
                      event.defaultPrevented ||
                      !mobileOpen
                    ) {
                      return;
                    }
                    const openPopover = ownerDoc.querySelector<HTMLElement>(
                      "[data-hui-tag-popover]",
                    );
                    if (
                      ownerDoc.querySelector(
                        "[data-studio-dialog-backdrop], dialog[open], details[data-hui-domain-switcher][open], details[data-hui-combobox][open]",
                      ) ||
                      (openPopover &&
                        !openPopover.hidden &&
                        !openPopover.hasAttribute("hidden"))
                    ) {
                      return;
                    }
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    mobileOpen = false;
                    handle.update();
                  },
                  { signal },
                );
              }),
              on("click", (event) => {
                const target = event.target;
                if (!(target instanceof Element)) return;
                const heroLink =
                  target.closest<HTMLAnchorElement>("a[data-vt-hero]");
                if (!heroLink) return;
                const row = heroLink.closest("[data-vt-row]");
                const thumb =
                  row?.querySelector<HTMLElement>("[data-vt-thumb]");
                if (thumb) {
                  thumb.style.viewTransitionName = "studio-record-hero";
                }
              }),
            ]}
          >
            {!props.hideSidebar && (
              <div
                id={backdropId}
                data-studio-sidebar-backdrop=""
                data-open={mobileOpen ? "true" : "false"}
                mix={[
                  studioSidebarBackdropStyles,
                  on("click", () => {
                    if (mobileOpen) {
                      mobileOpen = false;
                      handle.update();
                    }
                  }),
                ]}
              />
            )}
            {!props.hideSidebar && props.sidebar}
            {props.children}
          </div>
        </>
      );
    };
  },
);

// =============================================================================
// Studio Sidebar Navigation & Reusable Orb CRUD Primitives
// =============================================================================

export interface StudioNavItem {
  id: string;
  label: string;
  href: string;
  active?: boolean;
  badge?: string | number | null;
  badgeTone?: "default" | "accent" | "danger";
}

export interface StudioNavSection {
  title: string;
  items: readonly StudioNavItem[];
}

export const studioNavScrollStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "0.65rem 0.55rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
});

export const studioNavGroupTitleStyles = css({
  fontSize: "0.65rem",
  fontWeight: 600,
  fontFamily: tokens.font.mono,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: tokens.muted,
  padding: "0 0.45rem 0.25rem",
});

export const studioNavLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
  padding: "0.36rem 0.5rem",
  borderRadius: "5px",
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.8rem",
  fontWeight: 450,
  lineHeight: 1.25,
  "&:hover": {
    background: tokens.surface,
  },
  "&[data-active='true']": {
    background: tokens.surface,
    boxShadow: `inset 0 0 0 1px ${tokens.border}`,
    fontWeight: 600,
  },
});

export const studioNavBadgeStyles = css({
  fontSize: "0.67rem",
  fontFamily: tokens.font.mono,
  padding: "0.05rem 0.38rem",
  borderRadius: "4px",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.canvas,
  flexShrink: 0,
  "&[data-tone='accent']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
  "&[data-tone='danger']": {
    background: "#fde8e8",
    color: "#9b1c1c",
    borderColor: "#f5bcbc",
  },
});

export function StudioSidebarNav(
  handle: Handle<{
    sections: readonly StudioNavSection[];
    footer?: RemixNode;
    id?: string;
  }>,
) {
  return () => {
    const { sections, footer, id } = handle.props;
    return (
      <aside
        id={id ?? "studio-sidebar"}
        data-studio-sidebar=""
        mix={studioSidebarStyles}
      >
        <nav aria-label="Workspace navigation" mix={studioNavScrollStyles}>
          {sections.map((section) => (
            <div key={section.title}>
              <div mix={studioNavGroupTitleStyles}>{section.title}</div>
              <div style="display:flex;flex-direction:column;gap:0.15rem">
                {section.items.map((item) => (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    data-active={item.active ? "true" : undefined}
                    data-rmx-prefetch="intent"
                    mix={studioNavLinkStyles}
                  >
                    <span>{item.label}</span>
                    {item.badge !== undefined &&
                      item.badge !== null &&
                      item.badge !== "" && (
                        <span
                          data-tone={item.badgeTone ?? "default"}
                          mix={studioNavBadgeStyles}
                        >
                          {item.badge}
                        </span>
                      )}
                  </a>
                ))}
              </div>
            </div>
          ))}
        </nav>
        {footer && <div mix={studioSidebarFooterStyles}>{footer}</div>}
      </aside>
    );
  };
}

const studioMainFrameStyles = css({
  position: "relative",
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  background: tokens.canvas,
});

const studioMainScrollStyles = css({
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  overflowY: "auto",
  padding: "1.15rem 1.5rem 3rem",
  "@media (max-width: 52rem)": {
    padding: "0.9rem 1rem 2.5rem",
  },
});

const studioMainInnerStyles = css({
  maxWidth: "68rem",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "1.15rem",
});

export function StudioMainPane(
  handle: Handle<{
    children: RemixNode;
    dialog?: RemixNode;
    maxWidth?: string;
  }>,
) {
  return () => (
    <main mix={studioMainFrameStyles}>
      <div mix={studioMainScrollStyles}>
        <div
          mix={studioMainInnerStyles}
          style={
            handle.props.maxWidth
              ? `max-width:${handle.props.maxWidth}`
              : undefined
          }
        >
          {handle.props.children}
        </div>
      </div>
      {handle.props.dialog}
    </main>
  );
}

export interface CollectionFilterPill {
  label: string;
  href: string;
  active?: boolean;
  count?: number;
}

const toolbarWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.7rem",
  paddingBottom: "0.85rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const toolbarTopRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
});

const toolbarTitleGroupStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.55rem",
});

const toolbarTitleStyles = css({
  margin: 0,
  fontFamily: tokens.font.display,
  fontSize: "1.08rem",
  fontWeight: 650,
  letterSpacing: "-0.015em",
  lineHeight: 1.2,
});

const toolbarControlsRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
});

const pillStripStyles = css({
  display: "inline-flex",
  flexWrap: "wrap",
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  overflow: "hidden",
  background: tokens.surface,
});

const filterPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.26rem 0.6rem",
  borderRight: `1px solid ${tokens.border}`,
  color: tokens.muted,
  fontSize: "0.76rem",
  fontWeight: 500,
  textDecoration: "none",
  lineHeight: 1.25,
  "&:last-child": {
    borderRight: "none",
  },
  "&:hover": {
    color: tokens.ink,
    background: tokens.canvas,
  },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
  },
});

const searchFormStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  flexWrap: "nowrap",
});

export function CollectionToolbar(
  handle: Handle<{
    title: string;
    count?: number;
    description?: string;
    searchAction?: string;
    searchQuery?: string;
    searchPlaceholder?: string;
    hiddenFields?: Record<string, string | undefined>;
    pills?: readonly CollectionFilterPill[];
    createHref?: string;
    createLabel?: string;
    rightSlot?: RemixNode;
  }>,
) {
  return () => {
    const p = handle.props;
    return (
      <div mix={toolbarWrapStyles}>
        <div mix={toolbarTopRowStyles}>
          <div>
            <div mix={toolbarTitleGroupStyles}>
              <h1 mix={toolbarTitleStyles}>{p.title}</h1>
              {p.count !== undefined && <Badge>{p.count}</Badge>}
            </div>
            {p.description && (
              <p style="margin:0.2rem 0 0;color:var(--hui-muted);font-size:0.84rem">
                {p.description}
              </p>
            )}
          </div>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            {p.rightSlot}
            {p.createHref && (
              <ButtonLink href={p.createHref} variant="primary">
                {p.createLabel ?? "+ New"}
              </ButtonLink>
            )}
          </div>
        </div>

        {(p.pills?.length || p.searchAction) && (
          <div mix={toolbarControlsRowStyles}>
            {p.pills && p.pills.length > 0 ? (
              <div mix={pillStripStyles}>
                {p.pills.map((pill) => (
                  <a
                    key={pill.label}
                    href={pill.href}
                    data-active={pill.active ? "true" : undefined}
                    mix={filterPillStyles}
                  >
                    <span>{pill.label}</span>
                    {pill.count !== undefined && (
                      <span style="opacity:0.75;font-family:var(--hui-font-mono);font-size:0.72rem">
                        {pill.count}
                      </span>
                    )}
                  </a>
                ))}
              </div>
            ) : (
              <div />
            )}

            {p.searchAction && (
              <form method="get" action={p.searchAction} mix={searchFormStyles}>
                {Object.entries(p.hiddenFields ?? {}).map(([k, v]) =>
                  v ? <input key={k} type="hidden" name={k} value={v} /> : null,
                )}
                <Input
                  name="q"
                  value={p.searchQuery ?? ""}
                  placeholder={p.searchPlaceholder ?? "Search..."}
                  style="width:14rem;min-width:10rem"
                />
                <Button type="submit" variant="secondary">
                  Filter
                </Button>
              </form>
            )}
          </div>
        )}
      </div>
    );
  };
}

const editorPanelStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.ink}`,
  borderRadius: "6px",
  padding: "1rem 1.15rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
  boxShadow: "0 4px 16px rgb(29 27 25 / 0.06)",
});

const editorPanelHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  paddingBottom: "0.65rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const studioDialogBackdropStyles = css({
  boxSizing: "border-box",
  position: "absolute",
  inset: 0,
  zIndex: 25,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "1.25rem",
  background: "rgba(18, 17, 16, 0.24)",
  backdropFilter: "blur(1.5px)",
});

const studioDialogCardStyles = css({
  boxSizing: "border-box",
  width: "min(44rem, 100%)",
  maxHeight: "min(44rem, 100%)",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  boxShadow: "0 18px 48px rgba(0, 0, 0, 0.24)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

const studioDialogHeaderStyles = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.75rem 1.05rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
});

const studioDialogBodyStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "1rem 1.15rem 1.15rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
});

export interface StudioEditorDialogProps {
  title: string;
  subtitle?: string;
  heroSlot?: RemixNode;
  closeHref: string;
  children: RemixNode;
}

export const StudioEditorDialog = clientEntry(
  `${HUI_STUDIO_CLIENT_MODULE_URL}#StudioEditorDialog`,
  function StudioEditorDialog(handle: Handle<StudioEditorDialogProps>) {
    function dismiss(): void {
      if (handle.props.closeHref) {
        void navigate(handle.props.closeHref);
      }
    }

    return () => {
      const { title, subtitle, heroSlot, closeHref, children } = handle.props;
      return (
        <div
          data-studio-dialog-backdrop={closeHref}
          mix={[
            studioDialogBackdropStyles,
            ref((node, signal) => {
              const ownerDoc = node.ownerDocument;
              if (!ownerDoc) return;
              ownerDoc.addEventListener(
                "keydown",
                (event) => {
                  if (event.key !== "Escape" || event.defaultPrevented) return;
                  const openPopover = node.querySelector<HTMLElement>(
                    "[data-hui-tag-popover]",
                  );
                  if (
                    node.querySelector("details[open]") ||
                    (openPopover &&
                      !openPopover.hidden &&
                      !openPopover.hasAttribute("hidden"))
                  ) {
                    return;
                  }
                  const allDialogs = ownerDoc.querySelectorAll(
                    "[data-studio-dialog-backdrop]",
                  );
                  if (
                    allDialogs.length > 0 &&
                    allDialogs[allDialogs.length - 1] !== node
                  ) {
                    return;
                  }
                  event.preventDefault();
                  event.stopImmediatePropagation();
                  dismiss();
                },
                { signal },
              );
            }),
            on("click", (event) => {
              if (event.target === event.currentTarget) {
                event.stopImmediatePropagation();
                dismiss();
              }
            }),
          ]}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={title}
            mix={studioDialogCardStyles}
            style="view-transition-name:studio-editor-dialog"
          >
            <div mix={studioDialogHeaderStyles}>
              <div style="display:flex;align-items:center;gap:0.7rem;min-width:0">
                {heroSlot}
                <div style="min-width:0">
                  <h2 style="margin:0;font-size:0.98rem;font-weight:650;line-height:1.25">
                    {title}
                  </h2>
                  {subtitle && (
                    <p style="margin:0.15rem 0 0;font-size:0.76rem;color:var(--hui-muted);font-family:var(--hui-font-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                      {subtitle}
                    </p>
                  )}
                </div>
              </div>
              <ButtonLink
                href={closeHref}
                data-studio-dialog-close=""
                variant="quiet"
              >
                Close
              </ButtonLink>
            </div>
            <div mix={studioDialogBodyStyles}>{children}</div>
          </section>
        </div>
      );
    };
  },
);

export const STUDIO_VIEW_TRANSITION_CSS = `
@view-transition { navigation: auto; }
[data-rmx-pending="true"] {
  opacity: 0.6;
  cursor: progress;
  transition: opacity 120ms ease;
}
::view-transition-group(studio-editor-dialog) {
  animation-duration: 220ms;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  z-index: 30;
}
::view-transition-group(studio-record-hero) {
  animation-duration: 240ms;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  z-index: 40;
}
::view-transition-old(studio-record-hero),
::view-transition-new(studio-record-hero) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 6px;
}
`;

export function RecordEditorPanel(
  handle: Handle<{
    title: string;
    subtitle?: string;
    closeHref: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const { title, subtitle, closeHref, children } = handle.props;
    return (
      <section aria-label={title} mix={editorPanelStyles}>
        <div mix={editorPanelHeaderStyles}>
          <div>
            <h2 style="margin:0;font-size:0.98rem;font-weight:600">{title}</h2>
            {subtitle && (
              <p style="margin:0.15rem 0 0;font-size:0.78rem;color:var(--hui-muted);font-family:var(--hui-font-mono)">
                {subtitle}
              </p>
            )}
          </div>
          <ButtonLink href={closeHref} variant="quiet">
            Close
          </ButtonLink>
        </div>
        {children}
      </section>
    );
  };
}

export interface CollectionJumpCard {
  id: string;
  title: string;
  count?: string | number;
  description: string;
  href: string;
  createHref?: string;
}

const jumpGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(14.5rem, 1fr))",
  gap: "0.75rem",
});

const jumpCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.85rem 1rem",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: "0.75rem",
  "&:hover": {
    borderColor: tokens.ink,
  },
});

export interface StudioSegmentedOption {
  label: string;
  href: string;
  active?: boolean;
}

const segmentedGroupStyles = css({
  display: "inline-flex",
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  overflow: "hidden",
  background: tokens.canvas,
});

const segmentedItemStyles = css({
  padding: "0.2rem 0.5rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  lineHeight: 1.25,
  textDecoration: "none",
  color: tokens.muted,
  borderRight: `1px solid ${tokens.border}`,
  whiteSpace: "nowrap",
  "&:last-child": {
    borderRight: "none",
  },
  "&:hover": {
    color: tokens.ink,
    background: tokens.surface,
  },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
  },
});

export function StudioSegmentedControl(
  handle: Handle<{ options: readonly StudioSegmentedOption[] }>,
) {
  return () => (
    <div mix={segmentedGroupStyles}>
      {handle.props.options.map((opt) => (
        <a
          key={opt.label}
          href={opt.href}
          data-active={opt.active ? "true" : undefined}
          mix={segmentedItemStyles}
        >
          {opt.label}
        </a>
      ))}
    </div>
  );
}

export function CollectionJumpGrid(
  handle: Handle<{ cards: readonly CollectionJumpCard[] }>,
) {
  return () => (
    <div mix={jumpGridStyles}>
      {handle.props.cards.map((card) => (
        <div key={card.id} mix={jumpCardStyles}>
          <div style="display:flex;flex-direction:column;gap:0.35rem">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
              <a
                href={card.href}
                style="font-weight:600;font-size:0.95rem;color:var(--hui-ink);text-decoration:none"
              >
                {card.title}
              </a>
              {card.count !== undefined && <Badge>{card.count}</Badge>}
            </div>
            <p style="margin:0;font-size:0.81rem;color:var(--hui-muted);line-height:1.45">
              {card.description}
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:0.5rem">
            <ButtonLink href={card.href} variant="secondary">
              Open
            </ButtonLink>
            {card.createHref && (
              <ButtonLink href={card.createHref} variant="quiet">
                + New
              </ButtonLink>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

// =============================================================================
// Consolidated Studio Document & Page Primitives
// =============================================================================

export interface StudioDocumentProps {
  title: string;
  theme: Readonly<ThemeTokens>;
  head?: RemixNode;
  clientScript?: string;
  viewTransitions?: boolean;
  bodyAttrs?: Record<string, string | undefined>;
  children?: RemixNode;
}

export function StudioDocument(handle: Handle<StudioDocumentProps>) {
  return () => {
    const {
      title,
      theme,
      head,
      clientScript,
      viewTransitions = true,
      bodyAttrs,
      children,
    } = handle.props;
    return (
      <html lang="en" {...themeRoot} mix={themeStyles(theme)}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{title}</title>
          {viewTransitions ? <style>{STUDIO_VIEW_TRANSITION_CSS}</style> : null}
          {head}
        </head>
        <body {...bodyAttrs} mix={studioBodyStyles}>
          {children}
          {clientScript ? <script type="module" src={clientScript} /> : null}
        </body>
      </html>
    );
  };
}

const studioPageHeaderStyles = css({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "1rem",
  flexWrap: "wrap",
  paddingBottom: "0.9rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const studioPageTitleStyles = css({
  margin: 0,
  fontSize: "1.25rem",
  fontWeight: 700,
  letterSpacing: "-0.015em",
  lineHeight: 1.25,
  color: tokens.ink,
});

const studioPageSubtitleStyles = css({
  margin: "0.25rem 0 0",
  fontSize: "0.85rem",
  color: tokens.muted,
});

export interface StudioPageHeaderProps {
  title: string;
  description?: string;
  actions?: RemixNode;
}

export function StudioPageHeader(handle: Handle<StudioPageHeaderProps>) {
  return () => {
    const { title, description, actions } = handle.props;
    return (
      <div mix={studioPageHeaderStyles}>
        <div>
          <h1 mix={studioPageTitleStyles}>{title}</h1>
          {description ? (
            <p mix={studioPageSubtitleStyles}>{description}</p>
          ) : null}
        </div>
        {actions ? (
          <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
            {actions}
          </div>
        ) : null}
      </div>
    );
  };
}

export const studioStatGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(11rem, 1fr))",
  gap: "0.75rem",
});

export const studioStatCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.5rem",
  padding: "0.9rem 1.05rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
});

const studioStatLabelStyles = css({
  fontSize: "0.73rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: tokens.muted,
});

const studioStatValueStyles = css({
  fontSize: "1.45rem",
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
  lineHeight: 1.15,
  color: tokens.ink,
});

const studioStatNoteStyles = css({
  fontSize: "0.75rem",
  color: tokens.muted,
});

export function StudioStatGrid(handle: Handle<{ children?: RemixNode }>) {
  return () => <div mix={studioStatGridStyles}>{handle.props.children}</div>;
}

export function StudioStatCard(
  handle: Handle<{
    label: string;
    value: string | number;
    note?: string;
  }>,
) {
  return () => {
    const { label, value, note } = handle.props;
    return (
      <div mix={studioStatCardStyles}>
        <span mix={studioStatLabelStyles}>{label}</span>
        <span mix={studioStatValueStyles}>{value}</span>
        {note ? <span mix={studioStatNoteStyles}>{note}</span> : null}
      </div>
    );
  };
}

export const studioCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.55rem",
  padding: "1.1rem 1.2rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
});

export function StudioCard(handle: Handle<{ children?: RemixNode }>) {
  return () => <div mix={studioCardStyles}>{handle.props.children}</div>;
}

export const studioTableCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.55rem",
  overflowX: "auto",
});

export const studioDataTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.84rem",
  "& th": {
    textAlign: "left",
    fontSize: "0.72rem",
    fontWeight: 650,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: tokens.muted,
    padding: "0.6rem 0.85rem",
    borderBottom: `1px solid ${tokens.border}`,
    background: tokens.canvas,
    whiteSpace: "nowrap",
  },
  "& td": {
    padding: "0.65rem 0.85rem",
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "middle",
  },
  "& tbody tr:last-child td": {
    borderBottom: "none",
  },
});

export function StudioTableCard(handle: Handle<{ children?: RemixNode }>) {
  return () => <div mix={studioTableCardStyles}>{handle.props.children}</div>;
}

export const studioStatusPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.14rem 0.5rem",
  borderRadius: "999px",
  fontSize: "0.73rem",
  fontWeight: 600,
  fontFamily: tokens.font.mono,
  background: tokens.canvas,
  color: tokens.muted,
  "&[data-status='live'], &[data-status='active'], &[data-status='ok'], &[data-status='confirmed'], &[data-status='sent']":
    {
      background: "#dcfce7",
      color: "#166534",
    },
  "&[data-status='degraded'], &[data-status='pending'], &[data-status='warning'], &[data-status='outbox'], &[data-status='draft']":
    {
      background: "#fef3c7",
      color: "#92400e",
    },
  "&[data-status='down'], &[data-status='failed'], &[data-status='error']": {
    background: "#fee2e2",
    color: "#991b1b",
  },
  "&[data-status='unsubscribed'], &[data-status='idle']": {
    background: "#f1f5f9",
    color: "#64748b",
  },
});

export function StudioStatusPill(
  handle: Handle<{ status: string; label?: string }>,
) {
  return () => (
    <span data-status={handle.props.status} mix={studioStatusPillStyles}>
      {handle.props.label ?? handle.props.status}
    </span>
  );
}

export interface StudioAccessDeniedProps {
  title: string;
  theme: Readonly<ThemeTokens>;
  topLeft: RemixNode;
  topRight?: RemixNode;
  heading?: string;
  message: string;
  backHref?: string;
  backLabel?: string;
  action?: RemixNode;
  clientScript?: string;
  head?: RemixNode;
}

export function StudioAccessDenied(handle: Handle<StudioAccessDeniedProps>) {
  return () => {
    const {
      title,
      theme,
      topLeft,
      topRight,
      heading = "Access denied",
      message,
      backHref,
      backLabel,
      action,
      clientScript,
      head,
    } = handle.props;
    return (
      <StudioDocument
        title={title}
        theme={theme}
        head={head}
        clientScript={clientScript}
      >
        <StudioShell hideSidebar topLeft={topLeft} topRight={topRight}>
          <StudioMainPane maxWidth="38rem">
            <StudioCard>
              <h1 mix={studioPageTitleStyles}>{heading}</h1>
              <Notice tone="danger">{message}</Notice>
              <div>
                {action ??
                  (backHref && backLabel ? (
                    <ButtonLink href={backHref} variant="secondary">
                      {backLabel}
                    </ButtonLink>
                  ) : null)}
              </div>
            </StudioCard>
          </StudioMainPane>
        </StudioShell>
      </StudioDocument>
    );
  };
}
