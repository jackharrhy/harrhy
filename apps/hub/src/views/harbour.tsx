import { Button, Input, Text } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { harbourTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle, type RemixNode } from "remix/component";
import { HARBOUR_FORMAL_STATS } from "../orbs/harbour-diagrams.gen.ts";
import {
  HARBOUR_ER_SVG,
  HARBOUR_JOB_MACHINE_SVG,
} from "../orbs/harbour-diagrams-svg.gen.ts";
import type {
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  EnrichedHarbourOrg,
  HarbourPersonRow,
  HarbourProjectRow,
} from "../orbs/harbour-store.ts";

type HarbourNavSection =
  | "home"
  | "events"
  | "directory"
  | "news"
  | "jobs"
  | "about"
  | "stay-connected";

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

const ORG_KINDS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All" },
  { value: "company", label: "Companies" },
  { value: "group", label: "Groups" },
  { value: "education", label: "Education" },
  { value: "partner", label: "Partners" },
];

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
  display: "block",
});

const navListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(2.5),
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
  fontWeight: 600,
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

const logoFallbackStyles = css({
  width: "100%",
  height: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.selectedSurface,
  color: tokens.ink,
  fontWeight: 600,
  fontSize: "1rem",
});

const featuredEventCardStyles = css({
  display: "block",
  position: "relative",
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  background: tokens.surface,
  overflow: "hidden",
  maxWidth: "75%",
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
  "@media (max-width: 720px)": {
    maxWidth: "100%",
  },
});

const featuredCoverWrapStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "3 / 1",
  overflow: "hidden",
  background: tokens.elevated,
});

const featuredInsetBodyStyles = css({
  position: "relative",
  margin: "-1.5rem 0.75rem 0.75rem",
  padding: space(2),
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  display: "flex",
  flexDirection: "column",
  gap: space(0.75),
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
  margin: `-2.25rem ${space(1.5)} 0`,
  padding: space(1.5),
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  display: "flex",
  flexDirection: "column",
  gap: space(1),
});

const cardStackStyles = css({
  display: "grid",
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
  gap: space(1.5),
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
  width: "2.75rem",
  height: "2.75rem",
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

const truncateLineStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const eventCoverWrapStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "16 / 9",
  overflow: "hidden",
  background: tokens.elevated,
  borderBottom: `1px solid color-mix(in oklab, ${tokens.border} 40%, transparent)`,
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
  background: `color-mix(in oklab, ${tokens.border} 16%, transparent)`,
  pointerEvents: "none",
});

const eventCardBodyStyles = css({
  padding: space(2),
  display: "flex",
  flexDirection: "column",
  gap: space(0.75),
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
  borderTop: `1px solid ${tokens.selectedSurface}`,
});

const chipLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `${space(0.75)} ${space(1.5)}`,
  fontSize: "0.875rem",
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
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

const tagPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `0.15rem 0.5rem`,
  fontSize: "0.75rem",
  fontWeight: 500,
  background: tokens.selectedSurface,
  color: tokens.ink,
  textDecoration: "none",
});

const remotePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `0.15rem 0.5rem`,
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#f3e8ff",
  color: "#6b21a8",
});

const hybridPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `0.15rem 0.5rem`,
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#ffedd5",
  color: "#9a3412",
});

const onsitePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: `0.15rem 0.5rem`,
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#dbeafe",
  color: "#1d4ed8",
});

const calendarBoxStyles = css({
  background: tokens.surface,
  padding: space(2),
});

const ctaBoxStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  padding: space(2),
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
});

const ctaRowLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  padding: `${space(0.85)} ${space(1.25)}`,
  fontSize: "0.8125rem",
  fontWeight: 500,
  textDecoration: "none",
  color: tokens.ink,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  transition: "background 120ms ease, border-color 120ms ease",
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const ctaMcpShineLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  padding: `${space(0.85)} ${space(1.25)}`,
  fontSize: "0.8125rem",
  fontWeight: 600,
  textDecoration: "none",
  color: "#ffffff",
  background: "linear-gradient(135deg, #1e3a8a 0%, #2563eb 55%, #0284c7 100%)",
  border: "1px solid #1d4ed8",
  boxShadow:
    "inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 4px 12px -6px rgba(37, 99, 235, 0.6)",
  transition: "filter 120ms ease, box-shadow 120ms ease",
  "&:hover": {
    filter: "brightness(1.07)",
    boxShadow:
      "inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 6px 16px -6px rgba(37, 99, 235, 0.75)",
  },
});

const ctaBadgeStyles = css({
  fontSize: "0.75rem",
  fontFamily:
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  color: tokens.muted,
});

const ctaMcpBadgeStyles = css({
  fontSize: "0.75rem",
  fontFamily:
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  color: "#dbeafe",
});

const urlCardStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1.25),
  padding: `${space(1.25)} ${space(1.5)}`,
  border: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  background: tokens.surface,
});

const urlCodeStyles = css({
  flex: "1 1 14rem",
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "0.8125rem",
  fontFamily:
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  color: tokens.ink,
});

const comingSoonBoxStyles = css({
  border: `1px dashed color-mix(in oklab, ${tokens.border} 80%, transparent)`,
  background: tokens.elevated,
  padding: `${space(2.25)} ${space(2)}`,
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

const calendarGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
  gap: "2px",
  textAlign: "center",
  fontSize: "0.75rem",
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

const footerLinkStyles = css({
  color: tokens.muted,
  textDecoration: "underline",
  textDecorationColor: `color-mix(in oklab, ${tokens.border} 45%, transparent)`,
  textUnderlineOffset: "3px",
  "&:hover": {
    color: tokens.ink,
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

// =============================================================================
// Formatting helpers
// =============================================================================

function formatShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/St_Johns",
  });
}

function formatEventDateTime(ms: number): string {
  const d = new Date(ms);
  const datePart = d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "America/St_Johns",
  });
  const timePart = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/St_Johns",
  });
  return `${datePart} at ${timePart}`;
}

function describeRecurrence(rule: string | null | undefined): string | null {
  if (!rule) return null;
  let freq = "";
  let interval = 1;
  let dayCode = "";
  let pos = 0;
  for (const part of rule.split(";")) {
    const [k, v] = part.split("=");
    if (k === "FREQ" && v) freq = v;
    if (k === "INTERVAL" && v) interval = Number.parseInt(v, 10) || 1;
    if (k === "BYDAY" && v) {
      const m = /^(-?\d)?([A-Z]{2})$/.exec(v);
      if (m) {
        if (m[1]) pos = Number.parseInt(m[1], 10);
        dayCode = m[2] ?? "";
      }
    }
  }
  const dayNames: Record<string, string> = {
    SU: "Sunday",
    MO: "Monday",
    TU: "Tuesday",
    WE: "Wednesday",
    TH: "Thursday",
    FR: "Friday",
    SA: "Saturday",
  };
  const day = dayNames[dayCode] ?? dayCode;
  if (freq === "WEEKLY") {
    return interval === 2 ? `Every other ${day}` : `Every ${day}`;
  }
  if (freq === "MONTHLY") {
    const ordinals: Record<number, string> = {
      1: "First",
      2: "Second",
      3: "Third",
      4: "Fourth",
      [-1]: "Last",
    };
    return `${ordinals[pos] ?? ""} ${day} of every month`.trim();
  }
  return "Recurring";
}

function getStJohnsDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  dow: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/St_Johns",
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
  const dowMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return { year, month, day, dow: dowMap[weekday] ?? 0 };
}

function nextOccurrenceLabel(rule: string | null | undefined): string | null {
  if (!rule) return null;
  const m = /BYDAY=(?:-?\d)?(SU|MO|TU|WE|TH|FR|SA)/.exec(rule);
  if (!m) return null;
  const dayIdxMap: Record<string, number> = {
    SU: 0,
    MO: 1,
    TU: 2,
    WE: 3,
    TH: 4,
    FR: 5,
    SA: 6,
  };
  const targetDow = dayIdxMap[m[1]!] ?? 0;
  const today = getStJohnsDateParts(new Date());
  const diff = (targetDow - today.dow + 7) % 7 || 7;
  const next = new Date(
    Date.UTC(today.year, today.month, today.day + diff, 12, 0, 0),
  );
  return next.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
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
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeExternalHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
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
// Reusable UI Components
// =============================================================================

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
              <div style="display:flex;flex-wrap:wrap;gap:1rem">
                <a href="/stay-connected" mix={[footerLinkStyles]}>
                  Stay Connected
                </a>
                <a href="/rss/jobs.xml" mix={[footerLinkStyles]}>
                  Jobs RSS
                </a>
                <a href="/calendar.ics" mix={[footerLinkStyles]}>
                  Calendar ICS
                </a>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:1rem">
                <a href="/about" mix={[footerLinkStyles]}>
                  About
                </a>
                <a href="/api" mix={[footerLinkStyles]}>
                  API
                </a>
                <a href="/mcp" mix={[footerLinkStyles]}>
                  MCP
                </a>
                <a href="/manage" mix={[footerLinkStyles]}>
                  Manage
                </a>
              </div>
            </div>
          </footer>
        </body>
      </html>
    );
  };
}

