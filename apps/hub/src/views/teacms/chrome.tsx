import { dismissOnOutsideOrEscape } from "@harrhy/ui/interactive";
import { studioTopSlashStyles, type StudioDomainItem } from "@harrhy/ui/studio";
import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle } from "remix/component";
import {
  brandDomain,
  buildDomainSwitcherItems,
  currentDomainLabel,
} from "../../brand.ts";
import type { SiteKit } from "../../shared/sites.ts";
import { DomainSwitcher } from "../domain-switcher.tsx";

export * from "./styles.ts";

export interface TeaCmsPluginTabItem {
  pluginId: string;
  tabId: string;
  label: string;
  badge?: string | number | null;
}

export interface TeaCmsPageInspectorItem {
  id: string;
  label: string;
  text: string;
}

export interface TeaCmsDomainSwitcherData {
  currentDomain: string;
  homeHref: string;
  items?: readonly StudioDomainItem[];
}

export interface TeaCmsSiteRef {
  id: string;
  domain: string;
}

const cmsBrandStyles = css({
  display: "inline-flex",
  alignItems: "center",
  color: tokens.muted,
  textDecoration: "none",
  fontFamily: tokens.font.mono,
  fontWeight: 400,
  fontSize: "0.8rem",
  lineHeight: 1.2,
  padding: "0.2rem 0.3rem",
  borderRadius: tokens.option.radius,
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.ink,
    background: tokens.hoverSurface,
  },
});

const cmsTopSiteWrapStyles = css({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
});

const cmsSecretSiteTriggerStyles = css({
  appearance: "none",
  display: "inline-flex",
  alignItems: "center",
  border: "none",
  background: "transparent",
  color: tokens.muted,
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  fontWeight: 400,
  lineHeight: 1.2,
  padding: "0.2rem 0.3rem",
  borderRadius: tokens.option.radius,
  cursor: "pointer",
  whiteSpace: "nowrap",
  transition: `background ${tokens.motion} ease, color ${tokens.motion} ease`,
  "&:hover, &[aria-expanded='true']": {
    color: tokens.ink,
    background: tokens.hoverSurface,
  },
  "&:focus-visible": {
    outline: `2px solid ${tokens.focus}`,
    outlineOffset: "1px",
  },
});

const cmsSiteMenuStyles = css({
  position: "absolute",
  top: `calc(100% + ${tokens.popup.offset})`,
  left: 0,
  zIndex: 70,
  minWidth: "14rem",
  padding: tokens.popup.padding,
  background: tokens.elevated,
  border: `${tokens.borderWidth} solid ${tokens.border}`,
  borderRadius: tokens.popup.radius,
  boxShadow: tokens.overlayShadow,
  display: "flex",
  flexDirection: "column",
  gap: tokens.option.gap,
  "&[hidden]": {
    display: "none !important",
  },
  "& a": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    padding: "0.4rem 0.55rem",
    borderRadius: tokens.option.radius,
    color: tokens.ink,
    textDecoration: "none",
    fontSize: "0.82rem",
    fontWeight: 500,
    whiteSpace: "nowrap",
  },
  "& a:hover": {
    background: tokens.hoverSurface,
  },
  "& a[aria-current='true']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
});

function resolveCmsRequestUrl(
  origin?: string,
  authOrigin?: string,
): URL | undefined {
  if (origin) {
    try {
      return new URL(origin);
    } catch {
      // fall through
    }
  }
  if (authOrigin) {
    try {
      const parsed = new URL(authOrigin);
      if (parsed.hostname.startsWith("auth.")) {
        parsed.hostname = `teacms.${parsed.hostname.slice("auth.".length)}`;
      }
      return parsed;
    } catch {
      // fall through
    }
  }
  return undefined;
}

export function resolveTeaCmsDomainSwitcherData(opts: {
  origin?: string;
  authOrigin?: string;
  isOperator?: boolean;
}): TeaCmsDomainSwitcherData {
  const requestUrl = resolveCmsRequestUrl(opts.origin, opts.authOrigin);
  const currentDomain = requestUrl
    ? currentDomainLabel(requestUrl, "app:cms")
    : brandDomain("app:cms", new URL("https://harrhy.xyz"));
  return {
    currentDomain,
    homeHref: "/",
    items:
      requestUrl && opts.isOperator
        ? buildDomainSwitcherItems(requestUrl, { currentId: "app:cms" })
        : undefined,
  };
}

export function TeaCmsDomainSwitcher(
  handle: Handle<{
    origin?: string;
    authOrigin?: string;
    isOperator?: boolean;
  }>,
) {
  return () => {
    const { origin, authOrigin, isOperator } = handle.props;
    const requestUrl = resolveCmsRequestUrl(origin, authOrigin);
    return (
      <>
        <DomainSwitcher
          currentId="app:cms"
          requestUrl={requestUrl}
          enabled={Boolean(isOperator)}
          homeHref="/"
        />
        <span mix={studioTopSlashStyles}>/</span>
      </>
    );
  };
}

export interface TeaCmsSiteTriggerProps {
  site: TeaCmsSiteRef | SiteKit;
  sites: ReadonlyArray<TeaCmsSiteRef | SiteKit>;
  hrefSuffix?: string;
  standalone?: boolean;
}

export function TeaCmsSiteTrigger(handle: Handle<TeaCmsSiteTriggerProps>) {
  let menuOpen = false;
  let triggerBtn: HTMLButtonElement | null = null;

  return () => {
    const { site, sites, hrefSuffix = "", standalone = true } = handle.props;
    if (standalone) {
      const serialized = JSON.stringify({
        site: { id: site.id, domain: site.domain },
        sites: sites.map((s) => ({ id: s.id, domain: s.domain })),
        hrefSuffix,
      });
      return (
        <span
          data-teacms-site-trigger="true"
          data-props={serialized}
          style={{ display: "contents" }}
        >
          <TeaCmsSiteTrigger
            site={site}
            sites={sites}
            hrefSuffix={hrefSuffix}
            standalone={false}
          />
        </span>
      );
    }

    return (
      <span
        mix={[
          cmsTopSiteWrapStyles,
          dismissOnOutsideOrEscape({
            isOpen: () => menuOpen,
            returnFocusTo: () => triggerBtn,
            onDismiss: () => {
              menuOpen = false;
              handle.update();
            },
          }),
        ]}
      >
        {sites.length > 1 ? (
          <>
            <button
              id="cms-site-trigger"
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="cms-site-menu"
              mix={[
                cmsSecretSiteTriggerStyles,
                ref((el) => {
                  triggerBtn = el;
                }),
                on("click", (e) => {
                  e.stopPropagation();
                  menuOpen = !menuOpen;
                  handle.update();
                }),
              ]}
            >
              {site.domain}
            </button>
            <div
              id="cms-site-menu"
              role="menu"
              hidden={!menuOpen}
              mix={cmsSiteMenuStyles}
            >
              {sites.map((s) => (
                <a
                  key={s.id}
                  role="menuitem"
                  href={`/${s.id}${hrefSuffix}`}
                  aria-current={s.id === site.id ? "true" : undefined}
                >
                  <span>{s.domain}</span>
                  {s.id === site.id && <span aria-hidden="true">✓</span>}
                </a>
              ))}
            </div>
          </>
        ) : (
          <a href={`/${site.id}`} mix={cmsBrandStyles}>
            {site.domain}
          </a>
        )}
      </span>
    );
  };
}
