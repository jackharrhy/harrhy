import { Button, Input, Text } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { harbourTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import {
  formatCompactAge,
  formatRelativeAge,
  formatTechEvidenceTooltip,
  getBundledTechIconSrc,
  isTechEvidenceStale,
  type HarbourTechEvidence,
} from "../lib/harbour-tech-icons.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
} from "../orbs/harbour-store.ts";

type HarbourNavSection =
  | "home"
  | "events"
  | "directory"
  | "news"
  | "jobs"
  | "about"
  | "stay-connected"
  | "api"
  | "sitemap";

const NAV_ITEMS: ReadonlyArray<{
  id: HarbourNavSection;
  label: string;
  href: string;
}> = [
  { id: "events", label: "Events", href: "/events" },
  { id: "directory", label: "Directory", href: "/directory" },
  { id: "news", label: "News", href: "/news" },
  { id: "jobs", label: "Jobs", href: "/jobs" },
];

export const DIRECTORY_CATEGORIES: ReadonlyArray<{
  kind: string;
  slug: string;
  label: string;
  emptyLabel: string;
}> = [
  {
    kind: "company",
    slug: "companies",
    label: "Companies",
    emptyLabel: "No companies listed yet.",
  },
  {
    kind: "group",
    slug: "groups",
    label: "Groups",
    emptyLabel: "No groups listed yet.",
  },
  {
    kind: "person",
    slug: "people",
    label: "People",
    emptyLabel: "No people listed yet.",
  },
  {
    kind: "product",
    slug: "products",
    label: "Products",
    emptyLabel: "No products listed yet.",
  },
  {
    kind: "project",
    slug: "projects",
    label: "Projects",
    emptyLabel: "No projects listed yet.",
  },
  {
    kind: "education",
    slug: "education",
    label: "Education",
    emptyLabel: "No education resources listed yet.",
  },
  {
    kind: "technology",
    slug: "technologies",
    label: "Technologies",
    emptyLabel: "No technologies listed yet.",
  },
];

export const DIRECTORY_CATEGORY_TO_KIND: Readonly<Record<string, string>> =
  Object.fromEntries(DIRECTORY_CATEGORIES.map((c) => [c.slug, c.kind]));

export const KIND_TO_DIRECTORY_CATEGORY: Readonly<Record<string, string>> =
  Object.fromEntries(DIRECTORY_CATEGORIES.map((c) => [c.kind, c.slug]));

export const TECH_CATEGORY_ORDER: ReadonlyArray<{
  key: string;
  label: string;
}> = [
  { key: "language", label: "Languages" },
  { key: "frontend", label: "Frontend" },
  { key: "backend", label: "Backend" },
  { key: "cloud", label: "Cloud & DevOps" },
  { key: "database", label: "Databases" },
  { key: "games-and-graphics", label: "Games & Graphics" },
  { key: "mobile", label: "Mobile" },
  { key: "data-science", label: "Data Science" },
  { key: "llm", label: "LLMs & AI" },
  { key: "platform", label: "Platforms" },
  { key: "specialized", label: "Specialized" },
];

const TECH_CATEGORY_META: Readonly<
  Record<string, { label: string; order: number }>
> = Object.fromEntries(
  TECH_CATEGORY_ORDER.map((c, idx) => [
    c.key,
    { label: c.label, order: idx + 1 },
  ]),
);

export function formatTechCategory(cat: string): string {
  return (
    TECH_CATEGORY_META[cat]?.label ??
    cat.charAt(0).toUpperCase() + cat.slice(1).replace(/[-_]+/g, " ")
  );
}

export function entityDetailHref(entity: {
  entity_kind: string;
  entity_slug: string;
}): string {
  const category = KIND_TO_DIRECTORY_CATEGORY[entity.entity_kind];
  return category
    ? `/directory/${category}/${entity.entity_slug}`
    : `/directory/${entity.entity_slug}`;
}

const HARBOUR_ENHANCE_SCRIPT = `(()=>{document.addEventListener("change",(e)=>{const t=e.target;if(t instanceof HTMLSelectElement&&t.hasAttribute("data-harbour-autosubmit")&&t.form){t.form.submit()}});document.addEventListener("click",async(e)=>{const target=e.target;for(const d of document.querySelectorAll("details[data-harbour-company-picker][open]")){if(!(target instanceof Node)||!d.contains(target))d.removeAttribute("open")}const opt=target instanceof Element?target.closest("button[data-harbour-picker-option][data-value]"):null;if(opt instanceof HTMLButtonElement){const d=opt.closest("details[data-harbour-company-picker]");if(d){const val=opt.getAttribute("data-value")||"";const inp=d.querySelector("input[data-harbour-picker-input]");if(inp instanceof HTMLInputElement){inp.value=val;inp.dispatchEvent(new Event("change",{bubbles:true}))}for(const o of d.querySelectorAll("[data-harbour-picker-option]")){const active=o===opt;o.setAttribute("data-active",active?"1":"0");o.setAttribute("aria-selected",active?"true":"false");const chk=o.querySelector("[data-harbour-picker-check]");if(chk instanceof HTMLElement){if(active)chk.removeAttribute("hidden");else chk.setAttribute("hidden","")}}const disp=d.querySelector("[data-harbour-picker-display]");if(disp){disp.replaceChildren();if(val){const icon=opt.querySelector("[data-harbour-picker-icon]");const name=opt.querySelector("[data-harbour-picker-name]");if(icon)disp.appendChild(icon.cloneNode(true));if(name)disp.appendChild(name.cloneNode(true))}else{const ph=document.createElement("span");ph.style.color="var(--hui-muted)";ph.textContent=d.getAttribute("data-placeholder")||"Select an existing company";disp.appendChild(ph)}}d.removeAttribute("open");const sum=d.querySelector("summary");if(sum instanceof HTMLElement)sum.focus()}return}const el=target instanceof Element?target.closest("[data-harbour-copy]"):null;if(!(el instanceof HTMLElement))return;const val=el.getAttribute("data-harbour-copy");if(!val)return;try{await navigator.clipboard.writeText(val)}catch{const ta=document.createElement("textarea");ta.value=val;document.body.appendChild(ta);ta.select();document.execCommand("copy");document.body.removeChild(ta)}const orig=el.getAttribute("data-orig-label")||el.textContent||"Copy";el.setAttribute("data-orig-label",orig);el.textContent="Copied!";setTimeout(()=>{el.textContent=orig},2000)});document.addEventListener("keydown",(e)=>{if(e.key==="Escape"){for(const d of document.querySelectorAll("details[data-harbour-company-picker][open]"))d.removeAttribute("open")}if(e.key==="Enter"){const inp=e.target;if(inp instanceof HTMLInputElement&&inp.hasAttribute("data-harbour-picker-search")){e.preventDefault();const d=inp.closest("details[data-harbour-company-picker]");if(!d)return;const q=inp.value.trim();const opts=Array.from(d.querySelectorAll("button[data-harbour-picker-option][data-value]:not([hidden])"));const pick=(q?opts.find((o)=>o.getAttribute("data-value")):null)||opts[0];if(pick instanceof HTMLButtonElement)pick.click()}}});document.addEventListener("toggle",(e)=>{const d=e.target;if(d instanceof HTMLDetailsElement&&d.hasAttribute("data-harbour-company-picker")&&d.open){const inp=d.querySelector("[data-harbour-picker-search]");if(inp instanceof HTMLInputElement){inp.value="";for(const o of d.querySelectorAll("[data-harbour-picker-option]"))o.removeAttribute("hidden");const empty=d.querySelector("[data-harbour-picker-empty]");if(empty instanceof HTMLElement)empty.setAttribute("hidden","");requestAnimationFrame(()=>inp.focus())}}},true);document.addEventListener("input",(e)=>{const inp=e.target;if(!(inp instanceof HTMLInputElement)||!inp.hasAttribute("data-harbour-picker-search"))return;const d=inp.closest("details[data-harbour-company-picker]");if(!d)return;const q=inp.value.trim().toLowerCase();let visible=0;for(const o of d.querySelectorAll("[data-harbour-picker-option]")){const label=(o.getAttribute("data-label")||"").toLowerCase();const isClear=o.getAttribute("data-value")==="";if(!q||(!isClear&&label.includes(q))){o.removeAttribute("hidden");if(!isClear)visible++}else o.setAttribute("hidden","")}const empty=d.querySelector("[data-harbour-picker-empty]");if(empty instanceof HTMLElement){if(q&&visible===0)empty.removeAttribute("hidden");else empty.setAttribute("hidden","")}})})();`;

// =============================================================================
// Styles — 1:1 siliconharbour.dev visual identity painted in @harrhy/ui tokens
// =============================================================================

const shellBodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "column",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  lineHeight: 1.5,
  WebkitFontSmoothing: "antialiased",
});

const headerBarStyles = css({
  borderBottom: `1px solid color-mix(in oklab, ${tokens.border} 50%, transparent)`,
  background: tokens.surface,
});

const headerInnerStyles = css({
  width: "min(72rem, 100%)",
  margin: "0 auto",
  padding: `${space(2)} ${space(2)}`,
  boxSizing: "border-box",
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(2),
});

const brandLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(1.5),
  textDecoration: "none",
  color: tokens.ink,
  fontWeight: 600,
  fontSize: "1rem",
  letterSpacing: "-0.01em",
  "&:hover": {
    color: tokens.accent,
  },
});

const brandLogoStyles = css({
  height: "2rem",
  width: "auto",
  maxWidth: "8rem",
  objectFit: "contain",
  display: "block",
});

const navListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(2),
});

const navLinkStyles = css({
  fontSize: "0.875rem",
  color: tokens.muted,
  textDecoration: "underline",
  textDecorationColor: `color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  textUnderlineOffset: "3px",
  transition: "color 120ms ease, text-decoration-color 120ms ease",
  "&:hover": {
    color: tokens.ink,
    textDecorationColor: tokens.accent,
  },
});

const navLinkActiveStyles = css({
  color: tokens.ink,
  fontWeight: 500,
  textDecorationColor: tokens.accent,
});

const mainStyles = css({
  flex: "1 0 auto",
  width: "min(72rem, 100%)",
  margin: "0 auto",
  padding: `${space(3)} ${space(2)} ${space(6)}`,
  boxSizing: "border-box",
});

const twoColGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr)",
  gap: space(4),
  alignItems: "start",
  "@media (max-width: 960px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const mainColStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(4),
  minWidth: 0,
});

const sidebarStyles = css({
  position: "sticky",
  top: space(3),
  display: "flex",
  flexDirection: "column",
  gap: space(3),
  minWidth: 0,
  "@media (max-width: 960px)": {
    position: "static",
  },
});

const sectionHeaderStyles = css({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: space(2),
});

const sectionHeadingStyles = css({
  margin: 0,
  fontSize: "1.125rem",
  fontWeight: 600,
  color: tokens.ink,
  letterSpacing: "-0.01em",
});

const pageTitleStyles = css({
  margin: 0,
  fontSize: "1.875rem",
  fontWeight: 700,
  color: tokens.ink,
  letterSpacing: "-0.02em",
  lineHeight: 1.15,
});

const viewAllLinkStyles = css({
  fontSize: "0.875rem",
  color: tokens.muted,
  textDecoration: "none",
  "&:hover": {
    color: tokens.ink,
    textDecoration: "underline",
  },
});

const cardOutlineStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  transition: "border-color 120ms ease, background 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const cardStrongStyles = css({
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
});

const twoUpCardsStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(2),
  alignItems: "start",
  "@media (max-width: 640px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const fourUpLogosStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: space(2),
  "@media (max-width: 640px)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
});

const logoTileLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: space(1.5),
  padding: space(2),
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  transition: "border-color 120ms ease, background 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
    background: tokens.hoverSurface,
  },
});

const logoBoxLgStyles = css({
  width: "5rem",
  height: "5rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

const avatarBoxLgStyles = css({
  width: "6rem",
  height: "6rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

const logoBoxMdStyles = css({
  width: "3rem",
  height: "3rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

const logoBoxBorderedMdStyles = css({
  width: "3rem",
  height: "3rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
});

const logoBoxSmStyles = css({
  width: "2.5rem",
  height: "2.5rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

const logoImgStyles = css({
  width: "100%",
  height: "100%",
  objectFit: "contain",
  display: "block",
});

const avatarImgStyles = css({
  width: "100%",
  height: "100%",
  objectFit: "cover",
  display: "block",
});

const logoFallbackStyles = css({
  width: "100%",
  height: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.selectedSurface,
  color: tokens.muted,
  fontWeight: 600,
  fontSize: "1.125rem",
});

const featuredListWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(2),
  maxWidth: "75%",
  "@media (max-width: 720px)": {
    maxWidth: "100%",
  },
});

const featuredEventCardStyles = css({
  display: "block",
  position: "relative",
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  overflow: "hidden",
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const bannerCoverWrapStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "3 / 1",
  overflow: "hidden",
  background: tokens.elevated,
});

const videoCoverWrapStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "16 / 9",
  overflow: "hidden",
  background: tokens.elevated,
});

const featuredInsetBodyStyles = css({
  position: "relative",
  zIndex: 1,
  margin: `-1.5rem ${space(1.5)} ${space(1.5)}`,
  padding: space(1.5),
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  display: "flex",
  flexDirection: "column",
  gap: space(1),
});

const eventCardLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  position: "relative",
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  overflow: "hidden",
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const eventCardWithCoverStyles = css({
  paddingBottom: space(1.5),
});

const eventInsetBoxStyles = css({
  position: "relative",
  zIndex: 1,
  margin: `-1.75rem ${space(1.5)} 0`,
  padding: space(2),
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  display: "flex",
  flexDirection: "column",
  gap: space(1),
});

const cardStackStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  minWidth: 0,
  position: "relative",
  paddingBottom: "6px",
  paddingRight: "6px",
});

const cardStackBackStyles = css({
  position: "absolute",
  inset: "6px 0 0 6px",
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 50%, transparent)`,
  pointerEvents: "none",
});

const cardStackMiddleStyles = css({
  position: "absolute",
  inset: "3px",
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 70%, transparent)`,
  pointerEvents: "none",
});

const recurringCardLinkStyles = css({
  position: "relative",
  display: "flex",
  alignItems: "flex-start",
  minWidth: 0,
  overflow: "hidden",
  gap: space(1.25),
  padding: space(1.5),
  textDecoration: "none",
  color: tokens.ink,
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const eventIconBoxStyles = css({
  width: "3.5rem",
  height: "3.5rem",
  flexShrink: 0,
  overflow: "hidden",
  background: tokens.surface,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

const compactIconBoxStyles = css({
  width: "2.5rem",
  height: "2.5rem",
  flexShrink: 0,
  overflow: "hidden",
  background: tokens.surface,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

const clampTwoLinesStyles = css({
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

const clampThreeLinesStyles = css({
  display: "-webkit-box",
  WebkitLineClamp: 3,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

const truncateLineStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const eventCoverImgStyles = css({
  width: "100%",
  height: "100%",
  objectFit: "cover",
  display: "block",
});

const eventCoverTintStyles = css({
  position: "absolute",
  inset: 0,
  background: `color-mix(in oklab, ${tokens.border} 15%, transparent)`,
  pointerEvents: "none",
  transition: "opacity 150ms ease",
  "a:hover &": {
    opacity: 0,
  },
});

const eventCardBodyStyles = css({
  padding: space(2),
  display: "flex",
  flexDirection: "column",
  gap: space(1),
});

const jobRowLinkStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: `${space(1)} ${space(2)}`,
  padding: space(2),
  textDecoration: "none",
  color: tokens.ink,
  transition: "background 120ms ease",
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const companyHeaderStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(2),
  padding: space(2),
  background: tokens.elevated,
  borderBottom: `1px solid ${tokens.border}`,
});

const dividerRowStyles = css({
  borderTop: `1px solid color-mix(in oklab, ${tokens.border} 40%, transparent)`,
});

const chipLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.75),
  padding: `${space(0.75)} ${space(1.5)}`,
  fontSize: "0.875rem",
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  cursor: "pointer",
  transition: "background 120ms ease, border-color 120ms ease",
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const chipActiveStyles = css({
  background: tokens.accent,
  color: tokens.onAccent,
  borderColor: tokens.accent,
  "&:hover": {
    background: tokens.ink,
    color: tokens.onAccent,
  },
});

const primaryCtaButtonStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(1),
  padding: `${space(1)} ${space(2)}`,
  fontSize: "0.875rem",
  fontWeight: 500,
  textDecoration: "none",
  background: tokens.accent,
  color: tokens.onAccent,
  border: `1px solid ${tokens.accent}`,
  transition: "background 120ms ease",
  "&:hover": {
    background: tokens.ink,
    borderColor: tokens.ink,
  },
});

const secondaryCtaButtonStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(1),
  padding: `${space(1)} ${space(2)}`,
  fontSize: "0.875rem",
  fontWeight: 500,
  textDecoration: "none",
  background: tokens.selectedSurface,
  color: tokens.ink,
  border: "1px solid transparent",
  transition: "background 120ms ease, border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const tagPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: tokens.selectedSurface,
  color: tokens.ink,
  textDecoration: "none",
  flexShrink: 0,
});

const activeGreenPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#dcfce7",
  color: "#15803d",
  flexShrink: 0,
});

const remotePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#f3e8ff",
  color: "#6b21a8",
});

const hybridPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#ffedd5",
  color: "#9a3412",
});

const onsitePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#dbeafe",
  color: "#1d4ed8",
});

const calendarBoxStyles = css({
  background: tokens.surface,
  padding: space(2),
  width: "100%",
  maxWidth: "23rem",
  boxSizing: "border-box",
});

const calendarBorderedWrapStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  width: "100%",
  maxWidth: "23rem",
  boxSizing: "border-box",
});

const calendarHeaderGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
  marginBottom: space(1),
  textAlign: "center",
  fontSize: "0.75rem",
  fontWeight: 500,
  color: tokens.muted,
});

const calendarDaysGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
  columnGap: "0",
  rowGap: "0.25rem",
  textAlign: "center",
});

const calendarNavBtnStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: space(0.75),
  color: tokens.muted,
  textDecoration: "none",
  transition: "color 120ms ease, background 120ms ease",
  "&:hover": {
    color: tokens.ink,
    background: tokens.hoverSurface,
  },
});

const calendarCellBaseStyles = css({
  position: "relative",
  width: "100%",
  minWidth: 0,
  aspectRatio: "1 / 1",
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "flex-start",
  padding: "0.25rem 0",
  fontSize: "0.875rem",
  lineHeight: 1.2,
  textDecoration: "none",
  transition: "background 120ms ease, color 120ms ease",
});

const calendarCellClickableStyles = css({
  cursor: "pointer",
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const ctaBoxStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  padding: space(2),
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
});

const urlCardStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1.25),
  padding: `${space(1.25)} ${space(1.5)}`,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
});

const urlCodeStyles = css({
  flex: "1 1 14rem",
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "0.8125rem",
  fontFamily: tokens.font.mono,
  color: tokens.ink,
});

const comingSoonBoxStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  background: tokens.elevated,
  padding: `${space(2.5)} ${space(2)}`,
  textAlign: "center",
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
});

const detailsCardStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 60%, transparent)`,
  background: tokens.surface,
  "&[open]": {
    borderColor: tokens.border,
  },
});

const detailsSummaryStyles = css({
  listStyle: "none",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
  padding: `${space(1.5)} ${space(2)}`,
  fontWeight: 600,
  fontSize: "0.95rem",
  color: tokens.ink,
  userSelect: "none",
  "&::-webkit-details-marker": {
    display: "none",
  },
  "&::after": {
    content: '"+"',
    fontSize: "1.125rem",
    fontWeight: 400,
    color: tokens.muted,
    lineHeight: 1,
    flexShrink: 0,
  },
  "details[open] > &::after": {
    content: '"−"',
  },
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const detailsBodyStyles = css({
  padding: `0 ${space(2)} ${space(2)}`,
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
  color: tokens.muted,
  fontSize: "0.9375rem",
  lineHeight: 1.6,
});

const diagramFrameStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: "#f8fbff",
  padding: space(1.5),
  overflowX: "auto",
  "& svg": {
    display: "block",
    height: "auto",
    margin: "0 auto",
  },
});

const diagramFitSvgStyles = css({
  "& svg": {
    maxWidth: "100%",
  },
});

const proseHeadingStyles = css({
  margin: `${space(1.5)} 0 0`,
  fontSize: "1.25rem",
  fontWeight: 600,
  color: tokens.ink,
  letterSpacing: "-0.01em",
  scrollMarginTop: "2rem",
});

const proseSubheadingStyles = css({
  margin: `${space(0.75)} 0 0`,
  fontSize: "0.95rem",
  fontWeight: 600,
  color: tokens.ink,
});

const proseContainerStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  fontSize: "0.95rem",
  lineHeight: 1.65,
  color: tokens.ink,
});

const footerStyles = css({
  borderTop: `1px solid color-mix(in oklab, ${tokens.border} 50%, transparent)`,
  padding: `${space(4)} ${space(2)}`,
  background: tokens.surface,
});

const footerInnerStyles = css({
  width: "min(72rem, 100%)",
  margin: "0 auto",
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(2),
  fontSize: "0.875rem",
  color: tokens.muted,
});

const footerLinkGroupStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(2),
});

const footerLinkStyles = css({
  color: tokens.muted,
  textDecoration: "underline",
  textDecorationColor: `color-mix(in oklab, ${tokens.border} 45%, transparent)`,
  textUnderlineOffset: "3px",
  transition: "color 120ms ease, text-decoration-color 120ms ease",
  "&:hover": {
    color: tokens.ink,
    textDecorationColor: tokens.accent,
  },
});

const inlineWikiLinkStyles = css({
  color: tokens.ink,
  fontWeight: 500,
  textDecoration: "underline",
  textDecorationColor: `color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  textUnderlineOffset: "2px",
  "&:hover": {
    textDecorationColor: tokens.accent,
  },
});

const searchBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1),
});

const directoryGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: space(2),
  "@media (max-width: 900px)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
  "@media (max-width: 560px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const directoryTabBarStyles = css({
  display: "flex",
  gap: space(0.5),
  borderBottom: `1px solid ${tokens.border}`,
  overflowX: "auto",
});

const directoryTabStyles = css({
  padding: `${space(1)} ${space(2)}`,
  fontSize: "0.875rem",
  fontWeight: 500,
  textDecoration: "none",
  whiteSpace: "nowrap",
  color: tokens.muted,
  borderBottom: "2px solid transparent",
  marginBottom: "-1px",
  transition: "color 120ms ease, border-color 120ms ease",
  "&:hover": {
    color: tokens.ink,
  },
});

const directoryTabActiveStyles = css({
  color: tokens.ink,
  borderBottomColor: tokens.accent,
});

const directoryCardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  padding: space(2),
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const personCardStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(2),
  padding: space(2),
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const directoryLogoBoxStyles = css({
  width: "4rem",
  height: "4rem",
  flexShrink: 0,
  overflow: "hidden",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.surface,
});

const techGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: space(1.5),
  "@media (max-width: 1024px)": {
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  },
  "@media (max-width: 640px)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
});

const techCardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: space(1.5),
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

const techChipCompactStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.5),
  padding: `${space(0.5)} ${space(1)}`,
  fontSize: "0.75rem",
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  transition: "border-color 120ms ease, background 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
    background: tokens.hoverSurface,
  },
});

const techCategoryGroupChipStyles = css({
  display: "inline-flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "0.3rem",
  padding: `${space(0.5)} ${space(1)}`,
  fontSize: "0.75rem",
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  color: tokens.ink,
});

const techMonogramStyles = css({
  width: "1.5rem",
  height: "1.5rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.elevated,
  color: tokens.muted,
  fontSize: "0.75rem",
  fontWeight: 500,
});

const techMiniLogoStyles = css({
  width: "1.25rem",
  height: "1.25rem",
  padding: "1px",
  objectFit: "contain",
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 45%, transparent)`,
});