function OrgLogo(
  handle: Handle<{
    name: string;
    logo: string | null | undefined;
    size?: "sm" | "md";
  }>,
) {
  return () => {
    const props = handle.props;
    const src = resolveImageSrc(props.logo);
    const boxStyle = props.size === "sm" ? logoBoxSmStyles : logoBoxMdStyles;
    return (
      <div mix={[boxStyle]}>
        {src ? (
          <img
            src={src}
            alt={`${props.name} logo`}
            loading="lazy"
            mix={[logoImgStyles]}
          />
        ) : (
          <div mix={[logoFallbackStyles]}>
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

function formatLongDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-CA", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "America/St_Johns",
  });
}

function formatMonthParam(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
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

function MiniCalendar(
  handle: Handle<{
    events: readonly EnrichedHarbourEvent[];
    monthParam?: string;
    basePath?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    const today = getStJohnsDateParts(new Date());
    const { year, month } = parseMonthParam(props.monthParam);
    const isCurrentMonth = year === today.year && month === today.month;
    const todayDay = isCurrentMonth ? today.day : -1;
    const displayDate = new Date(year, month, 1);
    const monthLabel = displayDate.toLocaleDateString("en-CA", {
      month: "long",
      year: "numeric",
    });

    const prevDate = new Date(year, month - 1, 1);
    const nextDate = new Date(year, month + 1, 1);
    const basePath = props.basePath ?? "/";
    const prevHref = `${basePath}?month=${formatMonthParam(prevDate.getFullYear(), prevDate.getMonth())}`;
    const nextHref = `${basePath}?month=${formatMonthParam(nextDate.getFullYear(), nextDate.getMonth())}`;

    const firstDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const eventsByDay = new Map<number, EnrichedHarbourEvent[]>();
    for (const ev of props.events) {
      const d = new Date(ev.starts_at);
      if (d.getFullYear() === year && d.getMonth() === month) {
        const list = eventsByDay.get(d.getDate()) ?? [];
        list.push(ev);
        eventsByDay.set(d.getDate(), list);
      }
    }

    const cells: Array<number | null> = [];
    for (let i = 0; i < firstDow; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);

    return (
      <div mix={[calendarBoxStyles]}>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.75rem">
          <span style="font-weight:600;font-size:1rem">{monthLabel}</span>
          <div style="display:flex;align-items:center;gap:0.25rem">
            <a
              href={prevHref}
              aria-label="Previous month"
              style="padding:0.2rem 0.5rem;color:var(--hui-muted);text-decoration:none"
            >
              ‹
            </a>
            <a
              href={nextHref}
              aria-label="Next month"
              style="padding:0.2rem 0.5rem;color:var(--hui-muted);text-decoration:none"
            >
              ›
            </a>
          </div>
        </div>
        <div
          mix={[calendarGridStyles]}
          style="margin-bottom:0.25rem;color:var(--hui-muted);font-weight:600"
        >
          {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
            <div key={d} style="padding:0.2rem 0">
              {d}
            </div>
          ))}
        </div>
        <div mix={[calendarGridStyles]}>
          {cells.map((day, idx) => {
            if (day === null) {
              return <div key={`empty-${idx}`} style="padding:0.4rem 0" />;
            }
            const dayEvents = eventsByDay.get(day) ?? [];
            const hasEv = dayEvents.length > 0;
            const isToday = day === todayDay;
            const href =
              dayEvents.length === 1
                ? `/events/${dayEvents[0]!.event_slug}`
                : "/events?upcoming=true";
            const cellStyle = isToday
              ? "padding:0.4rem 0;background:var(--hui-accent);color:#fff;font-weight:700;text-decoration:none;display:block"
              : hasEv
                ? "padding:0.4rem 0;background:var(--hui-selected-surface);color:var(--hui-ink);font-weight:600;text-decoration:none;display:block"
                : "padding:0.4rem 0;color:var(--hui-muted);display:block";
            return hasEv ? (
              <a
                key={day}
                href={href}
                title={dayEvents.map((e) => e.event_title).join(", ")}
                style={cellStyle}
              >
                {day}
              </a>
            ) : (
              <div key={day} style={cellStyle}>
                {day}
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
    const daysAway = Math.floor((ev.starts_at - Date.now()) / 86_400_000);
    const statusLabel = daysAway <= 0 ? "Today" : "This week";
    return (
      <a href={`/events/${ev.event_slug}`} mix={[featuredEventCardStyles]}>
        {cover ? (
          <div mix={[featuredCoverWrapStyles]}>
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
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem">
            <span style="font-weight:600;font-size:1.0625rem;line-height:1.25">
              {ev.event_title}
            </span>
            <span mix={[tagPillStyles]}>{statusLabel}</span>
          </div>
          {ev.organizer_name ? (
            <div style="font-size:0.8125rem;color:var(--hui-muted)">
              {ev.organizer_name}
            </div>
          ) : null}
          <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.8125rem;color:var(--hui-muted)">
            <span>{formatEventDateTime(ev.starts_at)}</span>
            {ev.event_location ? <span>{ev.event_location}</span> : null}
          </div>
        </div>
      </a>
    );
  };
}

function EventTile(handle: Handle<{ event: EnrichedHarbourEvent }>) {
  return () => {
    const ev = handle.props.event;
    const cover = resolveImageSrc(ev.cover_r2_key);
    const icon = resolveImageSrc(ev.icon_r2_key);
    return (
      <a
        href={`/events/${ev.event_slug}`}
        mix={
          cover
            ? [eventCardLinkStyles, eventCardWithCoverStyles]
            : [eventCardLinkStyles]
        }
      >
        {cover ? (
          <div mix={[eventCoverWrapStyles]}>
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
                <img src={icon} alt="" loading="lazy" mix={[logoImgStyles]} />
              </div>
            ) : null}
            <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.15rem">
              <div style="font-weight:600;font-size:0.95rem;line-height:1.25">
                {ev.event_title}
              </div>
              {ev.organizer_name ? (
                <div style="font-size:0.8125rem;color:var(--hui-muted);line-height:1.3">
                  {ev.organizer_name}
                </div>
              ) : null}
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.2rem;font-size:0.8125rem;color:var(--hui-muted)">
            <div>{formatEventDateTime(ev.starts_at)}</div>
            {ev.event_location ? (
              <div mix={[truncateLineStyles]}>{ev.event_location}</div>
            ) : null}
          </div>
        </div>
      </a>
    );
  };
}

function RecurringEventTile(handle: Handle<{ event: EnrichedHarbourEvent }>) {
  return () => {
    const ev = handle.props.event;
    const icon = resolveImageSrc(ev.icon_r2_key);
    const recLabel = describeRecurrence(ev.recurrence_rule);
    const nextLabel = nextOccurrenceLabel(ev.recurrence_rule);
    return (
      <div mix={[cardStackStyles]}>
        <div aria-hidden="true" mix={[cardStackBackStyles]} />
        <div aria-hidden="true" mix={[cardStackMiddleStyles]} />
        <a href={`/events/${ev.event_slug}`} mix={[recurringCardLinkStyles]}>
          <div mix={[compactIconBoxStyles]}>
            {icon ? (
              <img src={icon} alt="" loading="lazy" mix={[logoImgStyles]} />
            ) : (
              <div mix={[logoFallbackStyles]}>
                {ev.event_title.charAt(0).toUpperCase()}
              </div>
            )}
          </div>
          <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.2rem">
            <div style="font-weight:600;font-size:0.875rem;line-height:1.25">
              {ev.event_title}
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.75rem;color:var(--hui-muted)">
              {recLabel ? <span>{recLabel}</span> : null}
              {nextLabel ? <span>Next: {nextLabel}</span> : null}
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
    organizations: number;
    upcomingEvents: number;
    news: number;
  };
  latestJobs: readonly EnrichedHarbourJob[];
  upcomingEvents: readonly EnrichedHarbourEvent[];
  calendarEvents?: readonly EnrichedHarbourEvent[];
  recentNews: readonly EnrichedHarbourNews[];
  featuredCompanies: readonly EnrichedHarbourOrg[];
  partners: readonly EnrichedHarbourOrg[];
  monthParam?: string;
}

export function renderHarbourHomePage(props: HarbourHomeProps): RemixNode {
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

  return (
    <HarbourShell
      title="Silicon Harbour — St. John's Tech Jobs, Events and Companies"
      active="home"
    >
      <div mix={[twoColGridStyles]}>
        <div mix={[mainColStyles]}>
          {/* This Week — featured overlapping cover card (1:1 home.tsx) */}
          {thisWeekEvents.length > 0 ? (
            <section style="display:flex;flex-direction:column;gap:1rem">
              <h2 mix={[sectionHeadingStyles]}>This Week</h2>
              <div style="display:flex;flex-direction:column;gap:1rem">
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
                    <EventTile key={ev.event_id} event={ev} />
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
              style="padding:2.5rem;text-align:center"
            >
              <h2 mix={[sectionHeadingStyles]}>No upcoming events</h2>
              <p style="margin:0.5rem 0 0;color:var(--hui-muted);font-size:0.875rem">
                Check back soon for new events!
              </p>
            </div>
          ) : null}

          {/* Latest News — clean title, formatted date, and 2-line excerpt */}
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
                  return (
                    <a
                      key={item.news_id}
                      href={item.news_url || "/news"}
                      target={item.news_url ? "_blank" : undefined}
                      rel={item.news_url ? "noopener noreferrer" : undefined}
                      mix={[cardOutlineStyles]}
                      style="display:flex;gap:1rem;padding:1rem;text-decoration:none;color:var(--hui-ink);align-items:flex-start"
                    >
                      {thumb ? (
                        <div style="width:8rem;height:6rem;flex-shrink:0;position:relative;overflow:hidden;background:var(--hui-elevated)">
                          <img
                            src={thumb}
                            alt=""
                            loading="lazy"
                            mix={[eventCoverImgStyles]}
                          />
                          <div mix={[eventCoverTintStyles]} />
                        </div>
                      ) : null}
                      <div style="display:flex;flex-direction:column;gap:0.25rem;min-width:0">
                        <div style="font-weight:600;font-size:0.95rem;line-height:1.35">
                          {item.news_title}
                        </div>
                        <div style="font-size:0.75rem;color:var(--hui-muted)">
                          {formatLongDate(item.published_at)}
                        </div>
                        {item.news_excerpt ? (
                          <p
                            mix={[clampTwoLinesStyles]}
                            style="margin:0.15rem 0 0;font-size:0.875rem;color:var(--hui-muted);line-height:1.45"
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
                <a href="/directory?kind=company" mix={[viewAllLinkStyles]}>
                  View all
                </a>
              </div>
              <div mix={[fourUpLogosStyles]}>
                {props.featuredCompanies.slice(0, 4).map((company) => (
                  <a
                    key={company.org_id}
                    href={`/directory/${company.org_slug}`}
                    mix={[logoTileLinkStyles]}
                  >
                    <OrgLogo
                      name={company.org_name}
                      logo={company.org_logo_r2_key}
                    />
                    <span style="font-size:0.8125rem;font-weight:500;text-align:center;line-height:1.3">
                      {company.org_name}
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
                      `/jobs?org=${encodeURIComponent(job.org_slug)}`
                    }
                    target={job.job_url ? "_blank" : undefined}
                    rel={job.job_url ? "noopener noreferrer" : undefined}
                    mix={[cardOutlineStyles, jobRowLinkStyles]}
                  >
                    <div style="display:flex;align-items:center;gap:1rem;min-width:0">
                      <OrgLogo
                        name={job.org_name || job.job_title}
                        logo={job.org_logo_r2_key}
                        size="sm"
                      />
                      <div style="display:flex;flex-direction:column;gap:0.15rem;min-width:0">
                        <span style="font-weight:600;font-size:0.9375rem">
                          {job.job_title}
                        </span>
                        <span style="font-size:0.8125rem;color:var(--hui-muted)">
                          {job.org_name}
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

        {/* Right Sidebar — clean Calendar + Stay Connected Subscribe CTA */}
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
              your calendar, RSS reader, or AI assistant.
            </p>
            <div style="display:flex;flex-direction:column;gap:0.45rem">
              <a href="/stay-connected#calendar" mix={[ctaRowLinkStyles]}>
                <span>Events Calendar</span>
                <span mix={[ctaBadgeStyles]}>.ics</span>
              </a>
              <a href="/stay-connected#rss" mix={[ctaRowLinkStyles]}>
                <span>RSS Feeds</span>
                <span mix={[ctaBadgeStyles]}>RSS</span>
              </a>
              <a href="/stay-connected#mcp" mix={[ctaMcpShineLinkStyles]}>
                <span>AI Assistant (MCP)</span>
                <span mix={[ctaMcpBadgeStyles]}>/mcp</span>
              </a>
            </div>
            <a
              href="/stay-connected#newsletter"
              mix={[footerLinkStyles]}
              style="font-size:0.75rem;text-decoration:none;display:inline-flex;align-items:center;justify-content:space-between;margin-top:0.15rem"
            >
              <span>Newsletter &amp; social coming soon</span>
              <span>→</span>
            </a>
          </div>
        </aside>
      </div>
    </HarbourShell>
  );
}

export interface HarbourJobsPageProps {
  jobs: readonly EnrichedHarbourJob[];
  partners: readonly EnrichedHarbourOrg[];
  organizations: readonly EnrichedHarbourOrg[];
  filters: {
    q?: string;
    affiliation?: string;
    org?: string;
    tag?: string;
  };
}

export function renderHarbourJobsPage(props: HarbourJobsPageProps): RemixNode {
  const orgById = new Map(props.organizations.map((o) => [o.org_id, o]));
  const grouped = new Map<
    string,
    {
      orgSlug: string;
      orgName: string;
      orgLogo: string | null;
      orgWebsite: string | null;
      jobs: EnrichedHarbourJob[];
    }
  >();

  for (const job of props.jobs) {
    const org = orgById.get(job.org_id);
    const key = job.org_id;
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = {
        orgSlug: job.org_slug || org?.org_slug || "",
        orgName: job.org_name || org?.org_name || "Employer",
        orgLogo: job.org_logo_r2_key ?? org?.org_logo_r2_key ?? null,
        orgWebsite: org?.org_website ?? null,
        jobs: [],
      };
      grouped.set(key, bucket);
    }
    bucket.jobs.push(job);
  }

  const companyGroups = Array.from(grouped.values()).toSorted((a, b) =>
    a.orgName.localeCompare(b.orgName),
  );

  const rssHref = buildQueryUrl("/rss/jobs.xml", {
    affiliation: props.filters.affiliation,
    org: props.filters.org,
    tag: props.filters.tag,
  });

  return (
    <HarbourShell title="Jobs — Silicon Harbour" active="jobs">
      <div style="display:flex;flex-direction:column;gap:1.5rem">
        <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:1rem">
          <div>
            <h1 mix={[pageTitleStyles]}>Jobs</h1>
            <p style="margin:0.25rem 0 0;color:var(--hui-muted);font-size:0.9375rem">
              {props.jobs.length} open position
              {props.jobs.length === 1 ? "" : "s"} across {companyGroups.length}{" "}
              compan{companyGroups.length === 1 ? "y" : "ies"} in Newfoundland
              and Labrador
            </p>
          </div>
          <a href={rssHref} mix={[footerLinkStyles]} style="font-size:0.875rem">
            RSS feed
          </a>
        </div>

        {/* Partner affiliation filter pills + search */}
        <div style="display:flex;flex-direction:column;gap:0.75rem">
          <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
            <a
              href={buildQueryUrl("/jobs", { q: props.filters.q })}
              mix={[
                chipLinkStyles,
                !props.filters.affiliation ? chipActiveStyles : undefined,
              ]}
            >
              All
            </a>
            {props.partners.map((partner) => (
              <a
                key={partner.org_id}
                href={buildQueryUrl("/jobs", {
                  affiliation: partner.org_slug,
                  q: props.filters.q,
                })}
                mix={[
                  chipLinkStyles,
                  props.filters.affiliation === partner.org_slug
                    ? chipActiveStyles
                    : undefined,
                ]}
              >
                {partner.org_name}
              </a>
            ))}
          </div>

          <form method="get" action="/jobs" mix={[searchBarStyles]}>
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
              placeholder="Search jobs, companies, departments..."
              style="flex:1 1 16rem;max-width:28rem"
            />
            <Button type="submit" variant="primary">
              Search
            </Button>
            {props.filters.q ||
            props.filters.affiliation ||
            props.filters.org ? (
              <a href="/jobs" mix={[chipLinkStyles]}>
                Clear
              </a>
            ) : null}
          </form>
        </div>

        {/* Company-grouped Job Cards (1:1 CompanyJobCard parity) */}
        {companyGroups.length > 0 ? (
          <div style="display:flex;flex-direction:column;gap:1.5rem">
            {companyGroups.map((group) => (
              <div
                key={group.orgSlug || group.orgName}
                mix={[cardStrongStyles]}
              >
                <div mix={[companyHeaderStyles]}>
                  <a
                    href={
                      group.orgSlug
                        ? `/directory/${group.orgSlug}`
                        : "/directory"
                    }
                    style="text-decoration:none"
                  >
                    <OrgLogo name={group.orgName} logo={group.orgLogo} />
                  </a>
                  <div style="flex:1;min-width:0">
                    <a
                      href={
                        group.orgSlug
                          ? `/directory/${group.orgSlug}`
                          : "/directory"
                      }
                      style="font-weight:600;font-size:1rem;color:var(--hui-ink);text-decoration:none"
                    >
                      {group.orgName}
                    </a>
                    <div style="font-size:0.8125rem;color:var(--hui-muted)">
                      {group.jobs.length} open position
                      {group.jobs.length === 1 ? "" : "s"}
                    </div>
                  </div>
                  {group.orgWebsite ? (
                    <a
                      href={group.orgWebsite}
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
                      href={job.job_url || "#"}
                      target={job.job_url ? "_blank" : undefined}
                      rel={job.job_url ? "noopener noreferrer" : undefined}
                      mix={[
                        jobRowLinkStyles,
                        idx > 0 ? dividerRowStyles : undefined,
                      ]}
                    >
                      <div style="display:flex;flex-direction:column;gap:0.2rem;min-width:0">
                        <span style="font-weight:500;font-size:0.95rem">
                          {job.job_title}
                        </span>
                        <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.8125rem;color:var(--hui-muted)">
                          {job.department ? (
                            <span>{job.department}</span>
                          ) : null}
                          <span>Posted {formatShortDate(job.posted_at)}</span>
                        </div>
                      </div>
                      <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
                        <WorkplaceBadge workplaceType={job.workplace_type} />
                        {job.tags.map((t) => (
                          <span key={t} mix={[tagPillStyles]}>
                            {t}
                          </span>
                        ))}
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div
            mix={[cardOutlineStyles]}
            style="padding:2.5rem;text-align:center"
          >
            <Text tone="muted">No matching jobs found.</Text>
          </div>
        )}
      </div>
    </HarbourShell>
  );
}

export interface HarbourEventsPageProps {
  events: readonly EnrichedHarbourEvent[];
  partners: readonly EnrichedHarbourOrg[];
  filters: {
    upcoming?: boolean;
    affiliation?: string;
    tag?: string;
  };
}

export function renderHarbourEventsPage(
  props: HarbourEventsPageProps,
): RemixNode {
  return (
    <HarbourShell title="Events — Silicon Harbour" active="events">
      <div mix={[twoColGridStyles]}>
        <div mix={[mainColStyles]}>
          <div style="display:flex;flex-direction:column;gap:1rem">
            <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:1rem">
              <div>
                <h1 mix={[pageTitleStyles]}>Events</h1>
                <p style="margin:0.25rem 0 0;color:var(--hui-muted);font-size:0.9375rem">
                  Tech meetups, talks, and community events in St. John&apos;s
                  &amp; NL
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
                href={buildQueryUrl("/events", {
                  upcoming: true,
                  affiliation: props.filters.affiliation,
                })}
                mix={[
                  chipLinkStyles,
                  props.filters.upcoming ? chipActiveStyles : undefined,
                ]}
              >
                Upcoming
              </a>
              <a
                href={buildQueryUrl("/events", {
                  affiliation: props.filters.affiliation,
                })}
                mix={[
                  chipLinkStyles,
                  !props.filters.upcoming ? chipActiveStyles : undefined,
                ]}
              >
                All
              </a>
              {props.partners.map((partner) => (
                <a
                  key={partner.org_id}
                  href={buildQueryUrl("/events", {
                    upcoming: props.filters.upcoming,
                    affiliation: partner.org_slug,
                  })}
                  mix={[
                    chipLinkStyles,
                    props.filters.affiliation === partner.org_slug
                      ? chipActiveStyles
                      : undefined,
                  ]}
                >
                  {partner.org_name}
                </a>
              ))}
            </div>
          </div>

          {props.events.length > 0 ? (
            <div mix={[twoUpCardsStyles]}>
              {props.events.map((ev) => (
                <EventTile key={ev.event_id} event={ev} />
              ))}
            </div>
          ) : (
            <div
              mix={[cardOutlineStyles]}
              style="padding:2.5rem;text-align:center"
            >
              <Text tone="muted">No events matched your filters.</Text>
            </div>
          )}
        </div>

        <aside mix={[sidebarStyles]}>
          <MiniCalendar events={props.events} />
        </aside>
      </div>
    </HarbourShell>
  );
}

export interface HarbourDirectoryPageProps {
  organizations: readonly EnrichedHarbourOrg[];
  partners: readonly EnrichedHarbourOrg[];
  people: readonly HarbourPersonRow[];
  projects: readonly HarbourProjectRow[];
  filters: {
    kind?: string;
    affiliation?: string;
    q?: string;
  };
}

export function renderHarbourDirectoryPage(
  props: HarbourDirectoryPageProps,
): RemixNode {
  return (
    <HarbourShell title="Directory — Silicon Harbour" active="directory">
      <div style="display:flex;flex-direction:column;gap:1.5rem">
        <div>
          <h1 mix={[pageTitleStyles]}>Directory</h1>
          <p style="margin:0.25rem 0 0;color:var(--hui-muted);font-size:0.9375rem">
            {props.organizations.length} organizations · {props.people.length}{" "}
            people
            {props.projects.length > 0
              ? ` · ${props.projects.length} projects`
              : ""}
          </p>
        </div>

        <div style="display:flex;flex-direction:column;gap:0.75rem">
          <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
            {ORG_KINDS.map((k) => (
              <a
                key={k.value || "all"}
                href={buildQueryUrl("/directory", {
                  kind: k.value || undefined,
                  affiliation: props.filters.affiliation,
                  q: props.filters.q,
                })}
                mix={[
                  chipLinkStyles,
                  (props.filters.kind ?? "") === k.value
                    ? chipActiveStyles
                    : undefined,
                ]}
              >
                {k.label}
              </a>
            ))}
          </div>

          {props.partners.length > 0 ? (
            <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
              <a
                href={buildQueryUrl("/directory", {
                  kind: props.filters.kind,
                  q: props.filters.q,
                })}
                mix={[
                  chipLinkStyles,
                  !props.filters.affiliation ? chipActiveStyles : undefined,
                ]}
              >
                All affiliations
              </a>
              {props.partners.map((partner) => (
                <a
                  key={partner.org_id}
                  href={buildQueryUrl("/directory", {
                    kind: props.filters.kind,
                    affiliation: partner.org_slug,
                    q: props.filters.q,
                  })}
                  mix={[
                    chipLinkStyles,
                    props.filters.affiliation === partner.org_slug
                      ? chipActiveStyles
                      : undefined,
                  ]}
                >
                  {partner.org_name}
                </a>
              ))}
            </div>
          ) : null}

          <form method="get" action="/directory" mix={[searchBarStyles]}>
            {props.filters.kind ? (
              <input type="hidden" name="kind" value={props.filters.kind} />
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
              value={props.filters.q ?? ""}
              placeholder="Search organizations, people, projects..."
              style="flex:1 1 16rem;max-width:28rem"
            />
            <Button type="submit" variant="primary">
              Search
            </Button>
          </form>
        </div>

        {/* Organizations Grid */}
        <section style="display:flex;flex-direction:column;gap:1rem">
          <h2 mix={[sectionHeadingStyles]}>
            Organizations ({props.organizations.length})
          </h2>
          {props.organizations.length > 0 ? (
            <div mix={[directoryGridStyles]}>
              {props.organizations.map((org) => (
                <a
                  key={org.org_id}
                  href={`/directory/${org.org_slug}`}
                  mix={[cardOutlineStyles]}
                  style="display:flex;gap:1rem;padding:1rem;text-decoration:none;color:var(--hui-ink);align-items:flex-start"
                >
                  <OrgLogo name={org.org_name} logo={org.org_logo_r2_key} />
                  <div style="display:flex;flex-direction:column;gap:0.25rem;min-width:0;flex:1">
                    <span style="font-weight:600;font-size:0.9375rem">
                      {org.org_name}
                    </span>
                    {org.org_description ? (
                      <span style="font-size:0.8125rem;color:var(--hui-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">
                        {cleanWikiText(org.org_description)}
                      </span>
                    ) : null}
                    <div style="display:flex;flex-wrap:wrap;gap:0.35rem;margin-top:0.25rem">
                      <span mix={[tagPillStyles]}>{org.org_kind}</span>
                      {org.affiliations.map((aff) => (
                        <span key={aff} mix={[tagPillStyles]}>
                          {aff}
                        </span>
                      ))}
                    </div>
                  </div>
                </a>
              ))}
            </div>
          ) : (
            <div
              mix={[cardOutlineStyles]}
              style="padding:2rem;text-align:center"
            >
              <Text tone="muted">No organizations found.</Text>
            </div>
          )}
        </section>

        {/* People */}
        {props.people.length > 0 ? (
          <section style="display:flex;flex-direction:column;gap:1rem">
            <h2 mix={[sectionHeadingStyles]}>People ({props.people.length})</h2>
            <div mix={[directoryGridStyles]}>
              {props.people.slice(0, 36).map((person) => {
                const personHref = normalizeExternalHref(person.person_website);
                return (
                  <div
                    key={person.person_id}
                    mix={[cardOutlineStyles]}
                    style="padding:1rem;display:flex;flex-direction:column;gap:0.25rem"
                  >
                    <div style="font-weight:600;font-size:0.9375rem">
                      {person.person_name}
                    </div>
                    {person.person_bio ? (
                      <div style="font-size:0.8125rem;color:var(--hui-muted)">
                        {cleanWikiText(person.person_bio)}
                      </div>
                    ) : null}
                    {personHref ? (
                      <a
                        href={personHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        mix={[footerLinkStyles]}
                        style="font-size:0.75rem"
                      >
                        {person.person_website}
                      </a>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Projects */}
        {props.projects.length > 0 ? (
          <section style="display:flex;flex-direction:column;gap:1rem">
            <h2 mix={[sectionHeadingStyles]}>
              Projects ({props.projects.length})
            </h2>
            <div mix={[directoryGridStyles]}>
              {props.projects.map((proj) => (
                <div
                  key={proj.project_id}
                  mix={[cardOutlineStyles]}
                  style="padding:1rem;display:flex;flex-direction:column;gap:0.25rem"
                >
                  <div style="font-weight:600;font-size:0.9375rem">
                    {proj.project_name}
                  </div>
                  {proj.project_description ? (
                    <div style="font-size:0.8125rem;color:var(--hui-muted)">
                      {proj.project_description}
                    </div>
                  ) : null}
                  {proj.project_url ? (
                    <a
                      href={proj.project_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      mix={[footerLinkStyles]}
                      style="font-size:0.75rem"
                    >
                      {proj.project_url}
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </HarbourShell>
  );
}

export function renderHarbourOrgDetailPage(props: {
  org: EnrichedHarbourOrg;
  jobs: readonly EnrichedHarbourJob[];
  events: readonly EnrichedHarbourEvent[];
}): RemixNode {
  return (
    <HarbourShell
      title={`${props.org.org_name} — Silicon Harbour`}
      active="directory"
    >
      <div style="display:flex;flex-direction:column;gap:1.5rem">
        <div>
          <a
            href="/directory"
            mix={[footerLinkStyles]}
            style="font-size:0.875rem"
          >
            ← Back to Directory
          </a>
        </div>

        <div
          mix={[cardStrongStyles]}
          style="padding:1.5rem;display:flex;flex-wrap:wrap;gap:1.5rem;align-items:flex-start"
        >
          <OrgLogo name={props.org.org_name} logo={props.org.org_logo_r2_key} />
          <div style="flex:1;min-width:16rem;display:flex;flex-direction:column;gap:0.5rem">
            <h1 mix={[pageTitleStyles]}>{props.org.org_name}</h1>
            <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
              <span mix={[tagPillStyles]}>{props.org.org_kind}</span>
              {props.org.affiliations.map((aff) => (
                <a
                  key={aff}
                  href={`/directory?affiliation=${encodeURIComponent(aff)}`}
                  mix={[tagPillStyles]}
                >
                  {aff}
                </a>
              ))}
            </div>
            {props.org.org_description ? (
              <p style="margin:0.5rem 0 0;color:var(--hui-muted);max-width:48rem;white-space:pre-line">
                {cleanWikiText(props.org.org_description)}
              </p>
            ) : null}
            {normalizeExternalHref(props.org.org_website) ? (
              <div style="margin-top:0.5rem">
                <a
                  href={normalizeExternalHref(props.org.org_website)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[chipLinkStyles]}
                >
                  Visit website ↗
                </a>
              </div>
            ) : null}
          </div>
        </div>

        {props.jobs.length > 0 ? (
          <section style="display:flex;flex-direction:column;gap:0.75rem">
            <h2 mix={[sectionHeadingStyles]}>
              Open Jobs ({props.jobs.length})
            </h2>
            <div mix={[cardStrongStyles]}>
              {props.jobs.map((job, idx) => (
                <a
                  key={job.job_id}
                  href={job.job_url || "#"}
                  target={job.job_url ? "_blank" : undefined}
                  rel={job.job_url ? "noopener noreferrer" : undefined}
                  mix={[
                    jobRowLinkStyles,
                    idx > 0 ? dividerRowStyles : undefined,
                  ]}
                >
                  <div>
                    <div style="font-weight:500">{job.job_title}</div>
                    <div style="font-size:0.8125rem;color:var(--hui-muted)">
                      Posted {formatShortDate(job.posted_at)}
                    </div>
                  </div>
                  <WorkplaceBadge workplaceType={job.workplace_type} />
                </a>
              ))}
            </div>
          </section>
        ) : null}

        {props.events.length > 0 ? (
          <section style="display:flex;flex-direction:column;gap:0.75rem">
            <h2 mix={[sectionHeadingStyles]}>Events ({props.events.length})</h2>
            <div mix={[twoUpCardsStyles]}>
              {props.events.map((ev) => (
                <EventTile key={ev.event_id} event={ev} />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </HarbourShell>
  );
}

export function renderHarbourEventDetailPage(props: {
  event: EnrichedHarbourEvent;
}): RemixNode {
  const cover = resolveImageSrc(props.event.cover_r2_key);
  return (
    <HarbourShell
      title={`${props.event.event_title} — Silicon Harbour`}
      active="events"
    >
      <div style="display:flex;flex-direction:column;gap:1.5rem">
        <div>
          <a href="/events" mix={[footerLinkStyles]} style="font-size:0.875rem">
            ← Back to Events
          </a>
        </div>
        <article
          mix={[cardStrongStyles]}
          style="overflow:hidden;max-width:48rem"
        >
          {cover ? (
            <div mix={[eventCoverWrapStyles]}>
              <img
                src={cover}
                alt={props.event.event_title}
                mix={[eventCoverImgStyles]}
              />
              <div mix={[eventCoverTintStyles]} />
            </div>
          ) : null}
          <div style="padding:1.5rem;display:flex;flex-direction:column;gap:0.75rem">
            <h1 mix={[pageTitleStyles]}>{props.event.event_title}</h1>
            <div style="display:flex;flex-wrap:wrap;gap:1rem;font-size:0.9375rem;color:var(--hui-muted)">
              <span>{formatEventDateTime(props.event.starts_at)}</span>
              {props.event.event_location ? (
                <span>{props.event.event_location}</span>
              ) : null}
              {props.event.organizer_name ? (
                <a
                  href={
                    props.event.organizer_slug
                      ? `/directory/${props.event.organizer_slug}`
                      : "/directory"
                  }
                  mix={[footerLinkStyles]}
                >
                  {props.event.organizer_name}
                </a>
              ) : null}
            </div>
            {props.event.event_url ? (
              <div style="margin-top:0.5rem">
                <a
                  href={props.event.event_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[chipLinkStyles, chipActiveStyles]}
                >
                  Event link ↗
                </a>
              </div>
            ) : null}
          </div>
        </article>
      </div>
    </HarbourShell>
  );
}

export interface HarbourNewsPageProps {
  items: readonly EnrichedHarbourNews[];
  partners: readonly EnrichedHarbourOrg[];
  availableKinds?: readonly string[];
  filters: {
    affiliation?: string;
    kind?: string;
    tag?: string;
  };
}

export function renderHarbourNewsPage(props: HarbourNewsPageProps): RemixNode {
  return (
    <HarbourShell title="News — Silicon Harbour" active="news">
      <div style="display:flex;flex-direction:column;gap:1.5rem">
        <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:1rem">
          <div>
            <h1 mix={[pageTitleStyles]}>News</h1>
            <p style="margin:0.25rem 0 0;color:var(--hui-muted);font-size:0.9375rem">
              Announcements and stories from the Newfoundland and Labrador tech
              community
            </p>
          </div>
          <a
            href="/rss/news.xml"
            mix={[footerLinkStyles]}
            style="font-size:0.875rem"
          >
            RSS feed
          </a>
        </div>

        {props.items.length > 0 ? (
          <div style="display:flex;flex-direction:column;gap:0.75rem">
            {props.items.map((item) => (
              <a
                key={item.news_id}
                href={item.news_url || "#"}
                target={item.news_url ? "_blank" : undefined}
                rel={item.news_url ? "noopener noreferrer" : undefined}
                mix={[cardOutlineStyles]}
                style="padding:1rem;display:flex;flex-direction:column;gap:0.35rem;text-decoration:none;color:var(--hui-ink)"
              >
                <div style="font-weight:600;font-size:1rem">
                  {item.news_title}
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.8125rem;color:var(--hui-muted)">
                  <span>{formatShortDate(item.published_at)}</span>
                  <span mix={[tagPillStyles]}>{item.news_kind}</span>
                  {item.org_name ? <span>{item.org_name}</span> : null}
                </div>
              </a>
            ))}
          </div>
        ) : (
          <div
            mix={[cardOutlineStyles]}
            style="padding:2.5rem;text-align:center"
          >
            <Text tone="muted">No news items yet.</Text>
          </div>
        )}
      </div>
    </HarbourShell>
  );
}

export function renderHarbourAboutPage(): RemixNode {
  return (
    <HarbourShell title="About — Silicon Harbour" active="about">
      <div style="max-width:48rem;margin:0 auto;display:flex;flex-direction:column;gap:1.5rem">
        <div style="display:flex;flex-direction:column;gap:0.75rem">
          <h1 mix={[pageTitleStyles]}>About siliconharbour.dev</h1>
          <p style="margin:0;font-size:1.05rem;color:var(--hui-muted);line-height:1.6">
            A community directory for the tech scene in St. John&apos;s,
            Newfoundland &amp; Labrador — tracking local events, companies,
            groups, open jobs, and news in one place.
          </p>
          <p style="margin:0;font-size:0.9375rem;color:var(--hui-muted);line-height:1.6">
            Created by{" "}
            <a
              href="https://jackharrhy.dev/"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              Jack Harrhy
            </a>
            . Want to add an event, suggest a correction, or remove a listing?
            Reach out via{" "}
            <a
              href="https://jackharrhy.dev/"
              target="_blank"
              rel="noopener noreferrer"
              mix={[footerLinkStyles]}
            >
              jackharrhy.dev
            </a>{" "}
            or{" "}
            <a href="mailto:hello@siliconharbour.dev" mix={[footerLinkStyles]}>
              hello@siliconharbour.dev
            </a>
            .
          </p>
        </div>

        {/* AI Usage & Formal Verification — expandable with inline Lean-generated Mermaid SVGs */}
        <section style="display:flex;flex-direction:column;gap:0.75rem">
          <details open mix={[detailsCardStyles]}>
            <summary mix={[detailsSummaryStyles]}>
              AI Usage &amp; Lean 4 Formalization
            </summary>
            <div mix={[detailsBodyStyles]}>
              <p style="margin:0">
                <strong style="color:var(--hui-ink)">The old site:</strong>{" "}
                Originally authored with OpenCode and Claude Opus 4.5 — CRUD is
                solved, so AI handled the boilerplate while all community copy
                and curation stayed human-written.
              </p>
              <p style="margin:0">
                <strong style="color:var(--hui-ink)">The new site:</strong>{" "}
                Still built with AI assistance, but anchored by machine-checked
                proofs. Everything now lives inside a single Cloudflare SQLite
                Durable Object (<code style="font-size:0.85em">HarbourOrb</code>
                ) whose entire{" "}
                <strong style="color:var(--hui-ink)">
                  {HARBOUR_FORMAL_STATS.tableCount}-table BCNF schema
                </strong>{" "}
                ({HARBOUR_FORMAL_STATS.relationCount} typed relations),{" "}
                <strong style="color:var(--hui-ink)">
                  mini-Zanzibar ReBAC
                </strong>{" "}
                permissions,{" "}
                <strong style="color:var(--hui-ink)">
                  {HARBOUR_FORMAL_STATS.mutationCount} audited mutations
                </strong>
                , and{" "}
                <strong style="color:var(--hui-ink)">
                  {HARBOUR_FORMAL_STATS.jobStateCount}-state job moderation
                  machine
                </strong>{" "}
                are formalized and verified in pure{" "}
                <strong style="color:var(--hui-ink)">Lean 4</strong> (zero{" "}
                <code style="font-size:0.85em">sorry</code>s). Drizzle schemas,
                runtime guards, and the diagrams below are emitted straight from
                Lean.
              </p>

              <details open mix={[detailsCardStyles]}>
                <summary mix={[detailsSummaryStyles]}>
                  Job Moderation State Machine (
                  {HARBOUR_FORMAL_STATS.jobStateCount} states ·{" "}
                  {HARBOUR_FORMAL_STATS.jobTransitionCount} transitions)
                </summary>
                <div mix={[detailsBodyStyles]}>
                  <div
                    mix={[diagramFrameStyles, diagramFitSvgStyles]}
                    innerHTML={unsafeHTML(HARBOUR_JOB_MACHINE_SVG)}
                  />
                </div>
              </details>

              <details mix={[detailsCardStyles]}>
                <summary mix={[detailsSummaryStyles]}>
                  Database ER Diagram ({HARBOUR_FORMAL_STATS.tableCount} BCNF
                  tables · {HARBOUR_FORMAL_STATS.relationCount} relations)
                </summary>
                <div mix={[detailsBodyStyles]}>
                  <p style="margin:0;font-size:0.8125rem">
                    Extracted directly from{" "}
                    <code style="font-size:0.9em">
                      formal/HarrhyFormal/Data/Harbour.lean
                    </code>{" "}
                    — scroll horizontally to inspect all{" "}
                    {HARBOUR_FORMAL_STATS.tableCount} tables.
                  </p>
                  <div
                    mix={[diagramFrameStyles]}
                    innerHTML={unsafeHTML(HARBOUR_ER_SVG)}
                  />
                </div>
              </details>
            </div>
          </details>
        </section>

        {/* Frequently Asked Questions — compact expandable sections */}
        <section style="display:flex;flex-direction:column;gap:0.75rem">
          <h2 mix={[sectionHeadingStyles]}>Frequently Asked Questions</h2>

          <details mix={[detailsCardStyles]}>
            <summary mix={[detailsSummaryStyles]}>Who is this for?</summary>
            <div mix={[detailsBodyStyles]}>
              <p style="margin:0">
                Primarily{" "}
                <strong style="color:var(--hui-ink)">
                  developers and builders
                </strong>{" "}
                — software engineers, web devs, data scientists, DevOps folks,
                and designers who code. Everyone in the local ecosystem is
                welcome, but the focus leans toward building software over
                pitching decks.
              </p>
            </div>
          </details>

          <details mix={[detailsCardStyles]}>
            <summary mix={[detailsSummaryStyles]}>Why does this exist?</summary>
            <div mix={[detailsBodyStyles]}>
              <p style="margin:0">
                Local events and jobs are scattered across Meetup, LinkedIn,
                Discord, and company career pages. Silicon Harbour pulls them
                into one hub — plus{" "}
                <a href="/stay-connected" mix={[footerLinkStyles]}>
                  calendar, RSS, JSON API, and MCP feeds
                </a>{" "}
                — so you don&apos;t have to be chronically online to know
                what&apos;s on the go.
              </p>
            </div>
          </details>

          <details mix={[detailsCardStyles]}>
            <summary mix={[detailsSummaryStyles]}>
              Who built this &amp; how is it maintained?
            </summary>
            <div mix={[detailsBodyStyles]}>
              <p style="margin:0">
                Launched by{" "}
                <a
                  href="https://jackharrhy.dev/"
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[footerLinkStyles]}
                >
                  Jack Harrhy
                </a>{" "}
                with the long-term goal of low-maintenance community moderation
                (delegated per-org editors and trusted moderators backed by
                Zanzibar ReBAC) rather than a single forever-BDFL.
              </p>
            </div>
          </details>

          <details mix={[detailsCardStyles]}>
            <summary mix={[detailsSummaryStyles]}>
              How can I add or remove a listing?
            </summary>
            <div mix={[detailsBodyStyles]}>
              <p style="margin:0">
                Email{" "}
                <a
                  href="mailto:hello@siliconharbour.dev"
                  mix={[footerLinkStyles]}
                >
                  hello@siliconharbour.dev
                </a>{" "}
                with your company, event, or group details (name, description,
                website, logo, links). We curate for quality and reserve the
                right to say no — and if you ever want a listing removed, just
                email and we&apos;ll take it down promptly, no questions asked.
              </p>
            </div>
          </details>

          <details mix={[detailsCardStyles]}>
            <summary mix={[detailsSummaryStyles]}>
              Is this affiliated with TechNL, Genesis, or another organization?
            </summary>
            <div mix={[detailsBodyStyles]}>
              <p style="margin:0">
                No — this is an independent community project. We track
                affiliations with local organizations like TechNL, Genesis, and
                Bounce with attribution, but we&apos;re not officially
                affiliated with any of them.
              </p>
            </div>
          </details>

          <details mix={[detailsCardStyles]}>
            <summary mix={[detailsSummaryStyles]}>
              Is it open source &amp; how is it funded?
            </summary>
            <div mix={[detailsBodyStyles]}>
              <p style="margin:0">
                Open source on{" "}
                <a
                  href="https://github.com/jackharrhy/harrhy"
                  target="_blank"
                  rel="noopener noreferrer"
                  mix={[footerLinkStyles]}
                >
                  GitHub
                </a>
                . Currently self-funded as a personal project with no ads or
                paid listings, with room for light, curated community
                sponsorships down the road.
              </p>
            </div>
          </details>
        </section>
      </div>
    </HarbourShell>
  );
}

function FeedUrlCard(
  handle: Handle<{
    label?: string;
    url: string;
    href: string;
    action?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <div mix={[urlCardStyles]}>
        {props.label ? (
          <span style="font-size:0.8125rem;font-weight:600;color:var(--hui-ink);flex-shrink:0">
            {props.label}
          </span>
        ) : null}
        <code mix={[urlCodeStyles]}>{props.url}</code>
        <a
          href={props.href}
          mix={[chipLinkStyles, chipActiveStyles]}
          style="font-size:0.8125rem;padding:0.35rem 0.75rem"
        >
          {props.action ?? "Open"}
        </a>
      </div>
    );
  };
}

export function renderHarbourStayConnectedPage(): RemixNode {
  const siteUrl = "https://siliconharbour.dev";
  return (
    <HarbourShell
      title="Stay Connected — Silicon Harbour"
      active="stay-connected"
    >
      <div style="max-width:44rem;margin:0 auto;display:flex;flex-direction:column;gap:1.25rem">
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
          <FeedUrlCard
            url={`${siteUrl}/calendar.ics`}
            href="/calendar.ics"
            action="Open .ics"
          />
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
          style="display:flex;flex-direction:column;gap:0.75rem"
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
            <h3 mix={[proseSubheadingStyles]}>Events</h3>
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
              Just meetups, talks, and other tech events.
            </p>
            <FeedUrlCard
              url={`${siteUrl}/rss/events.xml`}
              href="/rss/events.xml"
            />
          </div>

          <div style="display:flex;flex-direction:column;gap:0.4rem">
            <h3 mix={[proseSubheadingStyles]}>News</h3>
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
              News and updates from the local community.
            </p>
            <FeedUrlCard url={`${siteUrl}/rss/news.xml`} href="/rss/news.xml" />
          </div>

          <div style="display:flex;flex-direction:column;gap:0.4rem">
            <h3 mix={[proseSubheadingStyles]}>Jobs</h3>
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
              Job postings from tech companies in NL.
            </p>
            <FeedUrlCard url={`${siteUrl}/rss/jobs.xml`} href="/rss/jobs.xml" />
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
          <FeedUrlCard
            label="MCP endpoint"
            url={`${siteUrl}/mcp`}
            href="/mcp"
            action="Inspect"
          />
          <p style="margin:0;font-size:0.875rem;color:var(--hui-muted);line-height:1.6">
            Public search and read tools work without signing in. OAuth is
            optional and unlocks administrative tools for authorized accounts.
            You can also browse the{" "}
            <a href="/api" mix={[footerLinkStyles]}>
              JSON API
            </a>{" "}
            or{" "}
            <a href="/llms.txt" mix={[footerLinkStyles]}>
              /llms.txt
            </a>{" "}
            directory guide.
          </p>
        </section>

        {/* Newsletter — Sneak Preview */}
        <section
          id="newsletter"
          style="display:flex;flex-direction:column;gap:0.75rem"
        >
          <h2 mix={[proseHeadingStyles]}>Newsletter</h2>
          <div mix={[comingSoonBoxStyles]}>
            <div style="font-weight:600;font-size:0.9375rem;color:var(--hui-ink)">
              Coming soon
            </div>
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
              A hand-written digest of local tech news, upcoming events, and
              open jobs in St. John&apos;s and across NL.
            </p>
          </div>
        </section>

        {/* Social Media — Sneak Preview */}
        <section
          id="social"
          style="display:flex;flex-direction:column;gap:0.75rem"
        >
          <h2 mix={[proseHeadingStyles]}>Social Media</h2>
          <div mix={[comingSoonBoxStyles]}>
            <div style="font-weight:600;font-size:0.9375rem;color:var(--hui-ink)">
              Coming soon
            </div>
            <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
              Bluesky / ATProto &amp; community social feeds are on the way.
            </p>
          </div>
        </section>
      </div>
    </HarbourShell>
  );
}