const companyPickerStyles = css({
  position: "relative",
  minWidth: "14rem",
  flex: "0 1 16rem",
});

const companyPickerSummaryStyles = css({
  listStyle: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  height: "var(--hui-control-height)",
  padding: "0 0.75rem",
  fontSize: "0.875rem",
  border: "1px solid var(--hui-control-border)",
  background: tokens.surface,
  color: tokens.ink,
  cursor: "pointer",
  userSelect: "none",
  "&::-webkit-details-marker": {
    display: "none",
  },
  "&:hover": {
    borderColor: tokens.accent,
  },
});

const companyPickerPanelStyles = css({
  position: "absolute",
  top: "calc(100% + 4px)",
  left: 0,
  minWidth: "100%",
  width: "18rem",
  maxWidth: "90vw",
  maxHeight: "20rem",
  display: "flex",
  flexDirection: "column",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  boxShadow: "0 10px 28px -8px rgba(0, 0, 0, 0.18)",
  zIndex: 40,
});

const companyPickerSearchWrapStyles = css({
  padding: space(1),
  borderBottom: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  background: tokens.canvas,
});

const companyPickerSearchInputStyles = css({
  width: "100%",
  boxSizing: "border-box",
  padding: "0.35rem 0.55rem",
  fontSize: "0.8125rem",
  border: "1px solid var(--hui-control-border)",
  background: tokens.surface,
  color: tokens.ink,
  fontFamily: "inherit",
});

const companyPickerListStyles = css({
  overflowY: "auto",
  padding: space(0.5),
  display: "flex",
  flexDirection: "column",
  gap: "2px",
});

const companyPickerOptionStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  width: "100%",
  padding: "0.45rem 0.6rem",
  border: "none",
  background: "transparent",
  fontFamily: "inherit",
  fontSize: "0.85rem",
  textAlign: "left",
  textDecoration: "none",
  color: tokens.ink,
  cursor: "pointer",
  transition: "background 100ms ease",
  "&:hover": {
    background: tokens.hoverSurface,
  },
  "&[data-active='1']": {
    background: tokens.elevated,
    fontWeight: 600,
  },
  "&[hidden]": {
    display: "none",
  },
});

const companyPickerLogoStyles = css({
  width: "1.35rem",
  height: "1.35rem",
  flexShrink: 0,
  padding: "1px",
  objectFit: "contain",
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
});

const companyPickerMonogramStyles = css({
  width: "1.35rem",
  height: "1.35rem",
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.elevated,
  color: tokens.muted,
  fontSize: "0.7rem",
  fontWeight: 600,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
});

const newsHeroCardStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1.35fr) minmax(0, 1fr)",
  gap: space(3),
  padding: space(3),
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 140ms ease, background-color 140ms ease",
  "&:hover": {
    borderColor: tokens.accent,
    background: tokens.selectedSurface,
  },
  "&:hover h2": {
    color: tokens.accent,
  },
  "@media (max-width: 780px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const newsHeroGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(3),
  "@media (max-width: 720px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const newsSubHeroCardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
  padding: space(2.5),
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 140ms ease, background-color 140ms ease",
  "&:hover": {
    borderColor: tokens.accent,
    background: tokens.selectedSurface,
  },
  "&:hover h3": {
    color: tokens.accent,
  },
});

const newsRowLinkStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(3),
  padding: space(2.5),
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 140ms ease, background-color 140ms ease",
  "&:hover": {
    borderColor: tokens.accent,
    background: tokens.selectedSurface,
  },
  "&:hover h3": {
    color: tokens.accent,
  },
  "@media (max-width: 600px)": {
    flexDirection: "column",
    alignItems: "stretch",
    gap: space(2),
  },
});

const newsThumbWrapStyles = css({
  width: "10.5rem",
  height: "6.5rem",
  boxSizing: "border-box",
  flexShrink: 0,
  position: "relative",
  overflow: "hidden",
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  "@media (max-width: 600px)": {
    width: "100%",
    height: "10rem",
  },
});

const newsEntityLogoTileStyles = css({
  width: "10.5rem",
  height: "6.5rem",
  boxSizing: "border-box",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0.75rem 1rem",
  background: "#ffffff",
  border: `1px solid color-mix(in oklab, ${tokens.border} 60%, transparent)`,
  "@media (max-width: 600px)": {
    width: "100%",
    height: "7.5rem",
  },
});

const newsFallbackTileStyles = css({
  width: "10.5rem",
  height: "6.5rem",
  boxSizing: "border-box",
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.35rem",
  padding: "0.5rem",
  background: tokens.selectedSurface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 60%, transparent)`,
  "@media (max-width: 600px)": {
    width: "100%",
    height: "6.5rem",
  },
});

const codePreStyles = css({
  margin: 0,
  padding: space(1.5),
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 60%, transparent)`,
  overflowX: "auto",
  fontSize: "0.8125rem",
  lineHeight: 1.55,
  fontFamily: tokens.font.mono,
  color: tokens.ink,
});

const apiTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.875rem",
  "& th": {
    textAlign: "left",
    padding: `${space(1)} ${space(1.5)} ${space(1)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
    fontWeight: 600,
    color: tokens.ink,
  },
  "& td": {
    padding: `${space(1)} ${space(1.5)} ${space(1)} 0`,
    borderBottom: `1px solid color-mix(in oklab, ${tokens.border} 40%, transparent)`,
    verticalAlign: "top",
  },
});

// =============================================================================
// Timezone, Recurrence & Formatting Helpers (America/St_Johns)
// =============================================================================

const ST_JOHNS_TZ = "America/St_Johns";

const DOW_INDEX: Readonly<Record<string, number>> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

const DOW_SHORT_INDEX: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const DOW_FULL_NAMES: Readonly<Record<string, string>> = {
  SU: "Sunday",
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatYmd(year: number, month0: number, day: number): string {
  return `${year}-${pad2(month0 + 1)}-${pad2(day)}`;
}

function parseDateKey(
  raw: string | null | undefined,
): { year: number; month: number; day: number } | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function daysInUtcMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

function getStJohnsDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  dow: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ST_JOHNS_TZ,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).formatToParts(date);
  const year = Number(
    parts.find((p) => p.type === "year")?.value ?? date.getUTCFullYear(),
  );
  const month =
    Number(
      parts.find((p) => p.type === "month")?.value ?? date.getUTCMonth() + 1,
    ) - 1;
  const day = Number(
    parts.find((p) => p.type === "day")?.value ?? date.getUTCDate(),
  );
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  return { year, month, day, dow: DOW_SHORT_INDEX[weekday] ?? 0 };
}

export function toStJohnsDateKey(ms: number): string {
  const p = getStJohnsDateParts(new Date(ms));
  return formatYmd(p.year, p.month, p.day);
}

function daysBetweenYmd(
  a: { year: number; month: number; day: number },
  b: { year: number; month: number; day: number },
): number {
  return Math.round(
    (Date.UTC(b.year, b.month, b.day) - Date.UTC(a.year, a.month, a.day)) /
      86_400_000,
  );
}

interface ParsedRRule {
  freq: string;
  interval: number;
  byDays: Array<{ pos: number; dow: number; code: string }>;
  byMonthDay: number | null;
}

function parseRecurrenceRule(
  rule: string | null | undefined,
): ParsedRRule | null {
  if (!rule) return null;
  let freq = "";
  let interval = 1;
  const byDays: Array<{ pos: number; dow: number; code: string }> = [];
  let byMonthDay: number | null = null;

  for (const part of rule.split(";")) {
    const [rawK, rawV] = part.split("=");
    const k = rawK?.trim().toUpperCase();
    const v = rawV?.trim().toUpperCase();
    if (!k || !v) continue;
    if (k === "FREQ") freq = v;
    else if (k === "INTERVAL")
      interval = Math.max(1, Number.parseInt(v, 10) || 1);
    else if (k === "BYMONTHDAY") {
      const md = Number.parseInt(v, 10);
      if (Number.isFinite(md)) byMonthDay = md;
    } else if (k === "BYDAY") {
      for (const token of v.split(",")) {
        const m = /^(-?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token.trim());
        if (m) {
          const pos = m[1] ? Number.parseInt(m[1], 10) : 0;
          const code = m[2]!;
          byDays.push({ pos, dow: DOW_INDEX[code] ?? 0, code });
        }
      }
    }
  }
  if (!freq) return null;
  return { freq, interval, byDays, byMonthDay };
}

function recurringEventMatchesYmd(
  ev: EnrichedHarbourEvent,
  year: number,
  month0: number,
  day: number,
): boolean {
  const parsed = parseRecurrenceRule(ev.recurrence_rule);
  if (!parsed) return false;
  const dow = new Date(Date.UTC(year, month0, day)).getUTCDay();

  if (parsed.freq === "WEEKLY") {
    const matching = parsed.byDays.find((d) => d.dow === dow);
    if (!matching && parsed.byDays.length > 0) return false;
    if (parsed.interval <= 1) return true;
    const anchor = getStJohnsDateParts(new Date(ev.starts_at));
    const targetDow = matching ? matching.dow : anchor.dow;
    const firstOffset = (targetDow - anchor.dow + 7) % 7;
    const firstAnchorDate = new Date(
      Date.UTC(anchor.year, anchor.month, anchor.day + firstOffset),
    );
    const firstAnchor = {
      year: firstAnchorDate.getUTCFullYear(),
      month: firstAnchorDate.getUTCMonth(),
      day: firstAnchorDate.getUTCDate(),
    };
    const diffDays = daysBetweenYmd(firstAnchor, { year, month: month0, day });
    const weeks = Math.floor(diffDays / 7);
    return (
      ((weeks % parsed.interval) + parsed.interval) % parsed.interval === 0
    );
  }

  if (parsed.freq === "MONTHLY") {
    if (parsed.byMonthDay !== null) {
      return day === parsed.byMonthDay;
    }
    if (parsed.byDays.length === 0) return false;
    const totalDays = daysInUtcMonth(year, month0);
    return parsed.byDays.some((bd) => {
      if (bd.dow !== dow) return false;
      if (bd.pos > 0) return Math.floor((day - 1) / 7) + 1 === bd.pos;
      if (bd.pos === -1) return day + 7 > totalDays;
      return true;
    });
  }

  return false;
}

export function eventOccursOnDateKey(
  ev: EnrichedHarbourEvent,
  dateKey: string,
): boolean {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return false;
  if (ev.recurrence_rule) {
    return recurringEventMatchesYmd(ev, parsed.year, parsed.month, parsed.day);
  }
  const startKey = toStJohnsDateKey(ev.starts_at);
  const endKey =
    ev.ends_at && ev.ends_at > ev.starts_at
      ? toStJohnsDateKey(ev.ends_at)
      : startKey;
  return startKey <= dateKey && dateKey <= endKey;
}

export function isEventUpcoming(
  ev: EnrichedHarbourEvent,
  nowMs = Date.now(),
): boolean {
  if (ev.recurrence_rule) return true;
  const endMs =
    ev.ends_at && ev.ends_at > ev.starts_at ? ev.ends_at : ev.starts_at;
  const todayKey = toStJohnsDateKey(nowMs);
  const endKey = toStJohnsDateKey(endMs);
  return endKey >= todayKey || endMs >= nowMs;
}

export function isEventPast(
  ev: EnrichedHarbourEvent,
  nowMs = Date.now(),
): boolean {
  if (ev.recurrence_rule) return false;
  const endMs =
    ev.ends_at && ev.ends_at > ev.starts_at ? ev.ends_at : ev.starts_at;
  return endMs < nowMs && toStJohnsDateKey(endMs) < toStJohnsDateKey(nowMs);
}

function formatShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
}

function formatLongDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
}

function formatDateKeyLong(dateKey: string): string {
  const p = parseDateKey(dateKey);
  if (!p) return dateKey;
  return new Date(
    Date.UTC(p.year, p.month, p.day, 12, 0, 0),
  ).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatTimeOnly(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: ST_JOHNS_TZ,
  });
}

function formatEventCardSchedule(ev: EnrichedHarbourEvent): string {
  const start = new Date(ev.starts_at);
  const datePart = start.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
  const startTime = formatTimeOnly(ev.starts_at);
  if (ev.ends_at && ev.ends_at > ev.starts_at) {
    const startKey = toStJohnsDateKey(ev.starts_at);
    const endKey = toStJohnsDateKey(ev.ends_at);
    if (startKey === endKey) {
      return `${datePart} at ${startTime} - ${formatTimeOnly(ev.ends_at)}`;
    }
    const startMonthDay = start.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: ST_JOHNS_TZ,
    });
    const endMonthDayYear = new Date(ev.ends_at).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: ST_JOHNS_TZ,
    });
    return `${startMonthDay} - ${endMonthDayYear}`;
  }
  return `${datePart} at ${startTime}`;
}

function formatOneOffDetailWhen(ev: EnrichedHarbourEvent): string {
  const start = new Date(ev.starts_at);
  const startFullDate = start.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
  const startTime = formatTimeOnly(ev.starts_at);
  if (ev.ends_at && ev.ends_at > ev.starts_at) {
    const startKey = toStJohnsDateKey(ev.starts_at);
    const endKey = toStJohnsDateKey(ev.ends_at);
    if (startKey === endKey) {
      return `${startFullDate} at ${startTime} - ${formatTimeOnly(ev.ends_at)}`;
    }
    const endFull = new Date(ev.ends_at).toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: ST_JOHNS_TZ,
    });
    return `${startFullDate} at ${startTime} - ${endFull} at ${formatTimeOnly(ev.ends_at)}`;
  }
  return `${startFullDate} at ${startTime}`;
}

function describeRecurrence(rule: string | null | undefined): string | null {
  const parsed = parseRecurrenceRule(rule);
  if (!parsed) return null;
  const firstDay = parsed.byDays[0];
  const day = firstDay ? (DOW_FULL_NAMES[firstDay.code] ?? firstDay.code) : "";
  if (parsed.freq === "WEEKLY") {
    return parsed.interval === 2 ? `Every other ${day}` : `Every ${day}`;
  }
  if (parsed.freq === "MONTHLY" && firstDay) {
    const ordinals: Record<number, string> = {
      1: "First",
      2: "Second",
      3: "Third",
      4: "Fourth",
      [-1]: "Last",
    };
    return `${ordinals[firstDay.pos] ?? ""} ${day} of every month`.trim();
  }
  return "Recurring";
}

function extractDescriptionTimeSuffix(
  description: string | null | undefined,
): string | null {
  if (!description) return null;
  const rangeMatch =
    /\bfrom\s+(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\s*(?:to|-)\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i.exec(
      description,
    );
  if (rangeMatch) {
    let startStr = rangeMatch[1]!.trim().toUpperCase();
    const endStr = rangeMatch[2]!.trim().toUpperCase();
    const endMeridiem = /(AM|PM)$/.exec(endStr)?.[1] ?? "PM";
    if (!/(AM|PM)$/.test(startStr)) {
      if (!startStr.includes(":")) startStr = `${startStr}:00`;
      startStr = `${startStr} ${endMeridiem}`;
    }
    return `at ${startStr} - ${endStr}`;
  }
  return null;
}

function recurringTimeSuffix(ev: EnrichedHarbourEvent): string | null {
  // Exact-minute timestamps come from explicit schedule times; non-zero seconds indicate a legacy createdAt fallback.
  if (ev.starts_at % 60_000 === 0) {
    const startTime = formatTimeOnly(ev.starts_at);
    if (ev.ends_at && ev.ends_at > ev.starts_at) {
      return `at ${startTime} - ${formatTimeOnly(ev.ends_at)}`;
    }
    return `at ${startTime}`;
  }
  return extractDescriptionTimeSuffix(ev.event_description);
}

function upcomingRecurringOccurrences(
  ev: EnrichedHarbourEvent,
  maxCount = 4,
): Array<{ dateKey: string; shortLabel: string; fullLabel: string }> {
  if (!ev.recurrence_rule) return [];
  const today = getStJohnsDateParts(new Date());
  const timeSuffix = recurringTimeSuffix(ev);
  const results: Array<{
    dateKey: string;
    shortLabel: string;
    fullLabel: string;
  }> = [];

  for (let offset = 0; offset < 120 && results.length < maxCount; offset += 1) {
    const probe = new Date(
      Date.UTC(today.year, today.month, today.day + offset, 12, 0, 0),
    );
    const y = probe.getUTCFullYear();
    const m = probe.getUTCMonth();
    const d = probe.getUTCDate();
    if (recurringEventMatchesYmd(ev, y, m, d)) {
      const dateKey = formatYmd(y, m, d);
      const shortLabel = probe.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
      const fullDate = probe.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
      results.push({
        dateKey,
        shortLabel,
        fullLabel: timeSuffix ? `${fullDate} ${timeSuffix}` : fullDate,
      });
    }
  }
  return results;
}

function eventStatusBadge(
  ev: EnrichedHarbourEvent,
  nowMs = Date.now(),
): { label: string; active: boolean } | null {
  if (ev.recurrence_rule) return null;
  const endMs =
    ev.ends_at && ev.ends_at > ev.starts_at ? ev.ends_at : ev.starts_at;
  if (ev.starts_at <= nowMs && endMs >= nowMs) {
    return { label: "Happening now", active: true };
  }
  const todayKey = toStJohnsDateKey(nowMs);
  const startKey = toStJohnsDateKey(ev.starts_at);
  const endKey = toStJohnsDateKey(endMs);
  if (startKey === todayKey && ev.starts_at > nowMs) {
    return { label: "Today", active: false };
  }
  if (endKey === todayKey && endMs < nowMs) {
    return { label: "Earlier today", active: false };
  }
  return null;
}

function resolveImageSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (
    raw.startsWith("http://") ||
    raw.startsWith("https://") ||
    raw.startsWith("/")
  ) {
    return raw;
  }
  return null;
}

function cleanWikiText(raw: string): string {
  return raw
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\{([^}]+)\}/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeExternalHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Reject non-HTTP(S) schemes such as javascript:, data:, vbscript:
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  return `https://${trimmed}`;
}

function externalHostname(raw: string | null | undefined): string {
  const href = normalizeExternalHref(raw);
  if (!href) return "external site";
  try {
    return new URL(href).hostname.replace(/^www\./i, "");
  } catch {
    return "external site";
  }
}

const KNOWN_NEWS_DOMAINS: Readonly<Record<string, string>> = {
  "betakit.com": "BetaKit",
  "entrevestor.com": "Entrevestor",
  "bounceinnovation.ca": "Bounce",
  "technl.ca": "techNL",
  "genesiscentre.ca": "Genesis",
  "cbc.ca": "CBC",
  "vocm.com": "VOCM",
  "ntv.ca": "NTV",
  "theindependent.ca": "The Independent",
  "gazette.mun.ca": "MUN Gazette",
  "mun.ca": "Memorial University",
  "allnewfoundlandlabrador.com": "allNewfoundlandLabrador",
  "atlanticbusinessmagazine.ca": "Atlantic Business Magazine",
  "techcrunch.com": "TechCrunch",
  "saltwire.com": "SaltWire",
};

const NEWS_SOURCE_ICONS: Readonly<Record<string, string>> = {
  "betakit.com": "/news-icons/betakit.png",
  "entrevestor.com": "/news-icons/entrevestor.png",
  "bounceinnovation.ca": "/news-icons/bounce.png",
  "technl.ca": "/news-icons/technl.png",
  "genesiscentre.ca": "/news-icons/genesis.png",
  "cbc.ca": "/news-icons/cbc.png",
  "vocm.com": "/news-icons/vocm.png",
  "ntv.ca": "/news-icons/ntv.png",
  "gazette.mun.ca": "/news-icons/mun-gazette.png",
};

function resolveNewsSourceIcon(item: EnrichedHarbourNews): string | null {
  if (!item.news_url) return "/siliconharbour.svg";
  const host = externalHostname(item.news_url).toLowerCase();
  if (NEWS_SOURCE_ICONS[host]) return NEWS_SOURCE_ICONS[host]!;
  for (const [domain, icon] of Object.entries(NEWS_SOURCE_ICONS)) {
    if (host.endsWith(`.${domain}`)) return icon;
  }
  return null;
}

function resolveNewsSourceLabel(item: EnrichedHarbourNews): string | null {
  if (item.entity_name) return item.entity_name;
  if (!item.news_url) return null;
  const host = externalHostname(item.news_url).toLowerCase();
  if (KNOWN_NEWS_DOMAINS[host]) return KNOWN_NEWS_DOMAINS[host]!;
  for (const [domain, label] of Object.entries(KNOWN_NEWS_DOMAINS)) {
    if (host.endsWith(`.${domain}`)) return label;
  }
  return host !== "external site" ? host : null;
}

function buildQueryUrl(
  basePath: string,
  params: Record<string, string | boolean | undefined>,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "" || v === false) continue;
    sp.set(k, v === true ? "true" : v);
  }
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

// =============================================================================
// Wiki-Link & Rich Text Resolution (`[[{Role} at {Company}]]`, `[[Company]]`)
// =============================================================================

type EntityLookupMap = Map<string, EnrichedHarbourEntity>;

function normLookupKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019\u2032`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ");
}

function buildEntityLookup(
  entities: readonly EnrichedHarbourEntity[] | undefined,
): EntityLookupMap {
  const map: EntityLookupMap = new Map();
  if (!entities || entities.length === 0) return map;

  const registerAlias = (alias: string, entity: EnrichedHarbourEntity) => {
    const key = normLookupKey(alias);
    if (key && !map.has(key)) map.set(key, entity);
  };

  // First pass: exact names & exact slugs (prioritizing companies/groups/education/people over technologies)
  const prioritized = [...entities].toSorted((a, b) => {
    const pa = a.entity_kind === "technology" ? 1 : 0;
    const pb = b.entity_kind === "technology" ? 1 : 0;
    return pa - pb;
  });

  for (const entity of prioritized) {
    map.set(normLookupKey(entity.entity_name), entity);
    registerAlias(entity.entity_slug, entity);
  }

  // Second pass: stripped corporate suffixes, "(formerly ...)" names, and common local shorthand
  for (const entity of prioritized) {
    const name = entity.entity_name;
    const withoutFormerly = name.replace(/\s*\(formerly\s+([^)]+)\)/i, "");
    if (withoutFormerly !== name) {
      registerAlias(withoutFormerly, entity);
      const formerMatch = /\(formerly\s+([^)]+)\)/i.exec(name);
      if (formerMatch?.[1]) registerAlias(formerMatch[1], entity);
    }
    const withoutSuffix = withoutFormerly.replace(
      /,?\s+\b(?:inc|ltd|corp|corporation|llc|limited)\.?$/i,
      "",
    );
    if (withoutSuffix !== withoutFormerly) {
      registerAlias(withoutSuffix, entity);
    }
    if (normLookupKey(name) === "memorial university of newfoundland") {
      registerAlias("Memorial University", entity);
      registerAlias("MUN", entity);
    }
    if (normLookupKey(name) === "nasdaq verafin") {
      registerAlias("Verafin", entity);
    } else if (normLookupKey(name) === "verafin") {
      registerAlias("Nasdaq Verafin", entity);
    }
    if (normLookupKey(name) === "enaimco") {
      registerAlias("Enamico", entity);
    }
  }

  return map;
}

function lookupEntityRef(
  rawName: string,
  lookup: EntityLookupMap,
): EnrichedHarbourEntity | undefined {
  const key = normLookupKey(rawName);
  if (!key) return undefined;
  const direct = lookup.get(key);
  if (direct) return direct;
  const stripped = key.replace(
    /,?\s+\b(?:inc|ltd|corp|corporation|llc|limited)\.?$/i,
    "",
  );
  return lookup.get(stripped);
}

interface ParsedWikiToken {
  role: string | null;
  prep: string | null;
  targetText: string;
  targetEntity?: EnrichedHarbourEntity;
}

function parseWikiBracketContent(
  inner: string,
  lookup: EntityLookupMap,
): ParsedWikiToken {
  const trimmed = inner.trim();

  // Form 1: `{Role} at/of/with/for {Org}`
  const bracedBoth = /^\{([^}]+)\}\s+(at|of|with|for)\s+\{([^}]+)\}$/i.exec(
    trimmed,
  );
  if (bracedBoth) {
    const role = bracedBoth[1]!.trim();
    const prep = bracedBoth[2]!.trim().toLowerCase();
    const org = bracedBoth[3]!.trim();
    return {
      role,
      prep,
      targetText: org,
      targetEntity: lookupEntityRef(org, lookup),
    };
  }

  // Form 2: `Role at/of/with/for {Org}`
  const bracedOrg = /^([^{}]+?)\s+(at|of|with|for)\s+\{([^}]+)\}$/i.exec(
    trimmed,
  );
  if (bracedOrg) {
    const role = bracedOrg[1]!.trim();
    const prep = bracedOrg[2]!.trim().toLowerCase();
    const org = bracedOrg[3]!.trim();
    return {
      role,
      prep,
      targetText: org,
      targetEntity: lookupEntityRef(org, lookup),
    };
  }

  // Form 3: Whole string matches an entity directly
  const cleanWhole = trimmed.replace(/^\{|\}$/g, "").trim();
  const wholeMatch = lookupEntityRef(cleanWhole, lookup);
  if (wholeMatch) {
    return {
      role: null,
      prep: null,
      targetText: cleanWhole,
      targetEntity: wholeMatch,
    };
  }

  // Form 4: Unbraced `Role at/of Org` where `Org` matches a known entity
  const unbracedSplit = /^(.+?)\s+(at|of|with|for)\s+(.+)$/i.exec(cleanWhole);
  if (unbracedSplit) {
    const candidateOrg = unbracedSplit[3]!.trim();
    const matchedOrg = lookupEntityRef(candidateOrg, lookup);
    if (matchedOrg) {
      return {
        role: unbracedSplit[1]!.trim(),
        prep: unbracedSplit[2]!.trim().toLowerCase(),
        targetText: candidateOrg,
        targetEntity: matchedOrg,
      };
    }
  }

  return {
    role: null,
    prep: null,
    targetText: cleanWhole,
    targetEntity: undefined,
  };
}

export function extractPersonRoleAtEntity(
  bio: string | null | undefined,
  targetEntityId: string,
  lookup: EntityLookupMap,
): { matched: boolean; role: string | null } {
  if (!bio) return { matched: false, role: null };
  const wikiRe = /\[\[([^\]]+)\]\]/g;
  let matched = false;
  let match: RegExpExecArray | null;
  while ((match = wikiRe.exec(bio)) !== null) {
    const token = parseWikiBracketContent(match[1]!, lookup);
    if (token.targetEntity?.entity_id === targetEntityId) {
      if (token.role) return { matched: true, role: token.role };
      matched = true;
    }
  }
  return { matched, role: null };
}

export function findPeopleReferencingEntity(
  allEntities: readonly EnrichedHarbourEntity[],
  targetEntityId: string,
): Array<{ person: EnrichedHarbourEntity; role: string | null }> {
  const lookup = buildEntityLookup(allEntities);
  const results: Array<{ person: EnrichedHarbourEntity; role: string | null }> =
    [];
  for (const candidate of allEntities) {
    if (candidate.entity_kind !== "person") continue;
    const { matched, role } = extractPersonRoleAtEntity(
      candidate.entity_description,
      targetEntityId,
      lookup,
    );
    if (matched) {
      results.push({ person: candidate, role });
    }
  }
  return results.toSorted((a, b) =>
    a.person.entity_name.localeCompare(b.person.entity_name),
  );
}

function renderInlineRichSegments(
  text: string,
  lookup: EntityLookupMap,
  keyPrefix: string,
): RemixNode[] {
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
  return nodes;
}

function renderHarbourRichText(
  raw: string | null | undefined,
  lookup: EntityLookupMap = new Map(),
): RemixNode {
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
                  {renderInlineRichSegments(
                    line.replace(/^[-*]\s+/, ""),
                    lookup,
                    `b${bIdx}-l${lIdx}`,
                  )}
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
                {renderInlineRichSegments(line, lookup, `b${bIdx}-l${lIdx}`)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

// =============================================================================
// Reusable UI Components
// =============================================================================

function ExternalLinkIcon() {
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

function HarbourShell(
  handle: Handle<{
    title: string;
    active: HarbourNavSection;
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
          <script>{HARBOUR_ENHANCE_SCRIPT}</script>
        </body>
      </html>
    );
  };
}

function OrgLogo(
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

function WorkplaceBadge(handle: Handle<{ workplaceType: string | null }>) {
  return () => {
    const wt = handle.props.workplaceType?.toLowerCase();
    if (wt === "remote") return <span mix={[remotePillStyles]}>Remote</span>;
    if (wt === "hybrid") return <span mix={[hybridPillStyles]}>Hybrid</span>;
    if (wt === "onsite") return <span mix={[onsitePillStyles]}>Onsite</span>;
    return null;
  };
}

function formatMonthParam(year: number, monthIndex: number): string {
  return `${year}-${pad2(monthIndex + 1)}`;
}

function parseMonthParam(raw: string | undefined): {
  year: number;
  month: number;
} {
  if (raw && /^\d{4}-\d{2}$/.test(raw)) {
    const [y, m] = raw.split("-").map(Number);
    if (y && m && m >= 1 && m <= 12) {
      return { year: y, month: m - 1 };
    }
  }
  const today = getStJohnsDateParts(new Date());
  return { year: today.year, month: today.month };
}

interface CalendarSpanItem {
  start: string;
  end: string;
  event: EnrichedHarbourEvent;
  lane: number;
}

function packCalendarSpans(
  rawSpans: ReadonlyArray<{
    start: string;
    end: string;
    event: EnrichedHarbourEvent;
  }>,
): { spans: CalendarSpanItem[]; totalLanes: number } {
  const sorted = [...rawSpans].toSorted(
    (a, b) =>
      a.start.localeCompare(b.start) ||
      a.end.localeCompare(b.end) ||
      a.event.event_id.localeCompare(b.event.event_id),
  );
  const laneEnds: string[] = [];
  const spans: CalendarSpanItem[] = [];
  for (const item of sorted) {
    let lane = laneEnds.findIndex((endKey) => endKey < item.start);
    if (lane < 0) {
      lane = laneEnds.length;
    }
    laneEnds[lane] = item.end;
    spans.push({ ...item, lane });
  }
  return { spans, totalLanes: laneEnds.length };
}

function MiniCalendar(
  handle: Handle<{
    events: readonly EnrichedHarbourEvent[];
    monthParam?: string;
    basePath?: string;
    alwaysFilterByDate?: boolean;
    preserveParams?: Record<string, string | undefined>;
  }>,
) {
  return () => {
    const props = handle.props;
    const today = getStJohnsDateParts(new Date());
    const todayKey = formatYmd(today.year, today.month, today.day);
    const { year, month } = parseMonthParam(props.monthParam);
    const currentMonthParam = formatMonthParam(year, month);

    const displayDate = new Date(Date.UTC(year, month, 1, 12, 0, 0));
    const monthLabel = displayDate.toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });

    const prevDate = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0));
    const nextDate = new Date(Date.UTC(year, month + 1, 1, 12, 0, 0));
    const basePath = props.basePath ?? "/";
    const preserved = props.preserveParams ?? {};
    const prevHref = buildQueryUrl(basePath, {
      ...preserved,
      month: formatMonthParam(
        prevDate.getUTCFullYear(),
        prevDate.getUTCMonth(),
      ),
    });
    const nextHref = buildQueryUrl(basePath, {
      ...preserved,
      month: formatMonthParam(
        nextDate.getUTCFullYear(),
        nextDate.getUTCMonth(),
      ),
    });

    const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const totalDaysInMonth = daysInUtcMonth(year, month);
    const monthStartKey = formatYmd(year, month, 1);
    const monthEndKey = formatYmd(year, month, totalDaysInMonth);

    // Static 42-cell (6-week) grid matching production siliconharbour.dev
    const cells: Array<{
      dateKey: string;
      dayLabel: string;
      fullDateLabel: string;
      inCurrentMonth: boolean;
    }> = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(Date.UTC(year, month, 1 - firstDow + i, 12, 0, 0));
      const cy = d.getUTCFullYear();
      const cm = d.getUTCMonth();
      const cd = d.getUTCDate();
      cells.push({
        dateKey: formatYmd(cy, cm, cd),
        dayLabel: pad2(cd),
        fullDateLabel: d.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        }),
        inCurrentMonth: cy === year && cm === month,
      });
    }

    const eventsByDateKey = new Map<string, EnrichedHarbourEvent[]>();
    const rawSpans: Array<{
      start: string;
      end: string;
      event: EnrichedHarbourEvent;
    }> = [];

    const addEventOnDate = (dateKey: string, ev: EnrichedHarbourEvent) => {
      const list = eventsByDateKey.get(dateKey) ?? [];
      if (!list.some((x) => x.event_id === ev.event_id)) {
        list.push(ev);
        eventsByDateKey.set(dateKey, list);
      }
    };

    for (const ev of props.events) {
      if (ev.recurrence_rule) {
        for (let d = 1; d <= totalDaysInMonth; d += 1) {
          if (recurringEventMatchesYmd(ev, year, month, d)) {
            addEventOnDate(formatYmd(year, month, d), ev);
          }
        }
      } else {
        const startKey = toStJohnsDateKey(ev.starts_at);
        const endKey =
          ev.ends_at && ev.ends_at > ev.starts_at
            ? toStJohnsDateKey(ev.ends_at)
            : startKey;
        if (endKey < monthStartKey || startKey > monthEndKey) continue;

        if (endKey > startKey) {
          rawSpans.push({ start: startKey, end: endKey, event: ev });
        }
        const clampStart = startKey < monthStartKey ? monthStartKey : startKey;
        const clampEnd = endKey > monthEndKey ? monthEndKey : endKey;
        const sp = parseDateKey(clampStart);
        const ep = parseDateKey(clampEnd);
        if (sp && ep) {
          for (let d = sp.day; d <= ep.day; d += 1) {
            addEventOnDate(formatYmd(year, month, d), ev);
          }
        }
      }
    }

    const { spans: packedSpans, totalLanes } = packCalendarSpans(rawSpans);

    return (
      <div mix={[calendarBoxStyles]}>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:1rem">
          <h2 style="margin:0;font-size:1.125rem;font-weight:600;color:var(--hui-ink)">
            {monthLabel}
          </h2>
          <div style="display:flex;align-items:center;gap:0.25rem">
            <a
              href={prevHref}
              aria-label="Previous month"
              mix={[calendarNavBtnStyles]}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M15 19l-7-7 7-7" />
              </svg>
            </a>
            <a
              href={nextHref}
              aria-label="Next month"
              mix={[calendarNavBtnStyles]}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M9 5l7 7-7 7" />
              </svg>
            </a>
          </div>
        </div>

        <div mix={[calendarHeaderGridStyles]}>
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} style="padding:0.35rem 0">
              {d}
            </div>
          ))}
        </div>

        <div mix={[calendarDaysGridStyles]}>
          {cells.map((cell) => {
            const dayEvents = cell.inCurrentMonth
              ? (eventsByDateKey.get(cell.dateKey) ?? [])
              : [];
            const hasEvents = dayEvents.length > 0;
            const isToday = cell.dateKey === todayKey;
            const activeSpans = cell.inCurrentMonth
              ? packedSpans.filter(
                  (s) => s.start <= cell.dateKey && s.end >= cell.dateKey,
                )
              : [];
            const singleDayEvents = dayEvents.filter(
              (ev) =>
                !activeSpans.some((s) => s.event.event_id === ev.event_id),
            );

            const colorCss = !cell.inCurrentMonth
              ? "color:color-mix(in oklab, var(--hui-border) 65%, transparent);"
              : hasEvents || isToday
                ? "color:var(--hui-ink);"
                : "color:var(--hui-muted);";
            const todayCss = isToday
              ? "background:var(--hui-elevated);font-weight:600;"
              : "";
            const minHeightCss =
              totalLanes > 0
                ? `min-height:calc(2.5rem + ${(totalLanes * 0.375).toFixed(3)}rem);`
                : "";

            const innerContent = (
              <>
                <span>{cell.dayLabel}</span>
                {totalLanes > 0 ? (
                  <div
                    aria-hidden="true"
                    style="width:100%;margin-top:0.25rem;display:flex;flex-direction:column;gap:2px"
                  >
                    {Array.from({ length: totalLanes }, (_, laneIdx) => {
                      const spanInLane = cell.inCurrentMonth
                        ? activeSpans.find((s) => s.lane === laneIdx)
                        : undefined;
                      return (
                        <div key={laneIdx} style="height:4px;width:100%">
                          {spanInLane ? (
                            <div
                              title={spanInLane.event.event_title}
                              style={`height:100%;background:color-mix(in oklab, var(--hui-accent) 25%, transparent);margin-left:${spanInLane.start === cell.dateKey ? "3px" : "0"};margin-right:${spanInLane.end === cell.dateKey ? "3px" : "0"}`}
                            />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {singleDayEvents.length > 0 && cell.inCurrentMonth ? (
                  <div
                    aria-hidden="true"
                    style="display:flex;gap:2px;margin-top:0.25rem;flex-wrap:wrap;justify-content:center;align-items:center"
                  >
                    {singleDayEvents.slice(0, 3).map((ev) => (
                      <div
                        key={ev.event_id}
                        title={ev.event_title}
                        style={
                          ev.recurrence_rule
                            ? "width:6px;height:6px;box-sizing:border-box;border:1px solid var(--hui-accent)"
                            : "width:6px;height:6px;background:var(--hui-accent)"
                        }
                      />
                    ))}
                    {singleDayEvents.length > 3 ? (
                      <span style="font-size:0.625rem;line-height:1;color:var(--hui-muted)">
                        +{singleDayEvents.length - 3}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </>
            );

            if (hasEvents && cell.inCurrentMonth) {
              const href =
                !props.alwaysFilterByDate && dayEvents.length === 1
                  ? `/events/${dayEvents[0]!.event_slug}`
                  : buildQueryUrl("/events", {
                      filter: "all",
                      date: cell.dateKey,
                      month: currentMonthParam,
                      q: preserved.q,
                    });
              const titleText = dayEvents.map((e) => e.event_title).join(", ");
              return (
                <a
                  key={cell.dateKey}
                  href={href}
                  title={titleText}
                  aria-label={`${cell.fullDateLabel}: ${titleText}`}
                  mix={[calendarCellBaseStyles, calendarCellClickableStyles]}
                  style={`${colorCss}${todayCss}${minHeightCss}`}
                >
                  {innerContent}
                </a>
              );
            }

            return (
              <div
                key={cell.dateKey}
                mix={[calendarCellBaseStyles]}
                style={`${colorCss}${todayCss}${minHeightCss}`}
              >
                {innerContent}
              </div>
            );
          })}
        </div>
      </div>
    );
  };
}

function FeaturedEventTile(handle: Handle<{ event: EnrichedHarbourEvent }>) {
  return () => {
    const ev = handle.props.event;
    const cover = resolveImageSrc(ev.cover_r2_key);
    const icon = resolveImageSrc(ev.icon_r2_key);
    const status = eventStatusBadge(ev);
    const excerpt = ev.event_description
      ? cleanWikiText(ev.event_description)
      : "";
    return (
      <a href={`/events/${ev.event_slug}`} mix={[featuredEventCardStyles]}>
        {cover ? (
          <div mix={[bannerCoverWrapStyles]}>
            <img
              src={cover}
              alt={ev.event_title}
              loading="lazy"
              mix={[eventCoverImgStyles]}
            />
            <div mix={[eventCoverTintStyles]} />
          </div>
        ) : null}
        <div mix={[cover ? featuredInsetBodyStyles : eventCardBodyStyles]}>
          <div style="display:flex;align-items:flex-start;gap:0.75rem">
            {icon ? (
              <div mix={[eventIconBoxStyles]}>
                <img src={icon} alt="" loading="lazy" mix={[avatarImgStyles]} />
              </div>
            ) : null}
            <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.15rem">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem">
                <h3 style="margin:0;font-weight:600;font-size:1.125rem;line-height:1.25">
                  {ev.event_title}
                </h3>
                {status ? (
                  <span
                    mix={[
                      status.active ? activeGreenPillStyles : tagPillStyles,
                    ]}
                  >
                    {status.label}
                  </span>
                ) : null}
              </div>
              {ev.organizer_name ? (
                <div style="font-size:0.875rem;color:var(--hui-muted)">
                  {ev.organizer_name}
                </div>
              ) : null}
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.35rem">
            <div style="display:flex;flex-wrap:wrap;column-gap:0.75rem;row-gap:0.25rem;font-size:0.875rem;color:var(--hui-muted)">
              <span>{formatEventCardSchedule(ev)}</span>
              {ev.event_location ? (
                <span mix={[truncateLineStyles]}>{ev.event_location}</span>
              ) : null}
            </div>
            {excerpt ? (
              <p
                mix={[clampTwoLinesStyles]}
                style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.45"
              >
                {excerpt}
              </p>
            ) : null}
          </div>
        </div>
      </a>
    );
  };
}

function EventTile(
  handle: Handle<{ event: EnrichedHarbourEvent; showStatus?: boolean }>,
) {
  return () => {
    const ev = handle.props.event;
    const cover = resolveImageSrc(ev.cover_r2_key);
    const icon = resolveImageSrc(ev.icon_r2_key);
    const isRecurring = Boolean(ev.recurrence_rule);
    const recLabel = describeRecurrence(ev.recurrence_rule);
    const nextOcc = isRecurring ? upcomingRecurringOccurrences(ev, 1)[0] : null;
    const status = handle.props.showStatus ? eventStatusBadge(ev) : null;

    const card = (
      <a
        href={`/events/${ev.event_slug}`}
        mix={
          cover
            ? [eventCardLinkStyles, eventCardWithCoverStyles]
            : [eventCardLinkStyles]
        }
      >
        {cover ? (
          <div mix={[bannerCoverWrapStyles]}>
            <img
              src={cover}
              alt={ev.event_title}
              loading="lazy"
              mix={[eventCoverImgStyles]}
            />
            <div mix={[eventCoverTintStyles]} />
          </div>
        ) : null}
        <div mix={[cover ? eventInsetBoxStyles : eventCardBodyStyles]}>
          <div style="display:flex;align-items:flex-start;gap:0.75rem">
            {icon ? (
              <div mix={[eventIconBoxStyles]}>
                <img src={icon} alt="" loading="lazy" mix={[avatarImgStyles]} />
              </div>
            ) : null}
            <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.15rem">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem">
                <h3 style="margin:0;font-weight:600;font-size:1rem;line-height:1.25">
                  {ev.event_title}
                </h3>
                {isRecurring ? (
                  <span mix={[tagPillStyles]}>Recurring</span>
                ) : null}
                {status ? (
                  <span
                    mix={[
                      status.active ? activeGreenPillStyles : tagPillStyles,
                    ]}
                  >
                    {status.label}
                  </span>
                ) : null}
              </div>
              {ev.organizer_name ? (
                <div style="font-size:0.875rem;color:var(--hui-muted);line-height:1.3">
                  {ev.organizer_name}
                </div>
              ) : null}
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.2rem;font-size:0.875rem;color:var(--hui-muted)">
            {isRecurring ? (
              <div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:0.5rem">
                {recLabel ? <span>{recLabel}</span> : null}
                {nextOcc ? (
                  <span style="font-size:0.75rem">
                    Next: {nextOcc.shortLabel}
                  </span>
                ) : null}
              </div>
            ) : (
              <div>{formatEventCardSchedule(ev)}</div>
            )}
            {ev.event_location ? (
              <div mix={[truncateLineStyles]}>{ev.event_location}</div>
            ) : null}
          </div>
        </div>
      </a>
    );

    if (isRecurring) {
      return (
        <div mix={[cardStackStyles]}>
          <div aria-hidden="true" mix={[cardStackBackStyles]} />
          <div aria-hidden="true" mix={[cardStackMiddleStyles]} />
          <div style="position:relative;min-width:0">{card}</div>
        </div>
      );
    }
    return card;
  };
}

function RecurringEventTile(handle: Handle<{ event: EnrichedHarbourEvent }>) {
  return () => {
    const ev = handle.props.event;
    const icon = resolveImageSrc(ev.icon_r2_key);
    const recLabel = describeRecurrence(ev.recurrence_rule);
    const nextOcc = upcomingRecurringOccurrences(ev, 1)[0];
    return (
      <div mix={[cardStackStyles]}>
        <div aria-hidden="true" mix={[cardStackBackStyles]} />
        <div aria-hidden="true" mix={[cardStackMiddleStyles]} />
        <a href={`/events/${ev.event_slug}`} mix={[recurringCardLinkStyles]}>
          <div mix={[compactIconBoxStyles]}>
            {icon ? (
              <img src={icon} alt="" loading="lazy" mix={[avatarImgStyles]} />
            ) : (
              <div mix={[logoFallbackStyles]}>
                {ev.event_title.charAt(0).toUpperCase()}
              </div>
            )}
          </div>
          <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.2rem">
            <h3 style="margin:0;font-weight:600;font-size:0.875rem;line-height:1.25">
              {ev.event_title}
            </h3>
            <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.75rem;color:var(--hui-muted)">
              {recLabel ? <span>{recLabel}</span> : null}
              {nextOcc ? <span>Next: {nextOcc.shortLabel}</span> : null}
            </div>
            {ev.event_location ? (
              <div
                mix={[truncateLineStyles]}
                style="font-size:0.75rem;color:var(--hui-muted)"
              >
                {ev.event_location}
              </div>
            ) : null}
          </div>
        </a>
      </div>
    );
  };
}

// =============================================================================
// Public Pages
// =============================================================================

export interface HarbourHomeProps {
  counts: {
    jobs: number;
    entities: number;
    upcomingEvents: number;
    news: number;
  };
  latestJobs: readonly EnrichedHarbourJob[];
  upcomingEvents: readonly EnrichedHarbourEvent[];
  calendarEvents?: readonly EnrichedHarbourEvent[];
  recentNews: readonly EnrichedHarbourNews[];
  allEntities?: readonly EnrichedHarbourEntity[];
  featuredCompanies: readonly EnrichedHarbourEntity[];
  featuredProjects?: readonly EnrichedHarbourEntity[];
  monthParam?: string;
}

export function renderHarbourHomePage(props: HarbourHomeProps): RemixNode {
  const matchNewsEntityLogo = buildNewsEntityLogoMatcher(props.allEntities);
  const nowMs = Date.now();
  const weekAheadMs = nowMs + 7 * 86_400_000;
  const oneOffUpcoming = props.upcomingEvents.filter(
    (ev) => !ev.recurrence_rule,
  );
  const recurringEvents = props.upcomingEvents.filter((ev) =>
    Boolean(ev.recurrence_rule),
  );
  const thisWeekEvents = oneOffUpcoming.filter(
    (ev) => ev.starts_at <= weekAheadMs,
  );
  const thisWeekIds = new Set(thisWeekEvents.map((e) => e.event_id));
  const futureOneOffs = oneOffUpcoming.filter(
    (ev) => !thisWeekIds.has(ev.event_id),
  );
  const calendarEvents = props.calendarEvents ?? props.upcomingEvents;
  const featuredProjects = props.featuredProjects ?? [];

  return (
    <HarbourShell
      title="Silicon Harbour | St. John's Tech Jobs, Events and Companies"
      active="home"
    >
      <div mix={[twoColGridStyles]}>
        <div mix={[mainColStyles]}>
          {/* This Week — featured overlapping cover card (max-w-75% on desktop) */}
          {thisWeekEvents.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <h2 mix={[sectionHeadingStyles]}>This Week</h2>
              <div mix={[featuredListWrapStyles]}>
                {thisWeekEvents.slice(0, 3).map((ev) => (
                  <FeaturedEventTile key={ev.event_id} event={ev} />
                ))}
              </div>
            </section>
          ) : null}

          {/* Upcoming Events — one-off cards first, then hairline divider + Recurring stacked cards */}
          {futureOneOffs.length > 0 || recurringEvents.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <div mix={[sectionHeaderStyles]}>
                <h2 mix={[sectionHeadingStyles]}>Upcoming Events</h2>
                <a href="/events" mix={[viewAllLinkStyles]}>
                  View all
                </a>
              </div>
              {futureOneOffs.length > 0 ? (
                <div mix={[twoUpCardsStyles]}>
                  {futureOneOffs.slice(0, 4).map((ev) => (
                    <EventTile key={ev.event_id} event={ev} showStatus />
                  ))}
                </div>
              ) : null}
              {recurringEvents.length > 0 ? (
                <div
                  style={
                    futureOneOffs.length > 0
                      ? "border-top:1px solid color-mix(in oklab, var(--hui-border) 55%, transparent);padding-top:1rem;display:flex;flex-direction:column;gap:0.75rem"
                      : "display:flex;flex-direction:column;gap:0.75rem"
                  }
                >
                  <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                    Recurring
                  </h3>
                  <div mix={[twoUpCardsStyles]}>
                    {recurringEvents.slice(0, 6).map((ev) => (
                      <RecurringEventTile key={ev.event_id} event={ev} />
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : thisWeekEvents.length === 0 ? (
            <div
              mix={[cardOutlineStyles]}
              style="padding:3rem;text-align:center"
            >
              <h2 mix={[sectionHeadingStyles]}>No upcoming events</h2>
              <p style="margin:0.5rem 0 0;color:var(--hui-muted);font-size:0.875rem">
                Check back soon for new events!
              </p>
            </div>
          ) : null}

          {/* Latest News — uniform cards with publication iconography + cover/company logo */}
          {props.recentNews.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <div mix={[sectionHeaderStyles]}>
                <h2 mix={[sectionHeadingStyles]}>Latest News</h2>
                <a href="/news" mix={[viewAllLinkStyles]}>
                  View all
                </a>
              </div>
              <div style="display:flex;flex-direction:column;gap:0.75rem">
                {props.recentNews.slice(0, 3).map((item) => {
                  const thumb = resolveImageSrc(item.cover_r2_key);
                  const mentionedEntity = thumb
                    ? null
                    : matchNewsEntityLogo(item);
                  const sourceIcon = resolveNewsSourceIcon(item);
                  const sourceLabel = resolveNewsSourceLabel(item);
                  const extHref = normalizeExternalHref(item.news_url);
                  return (
                    <a
                      key={item.news_id}
                      href={extHref ?? `/news/${item.news_slug}`}
                      target={extHref ? "_blank" : undefined}
                      rel={extHref ? "noopener noreferrer" : undefined}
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
                        <NewsMetaLine item={item} />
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
            </section>
          ) : null}

          {/* Companies Grid */}
          {props.featuredCompanies.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <div mix={[sectionHeaderStyles]}>
                <h2 mix={[sectionHeadingStyles]}>Companies</h2>
                <a href="/directory/companies" mix={[viewAllLinkStyles]}>
                  View all
                </a>
              </div>
              <div mix={[fourUpLogosStyles]}>
                {props.featuredCompanies.slice(0, 4).map((company) => (
                  <a
                    key={company.entity_id}
                    href={entityDetailHref(company)}
                    mix={[logoTileLinkStyles]}
                  >
                    <OrgLogo
                      name={company.entity_name}
                      logo={company.entity_logo_r2_key}
                    />
                    <span
                      mix={[clampTwoLinesStyles]}
                      style="font-size:0.875rem;font-weight:500;text-align:center;line-height:1.3"
                    >
                      {company.entity_name}
                    </span>
                  </a>
                ))}
              </div>
            </section>
          ) : null}

          {/* Projects Grid (shown when projects exist) */}
          {featuredProjects.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <div mix={[sectionHeaderStyles]}>
                <h2 mix={[sectionHeadingStyles]}>Projects</h2>
                <a href="/directory/projects" mix={[viewAllLinkStyles]}>
                  View all
                </a>
              </div>
              <div mix={[fourUpLogosStyles]}>
                {featuredProjects.slice(0, 4).map((project) => (
                  <a
                    key={project.entity_id}
                    href={entityDetailHref(project)}
                    mix={[logoTileLinkStyles]}
                  >
                    <OrgLogo
                      name={project.entity_name}
                      logo={project.entity_logo_r2_key}
                    />
                    <span
                      mix={[clampTwoLinesStyles]}
                      style="font-size:0.875rem;font-weight:500;text-align:center;line-height:1.3"
                    >
                      {project.entity_name}
                    </span>
                  </a>
                ))}
              </div>
            </section>
          ) : null}

          {/* Active Jobs */}
          {props.latestJobs.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <div mix={[sectionHeaderStyles]}>
                <h2 mix={[sectionHeadingStyles]}>Jobs</h2>
                <a href="/jobs" mix={[viewAllLinkStyles]}>
                  View all
                </a>
              </div>
              <div style="display:flex;flex-direction:column;gap:0.75rem">
                {props.latestJobs.slice(0, 4).map((job) => (
                  <a
                    key={job.job_id}
                    href={
                      job.job_url ||
                      `/jobs?entity=${encodeURIComponent(job.entity_slug)}`
                    }
                    target={job.job_url ? "_blank" : undefined}
                    rel={job.job_url ? "noopener noreferrer" : undefined}
                    mix={[cardOutlineStyles, jobRowLinkStyles]}
                  >
                    <div style="display:flex;align-items:center;gap:1rem;min-width:0">
                      <OrgLogo
                        name={job.entity_name || job.job_title}
                        logo={job.entity_logo_r2_key}
                        size="sm"
                      />
                      <div style="display:flex;flex-direction:column;gap:0.15rem;min-width:0">
                        <h3 style="margin:0;font-weight:600;font-size:0.95rem">
                          {job.job_title}
                        </h3>
                        <span style="font-size:0.875rem;color:var(--hui-muted)">
                          {job.entity_name}
                          {job.department ? ` · ${job.department}` : ""}
                        </span>
                      </div>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
                      <WorkplaceBadge workplaceType={job.workplace_type} />
                    </div>
                  </a>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* Right Sidebar — MiniCalendar + Jack's clean Stay in the loop card */}
        <aside mix={[sidebarStyles]}>
          <MiniCalendar
            events={calendarEvents}
            monthParam={props.monthParam}
            basePath="/"
          />
          <div mix={[ctaBoxStyles]}>
            <div style="font-weight:600;font-size:0.9375rem">
              Stay in the loop
            </div>
            <p style="margin:0;font-size:0.8125rem;color:var(--hui-muted);line-height:1.45">
              Follow St. John&apos;s &amp; NL tech events, jobs, and news via
              calendar subscriptions and RSS feeds.
            </p>
            <div style="display:flex;flex-direction:column;gap:0.35rem;font-size:0.8125rem">
              <a
                href="/stay-connected"
                mix={[footerLinkStyles]}
                style="font-weight:500;color:var(--hui-ink)"
              >
                Calendar &amp; RSS feeds →
              </a>
              <a
                href="/stay-connected#newsletter"
                mix={[footerLinkStyles]}
                style="font-size:0.75rem"
              >
                Newsletter coming soon
              </a>
            </div>
          </div>
        </aside>
      </div>
    </HarbourShell>
  );
}

const techChipSplitWrapStyles = css({
  display: "inline-flex",
  alignItems: "stretch",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  fontSize: "0.75rem",
  lineHeight: 1.2,
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.accent,
  },
});

const techChipMainLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.25rem 0.48rem",
  color: tokens.ink,
  textDecoration: "none",
  "&:hover": {
    background: tokens.selectedSurface,
    color: tokens.accent,
  },
});

const techChipSourceBtnStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 0.36rem",
  borderLeft: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  color: tokens.muted,
  textDecoration: "none",
  transition: "background-color 120ms ease, color 120ms ease",
  "&:hover": {
    background: tokens.selectedSurface,
    color: tokens.accent,
  },
});

const paginationTopBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.35rem 0",
});

const paginationNavStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.25rem",
  marginTop: space(3),
  paddingTop: space(2),
});

const paginationNavInlineStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "0.2rem",
});

const paginationLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "2.15rem",
  height: "2.15rem",
  padding: "0 0.65rem",
  fontSize: "0.875rem",
  fontWeight: 500,
  color: tokens.ink,
  textDecoration: "none",
  border: "1px solid transparent",
  transition: "background-color 120ms ease, color 120ms ease",
  "&:hover": {
    background: tokens.selectedSurface,
    color: tokens.accent,
  },
});

const paginationActiveStyles = css({
  background: tokens.accent,
  color: tokens.onAccent,
  fontWeight: 600,
  "&:hover": {
    background: tokens.accent,
    color: tokens.onAccent,
  },
});

const paginationDisabledStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  height: "2.15rem",
  padding: "0 0.65rem",
  fontSize: "0.875rem",
  color: "color-mix(in oklab, var(--hui-muted) 55%, transparent)",
  cursor: "not-allowed",
  userSelect: "none",
});

export interface HarbourPaginationInfo {
  total: number;
  limit: number;
  offset: number;
  basePath: string;
  query?: Record<string, string | readonly string[] | undefined>;
}

function HarbourPagination(
  handle: Handle<{
    info?: HarbourPaginationInfo;
    placement?: "top" | "bottom";
  }>,
) {
  return () => {
    const info = handle.props.info;
    const placement = handle.props.placement ?? "bottom";
    if (!info || info.total <= info.limit) return null;
    const currentPage = Math.floor(info.offset / info.limit) + 1;
    const totalPages = Math.ceil(info.total / info.limit);
    const rangeStart = info.offset + 1;
    const rangeEnd = Math.min(info.offset + info.limit, info.total);

    const buildPageHref = (page: number) => {
      const sp = new URLSearchParams();
      if (info.query) {
        for (const [k, v] of Object.entries(info.query)) {
          if (v === undefined || v === "") continue;
          if (Array.isArray(v)) {
            for (const item of v) {
              if (item) sp.append(k, item);
            }
          } else {
            sp.set(k, v);
          }
        }
      }
      const newOffset = (page - 1) * info.limit;
      if (newOffset > 0) sp.set("offset", String(newOffset));
      const qs = sp.toString();
      return qs ? `${info.basePath}?${qs}` : info.basePath;
    };

    let start = Math.max(1, currentPage - 2);
    let end = Math.min(totalPages, currentPage + 2);
    if (currentPage <= 3) end = Math.min(5, totalPages);
    if (currentPage >= totalPages - 2) start = Math.max(1, totalPages - 4);
    const pages: number[] = [];
    for (let p = start; p <= end; p++) pages.push(p);

    const hasPrev = currentPage > 1;
    const hasNext = currentPage < totalPages;

    const controls = (
      <nav
        mix={[
          placement === "top" ? paginationNavInlineStyles : paginationNavStyles,
        ]}
        aria-label="Pagination"
      >
        {hasPrev ? (
          <a
            href={buildPageHref(currentPage - 1)}
            mix={[paginationLinkStyles]}
            aria-label="Previous page"
          >
            ← Prev
          </a>
        ) : (
          <span mix={[paginationDisabledStyles]}>← Prev</span>
        )}

        {pages[0]! > 1 ? (
          <>
            <a href={buildPageHref(1)} mix={[paginationLinkStyles]}>
              1
            </a>
            {pages[0]! > 2 ? (
              <span style="padding:0 0.35rem;font-size:0.875rem;color:var(--hui-muted)">
                …
              </span>
            ) : null}
          </>
        ) : null}

        {pages.map((p) => (
          <a
            key={p}
            href={buildPageHref(p)}
            aria-current={p === currentPage ? "page" : undefined}
            mix={[
              paginationLinkStyles,
              p === currentPage ? paginationActiveStyles : undefined,
            ]}
          >
            {p}
          </a>
        ))}

        {pages[pages.length - 1]! < totalPages ? (
          <>
            {pages[pages.length - 1]! < totalPages - 1 ? (
              <span style="padding:0 0.35rem;font-size:0.875rem;color:var(--hui-muted)">
                …
              </span>
            ) : null}
            <a href={buildPageHref(totalPages)} mix={[paginationLinkStyles]}>
              {totalPages}
            </a>
          </>
        ) : null}

        {hasNext ? (
          <a
            href={buildPageHref(currentPage + 1)}
            mix={[paginationLinkStyles]}
            aria-label="Next page"
          >
            Next →
          </a>
        ) : (
          <span mix={[paginationDisabledStyles]}>Next →</span>
        )}
      </nav>
    );

    if (placement === "top") {
      return (
        <div mix={[paginationTopBarStyles]}>
          <span style="font-size:0.8125rem;color:var(--hui-muted);font-variant-numeric:tabular-nums">
            Page {currentPage} of {totalPages} · Showing {rangeStart}–{rangeEnd}{" "}
            of {info.total}
          </span>
          {controls}
        </div>
      );
    }

    return controls;
  };
}

export interface HarbourJobsPageProps {
  jobs: readonly EnrichedHarbourJob[];
  entities: readonly EnrichedHarbourEntity[];
  companiesWithJobs?: readonly EnrichedHarbourEntity[];
  pagination?: HarbourPaginationInfo;
  filters: {
    q?: string;
    affiliation?: string;
    entity?: string;
    companySlugs?: readonly string[];
    tag?: string;
    sort?: "grouped" | "newest";
    workplace?: string;
    showNonTechnical?: boolean;
    selectedWorkplaces?: readonly string[];
  };
}

const ALL_WORKPLACE_KEYS = ["remote", "hybrid", "onsite", "unknown"] as const;
const WORKPLACE_FILTERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "Onsite" },
  { value: "unknown", label: "Unspecified" },
];

export function renderHarbourJobsPage(props: HarbourJobsPageProps): RemixNode {
  const entityById = new Map(props.entities.map((e) => [e.entity_id, e]));
  const grouped = new Map<
    string,
    {
      entitySlug: string;
      entityKind: string;
      entityName: string;
      entityLogo: string | null;
      entityWebsite: string | null;
      jobs: EnrichedHarbourJob[];
    }
  >();

  for (const job of props.jobs) {
    const entity = entityById.get(job.entity_id);
    const key = job.entity_id;
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = {
        entitySlug: job.entity_slug || entity?.entity_slug || "",
        entityKind: entity?.entity_kind || "company",
        entityName: job.entity_name || entity?.entity_name || "Employer",
        entityLogo:
          job.entity_logo_r2_key ?? entity?.entity_logo_r2_key ?? null,
        entityWebsite: entity?.entity_website ?? null,
        jobs: [],
      };
      grouped.set(key, bucket);
    }
    bucket.jobs.push(job);
  }

  const companyGroups = Array.from(grouped.values()).toSorted((a, b) =>
    a.entityName.localeCompare(b.entityName),
  );
  const sortMode = props.filters.sort === "newest" ? "newest" : "grouped";
  const showNonTechnical = Boolean(props.filters.showNonTechnical);
  const selectedCompanySlugs = props.filters.companySlugs?.length
    ? [...props.filters.companySlugs]
    : props.filters.entity
      ? [props.filters.entity]
      : [];
  const selectedCompanySet = new Set(selectedCompanySlugs);
  const selectedWorkplaces = props.filters.selectedWorkplaces?.length
    ? [...props.filters.selectedWorkplaces]
    : [...ALL_WORKPLACE_KEYS];
  const selectedWorkplaceSet = new Set(selectedWorkplaces);
  const workplaceParam =
    selectedWorkplaces.length === ALL_WORKPLACE_KEYS.length
      ? undefined
      : selectedWorkplaces.join("|");
  const sortedNewestJobs =
    sortMode === "newest"
      ? [...props.jobs].toSorted(
          (a, b) => (b.posted_at ?? 0) - (a.posted_at ?? 0),
        )
      : [];
  const companyOptions =
    props.companiesWithJobs ??
    companyGroups.map((g) => ({
      entity_slug: g.entitySlug,
      entity_name: g.entityName,
      entity_logo_r2_key: g.entityLogo,
    }));
  const selectedCompanies = selectedCompanySlugs
    .map((slug) => companyOptions.find((c) => c.entity_slug === slug))
    .filter((c): c is (typeof companyOptions)[number] => Boolean(c));

  const rssHref = buildQueryUrl("/rss/jobs.xml", {
    affiliation: props.filters.affiliation,
    entity: selectedCompanySlugs[0],
    tag: props.filters.tag,
  });

  const jobFilterUrl = (overrides: Record<string, string | undefined>) =>
    buildQueryUrl("/jobs", {
      q: props.filters.q,
      company:
        selectedCompanySlugs.length > 0
          ? selectedCompanySlugs.join("|")
          : undefined,
      affiliation: props.filters.affiliation,
      sort: sortMode === "newest" ? "newest" : undefined,
      technical: showNonTechnical ? "false" : undefined,
      workplace: workplaceParam,
      ...overrides,
    });

  const toggleCompanyHref = (slug: string) => {
    const next = selectedCompanySet.has(slug)
      ? selectedCompanySlugs.filter((s) => s !== slug)
      : [...selectedCompanySlugs, slug];
    return jobFilterUrl({
      company: next.length > 0 ? next.join("|") : undefined,
    });
  };

  const toggleWorkplaceHref = (wp: string) => {
    const isOn = selectedWorkplaceSet.has(wp);
    if (isOn && selectedWorkplaces.length <= 1) {
      return jobFilterUrl({});
    }
    const next = isOn
      ? selectedWorkplaces.filter((w) => w !== wp)
      : [...selectedWorkplaces, wp];
    return jobFilterUrl({
      workplace:
        next.length === ALL_WORKPLACE_KEYS.length ? undefined : next.join("|"),
    });
  };

  const hasActiveFilter = Boolean(
    props.filters.q ||
    props.filters.affiliation ||
    selectedCompanySlugs.length > 0 ||
    workplaceParam ||
    showNonTechnical,
  );

  return (
    <HarbourShell
      title="Tech Jobs in St. John's, NL | Silicon Harbour"
      active="jobs"
    >
      <div style="display:flex;flex-direction:column;gap:1.75rem">
        <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:1rem">
          <div>
            <h1 mix={[pageTitleStyles]}>Jobs</h1>
            <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
              Tech job opportunities in the community ({props.jobs.length} open
              position{props.jobs.length === 1 ? "" : "s"} across{" "}
              {companyGroups.length} compan
              {companyGroups.length === 1 ? "y" : "ies"})
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:1rem">
            <a
              href="/jobs/submit"
              mix={[chipLinkStyles, chipActiveStyles]}
              style="font-size:0.875rem;padding:0.4rem 0.85rem"
            >
              Post a Job
            </a>
            <a
              href={rssHref}
              mix={[footerLinkStyles]}
              style="font-size:0.875rem"
            >
              RSS feed
            </a>
          </div>
        </div>

        {/* Filters: Search, Company multi-select with logos, Sort, Technical toggle, Workplace multi-select */}
        <div style="display:flex;flex-direction:column;gap:0.75rem">
          <form method="get" action="/jobs" mix={[searchBarStyles]}>
            {props.filters.affiliation ? (
              <input
                type="hidden"
                name="affiliation"
                value={props.filters.affiliation}
              />
            ) : null}
            {selectedCompanySlugs.length > 0 ? (
              <input
                type="hidden"
                name="company"
                value={selectedCompanySlugs.join("|")}
              />
            ) : null}
            {showNonTechnical ? (
              <input type="hidden" name="technical" value="false" />
            ) : null}
            {workplaceParam ? (
              <input type="hidden" name="workplace" value={workplaceParam} />
            ) : null}
            <Input
              name="q"
              value={props.filters.q ?? ""}
              placeholder="Search jobs..."
              style="flex:1 1 16rem"
            />
            <details
              data-harbour-company-picker=""
              mix={[companyPickerStyles]}
            >
              <summary
                aria-label="Filter by company"
                mix={[companyPickerSummaryStyles]}
              >
                <span style="display:inline-flex;align-items:center;gap:0.4rem;min-width:0;flex:1;overflow:hidden">
                  {selectedCompanies.length === 1 ? (
                    (() => {
                      const c = selectedCompanies[0]!;
                      const logo = resolveImageSrc(c.entity_logo_r2_key);
                      return (
                        <>
                          {logo ? (
                            <img
                              src={logo}
                              alt=""
                              mix={[companyPickerLogoStyles]}
                            />
                          ) : (
                            <span mix={[companyPickerMonogramStyles]}>
                              {c.entity_name.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span mix={[truncateLineStyles]}>
                            {c.entity_name}
                          </span>
                        </>
                      );
                    })()
                  ) : selectedCompanies.length > 1 ? (
                    <>
                      <span style="display:inline-flex;gap:0.2rem;flex-shrink:0">
                        {selectedCompanies.slice(0, 3).map((c) => {
                          const logo = resolveImageSrc(c.entity_logo_r2_key);
                          return logo ? (
                            <img
                              key={c.entity_slug}
                              src={logo}
                              alt=""
                              mix={[companyPickerLogoStyles]}
                            />
                          ) : (
                            <span
                              key={c.entity_slug}
                              mix={[companyPickerMonogramStyles]}
                            >
                              {c.entity_name.charAt(0).toUpperCase()}
                            </span>
                          );
                        })}
                      </span>
                      <span mix={[truncateLineStyles]}>
                        {selectedCompanies.length} companies
                      </span>
                    </>
                  ) : (
                    <span style="color:var(--hui-muted)">All companies</span>
                  )}
                </span>
                <span
                  aria-hidden="true"
                  style="flex-shrink:0;font-size:0.7rem;color:var(--hui-muted)"
                >
                  ▾
                </span>
              </summary>
              <div mix={[companyPickerPanelStyles]}>
                <div mix={[companyPickerSearchWrapStyles]}>
                  <input
                    type="search"
                    placeholder="Filter companies..."
                    aria-label="Filter companies"
                    data-harbour-picker-search=""
                    mix={[companyPickerSearchInputStyles]}
                  />
                </div>
                <div role="listbox" mix={[companyPickerListStyles]}>
                  <a
                    href={jobFilterUrl({ company: undefined })}
                    role="option"
                    aria-selected={
                      selectedCompanySlugs.length === 0 ? "true" : "false"
                    }
                    data-active={selectedCompanySlugs.length === 0 ? "1" : "0"}
                    data-harbour-picker-option=""
                    data-label="All companies"
                    mix={[companyPickerOptionStyles]}
                  >
                    <span style="flex:1;min-width:0">All companies</span>
                    {selectedCompanySlugs.length === 0 ? (
                      <span
                        aria-hidden="true"
                        style="color:var(--hui-accent);font-size:0.8rem"
                      >
                        ✓
                      </span>
                    ) : null}
                  </a>
                  {companyOptions.map((c) => {
                    const isSelected = selectedCompanySet.has(c.entity_slug);
                    const logoSrc = resolveImageSrc(c.entity_logo_r2_key);
                    return (
                      <a
                        key={c.entity_slug}
                        href={toggleCompanyHref(c.entity_slug)}
                        role="option"
                        aria-selected={isSelected ? "true" : "false"}
                        data-active={isSelected ? "1" : "0"}
                        data-harbour-picker-option=""
                        data-label={c.entity_name}
                        mix={[companyPickerOptionStyles]}
                      >
                        {logoSrc ? (
                          <img
                            src={logoSrc}
                            alt=""
                            loading="lazy"
                            mix={[companyPickerLogoStyles]}
                          />
                        ) : (
                          <span mix={[companyPickerMonogramStyles]}>
                            {c.entity_name.charAt(0).toUpperCase()}
                          </span>
                        )}
                        <span
                          mix={[truncateLineStyles]}
                          style="flex:1;min-width:0"
                        >
                          {c.entity_name}
                        </span>
                        {isSelected ? (
                          <span
                            aria-hidden="true"
                            style="color:var(--hui-accent);font-size:0.8rem"
                          >
                            ✓
                          </span>
                        ) : null}
                      </a>
                    );
                  })}
                </div>
              </div>
            </details>
            <select
              name="sort"
              aria-label="Sort jobs"
              data-harbour-autosubmit=""
              style="height:var(--hui-control-height);padding:0 0.75rem;font-size:0.875rem;border:1px solid var(--hui-control-border);background:var(--hui-surface);color:var(--hui-ink);min-width:11rem"
            >
              <option value="" selected={sortMode === "grouped"}>
                Grouped by company
              </option>
              <option value="newest" selected={sortMode === "newest"}>
                Newest first
              </option>
            </select>
            <Button type="submit" variant="primary">
              Filter
            </Button>
            {hasActiveFilter ? (
              <a href="/jobs" mix={[chipLinkStyles]}>
                Clear
              </a>
            ) : null}
          </form>

          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.75rem">
            <a
              href={jobFilterUrl({
                technical: showNonTechnical ? undefined : "false",
              })}
              style="display:inline-flex;align-items:center;gap:0.5rem;font-size:0.875rem;color:var(--hui-ink);text-decoration:none;cursor:pointer;user-select:none"
            >
              <span
                aria-hidden="true"
                style={`width:1rem;height:1rem;display:inline-flex;align-items:center;justify-content:center;border:1px solid ${showNonTechnical ? "var(--hui-accent)" : "var(--hui-control-border)"};background:${showNonTechnical ? "var(--hui-accent)" : "var(--hui-surface)"};color:${showNonTechnical ? "var(--hui-on-accent)" : "transparent"};font-size:0.7rem;line-height:1`}
              >
                ✓
              </span>
              <span>Show non-technical roles</span>
            </a>

            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem">
              <span style="font-size:0.8125rem;color:var(--hui-muted)">
                Workplace:
              </span>
              {WORKPLACE_FILTERS.map((wf) => {
                const isSelected = selectedWorkplaceSet.has(wf.value);
                return (
                  <a
                    key={wf.value}
                    href={toggleWorkplaceHref(wf.value)}
                    mix={[
                      chipLinkStyles,
                      isSelected ? chipActiveStyles : undefined,
                    ]}
                  >
                    {wf.label}
                  </a>
                );
              })}
            </div>
          </div>

          {hasActiveFilter || sortMode === "newest" ? (
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
              {props.pagination?.total ?? props.jobs.length} result
              {(props.pagination?.total ?? props.jobs.length) === 1 ? "" : "s"}
              {props.filters.q ? ` for "${props.filters.q}"` : ""}
            </p>
          ) : null}
        </div>

        <HarbourPagination info={props.pagination} placement="top" />

        {/* Company-grouped or newest-first Job Cards */}
        {sortMode === "newest" && sortedNewestJobs.length > 0 ? (
          <div mix={[cardStrongStyles]}>
            {sortedNewestJobs.map((job, idx) => {
              const entity = entityById.get(job.entity_id);
              const companyName =
                job.entity_name || entity?.entity_name || "Employer";
              const logoSrc = resolveImageSrc(
                job.entity_logo_r2_key ?? entity?.entity_logo_r2_key ?? null,
              );
              return (
                <a
                  key={job.job_id}
                  href={job.job_url || `/jobs/${encodeURIComponent(job.job_id)}`}
                  target={job.job_url ? "_blank" : undefined}
                  rel={job.job_url ? "noopener noreferrer" : undefined}
                  mix={[
                    jobRowLinkStyles,
                    idx > 0 ? dividerRowStyles : undefined,
                  ]}
                >
                  <div style="display:flex;flex-direction:column;gap:0.25rem;min-width:0">
                    <span style="display:inline-flex;align-items:center;gap:0.5rem;font-size:0.875rem;color:var(--hui-ink)">
                      {logoSrc ? (
                        <img
                          src={logoSrc}
                          alt=""
                          loading="lazy"
                          style="width:1.5rem;height:1.5rem;object-fit:contain;flex-shrink:0"
                        />
                      ) : null}
                      <span>{companyName}</span>
                    </span>
                    <h3 style="margin:0;font-weight:500;font-size:1rem">
                      {job.job_title}
                    </h3>
                    <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.875rem;color:var(--hui-muted)">
                      {job.job_location ? <span>{job.job_location}</span> : null}
                      {job.department ? <span>{job.department}</span> : null}
                      <span>Posted {formatShortDate(job.posted_at)}</span>
                    </div>
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
                    {job.tags.includes("non-technical") ? (
                      <span mix={[tagPillStyles]}>Non-technical</span>
                    ) : null}
                    <WorkplaceBadge workplaceType={job.workplace_type} />
                    {job.tags
                      .filter((t) => t !== "non-technical")
                      .map((t) => (
                        <span key={t} mix={[tagPillStyles]}>
                          {t}
                        </span>
                      ))}
                  </div>
                </a>
              );
            })}
          </div>
        ) : companyGroups.length > 0 ? (
          <div style="display:flex;flex-direction:column;gap:1.5rem">
            {companyGroups.map((group) => {
              const companyHref = group.entitySlug
                ? entityDetailHref({
                    entity_kind: group.entityKind,
                    entity_slug: group.entitySlug,
                  })
                : "/directory/companies";
              const websiteHref = normalizeExternalHref(group.entityWebsite);
              return (
                <div
                  key={group.entitySlug || group.entityName}
                  mix={[cardStrongStyles]}
                >
                  <div mix={[companyHeaderStyles]}>
                    <a
                      href={companyHref}
                      style="text-decoration:none;flex-shrink:0"
                    >
                      <OrgLogo
                        name={group.entityName}
                        logo={group.entityLogo}
                        bordered
                      />
                    </a>
                    <div style="flex:1;min-width:0">
                      <a
                        href={companyHref}
                        style="font-weight:600;font-size:1rem;color:var(--hui-ink);text-decoration:none"
                      >
                        {group.entityName}
                      </a>
                      <div style="font-size:0.875rem;color:var(--hui-muted)">
                        {group.jobs.length} open position
                        {group.jobs.length === 1 ? "" : "s"}
                      </div>
                    </div>
                    {websiteHref ? (
                      <a
                        href={websiteHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        mix={[footerLinkStyles]}
                        style="font-size:0.875rem"
                      >
                        Website
                      </a>
                    ) : null}
                  </div>

                  <div>
                    {group.jobs.map((job, idx) => (
                      <a
                        key={job.job_id}
                        href={
                          job.job_url ||
                          `/jobs/${encodeURIComponent(job.job_id)}`
                        }
                        target={job.job_url ? "_blank" : undefined}
                        rel={job.job_url ? "noopener noreferrer" : undefined}
                        mix={[
                          jobRowLinkStyles,
                          idx > 0 ? dividerRowStyles : undefined,
                        ]}
                      >
                        <div style="display:flex;flex-direction:column;gap:0.2rem;min-width:0">
                          <h3 style="margin:0;font-weight:500;font-size:0.95rem">
                            {job.job_title}
                          </h3>
                          <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.875rem;color:var(--hui-muted)">
                            {job.job_location ? (
                              <span>{job.job_location}</span>
                            ) : null}
                            {job.department ? (
                              <span>{job.department}</span>
                            ) : null}
                            <span>Posted {formatShortDate(job.posted_at)}</span>
                          </div>
                        </div>
                        <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
                          {job.tags.includes("non-technical") ? (
                            <span mix={[tagPillStyles]}>Non-technical</span>
                          ) : null}
                          <WorkplaceBadge workplaceType={job.workplace_type} />
                          {job.tags
                            .filter((t) => t !== "non-technical")
                            .map((t) => (
                              <span key={t} mix={[tagPillStyles]}>
                                {t}
                              </span>
                            ))}
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p style="margin:0;color:var(--hui-muted)">
            No jobs match these filters.
          </p>
        )}
        <HarbourPagination info={props.pagination} />
      </div>
    </HarbourShell>
  );
}

export interface HarbourJobDetailPageProps {
  job: EnrichedHarbourJob;
  company?: EnrichedHarbourEntity | null;
}

export function renderHarbourJobDetailPage(
  props: HarbourJobDetailPageProps,
): RemixNode {
  const { job, company } = props;
  const companyName = job.entity_name || company?.entity_name || "Employer";
  const companySlug = job.entity_slug || company?.entity_slug || "";
  const companyHref = companySlug
    ? entityDetailHref({
        entity_kind: company?.entity_kind || "company",
        entity_slug: companySlug,
      })
    : "/directory/companies";
  const externalApplyHref = normalizeExternalHref(job.job_url);
  const rawApply = job.apply_instructions?.trim() ?? "";
  const isEmailApply = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawApply);

  return (
    <HarbourShell
      title={`${job.job_title} at ${companyName} | Silicon Harbour`}
      active="jobs"
    >
      <div style="display:flex;flex-direction:column;gap:1.5rem;max-width:46rem">
        <a
          href="/jobs"
          mix={[footerLinkStyles]}
          style="font-size:0.875rem;align-self:flex-start"
        >
          ← Back to Jobs
        </a>

        <div mix={[cardStrongStyles]} style="padding:1.5rem">
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:1rem;margin-bottom:1.25rem">
            <a href={companyHref} style="text-decoration:none;flex-shrink:0">
              <OrgLogo
                name={companyName}
                logo={
                  job.entity_logo_r2_key ??
                  company?.entity_logo_r2_key ??
                  null
                }
                bordered
              />
            </a>
            <div style="flex:1;min-width:0">
              <h1 style="margin:0;font-size:1.5rem;line-height:1.25;font-weight:700">
                {job.job_title}
              </h1>
              <div style="margin-top:0.25rem;display:flex;flex-wrap:wrap;align-items:center;gap:0.6rem;font-size:0.9rem;color:var(--hui-muted)">
                <a
                  href={companyHref}
                  style="color:var(--hui-accent);text-decoration:none;font-weight:500"
                >
                  {companyName}
                </a>
                {job.job_location ? <span>· {job.job_location}</span> : null}
                {job.department ? <span>· {job.department}</span> : null}
                <span>· Posted {formatShortDate(job.posted_at)}</span>
              </div>
            </div>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:0.45rem;margin-bottom:1.25rem">
            <WorkplaceBadge workplaceType={job.workplace_type} />
            {job.affiliations.map((aff) => (
              <span key={aff} mix={[tagPillStyles]}>
                {aff} member
              </span>
            ))}
            {job.tags.map((t) => (
              <span key={t} mix={[tagPillStyles]}>
                {t}
              </span>
            ))}
          </div>

          {job.job_description ? (
            <div style="margin-bottom:1.5rem">
              {renderHarbourRichText(job.job_description)}
            </div>
          ) : null}

          <div style="display:flex;flex-direction:column;gap:0.75rem;padding-top:1rem;border-top:1px solid var(--hui-border)">
            {externalApplyHref ? (
              <div>
                <a
                  href={externalApplyHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[chipLinkStyles, chipActiveStyles]}
                  style="display:inline-flex;padding:0.55rem 1.1rem;font-size:0.925rem"
                >
                  Apply on {companyName} →
                </a>
              </div>
            ) : null}
            {rawApply ? (
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <div style="font-size:0.8rem;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--hui-muted)">
                  How to Apply
                </div>
                {isEmailApply ? (
                  <a
                    href={`mailto:${rawApply}?subject=${encodeURIComponent(job.job_title)}`}
                    style="color:var(--hui-accent);font-weight:500"
                  >
                    Email {rawApply}
                  </a>
                ) : (
                  <p style="margin:0;white-space:pre-wrap;font-size:0.925rem;line-height:1.55">
                    {rawApply}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </HarbourShell>
  );
}

export interface HarbourJobSubmitPageProps {
  companies: readonly EnrichedHarbourEntity[];
  via?: string;
  submitted?: boolean;
  submittedTitle?: string;
  error?: string | null;
  values?: Record<string, string>;
}

export function renderHarbourJobSubmitPage(
  props: HarbourJobSubmitPageProps,
): RemixNode {
  const v = props.values ?? {};
  const companiesSorted = [...props.companies].toSorted((a, b) =>
    a.entity_name.localeCompare(b.entity_name),
  );

  return (
    <HarbourShell title="Post a Job | Silicon Harbour" active="jobs">
      <div style="display:flex;flex-direction:column;gap:1.5rem;max-width:44rem">
        <div>
          <a
            href="/jobs"
            mix={[footerLinkStyles]}
            style="font-size:0.875rem;display:inline-block;margin-bottom:0.5rem"
          >
            ← Back to Jobs
          </a>
          <h1 mix={[pageTitleStyles]}>Post a Job</h1>
          <p style="margin:0.4rem 0 0;color:var(--hui-muted);font-size:0.95rem;line-height:1.55">
            Submit a job posting to Silicon Harbour. Don’t have an external job
            page? Leave the application URL blank and include a description and
            email/apply instructions, and we'll host a dedicated posting page for
            you. All submissions are reviewed by a moderator before going live.
          </p>
        </div>

        {props.submitted ? (
          <div
            mix={[cardStrongStyles]}
            style="padding:1.5rem;display:flex;flex-direction:column;gap:0.75rem"
          >
            <h2 style="margin:0;font-size:1.15rem;font-weight:600">
              Job submitted for review
            </h2>
            <p style="margin:0;color:var(--hui-muted);font-size:0.925rem;line-height:1.55">
              {props.submittedTitle ? (
                <>
                  <strong>{props.submittedTitle}</strong> has been added to the
                  moderation queue.
                </>
              ) : (
                "Your job posting has been added to the moderation queue."
              )}{" "}
              Once approved, it will appear on Silicon Harbour and connected
              community job boards.
            </p>
            <div style="display:flex;gap:0.75rem;margin-top:0.25rem">
              <a
                href="/jobs"
                mix={[chipLinkStyles, chipActiveStyles]}
                style="padding:0.45rem 0.9rem"
              >
                Browse Jobs
              </a>
              <a
                href={
                  props.via
                    ? `/jobs/submit?via=${encodeURIComponent(props.via)}`
                    : "/jobs/submit"
                }
                mix={[chipLinkStyles]}
                style="padding:0.45rem 0.9rem"
              >
                Submit another job
              </a>
            </div>
          </div>
        ) : (
          <form
            method="post"
            action="/jobs/submit"
            mix={[cardStrongStyles]}
            style="padding:1.5rem;display:flex;flex-direction:column;gap:1.1rem"
          >
            {props.via ? (
              <input type="hidden" name="via" value={props.via} />
            ) : null}
            {/* Honeypot */}
            <div
              aria-hidden="true"
              style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden"
            >
              <label>
                Leave blank
                <input
                  type="text"
                  name="website_confirm"
                  tabIndex={-1}
                  autoComplete="off"
                />
              </label>
            </div>

            {props.error ? (
              <div style="padding:0.75rem 1rem;border:1px solid #c94a4a;background:#fef2f2;color:#991b1b;font-size:0.875rem">
                {props.error}
              </div>
            ) : null}

            <div style="display:flex;flex-direction:column;gap:0.35rem">
              <span
                id="submit-entity-label"
                style="font-size:0.85rem;font-weight:600"
              >
                Company
              </span>
              {(() => {
                const selectedCompany =
                  companiesSorted.find((c) => c.entity_id === v.entity_id) ??
                  null;
                const selectedLogo = selectedCompany
                  ? resolveImageSrc(selectedCompany.entity_logo_r2_key)
                  : null;
                return (
                  <details
                    data-harbour-company-picker=""
                    data-placeholder="Select an existing company"
                    mix={[companyPickerStyles]}
                    style="width:100%;flex:none;min-width:0"
                  >
                    <summary
                      aria-labelledby="submit-entity-label"
                      mix={[companyPickerSummaryStyles]}
                      style="font-size:0.9rem"
                    >
                      <span
                        data-harbour-picker-display=""
                        style="display:inline-flex;align-items:center;gap:0.45rem;min-width:0;flex:1;overflow:hidden"
                      >
                        {selectedCompany ? (
                          <>
                            {selectedLogo ? (
                              <img
                                src={selectedLogo}
                                alt=""
                                mix={[companyPickerLogoStyles]}
                              />
                            ) : (
                              <span mix={[companyPickerMonogramStyles]}>
                                {selectedCompany.entity_name
                                  .charAt(0)
                                  .toUpperCase()}
                              </span>
                            )}
                            <span mix={[truncateLineStyles]}>
                              {selectedCompany.entity_name}
                            </span>
                          </>
                        ) : (
                          <span style="color:var(--hui-muted)">
                            Select an existing company
                          </span>
                        )}
                      </span>
                      <span
                        aria-hidden="true"
                        style="flex-shrink:0;font-size:0.7rem;color:var(--hui-muted)"
                      >
                        ▾
                      </span>
                    </summary>
                    <input
                      type="hidden"
                      id="submit-entity-id"
                      name="entity_id"
                      value={selectedCompany?.entity_id ?? ""}
                      data-harbour-picker-input=""
                    />
                    <div
                      mix={[companyPickerPanelStyles]}
                      style="width:100%;max-width:100%"
                    >
                      <div mix={[companyPickerSearchWrapStyles]}>
                        <input
                          type="search"
                          placeholder="Search companies..."
                          aria-label="Search companies"
                          data-harbour-picker-search=""
                          mix={[companyPickerSearchInputStyles]}
                        />
                      </div>
                      <div role="listbox" mix={[companyPickerListStyles]}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={!selectedCompany ? "true" : "false"}
                          data-active={!selectedCompany ? "1" : "0"}
                          data-harbour-picker-option=""
                          data-value=""
                          data-label="None (enter a new company below)"
                          mix={[companyPickerOptionStyles]}
                        >
                          <span style="flex:1;min-width:0;color:var(--hui-muted)">
                            None (enter a new company below)
                          </span>
                          <span
                            aria-hidden="true"
                            data-harbour-picker-check=""
                            hidden={Boolean(selectedCompany)}
                            style="color:var(--hui-accent);font-size:0.8rem"
                          >
                            ✓
                          </span>
                        </button>
                        {companiesSorted.map((c) => {
                          const isSelected =
                            selectedCompany?.entity_id === c.entity_id;
                          const logoSrc = resolveImageSrc(c.entity_logo_r2_key);
                          return (
                            <button
                              key={c.entity_id}
                              type="button"
                              role="option"
                              aria-selected={isSelected ? "true" : "false"}
                              data-active={isSelected ? "1" : "0"}
                              data-harbour-picker-option=""
                              data-value={c.entity_id}
                              data-label={c.entity_name}
                              mix={[companyPickerOptionStyles]}
                            >
                              {logoSrc ? (
                                <img
                                  src={logoSrc}
                                  alt=""
                                  loading="lazy"
                                  data-harbour-picker-icon=""
                                  mix={[companyPickerLogoStyles]}
                                />
                              ) : (
                                <span
                                  data-harbour-picker-icon=""
                                  mix={[companyPickerMonogramStyles]}
                                >
                                  {c.entity_name.charAt(0).toUpperCase()}
                                </span>
                              )}
                              <span
                                data-harbour-picker-name=""
                                mix={[truncateLineStyles]}
                                style="flex:1;min-width:0"
                              >
                                {c.entity_name}
                              </span>
                              <span
                                aria-hidden="true"
                                data-harbour-picker-check=""
                                hidden={!isSelected}
                                style="color:var(--hui-accent);font-size:0.8rem;flex-shrink:0"
                              >
                                ✓
                              </span>
                            </button>
                          );
                        })}
                        <div
                          data-harbour-picker-empty=""
                          hidden
                          style="padding:0.55rem 0.65rem;font-size:0.82rem;color:var(--hui-muted)"
                        >
                          No matching companies. Enter a new company name below.
                        </div>
                      </div>
                    </div>
                  </details>
                );
              })()}
            </div>

            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:0.85rem">
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-company-name"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Or new company name
                </label>
                <Input
                  id="submit-company-name"
                  name="company_name"
                  value={v.company_name ?? ""}
                  placeholder="If not listed above"
                />
              </div>
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-company-website"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Company website (optional)
                </label>
                <Input
                  id="submit-company-website"
                  name="company_website"
                  value={v.company_website ?? ""}
                  placeholder="https://example.com"
                />
              </div>
            </div>

            <div style="display:flex;flex-direction:column;gap:0.35rem">
              <label
                for="submit-job-title"
                style="font-size:0.85rem;font-weight:600"
              >
                Job Title *
              </label>
              <Input
                id="submit-job-title"
                name="job_title"
                required
                value={v.job_title ?? ""}
                placeholder="e.g. Senior Full-Stack Developer"
              />
            </div>

            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:0.85rem">
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-location"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Location
                </label>
                <Input
                  id="submit-location"
                  name="job_location"
                  value={v.job_location ?? ""}
                  placeholder="St. John's, NL"
                />
              </div>
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-workplace"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Workplace
                </label>
                <select
                  id="submit-workplace"
                  name="workplace_type"
                  style="width:100%;height:var(--hui-control-height);padding:0 0.75rem;font-size:0.9rem;border:1px solid var(--hui-control-border);border-radius:0;background:var(--hui-surface);color:var(--hui-ink)"
                >
                  <option value="" selected={!v.workplace_type}>
                    Unspecified
                  </option>
                  <option value="onsite" selected={v.workplace_type === "onsite"}>
                    On-site
                  </option>
                  <option value="hybrid" selected={v.workplace_type === "hybrid"}>
                    Hybrid
                  </option>
                  <option value="remote" selected={v.workplace_type === "remote"}>
                    Remote
                  </option>
                </select>
              </div>
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-department"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Department (optional)
                </label>
                <Input
                  id="submit-department"
                  name="department"
                  value={v.department ?? ""}
                  placeholder="e.g. Engineering, Sales"
                />
              </div>
            </div>

            <label style="display:inline-flex;align-items:center;gap:0.5rem;font-size:0.875rem;cursor:pointer">
              <input
                type="checkbox"
                name="is_non_technical"
                value="1"
                checked={v.is_non_technical === "1"}
              />
              <span>
                This is a non-technical role (e.g. Sales, Marketing, Operations,
                HR)
              </span>
            </label>

            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:0.85rem">
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-job-url"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Application URL (optional)
                </label>
                <Input
                  id="submit-job-url"
                  name="job_url"
                  value={v.job_url ?? ""}
                  placeholder="https://company.com/careers/role"
                />
              </div>
              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-apply"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Apply email or instructions (if no URL)
                </label>
                <Input
                  id="submit-apply"
                  name="apply_instructions"
                  value={v.apply_instructions ?? ""}
                  placeholder="careers@company.com"
                />
              </div>
            </div>

            <div style="display:flex;flex-direction:column;gap:0.35rem">
              <label
                for="submit-description"
                style="font-size:0.85rem;font-weight:600"
              >
                Job Description (Markdown supported)
              </label>
              <textarea
                id="submit-description"
                name="job_description"
                rows={7}
                placeholder="Role overview, responsibilities, qualifications, compensation..."
                style="padding:0.65rem 0.75rem;font-size:0.9rem;font-family:inherit;border:1px solid var(--hui-control-border);background:var(--hui-surface);color:var(--hui-ink);resize:vertical"
              >
                {v.job_description ?? ""}
              </textarea>
            </div>

            <div style="display:flex;flex-direction:column;gap:0.35rem">
              <label
                for="submit-contact"
                style="font-size:0.85rem;font-weight:600"
              >
                Your contact email (optional, only visible to moderators)
              </label>
              <Input
                id="submit-contact"
                name="submitter_contact"
                value={v.submitter_contact ?? ""}
                placeholder="you@company.com"
              />
            </div>

            <div style="display:flex;justify-content:flex-end;gap:0.75rem;padding-top:0.25rem">
              <Button type="submit" variant="primary">
                Submit Job for Review
              </Button>
            </div>
          </form>
        )}
      </div>
    </HarbourShell>
  );
}

export type HarbourEventsFilterMode = "upcoming" | "past" | "all";

export interface HarbourEventsPageProps {
  events: readonly EnrichedHarbourEvent[];
  calendarEvents?: readonly EnrichedHarbourEvent[];
  monthParam?: string;
  pagination?: HarbourPaginationInfo;
  filters: {
    filter?: HarbourEventsFilterMode;
    upcoming?: boolean;
    date?: string;
    q?: string;
    affiliation?: string;
    tag?: string;
  };
}

export function renderHarbourEventsPage(
  props: HarbourEventsPageProps,
): RemixNode {
  const filterMode: HarbourEventsFilterMode =
    props.filters.filter ?? (props.filters.upcoming ? "upcoming" : "upcoming");
  const dateFilter = props.filters.date;
  const dateLabel = dateFilter ? formatDateKeyLong(dateFilter) : null;
  const searchQuery = props.filters.q;
  const calendarEvents = props.calendarEvents ?? props.events;

  const filterHref = (mode: HarbourEventsFilterMode) =>
    buildQueryUrl("/events", {
      filter: mode,
      q: searchQuery,
      affiliation: props.filters.affiliation,
      tag: props.filters.tag,
      month: props.monthParam,
    });

  const emptyMessage = searchQuery
    ? "No events match your search."
    : dateLabel
      ? `No events on ${dateLabel}.`
      : filterMode === "upcoming"
        ? "No upcoming events at the moment."
        : filterMode === "past"
          ? "No past events found."
          : "No events listed yet.";

  return (
    <HarbourShell
      title="Tech Events in St. John's, NL | Silicon Harbour"
      active="events"
    >
      <div mix={[twoColGridStyles]}>
        <div mix={[mainColStyles]}>
          <div style="display:flex;flex-direction:column;gap:1rem">
            <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:1rem">
              <div>
                <h1 mix={[pageTitleStyles]}>Events</h1>
                <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
                  Tech events in the community
                </p>
              </div>
              <div style="display:flex;gap:1rem;font-size:0.875rem">
                <a href="/calendar.ics" mix={[footerLinkStyles]}>
                  ICS
                </a>
                <a href="/rss/events.xml" mix={[footerLinkStyles]}>
                  RSS
                </a>
              </div>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
              <a
                href={filterHref("upcoming")}
                mix={[
                  chipLinkStyles,
                  filterMode === "upcoming" && !dateFilter
                    ? chipActiveStyles
                    : undefined,
                ]}
              >
                Upcoming
              </a>
              <a
                href={filterHref("past")}
                mix={[
                  chipLinkStyles,
                  filterMode === "past" && !dateFilter
                    ? chipActiveStyles
                    : undefined,
                ]}
              >
                Past
              </a>
              <a
                href={filterHref("all")}
                mix={[
                  chipLinkStyles,
                  filterMode === "all" && !dateFilter
                    ? chipActiveStyles
                    : undefined,
                ]}
              >
                All
              </a>
              {dateFilter && dateLabel ? (
                <span mix={[chipLinkStyles, chipActiveStyles]}>
                  <span>{dateLabel}</span>
                  <a
                    href={filterHref(filterMode)}
                    title="Clear date filter"
                    aria-label="Clear date filter"
                    style="color:inherit;text-decoration:none;display:inline-flex;align-items:center;opacity:0.85"
                  >
                    ×
                  </a>
                </span>
              ) : null}
            </div>

            <form method="get" action="/events" mix={[searchBarStyles]}>
              <input type="hidden" name="filter" value={filterMode} />
              {dateFilter ? (
                <input type="hidden" name="date" value={dateFilter} />
              ) : null}
              {props.monthParam ? (
                <input type="hidden" name="month" value={props.monthParam} />
              ) : null}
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
                placeholder="Search events..."
                style="flex:1 1 16rem"
              />
              <Button type="submit" variant="primary">
                Search
              </Button>
              {searchQuery ? (
                <a
                  href={buildQueryUrl("/events", {
                    filter: filterMode,
                    date: dateFilter,
                    month: props.monthParam,
                    affiliation: props.filters.affiliation,
                  })}
                  mix={[chipLinkStyles]}
                >
                  Clear
                </a>
              ) : null}
            </form>

            {searchQuery || dateLabel ? (
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                {props.pagination?.total ?? props.events.length} event
                {(props.pagination?.total ?? props.events.length) === 1
                  ? ""
                  : "s"}
                {searchQuery ? ` matching "${searchQuery}"` : ""}
                {dateLabel ? ` on ${dateLabel}` : ""}
              </p>
            ) : null}
          </div>

          <HarbourPagination info={props.pagination} placement="top" />

          {props.events.length > 0 ? (
            <div mix={[twoUpCardsStyles]}>
              {props.events.map((ev) => (
                <EventTile key={ev.event_id} event={ev} />
              ))}
            </div>
          ) : (
            <p style="margin:0;color:var(--hui-muted)">{emptyMessage}</p>
          )}
          <HarbourPagination info={props.pagination} />
        </div>

        <aside mix={[sidebarStyles]}>
          <div mix={[calendarBorderedWrapStyles]}>
            <MiniCalendar
              events={calendarEvents}
              monthParam={
                props.monthParam ??
                (dateFilter ? dateFilter.slice(0, 7) : undefined)
              }
              basePath="/events"
              alwaysFilterByDate
              preserveParams={{
                filter: filterMode,
                q: searchQuery,
              }}
            />
          </div>
        </aside>
      </div>
    </HarbourShell>
  );
}

export interface HarbourDirectoryPageProps {
  entities: readonly EnrichedHarbourEntity[];
  allEntities?: readonly EnrichedHarbourEntity[];
  techCompanies?: Record<string, readonly EnrichedHarbourEntity[]>;
  pagination?: HarbourPaginationInfo;
  filters: {
    kind?: string;
    affiliation?: string;
    q?: string;
  };
}

export function renderHarbourDirectoryPage(
  props: HarbourDirectoryPageProps,
): RemixNode {
  const activeKind = props.filters.kind || "company";
  const activeCat =
    DIRECTORY_CATEGORIES.find((c) => c.kind === activeKind) ??
    DIRECTORY_CATEGORIES[0]!;
  const activeKindLabel = activeCat.label.toLowerCase();
  const activeBasePath = `/directory/${activeCat.slug}`;
  const lookup = buildEntityLookup(props.allEntities ?? props.entities);

  return (
    <HarbourShell
      title={`${activeCat.label} | Silicon Harbour Directory`}
      active="directory"
    >
      <div style="display:flex;flex-direction:column;gap:1.75rem">
        <div style="display:flex;flex-direction:column;gap:1rem">
          <div>
            <h1 mix={[pageTitleStyles]}>Directory</h1>
            <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
              Companies, groups, people, and projects in the tech community
            </p>
          </div>

          <nav aria-label="Directory categories" mix={[directoryTabBarStyles]}>
            {DIRECTORY_CATEGORIES.map((cat) => {
              const isActive = activeKind === cat.kind;
              return (
                <a
                  key={cat.slug}
                  href={`/directory/${cat.slug}`}
                  aria-current={isActive ? "page" : undefined}
                  mix={[
                    directoryTabStyles,
                    isActive ? directoryTabActiveStyles : undefined,
                  ]}
                >
                  {cat.label}
                </a>
              );
            })}
          </nav>
        </div>

        {activeKind !== "technology" &&
        (props.entities.length > 0 || Boolean(props.filters.q)) ? (
          <div style="display:flex;flex-direction:column;gap:0.5rem">
            <form method="get" action={activeBasePath} mix={[searchBarStyles]}>
              {props.filters.affiliation ? (
                <input
                  type="hidden"
                  name="affiliation"
                  value={props.filters.affiliation}
                />
              ) : null}
              <Input
                name="q"
                value={props.filters.q ?? ""}
                placeholder={`Search ${activeKindLabel}...`}
                style="flex:1 1 16rem"
              />
              <Button type="submit" variant="primary">
                Search
              </Button>
              {props.filters.q ? (
                <a href={activeBasePath} mix={[chipLinkStyles]}>
                  Clear
                </a>
              ) : null}
            </form>
            {props.filters.q ? (
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                {props.entities.length} result
                {props.entities.length === 1 ? "" : "s"} for &ldquo;
                {props.filters.q}&rdquo;
              </p>
            ) : null}
          </div>
        ) : null}

        <HarbourPagination info={props.pagination} placement="top" />

        {activeKind === "technology" ? (
          (() => {
            const techCompanies = props.techCompanies ?? {};
            const activeTechs = props.entities.filter(
              (entity) => (techCompanies[entity.entity_id]?.length ?? 0) > 0,
            );
            const displayTechs =
              activeTechs.length > 0 ? activeTechs : props.entities;
            const byCategory = new Map<string, EnrichedHarbourEntity[]>();
            for (const entity of displayTechs) {
              const cat = entity.tags[0] || "specialized";
              const list = byCategory.get(cat) ?? [];
              list.push(entity);
              byCategory.set(cat, list);
            }
            const categories = Array.from(byCategory.entries()).toSorted(
              ([a], [b]) => {
                const oa = TECH_CATEGORY_META[a]?.order ?? 50;
                const ob = TECH_CATEGORY_META[b]?.order ?? 50;
                return oa !== ob ? oa - ob : a.localeCompare(b);
              },
            );
            return categories.length > 0 ? (
              <div style="display:flex;flex-direction:column;gap:2rem">
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <p style="margin:0;color:var(--hui-muted);font-size:0.95rem">
                    Technologies used by companies in the local tech ecosystem.
                    Click on a technology to see which companies use it.
                  </p>
                  <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                    {displayTechs.length} technologies tracked across{" "}
                    {categories.length} categories
                  </p>
                </div>
                {categories.map(([cat, list]) => {
                  const sortedTech = list.toSorted((a, b) => {
                    const ca = techCompanies[a.entity_id]?.length ?? 0;
                    const cb = techCompanies[b.entity_id]?.length ?? 0;
                    return cb !== ca
                      ? cb - ca
                      : a.entity_name.localeCompare(b.entity_name);
                  });
                  const multiCompany = sortedTech.filter(
                    (t) => (techCompanies[t.entity_id]?.length ?? 0) > 1,
                  );
                  const singleOrZero = sortedTech.filter(
                    (t) => (techCompanies[t.entity_id]?.length ?? 0) <= 1,
                  );
                  return (
                    <section
                      key={cat}
                      style="display:flex;flex-direction:column;gap:1rem"
                    >
                      <h2 style="margin:0;font-size:1.125rem;font-weight:600;border-bottom:1px solid var(--hui-border);padding-bottom:0.5rem">
                        {formatTechCategory(cat)}
                        <span style="margin-left:0.5rem;font-size:0.875rem;font-weight:400;color:var(--hui-muted)">
                          ({list.length})
                        </span>
                      </h2>

                      {multiCompany.length > 0 ? (
                        <div mix={[techGridStyles]}>
                          {multiCompany.map((tech) => {
                            const users = techCompanies[tech.entity_id] ?? [];
                            const techIcon =
                              resolveImageSrc(tech.entity_logo_r2_key) ??
                              getBundledTechIconSrc(tech.entity_slug);
                            const logos = users
                              .map((u) => ({
                                id: u.entity_id,
                                src: resolveImageSrc(u.entity_logo_r2_key),
                              }))
                              .filter((x) => Boolean(x.src))
                              .slice(0, 3);
                            return (
                              <a
                                key={tech.entity_id}
                                href={entityDetailHref(tech)}
                                mix={[techCardStyles]}
                              >
                                <div style="display:flex;align-items:center;gap:0.5rem;min-width:0">
                                  {techIcon ? (
                                    <img
                                      src={techIcon}
                                      alt=""
                                      loading="lazy"
                                      style="width:1.5rem;height:1.5rem;object-fit:contain;flex-shrink:0"
                                    />
                                  ) : (
                                    <div mix={[techMonogramStyles]}>
                                      {tech.entity_name.charAt(0).toUpperCase()}
                                    </div>
                                  )}
                                  <span
                                    mix={[truncateLineStyles]}
                                    style="font-weight:500;font-size:0.9375rem"
                                  >
                                    {tech.entity_name}
                                  </span>
                                </div>
                                <div style="display:flex;align-items:center;gap:0.5rem">
                                  {logos.length > 0 ? (
                                    <div style="display:flex;gap:0.25rem">
                                      {logos.map((l) => (
                                        <img
                                          key={l.id}
                                          src={l.src!}
                                          alt=""
                                          loading="lazy"
                                          mix={[techMiniLogoStyles]}
                                        />
                                      ))}
                                    </div>
                                  ) : null}
                                  <span style="font-size:0.75rem;color:var(--hui-muted)">
                                    {users.length} companies
                                  </span>
                                </div>
                              </a>
                            );
                          })}
                        </div>
                      ) : null}

                      {singleOrZero.length > 0 ? (
                        <div style="display:flex;flex-wrap:wrap;gap:0.375rem;align-items:center">
                          {singleOrZero.map((tech) => {
                            const techIcon =
                              resolveImageSrc(tech.entity_logo_r2_key) ??
                              getBundledTechIconSrc(tech.entity_slug);
                            return (
                              <a
                                key={tech.entity_id}
                                href={entityDetailHref(tech)}
                                mix={[techChipCompactStyles]}
                              >
                                {techIcon ? (
                                  <img
                                    src={techIcon}
                                    alt=""
                                    loading="lazy"
                                    style="width:0.875rem;height:0.875rem;object-fit:contain;flex-shrink:0"
                                  />
                                ) : (
                                  <span style="width:0.875rem;height:0.875rem;display:inline-flex;align-items:center;justify-content:center;background:var(--hui-elevated);color:var(--hui-muted);font-size:0.55rem;font-weight:600">
                                    {tech.entity_name.charAt(0).toUpperCase()}
                                  </span>
                                )}
                                <span>{tech.entity_name}</span>
                              </a>
                            );
                          })}
                        </div>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            ) : (
              <p style="margin:0;color:var(--hui-muted)">
                {activeCat.emptyLabel}
              </p>
            );
          })()
        ) : activeKind === "person" ? (
          props.entities.length > 0 ? (
            <div mix={[directoryGridStyles]}>
              {props.entities.map((person) => {
                const avatarSrc = resolveImageSrc(person.entity_logo_r2_key);
                const subtitle = person.entity_description
                  ? cleanWikiText(person.entity_description)
                  : "";
                return (
                  <a
                    key={person.entity_id}
                    href={entityDetailHref(person)}
                    mix={[personCardStyles]}
                  >
                    <div mix={[directoryLogoBoxStyles]}>
                      {avatarSrc ? (
                        <img
                          src={avatarSrc}
                          alt=""
                          loading="lazy"
                          mix={[avatarImgStyles]}
                        />
                      ) : (
                        <div
                          mix={[logoFallbackStyles]}
                          style="font-size:1.5rem"
                        >
                          {person.entity_name.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div style="display:flex;flex-direction:column;gap:0.2rem;min-width:0;flex:1">
                      <h2 style="margin:0;font-weight:600;font-size:1rem;line-height:1.3">
                        {person.entity_name}
                      </h2>
                      {subtitle ? (
                        <p
                          mix={[truncateLineStyles]}
                          style="margin:0;font-size:0.8125rem;color:var(--hui-muted)"
                        >
                          {subtitle}
                        </p>
                      ) : null}
                    </div>
                  </a>
                );
              })}
            </div>
          ) : (
            <p style="margin:0;color:var(--hui-muted)">
              {props.filters.q
                ? "No people match your search."
                : activeCat.emptyLabel}
            </p>
          )
        ) : props.entities.length > 0 ? (
          <div mix={[directoryGridStyles]}>
            {props.entities.map((entity) => {
              const logoSrc = resolveImageSrc(entity.entity_logo_r2_key);
              const excerpt = entity.entity_description
                ? cleanWikiText(entity.entity_description)
                : "";
              const ownerSlug = entity.affiliations[0];
              const ownerEntity = ownerSlug
                ? lookupEntityRef(ownerSlug, lookup)
                : undefined;

              if (activeKind === "product" || activeKind === "project") {
                return (
                  <a
                    key={entity.entity_id}
                    href={entityDetailHref(entity)}
                    mix={[eventCardLinkStyles]}
                  >
                    <div
                      mix={[videoCoverWrapStyles]}
                      style="display:flex;align-items:center;justify-content:center"
                    >
                      {logoSrc ? (
                        <img
                          src={logoSrc}
                          alt=""
                          loading="lazy"
                          style="width:5rem;height:5rem;object-fit:contain"
                        />
                      ) : (
                        <span style="font-size:2.25rem;font-weight:700;color:color-mix(in oklab, var(--hui-border) 90%, transparent)">
                          {entity.entity_name.charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div style="padding:1rem;display:flex;flex-direction:column;gap:0.35rem">
                      <h2 style="margin:0;font-weight:600;font-size:1rem;line-height:1.3">
                        {entity.entity_name}
                      </h2>
                      {ownerEntity && activeKind === "product" ? (
                        <div style="font-size:0.75rem;color:var(--hui-muted)">
                          by {ownerEntity.entity_name}
                        </div>
                      ) : null}
                      {excerpt ? (
                        <p
                          mix={[clampTwoLinesStyles]}
                          style="margin:0;font-size:0.8125rem;color:var(--hui-muted);line-height:1.4"
                        >
                          {excerpt}
                        </p>
                      ) : null}
                    </div>
                  </a>
                );
              }

              return (
                <a
                  key={entity.entity_id}
                  href={entityDetailHref(entity)}
                  mix={[directoryCardStyles]}
                >
                  <div mix={[directoryLogoBoxStyles]}>
                    {logoSrc ? (
                      <img
                        src={logoSrc}
                        alt=""
                        loading="lazy"
                        mix={[logoImgStyles]}
                      />
                    ) : (
                      <div mix={[logoFallbackStyles]} style="font-size:1.5rem">
                        {entity.entity_name.charAt(0).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div style="display:flex;flex-direction:column;gap:0.25rem;min-width:0">
                    <h2 style="margin:0;font-weight:600;font-size:1rem;line-height:1.3">
                      {entity.entity_name}
                    </h2>
                    {excerpt ? (
                      <p
                        mix={[clampTwoLinesStyles]}
                        style="margin:0;font-size:0.8125rem;color:var(--hui-muted);line-height:1.4"
                      >
                        {excerpt}
                      </p>
                    ) : null}
                  </div>
                </a>
              );
            })}
          </div>
        ) : (
          <p style="margin:0;color:var(--hui-muted)">
            {props.filters.q
              ? `No ${activeKindLabel} match your search.`
              : activeCat.emptyLabel}
          </p>
        )}
        <HarbourPagination info={props.pagination} />
      </div>
    </HarbourShell>
  );
}

export interface HarbourEntityDetailPageProps {
  entity: EnrichedHarbourEntity;
  allEntities?: readonly EnrichedHarbourEntity[];
  jobs: readonly EnrichedHarbourJob[];
  events: readonly EnrichedHarbourEvent[];
  relatedCompanies?: readonly EnrichedHarbourEntity[];
  relatedProjects?: readonly EnrichedHarbourEntity[];
  companyTechnologies?: readonly EnrichedHarbourEntity[];
  techEvidenceById?: Record<
    string,
    { verified_at: number | null; evidence: HarbourTechEvidence | null }
  >;
  relatedPeople?: ReadonlyArray<{
    person: EnrichedHarbourEntity;
    role: string | null;
  }>;
}

export function renderHarbourEntityDetailPage(
  props: HarbourEntityDetailPageProps,
): RemixNode {
  const { entity } = props;
  const lookup = buildEntityLookup(props.allEntities);
  const websiteHref = normalizeExternalHref(entity.entity_website);
  const isPerson = entity.entity_kind === "person";
  const isTech = entity.entity_kind === "technology";
  const isGroup = entity.entity_kind === "group";
  const backCategory = KIND_TO_DIRECTORY_CATEGORY[entity.entity_kind];
  const backHref = backCategory ? `/directory/${backCategory}` : "/directory";
  const backLabel = isTech
    ? "← Back to Technologies"
    : backCategory
      ? `← Back to ${DIRECTORY_CATEGORIES.find((c) => c.slug === backCategory)?.label ?? "Directory"}`
      : "← Back to Directory";

  // Group company technologies by category in production order
  const techByCategory: Array<[string, EnrichedHarbourEntity[]]> = [];
  if (props.companyTechnologies && props.companyTechnologies.length > 0) {
    const grouped = new Map<string, EnrichedHarbourEntity[]>();
    for (const tech of props.companyTechnologies) {
      const cat = tech.tags[0] || "specialized";
      const list = grouped.get(cat) ?? [];
      list.push(tech);
      grouped.set(cat, list);
    }
    techByCategory.push(
      ...Array.from(grouped.entries())
        .map(
          ([cat, list]) =>
            [
              cat,
              list.toSorted((a, b) =>
                a.entity_name.localeCompare(b.entity_name),
              ),
            ] as [string, EnrichedHarbourEntity[]],
        )
        .toSorted(([a], [b]) => {
          const oa = TECH_CATEGORY_META[a]?.order ?? 50;
          const ob = TECH_CATEGORY_META[b]?.order ?? 50;
          return oa !== ob ? oa - ob : a.localeCompare(b);
        }),
    );
  }

  const affiliationLinks: Array<{
    slug: string;
    label: string;
    href: string;
    external: boolean;
  }> = [];

  const relatedCompanies = props.relatedCompanies ?? [];
  const relatedProjects = props.relatedProjects ?? [];
  const relatedPeople = props.relatedPeople ?? [];

  const techEvidenceById = props.techEvidenceById ?? {};
  const nowMs = Date.now();

  if (isTech) {
    const techCat = entity.tags[0]
      ? formatTechCategory(entity.tags[0])
      : "Technology";
    const techIcon =
      resolveImageSrc(entity.entity_logo_r2_key) ??
      getBundledTechIconSrc(entity.entity_slug);
    const sortedCompanies = relatedCompanies.toSorted((a, b) => {
      const staleA = isTechEvidenceStale(
        techEvidenceById[a.entity_id]?.verified_at,
        nowMs,
      );
      const staleB = isTechEvidenceStale(
        techEvidenceById[b.entity_id]?.verified_at,
        nowMs,
      );
      if (staleA !== staleB) return staleA ? 1 : -1;
      return a.entity_name.localeCompare(b.entity_name);
    });
    const staleCompanies = sortedCompanies.filter((c) =>
      isTechEvidenceStale(techEvidenceById[c.entity_id]?.verified_at, nowMs),
    );
    const hasStaleCompany = staleCompanies.length > 0;
    const allCompaniesStale =
      sortedCompanies.length > 0 &&
      staleCompanies.length === sortedCompanies.length;
    const newestStaleCompanyTs = allCompaniesStale
      ? Math.max(
          ...sortedCompanies.map(
            (c) => techEvidenceById[c.entity_id]?.verified_at ?? 0,
          ),
        )
      : null;
    const allCompaniesAgeLabel = newestStaleCompanyTs
      ? formatRelativeAge(newestStaleCompanyTs, nowMs)
      : null;
    return (
      <HarbourShell
        title={`${entity.entity_name} | Silicon Harbour`}
        active="directory"
      >
        <div style="max-width:56rem;margin:0 auto;display:flex;flex-direction:column;gap:2rem">
          <div style="display:flex;align-items:flex-start;gap:1rem">
            {techIcon ? (
              <img
                src={techIcon}
                alt=""
                style="width:4rem;height:4rem;object-fit:contain;flex-shrink:0"
              />
            ) : (
              <div style="width:4rem;height:4rem;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:var(--hui-selected-surface);color:var(--hui-muted);font-size:1.5rem;font-weight:600">
                {entity.entity_name.charAt(0).toUpperCase()}
              </div>
            )}
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:0.2rem">
              <h1 mix={[pageTitleStyles]} style="font-size:1.625rem">
                {entity.entity_name}
              </h1>
              <p style="margin:0;color:var(--hui-muted);font-size:0.95rem">
                {techCat}
              </p>
              {websiteHref ? (
                <a
                  href={websiteHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[footerLinkStyles]}
                  style="font-size:0.875rem;align-self:flex-start;margin-top:0.15rem"
                >
                  Official Website →
                </a>
              ) : null}
            </div>
          </div>

          {entity.entity_description
            ? renderHarbourRichText(entity.entity_description, lookup)
            : null}

          {sortedCompanies.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:0.75rem">
              <div>
                <h2 mix={[sectionHeadingStyles]}>
                  Companies using {entity.entity_name}
                  <span style="margin-left:0.5rem;font-size:0.875rem;font-weight:400;color:var(--hui-muted)">
                    ({sortedCompanies.length})
                  </span>
                </h2>
                {allCompaniesStale ? (
                  <p style="margin:0.25rem 0 0;font-size:0.8rem;color:var(--hui-muted)">
                    All of these were last verified{" "}
                    {allCompaniesAgeLabel ?? "over 2 years ago"} and may be
                    outdated. Hover any company for its source.
                  </p>
                ) : hasStaleCompany ? (
                  <p style="margin:0.25rem 0 0;font-size:0.8rem;color:var(--hui-muted)">
                    Hover a company to see its source job and last verified date.
                    Faded entries were last verified over 2 years ago.
                  </p>
                ) : null}
              </div>
              <div mix={[fourUpLogosStyles]}>
                {sortedCompanies.map((company) => {
                  const ev = techEvidenceById[company.entity_id];
                  const stale =
                    !allCompaniesStale &&
                    isTechEvidenceStale(ev?.verified_at, nowMs);
                  const age = formatCompactAge(ev?.verified_at, nowMs);
                  const tooltip = formatTechEvidenceTooltip(
                    ev?.verified_at,
                    ev?.evidence,
                    nowMs,
                  );
                  return (
                    <a
                      key={company.entity_id}
                      href={entityDetailHref(company)}
                      title={tooltip}
                      mix={[logoTileLinkStyles]}
                      style={
                        stale
                          ? "opacity:0.52;filter:grayscale(0.8);border-style:dashed"
                          : undefined
                      }
                    >
                      <OrgLogo
                        name={company.entity_name}
                        logo={company.entity_logo_r2_key}
                      />
                      <span style="font-size:0.875rem;text-align:center;line-height:1.3">
                        {company.entity_name}
                      </span>
                      {age ? (
                        <span style="font-size:0.7rem;color:var(--hui-muted);line-height:1">
                          {ev?.evidence?.sourceType === "job_posting"
                            ? `Job · ${age} ago`
                            : `${age} ago`}
                        </span>
                      ) : null}
                    </a>
                  );
                })}
              </div>
            </section>
          ) : null}

          {relatedProjects.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <h2 mix={[sectionHeadingStyles]}>
                Projects using {entity.entity_name}
                <span style="margin-left:0.5rem;font-size:0.875rem;font-weight:400;color:var(--hui-muted)">
                  ({relatedProjects.length})
                </span>
              </h2>
              <div mix={[fourUpLogosStyles]}>
                {relatedProjects.map((project) => (
                  <a
                    key={project.entity_id}
                    href={entityDetailHref(project)}
                    mix={[logoTileLinkStyles]}
                  >
                    <OrgLogo
                      name={project.entity_name}
                      logo={project.entity_logo_r2_key}
                    />
                    <span style="font-size:0.875rem;text-align:center;line-height:1.3">
                      {project.entity_name}
                    </span>
                  </a>
                ))}
              </div>
            </section>
          ) : null}

          {relatedCompanies.length === 0 && relatedProjects.length === 0 ? (
            <p style="margin:0;color:var(--hui-muted)">
              No companies or projects are currently listed as using{" "}
              {entity.entity_name}.
            </p>
          ) : null}

          <div style="padding-top:1rem;border-top:1px solid var(--hui-border)">
            <a href={backHref} mix={[footerLinkStyles]}>
              {backLabel}
            </a>
          </div>
        </div>
      </HarbourShell>
    );
  }

  const hasBacklinks =
    props.events.length > 0 ||
    relatedProjects.length > 0 ||
    relatedPeople.length > 0 ||
    relatedCompanies.length > 0;

  return (
    <HarbourShell
      title={`${entity.entity_name} | Silicon Harbour`}
      active="directory"
    >
      <div style="max-width:56rem;margin:0 auto;display:flex;flex-direction:column;gap:1.75rem">
        <div>
          <a
            href={backHref}
            mix={[footerLinkStyles]}
            style="font-size:0.875rem"
          >
            {backLabel}
          </a>
        </div>

        <article style="display:flex;flex-direction:column;gap:1.5rem">
          <div style="display:flex;align-items:flex-start;gap:1.25rem;flex-wrap:wrap">
            <OrgLogo
              name={entity.entity_name}
              logo={entity.entity_logo_r2_key}
              size={isPerson ? "avatar-lg" : "lg"}
              cover={isPerson}
            />
            <div style="flex:1;min-width:14rem;display:flex;flex-direction:column;gap:0.4rem">
              <h1 mix={[pageTitleStyles]}>{entity.entity_name}</h1>
              {isPerson && websiteHref ? (
                <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.875rem">
                  <a
                    href={websiteHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    mix={[footerLinkStyles]}
                  >
                    Website
                  </a>
                </div>
              ) : null}
            </div>
          </div>

          {entity.entity_description
            ? renderHarbourRichText(entity.entity_description, lookup)
            : null}

          {!isPerson && (websiteHref || affiliationLinks.length > 0) ? (
            <div style="display:flex;flex-wrap:wrap;gap:0.75rem">
              {websiteHref ? (
                <a
                  href={websiteHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[primaryCtaButtonStyles]}
                >
                  <span>{isGroup ? "Visit Group" : "Visit Website"}</span>
                  <ExternalLinkIcon />
                </a>
              ) : null}
              {affiliationLinks.map((aff) => (
                <a
                  key={aff.slug}
                  href={aff.href}
                  target={aff.external ? "_blank" : undefined}
                  rel={aff.external ? "noopener noreferrer" : undefined}
                  mix={[secondaryCtaButtonStyles]}
                >
                  <span>{aff.label}</span>
                  {aff.external ? <ExternalLinkIcon /> : null}
                </a>
              ))}
            </div>
          ) : null}

          {/* Company Technologies Chips */}
          {techByCategory.length > 0 ? (
            (() => {
              const allCompanyTechs = techByCategory.flatMap(([, t]) => t);
              const staleTechs = allCompanyTechs.filter((t) =>
                isTechEvidenceStale(
                  techEvidenceById[t.entity_id]?.verified_at,
                  nowMs,
                ),
              );
              const hasAnyStale = staleTechs.length > 0;
              const allTechsStale =
                allCompanyTechs.length > 0 &&
                staleTechs.length === allCompanyTechs.length;
              const newestStaleTs = allTechsStale
                ? Math.max(
                    ...allCompanyTechs.map(
                      (t) => techEvidenceById[t.entity_id]?.verified_at ?? 0,
                    ),
                  )
                : null;
              const allTechsAgeLabel = newestStaleTs
                ? formatRelativeAge(newestStaleTs, nowMs)
                : null;
              return (
                <section style="border-top:1px solid var(--hui-border);padding-top:1.5rem;display:flex;flex-direction:column;gap:0.85rem">
                  <div>
                    <h2 mix={[sectionHeadingStyles]}>Technologies</h2>
                    {allTechsStale ? (
                      <p style="margin:0.25rem 0 0;font-size:0.82rem;color:var(--hui-muted)">
                        These were all last verified{" "}
                        {allTechsAgeLabel ?? "over 2 years ago"} and may be
                        outdated. Hover any technology for its source.
                      </p>
                    ) : (
                      <p style="margin:0.2rem 0 0;font-size:0.8rem;color:var(--hui-muted)">
                        Hover a technology to see which job or source it came
                        from.
                        {hasAnyStale
                          ? " Faded entries were last verified over 2 years ago."
                          : ""}
                      </p>
                    )}
                  </div>
                  <div style="display:flex;flex-direction:column;gap:0.65rem">
                    {techByCategory.map(([cat, techs]) => {
                      const ordered = techs.toSorted((a, b) => {
                        const sa = isTechEvidenceStale(
                          techEvidenceById[a.entity_id]?.verified_at,
                          nowMs,
                        );
                        const sb = isTechEvidenceStale(
                          techEvidenceById[b.entity_id]?.verified_at,
                          nowMs,
                        );
                        if (sa !== sb) return sa ? 1 : -1;
                        return a.entity_name.localeCompare(b.entity_name);
                      });
                      return (
                        <div
                          key={cat}
                          style="display:flex;flex-wrap:wrap;align-items:center;gap:0.375rem"
                        >
                          <span style="font-size:0.78rem;font-weight:600;color:var(--hui-muted);min-width:7.25rem">
                            {formatTechCategory(cat)}
                          </span>
                          {ordered.map((tech) => {
                            const ev = techEvidenceById[tech.entity_id];
                            const fadeChip =
                              !allTechsStale &&
                              isTechEvidenceStale(ev?.verified_at, nowMs);
                            const age = formatCompactAge(
                              ev?.verified_at,
                              nowMs,
                            );
                            const tooltip = formatTechEvidenceTooltip(
                              ev?.verified_at,
                              ev?.evidence,
                              nowMs,
                            );
                            const techIcon =
                              resolveImageSrc(tech.entity_logo_r2_key) ??
                              getBundledTechIconSrc(tech.entity_slug);
                            const sourceJobHref = normalizeExternalHref(
                              ev?.evidence?.jobUrl,
                            );
                            const sourceBtnTitle = ev?.evidence?.jobTitle
                              ? `View source job: "${ev.evidence.jobTitle}"`
                              : "View source job posting";
                            const iconEl = techIcon ? (
                              <img
                                src={techIcon}
                                alt=""
                                loading="lazy"
                                style={
                                  fadeChip
                                    ? "width:0.875rem;height:0.875rem;object-fit:contain;flex-shrink:0;filter:grayscale(1)"
                                    : "width:0.875rem;height:0.875rem;object-fit:contain;flex-shrink:0"
                                }
                              />
                            ) : null;
                            const ageEl =
                              !allTechsStale && age ? (
                                <span style="font-size:0.68rem;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                                  {age}
                                </span>
                              ) : null;

                            if (sourceJobHref) {
                              return (
                                <span
                                  key={tech.entity_id}
                                  mix={[techChipSplitWrapStyles]}
                                  style={
                                    fadeChip
                                      ? "opacity:0.52;border-style:dashed"
                                      : undefined
                                  }
                                >
                                  <a
                                    href={entityDetailHref(tech)}
                                    title={tooltip}
                                    mix={[techChipMainLinkStyles]}
                                    style={
                                      fadeChip
                                        ? "color:var(--hui-muted)"
                                        : undefined
                                    }
                                  >
                                    {iconEl}
                                    <span>{tech.entity_name}</span>
                                    {ageEl}
                                  </a>
                                  <a
                                    href={sourceJobHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={sourceBtnTitle}
                                    aria-label={`${sourceBtnTitle} (${tech.entity_name})`}
                                    mix={[techChipSourceBtnStyles]}
                                  >
                                    <svg
                                      width="12"
                                      height="12"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      stroke-width="2"
                                      stroke-linecap="round"
                                      stroke-linejoin="round"
                                      aria-hidden="true"
                                    >
                                      <circle cx="12" cy="12" r="10" />
                                      <path d="M12 16v-4" />
                                      <path d="M12 8h.01" />
                                    </svg>
                                  </a>
                                </span>
                              );
                            }

                            return (
                              <a
                                key={tech.entity_id}
                                href={entityDetailHref(tech)}
                                title={tooltip}
                                mix={[techChipCompactStyles]}
                                style={
                                  fadeChip
                                    ? "opacity:0.52;border-style:dashed;color:var(--hui-muted)"
                                    : undefined
                                }
                              >
                                {iconEl}
                                <span>{tech.entity_name}</span>
                                {ageEl}
                              </a>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })()
          ) : null}

          {/* Open Positions */}
          {props.jobs.length > 0 ? (
            <section style="border-top:1px solid var(--hui-border);padding-top:1.5rem;display:flex;flex-direction:column;gap:0.75rem">
              <h2 mix={[sectionHeadingStyles]}>
                Open Positions ({props.jobs.length})
              </h2>
              <div style="display:flex;flex-direction:column;gap:0.5rem">
                {props.jobs.map((job) => (
                  <a
                    key={job.job_id}
                    href={job.job_url || "#"}
                    target={job.job_url ? "_blank" : undefined}
                    rel={job.job_url ? "noopener noreferrer" : undefined}
                    mix={[cardStrongStyles, jobRowLinkStyles]}
                    style="padding:0.85rem 1rem"
                  >
                    <div style="display:flex;flex-direction:column;gap:0.15rem;min-width:0">
                      <span style="font-weight:500">{job.job_title}</span>
                      <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.8125rem;color:var(--hui-muted)">
                        {job.department ? <span>{job.department}</span> : null}
                        <span>Posted {formatShortDate(job.posted_at)}</span>
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:0.5rem">
                      <WorkplaceBadge workplaceType={job.workplace_type} />
                      <span style="color:var(--hui-muted);display:inline-flex">
                        <ExternalLinkIcon />
                      </span>
                    </div>
                  </a>
                ))}
              </div>
            </section>
          ) : null}

          {/* Referenced By / Backlinks: Events, Projects, Companies, People */}
          {hasBacklinks ? (
            <div style="border-top:1px solid color-mix(in oklab, var(--hui-border) 55%, transparent);padding-top:1.5rem;display:flex;flex-direction:column;gap:1.5rem">
              {props.events.length > 0 ? (
                <section style="display:flex;flex-direction:column;gap:0.75rem">
                  <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                    Events
                  </h3>
                  <div mix={[twoUpCardsStyles]}>
                    {props.events.map((ev) => (
                      <EventTile key={ev.event_id} event={ev} />
                    ))}
                  </div>
                </section>
              ) : null}

              {relatedProjects.length > 0 ? (
                <section style="display:flex;flex-direction:column;gap:0.75rem">
                  <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                    Projects
                  </h3>
                  <div mix={[twoUpCardsStyles]}>
                    {relatedProjects.map((proj) => (
                      <a
                        key={proj.entity_id}
                        href={entityDetailHref(proj)}
                        mix={[personCardStyles]}
                        style="padding:0.75rem"
                      >
                        <OrgLogo
                          name={proj.entity_name}
                          logo={proj.entity_logo_r2_key}
                          size="sm"
                        />
                        <span style="font-weight:500;font-size:0.9375rem">
                          {proj.entity_name}
                        </span>
                      </a>
                    ))}
                  </div>
                </section>
              ) : null}

              {relatedCompanies.length > 0 ? (
                <section style="display:flex;flex-direction:column;gap:0.75rem">
                  <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                    Companies ({relatedCompanies.length})
                  </h3>
                  <div mix={[directoryGridStyles]}>
                    {relatedCompanies.map((company) => (
                      <a
                        key={company.entity_id}
                        href={entityDetailHref(company)}
                        mix={[personCardStyles]}
                        style="padding:0.75rem"
                      >
                        <OrgLogo
                          name={company.entity_name}
                          logo={company.entity_logo_r2_key}
                          size="sm"
                        />
                        <span style="font-weight:500;font-size:0.9375rem">
                          {company.entity_name}
                        </span>
                      </a>
                    ))}
                  </div>
                </section>
              ) : null}

              {relatedPeople.length > 0 ? (
                <section style="display:flex;flex-direction:column;gap:0.75rem">
                  <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                    People
                  </h3>
                  <div mix={[twoUpCardsStyles]}>
                    {relatedPeople.map(({ person, role }) => {
                      const avatarSrc = resolveImageSrc(
                        person.entity_logo_r2_key,
                      );
                      return (
                        <a
                          key={person.entity_id}
                          href={entityDetailHref(person)}
                          mix={[personCardStyles]}
                          style="padding:0.75rem"
                        >
                          <div style="width:2.5rem;height:2.5rem;flex-shrink:0;overflow:hidden;border-radius:9999px;background:var(--hui-selected-surface);display:flex;align-items:center;justify-content:center">
                            {avatarSrc ? (
                              <img
                                src={avatarSrc}
                                alt=""
                                loading="lazy"
                                mix={[avatarImgStyles]}
                              />
                            ) : (
                              <span style="font-size:1rem;font-weight:600;color:var(--hui-muted)">
                                {person.entity_name.charAt(0).toUpperCase()}
                              </span>
                            )}
                          </div>
                          <div style="min-width:0;flex:1">
                            <div
                              mix={[truncateLineStyles]}
                              style="font-weight:500;font-size:0.9375rem"
                            >
                              {person.entity_name}
                            </div>
                            {role ? (
                              <div
                                mix={[truncateLineStyles]}
                                style="font-size:0.8125rem;color:var(--hui-muted)"
                              >
                                {role}
                              </div>
                            ) : null}
                          </div>
                        </a>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}
        </article>
      </div>
    </HarbourShell>
  );
}

export function renderHarbourEventDetailPage(props: {
  event: EnrichedHarbourEvent;
  allEntities?: readonly EnrichedHarbourEntity[];
}): RemixNode {
  const { event } = props;
  const lookup = buildEntityLookup(props.allEntities);
  const cover = resolveImageSrc(event.cover_r2_key);
  const icon = resolveImageSrc(event.icon_r2_key);
  const isRecurring = Boolean(event.recurrence_rule);
  const recDesc = describeRecurrence(event.recurrence_rule);
  const occurrences = isRecurring ? upcomingRecurringOccurrences(event, 4) : [];
  const externalUrl = normalizeExternalHref(event.event_url);
  const externalHost = externalUrl ? externalHostname(externalUrl) : null;

  // Resolve comma-separated organizers (e.g. "techNL, Jack Harrhy") to directory links
  const organizerTokens = (event.organizer_name ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name, idx) => {
      const matched =
        lookupEntityRef(name, lookup) ??
        (idx === 0 && event.organizer_slug
          ? lookupEntityRef(event.organizer_slug, lookup)
          : undefined);
      return {
        name: matched?.entity_name ?? name,
        href: matched
          ? entityDetailHref(matched)
          : idx === 0 && event.organizer_slug
            ? `/directory/${event.organizer_slug}`
            : null,
      };
    });

  return (
    <HarbourShell
      title={`${event.event_title} | Silicon Harbour`}
      active="events"
    >
      <div style="display:flex;flex-direction:column;gap:1.5rem">
        {cover ? (
          <div style="max-width:56rem;width:100%;margin:0 auto">
            <div mix={[bannerCoverWrapStyles]}>
              <img
                src={cover}
                alt={event.event_title}
                mix={[eventCoverImgStyles]}
              />
            </div>
          </div>
        ) : null}

        <article
          style={`max-width:60ch;width:100%;margin:${cover ? "-3rem auto 0" : "0 auto"};position:relative;z-index:2;display:flex;flex-direction:column;gap:1.5rem`}
        >
          <div
            mix={[cardOutlineStyles]}
            style="padding:1.25rem;display:flex;flex-direction:column;gap:1rem;background:var(--hui-surface)"
          >
            <div style="display:flex;align-items:flex-start;gap:1rem">
              {icon ? (
                <div style="width:5rem;height:5rem;flex-shrink:0;overflow:hidden">
                  <img src={icon} alt="" mix={[avatarImgStyles]} />
                </div>
              ) : null}
              <div style="flex:1;min-width:0">
                <h1 mix={[pageTitleStyles]}>{event.event_title}</h1>
                {organizerTokens.length > 0 ? (
                  <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
                    Organized by{" "}
                    {organizerTokens.map((org, idx) => (
                      <span key={`${org.name}-${idx}`}>
                        {idx > 0 ? ", " : null}
                        {org.href ? (
                          <a href={org.href} mix={[inlineWikiLinkStyles]}>
                            {org.name}
                          </a>
                        ) : (
                          <span>{org.name}</span>
                        )}
                      </span>
                    ))}
                  </p>
                ) : null}
                {event.tags.length > 0 ? (
                  <div style="margin-top:0.5rem;display:flex;flex-wrap:wrap;gap:0.4rem">
                    {event.tags.map((t) => (
                      <span key={t} mix={[tagPillStyles]}>
                        {t}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {isRecurring && recDesc ? (
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem">
                <span style="display:inline-flex;align-items:center;gap:0.35rem;padding:0.25rem 0.6rem;background:var(--hui-selected-surface);color:var(--hui-ink);font-size:0.875rem;font-weight:500">
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  <span>Recurring Event</span>
                </span>
                <span style="font-size:0.9375rem">{recDesc}</span>
              </div>
            ) : null}

            <div style="display:flex;gap:0.5rem;align-items:baseline;font-size:0.9375rem">
              <span style="color:var(--hui-muted);flex-shrink:0">When:</span>
              <div style="display:flex;flex-direction:column;gap:0.25rem">
                {isRecurring ? (
                  occurrences.length > 0 ? (
                    <>
                      {occurrences.slice(0, 3).map((occ) => (
                        <div key={occ.dateKey} style="font-weight:600">
                          {occ.fullLabel}
                        </div>
                      ))}
                      {occurrences.length > 3 ? (
                        <span style="color:var(--hui-muted)">…</span>
                      ) : null}
                    </>
                  ) : (
                    <span style="color:var(--hui-muted)">
                      No upcoming dates scheduled
                    </span>
                  )
                ) : (
                  <div style="font-weight:600">
                    {formatOneOffDetailWhen(event)}
                  </div>
                )}
              </div>
            </div>

            {event.event_location ? (
              <div style="display:flex;gap:0.5rem;align-items:baseline;font-size:0.9375rem">
                <span style="color:var(--hui-muted);flex-shrink:0">Where:</span>
                <span style="font-weight:600">{event.event_location}</span>
              </div>
            ) : null}

            {externalUrl ? (
              <div>
                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[primaryCtaButtonStyles]}
                >
                  <span>View event on {externalHost}</span>
                  <ExternalLinkIcon />
                </a>
              </div>
            ) : null}
          </div>

          {event.event_description
            ? renderHarbourRichText(event.event_description, lookup)
            : null}

          <div>
            <a
              href="/events"
              mix={[footerLinkStyles]}
              style="font-size:0.875rem"
            >
              ← Back to Events
            </a>
          </div>
        </article>
      </div>
    </HarbourShell>
  );
}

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

const GENERIC_NEWS_MATCH_WORDS = new Set([
  "data",
  "code",
  "open",
  "blue",
  "north",
  "ocean",
  "focus",
  "clear",
  "smart",
  "digital",
  "local",
  "modern",
  "global",
  "vision",
  "energy",
  "marine",
  "mobile",
  "health",
  "clinic",
  "bridge",
  "bridges",
  "harbour",
  "canada",
  "atlantic",
  "memorial",
  "tech",
  "group",
  "labs",
]);

function buildNewsEntityLogoMatcher(
  allEntities?: readonly EnrichedHarbourEntity[],
): (item: EnrichedHarbourNews) => { name: string; logo: string } | null {
  if (!allEntities || allEntities.length === 0) return () => null;
  const byId = new Map<string, { name: string; logo: string }>();
  const matchers: Array<{
    regex: RegExp;
    name: string;
    logo: string;
    len: number;
  }> = [];

  for (const entity of allEntities) {
    if (entity.entity_kind === "technology") continue;
    const logo = resolveImageSrc(entity.entity_logo_r2_key);
    if (!logo) continue;
    byId.set(entity.entity_id, { name: entity.entity_name, logo });

    const candidates = new Set<string>();
    const rawName = entity.entity_name.trim();
    if (rawName.length >= 3) candidates.add(rawName);
    const stripped = rawName
      .replace(
        /\s+(?:Inc\.?|Ltd\.?|Corp\.?|Corporation|Research|Software|Technologies|Technology|Systems|Solutions|Canada|Health|Labs|Group|Smart Thermostats|Innovation)$/i,
        "",
      )
      .trim();
    if (
      stripped.length >= 4 &&
      stripped !== rawName &&
      !GENERIC_NEWS_MATCH_WORDS.has(stripped.toLowerCase())
    ) {
      candidates.add(stripped);
    }

    for (const term of candidates) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      matchers.push({
        regex: new RegExp(`\\b${escaped}\\b`, "i"),
        name: entity.entity_name,
        logo,
        len: term.length,
      });
    }
  }
  matchers.sort((a, b) => b.len - a.len);

  return (item: EnrichedHarbourNews) => {
    if (item.entity_id && byId.has(item.entity_id)) {
      return byId.get(item.entity_id)!;
    }
    for (const m of matchers) {
      if (m.regex.test(item.news_title)) {
        return { name: m.name, logo: m.logo };
      }
    }
    const excerpt = item.news_excerpt ?? "";
    if (excerpt) {
      for (const m of matchers) {
        if (m.regex.test(excerpt)) {
          return { name: m.name, logo: m.logo };
        }
      }
    }
    return null;
  };
}

function NewsMetaLine(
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

export function renderHarbourNewsPage(props: HarbourNewsPageProps): RemixNode {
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

  const itemHref = (item: EnrichedHarbourNews) =>
    normalizeExternalHref(item.news_url) ?? `/news/${item.news_slug}`;
  const isExternalItem = (item: EnrichedHarbourNews) =>
    Boolean(normalizeExternalHref(item.news_url));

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
            {props.items.length} result{props.items.length === 1 ? "" : "s"} for
            &ldquo;{searchQuery}&rdquo;
          </p>
        ) : null}

        <HarbourPagination info={props.pagination} placement="top" />

        {props.items.length > 0 ? (
          <div style="display:flex;flex-direction:column;gap:1.5rem">
            {heroItem ? (
              <div style="display:flex;flex-direction:column;gap:1.25rem">
                <a
                  href={itemHref(heroItem)}
                  target={isExternalItem(heroItem) ? "_blank" : undefined}
                  rel={
                    isExternalItem(heroItem) ? "noopener noreferrer" : undefined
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
                  const mentionedEntity = thumb ? null : matchEntityLogo(item);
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
        <HarbourPagination info={props.pagination} />
      </div>
    </HarbourShell>
  );
}

export function renderHarbourNewsDetailPage(props: {
  item: EnrichedHarbourNews;
  allEntities?: readonly EnrichedHarbourEntity[];
}): RemixNode {
  const { item } = props;
  const lookup = buildEntityLookup(props.allEntities);
  const sourceLabel = resolveNewsSourceLabel(item);
  const externalUrl = normalizeExternalHref(item.news_url);
  const cover = resolveImageSrc(item.cover_r2_key);
  const sourceEntity = item.entity_slug
    ? lookupEntityRef(item.entity_slug, lookup)
    : undefined;

  return (
    <HarbourShell title={`${item.news_title} | Silicon Harbour`} active="news">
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

          {item.news_excerpt
            ? renderHarbourRichText(item.news_excerpt, lookup)
            : null}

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
}

export function renderHarbourAboutPage(): RemixNode {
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
          siliconharbour.dev is a community directory for the tech scene in St.
          John&apos;s, Newfoundland and Labrador.
        </p>
        <p style={pStyle}>
          Our goal is to make it easier for people to discover and connect with
          the local technology community. Whether you&apos;re looking for events
          to attend, companies to work for, meetup groups to join, or just want
          to learn more about what&apos;s happening, this site aims to be a
          helpful resource.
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
          For questions, suggestions, or to request / remove a listing, email us
          at:{" "}
          <a href="mailto:admin@siliconharbour.dev" mix={[footerLinkStyles]}>
            admin@siliconharbour.dev
          </a>
        </p>

        <hr style="border:none;border-top:1px solid var(--hui-border);margin:2rem 0" />

        <h2 style={h2Style}>Frequently Asked Questions</h2>

        <h3 style={h3Style}>Who is this for?</h3>
        <p style={pStyle}>
          This site is primarily for <strong>developers and builders</strong> -
          people who write code, ship products, and make things. Software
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
          Events are scattered across Meetup, LinkedIn, Discord, etc. New people
          moving to the area, or even people who have been here for a while but
          aren&apos;t as &apos;online&apos;, have no easy way to discover
          what&apos;s on the go.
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
          While I&apos;m the creator of this site, the goal isn&apos;t for me to
          be the forever{" "}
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
          It&apos;s actually built as a full web application rather than just a
          collection of markdown files or a WordPress site.
        </p>
        <p style={pStyle}>
          There&apos;s a bit of a bus factor on the site as it currently stands,
          but if it can function more like Wikipedia eventually, with some level
          of moderation / trusted admins, that should be less of an issue.
        </p>

        <h3 style={h3Style}>How can I add my company/event/group?</h3>
        <p style={pStyle}>
          Email us at{" "}
          <a href="mailto:admin@siliconharbour.dev" mix={[footerLinkStyles]}>
            admin@siliconharbour.dev
          </a>{" "}
          with the details you&apos;d like listed. Include as much information
          as possible: name, description, website, logo, and any relevant links.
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
          I think opening this up to having a <em>light</em> sponsorship system
          for curated relevant ads on the website, and inclusions in
          newsletters, is in the future of this website.
        </p>
        <p style={pStyle}>
          If you&apos;re part of a company that would be interested in this sort
          of thing in the future, reach out!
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
          definition, <em>I don&apos;t think so</em>, but since it&apos;s mostly
          just a CRUD application, and I didn&apos;t want to spend a ton of time
          on it, or a ton of time maintaining it, AI coding tools were indeed
          used to help build it, in the hands of someone who could have built it
          without those tools, because it&apos;s 2026 and CRUD is solved.
        </p>
        <p style={pStyle}>
          The goal is for any textual copy / information / etc. on this website
          to however not at all be AI generated, this is the part I hope will
          take the longest amount of time, curating content, ensuring quality
          and quantity!
        </p>
      </article>
    </HarbourShell>
  );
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
          <button
            type="button"
            data-harbour-copy={props.url}
            mix={[chipLinkStyles, chipActiveStyles]}
            style="font-size:0.8125rem;padding:0.35rem 0.75rem"
          >
            Copy
          </button>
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

export function renderHarbourStayConnectedPage(): RemixNode {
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
            If you&apos;re the type of person who uses RSS (and you should be!),
            we&apos;ve got feeds for everything. Not sure what RSS is?{" "}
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
            <FeedUrlCard url={`${siteUrl}/events.rss`} href="/rss/events.xml" />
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
}

const API_ENDPOINTS_DOC: ReadonlyArray<{
  path: string;
  href?: string;
  description: string;
}> = [
  {
    path: "/api/entities",
    href: "/api/entities",
    description:
      "List all directory entities (filter by kind, affiliation, tag, q, limit)",
  },
  {
    path: "/api/entities/:slug",
    description:
      "Get entity profile, active jobs, upcoming events, and related entities",
  },
  {
    path: "/api/companies",
    href: "/api/companies",
    description: "List companies",
  },
  { path: "/api/companies/:slug", description: "Get company" },
  { path: "/api/events", href: "/api/events", description: "List events" },
  { path: "/api/events/:slug", description: "Get event" },
  { path: "/api/groups", href: "/api/groups", description: "List groups" },
  { path: "/api/groups/:slug", description: "Get group" },
  { path: "/api/jobs", href: "/api/jobs", description: "List published jobs" },
  { path: "/api/jobs/:id", description: "Get job" },
  {
    path: "/api/education",
    href: "/api/education",
    description: "List education resources",
  },
  { path: "/api/education/:slug", description: "Get education resource" },
  { path: "/api/news", href: "/api/news", description: "List news items" },
  { path: "/api/news/:slug", description: "Get news item" },
  { path: "/api/people", href: "/api/people", description: "List people" },
  { path: "/api/people/:slug", description: "Get person" },
  {
    path: "/api/projects",
    href: "/api/projects",
    description: "List projects",
  },
  { path: "/api/projects/:slug", description: "Get project" },
  {
    path: "/api/products",
    href: "/api/products",
    description: "List products",
  },
  { path: "/api/products/:slug", description: "Get product" },
  {
    path: "/api/technologies",
    href: "/api/technologies",
    description: "List technologies",
  },
  {
    path: "/api/technologies/:slug",
    description: "Get technology and companies using it",
  },
];

export interface HarbourMcpToolDoc {
  name: string;
  description: string;
  access?: "public" | "authenticated";
}

export function renderHarbourApiPage(props: {
  mcpTools: readonly HarbourMcpToolDoc[];
}): RemixNode {
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        siliconharbour: {
          url: "https://siliconharbour.dev/mcp",
        },
      },
    },
    null,
    2,
  );

  const sampleResponseJson = JSON.stringify(
    {
      items: [{ entity_slug: "spellbook", entity_name: "Spellbook" }],
      count: 1,
      total: 178,
      limit: 20,
      offset: 0,
      hasMore: true,
      pagination: { total: 178, limit: 20, offset: 0, hasMore: true },
    },
    null,
    2,
  );

  const publicTools = props.mcpTools.filter((t) => t.access !== "authenticated");
  const authedTools = props.mcpTools.filter((t) => t.access === "authenticated");

  return (
    <HarbourShell title="API | Silicon Harbour" active="api">
      <div style="max-width:52rem;margin:0 auto;display:flex;flex-direction:column;gap:1.75rem">
        <div style="display:flex;flex-direction:column;gap:0.5rem">
          <h1 mix={[pageTitleStyles]}>API</h1>
          <p style="margin:0;font-size:1.05rem;color:var(--hui-muted);line-height:1.6">
            The JSON API provides read-only access to St. John&apos;s &amp;
            Newfoundland and Labrador tech community data without authentication
            and supports cross-origin (CORS) requests.
          </p>
        </div>

        <section style="display:flex;flex-direction:column;gap:0.65rem">
          <h2 mix={[proseHeadingStyles]}>Base URL</h2>
          <FeedUrlCard url="https://siliconharbour.dev" />
          <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
            Requesting{" "}
            <code style="font-family:var(--hui-font-mono)">/api</code> with{" "}
            <code style="font-family:var(--hui-font-mono)">
              Accept: application/json
            </code>{" "}
            returns a machine-readable endpoint index. AI agents can also read{" "}
            <a href="/llms.txt" mix={[footerLinkStyles]}>
              /llms.txt
            </a>
            .
          </p>
        </section>

        <section style="display:flex;flex-direction:column;gap:0.75rem">
          <h2 mix={[proseHeadingStyles]}>Endpoints</h2>
          <div style="overflow-x:auto">
            <table mix={[apiTableStyles]}>
              <thead>
                <tr>
                  <th>Endpoint</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {API_ENDPOINTS_DOC.map((ep) => (
                  <tr key={ep.path}>
                    <td>
                      {ep.href ? (
                        <a href={ep.href} mix={[footerLinkStyles]}>
                          <code style="font-family:var(--hui-font-mono);color:var(--hui-ink)">
                            {ep.path}
                          </code>
                        </a>
                      ) : (
                        <code style="font-family:var(--hui-font-mono)">
                          {ep.path}
                        </code>
                      )}
                    </td>
                    <td style="color:var(--hui-muted)">{ep.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section style="display:flex;flex-direction:column;gap:0.65rem">
          <h2 mix={[proseHeadingStyles]}>
            Query Parameters &amp; Response Shape
          </h2>
          <ul style="margin:0;padding-left:1.35rem;color:var(--hui-muted);font-size:0.9375rem;display:flex;flex-direction:column;gap:0.35rem">
            <li>
              <code style="font-family:var(--hui-font-mono);color:var(--hui-ink)">
                q
              </code>{" "}
              - Substring search across names, titles, descriptions, or
              departments
            </li>
            <li>
              <code style="font-family:var(--hui-font-mono);color:var(--hui-ink)">
                upcoming
              </code>{" "}
              - On{" "}
              <code style="font-family:var(--hui-font-mono)">/api/events</code>,
              set <code style="font-family:var(--hui-font-mono)">true</code> for
              upcoming and active recurring events
            </li>
            <li>
              <code style="font-family:var(--hui-font-mono);color:var(--hui-ink)">
                limit
              </code>{" "}
              - Max items returned per page (default 20, max 100)
            </li>
            <li>
              <code style="font-family:var(--hui-font-mono);color:var(--hui-ink)">
                offset
              </code>{" "}
              /{" "}
              <code style="font-family:var(--hui-font-mono);color:var(--hui-ink)">
                page
              </code>{" "}
              - Pagination offset or 1-based page number
            </li>
          </ul>
          <pre mix={[codePreStyles]}>
            <code>{sampleResponseJson}</code>
          </pre>
        </section>

        <section style="display:flex;flex-direction:column;gap:0.75rem">
          <h2 mix={[proseHeadingStyles]}>MCP Server</h2>
          <p style="margin:0;color:var(--hui-muted);line-height:1.6">
            AI assistants and agents can connect to the{" "}
            <a
              href="https://modelcontextprotocol.io"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              MCP (Model Context Protocol)
            </a>{" "}
            server at <code style="font-family:var(--hui-font-mono)">/mcp</code>
            . Read-only directory tools are open to everyone. Organization
            moderators (such as techNL) and site admins can also connect with
            their signed-in account to review jobs and manage scoped listings
            over MCP, with every action tagged{" "}
            <strong style="color:var(--hui-ink)">MCP</strong> in the shared
            Activity log.
          </p>
          <FeedUrlCard label="Endpoint" url="https://siliconharbour.dev/mcp" />

          <h3 mix={[proseSubheadingStyles]}>Connect an MCP client</h3>
          <pre mix={[codePreStyles]}>
            <code>{mcpConfigJson}</code>
          </pre>

          <h3 mix={[proseSubheadingStyles]}>
            Public Tools ({publicTools.length})
          </h3>
          <div style="display:flex;flex-direction:column;gap:0.5rem">
            {publicTools.map((tool) => (
              <details key={tool.name} mix={[detailsCardStyles]}>
                <summary mix={[detailsSummaryStyles]}>
                  <span style="display:inline-flex;align-items:center;gap:0.5rem">
                    <code style="font-family:var(--hui-font-mono);font-weight:600;font-size:0.875rem">
                      {tool.name}
                    </code>
                    <span mix={[activeGreenPillStyles]}>Public</span>
                  </span>
                </summary>
                <div mix={[detailsBodyStyles]}>
                  <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                    {tool.description}
                  </p>
                </div>
              </details>
            ))}
          </div>

          {authedTools.length > 0 ? (
            <>
              <h3 mix={[proseSubheadingStyles]}>
                Moderator &amp; Admin Tools ({authedTools.length})
              </h3>
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.5">
                Available when authenticated as an organization moderator or
                site admin. Access is scoped to your organization&apos;s
                permissions and every write is recorded in the Activity log.
              </p>
              <div style="display:flex;flex-direction:column;gap:0.5rem">
                {authedTools.map((tool) => (
                  <details key={tool.name} mix={[detailsCardStyles]}>
                    <summary mix={[detailsSummaryStyles]}>
                      <span style="display:inline-flex;align-items:center;gap:0.5rem">
                        <code style="font-family:var(--hui-font-mono);font-weight:600;font-size:0.875rem">
                          {tool.name}
                        </code>
                        <span mix={[onsitePillStyles]}>
                          Moderator / Admin
                        </span>
                      </span>
                    </summary>
                    <div mix={[detailsBodyStyles]}>
                      <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                        {tool.description}
                      </p>
                    </div>
                  </details>
                ))}
              </div>
            </>
          ) : null}
        </section>

        <section style="display:flex;flex-direction:column;gap:0.65rem">
          <h2 mix={[proseHeadingStyles]}>Feeds</h2>
          <p style="margin:0;color:var(--hui-muted)">
            RSS 2.0 feeds and an iCal calendar are also available. See{" "}
            <a href="/stay-connected" mix={[footerLinkStyles]}>
              Stay Connected
            </a>{" "}
            for details:
          </p>
          <ul style="margin:0;padding-left:1.35rem;color:var(--hui-muted);font-size:0.9375rem;display:flex;flex-direction:column;gap:0.35rem">
            <li>
              <a href="/feed.rss" mix={[footerLinkStyles]}>
                <code style="font-family:var(--hui-font-mono)">/feed.rss</code>
              </a>{" "}
              - Combined RSS feed
            </li>
            <li>
              <a href="/events.rss" mix={[footerLinkStyles]}>
                <code style="font-family:var(--hui-font-mono)">
                  /events.rss
                </code>
              </a>{" "}
              (
              <code style="font-family:var(--hui-font-mono)">
                /rss/events.xml
              </code>
              ) - Events RSS feed
            </li>
            <li>
              <a href="/news.rss" mix={[footerLinkStyles]}>
                <code style="font-family:var(--hui-font-mono)">/news.rss</code>
              </a>{" "}
              (
              <code style="font-family:var(--hui-font-mono)">
                /rss/news.xml
              </code>
              ) - News RSS feed
            </li>
            <li>
              <a href="/jobs.rss" mix={[footerLinkStyles]}>
                <code style="font-family:var(--hui-font-mono)">/jobs.rss</code>
              </a>{" "}
              (
              <code style="font-family:var(--hui-font-mono)">
                /rss/jobs.xml
              </code>
              ) - Jobs RSS feed
            </li>
            <li>
              <a href="/calendar.ics" mix={[footerLinkStyles]}>
                <code style="font-family:var(--hui-font-mono)">
                  /calendar.ics
                </code>
              </a>{" "}
              - iCal calendar subscription
            </li>
          </ul>
        </section>
      </div>
    </HarbourShell>
  );
}

export interface HarbourSitemapSection {
  title: string;
  entries: ReadonlyArray<{ path: string; label?: string }>;
}

export function renderHarbourSitemapPage(props: {
  sections: readonly HarbourSitemapSection[];
}): RemixNode {
  const total = props.sections.reduce((acc, s) => acc + s.entries.length, 0);
  return (
    <HarbourShell title="Sitemap | Silicon Harbour" active="sitemap">
      <div style="max-width:56rem;margin:0 auto;display:flex;flex-direction:column;gap:2rem">
        <div>
          <h1 mix={[pageTitleStyles]} style="font-size:1.5rem">
            Sitemap
          </h1>
          <p style="margin:0.25rem 0 0;font-size:0.875rem;color:var(--hui-muted)">
            {total} URLs ·{" "}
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
}
