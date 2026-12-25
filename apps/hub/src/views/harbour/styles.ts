import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

// =============================================================================
// Styles — 1:1 siliconharbour.dev visual identity painted in @harrhy/ui tokens
// =============================================================================

export const shellBodyStyles = css({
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

export const headerBarStyles = css({
  borderBottom: `1px solid color-mix(in oklab, ${tokens.border} 50%, transparent)`,
  background: tokens.surface,
});

export const headerInnerStyles = css({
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

export const brandLinkStyles = css({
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

export const brandLogoStyles = css({
  height: "2rem",
  width: "auto",
  maxWidth: "8rem",
  objectFit: "contain",
  display: "block",
});

export const navListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(2),
});

export const navLinkStyles = css({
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

export const navLinkActiveStyles = css({
  color: tokens.ink,
  fontWeight: 500,
  textDecorationColor: tokens.accent,
});

export const mainStyles = css({
  flex: "1 0 auto",
  width: "min(72rem, 100%)",
  margin: "0 auto",
  padding: `${space(3)} ${space(2)} ${space(6)}`,
  boxSizing: "border-box",
});

export const twoColGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr)",
  gap: space(4),
  alignItems: "start",
  "@media (max-width: 960px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

export const mainColStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(4),
  minWidth: 0,
});

export const sidebarStyles = css({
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

export const sectionHeaderStyles = css({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: space(2),
});

export const sectionHeadingStyles = css({
  margin: 0,
  fontSize: "1.125rem",
  fontWeight: 600,
  color: tokens.ink,
  letterSpacing: "-0.01em",
});

export const pageTitleStyles = css({
  margin: 0,
  fontSize: "1.875rem",
  fontWeight: 700,
  color: tokens.ink,
  letterSpacing: "-0.02em",
  lineHeight: 1.15,
});

export const viewAllLinkStyles = css({
  fontSize: "0.875rem",
  color: tokens.muted,
  textDecoration: "none",
  "&:hover": {
    color: tokens.ink,
    textDecoration: "underline",
  },
});

export const cardOutlineStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  transition: "border-color 120ms ease, background 120ms ease",
  "&:hover": {
    borderColor: tokens.border,
  },
});

export const cardStrongStyles = css({
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
});

export const twoUpCardsStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(2),
  alignItems: "start",
  "@media (max-width: 640px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

export const fourUpLogosStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: space(2),
  "@media (max-width: 640px)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
});

export const logoTileLinkStyles = css({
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

export const logoBoxLgStyles = css({
  width: "5rem",
  height: "5rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

export const avatarBoxLgStyles = css({
  width: "6rem",
  height: "6rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

export const logoBoxMdStyles = css({
  width: "3rem",
  height: "3rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

export const logoBoxBorderedMdStyles = css({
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

export const logoBoxSmStyles = css({
  width: "2.5rem",
  height: "2.5rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: tokens.surface,
});

export const logoImgStyles = css({
  width: "100%",
  height: "100%",
  objectFit: "contain",
  display: "block",
});

export const avatarImgStyles = css({
  width: "100%",
  height: "100%",
  objectFit: "cover",
  display: "block",
});

export const logoFallbackStyles = css({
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

export const featuredListWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(2),
  maxWidth: "75%",
  "@media (max-width: 720px)": {
    maxWidth: "100%",
  },
});

export const featuredEventCardStyles = css({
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

export const bannerCoverWrapStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "3 / 1",
  overflow: "hidden",
  background: tokens.elevated,
});

export const videoCoverWrapStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "16 / 9",
  overflow: "hidden",
  background: tokens.elevated,
});

export const featuredInsetBodyStyles = css({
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

export const eventCardLinkStyles = css({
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

export const eventCardWithCoverStyles = css({
  paddingBottom: space(1.5),
});

export const eventInsetBoxStyles = css({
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

export const cardStackStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  minWidth: 0,
  position: "relative",
  paddingBottom: "6px",
  paddingRight: "6px",
});

export const cardStackBackStyles = css({
  position: "absolute",
  inset: "6px 0 0 6px",
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 50%, transparent)`,
  pointerEvents: "none",
});

export const cardStackMiddleStyles = css({
  position: "absolute",
  inset: "3px",
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 70%, transparent)`,
  pointerEvents: "none",
});

export const recurringCardLinkStyles = css({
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

export const eventIconBoxStyles = css({
  width: "3.5rem",
  height: "3.5rem",
  flexShrink: 0,
  overflow: "hidden",
  background: tokens.surface,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

export const compactIconBoxStyles = css({
  width: "2.5rem",
  height: "2.5rem",
  flexShrink: 0,
  overflow: "hidden",
  background: tokens.surface,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

export const clampTwoLinesStyles = css({
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

export const clampThreeLinesStyles = css({
  display: "-webkit-box",
  WebkitLineClamp: 3,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

export const truncateLineStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const eventCoverImgStyles = css({
  width: "100%",
  height: "100%",
  objectFit: "cover",
  display: "block",
});

export const eventCoverTintStyles = css({
  position: "absolute",
  inset: 0,
  background: `color-mix(in oklab, ${tokens.border} 15%, transparent)`,
  pointerEvents: "none",
  transition: "opacity 150ms ease",
  "a:hover &": {
    opacity: 0,
  },
});

export const eventCardBodyStyles = css({
  padding: space(2),
  display: "flex",
  flexDirection: "column",
  gap: space(1),
});

export const jobRowLinkStyles = css({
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

export const companyHeaderStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(2),
  padding: space(2),
  background: tokens.elevated,
  borderBottom: `1px solid ${tokens.border}`,
});

export const dividerRowStyles = css({
  borderTop: `1px solid color-mix(in oklab, ${tokens.border} 40%, transparent)`,
});

export const chipLinkStyles = css({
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

export const chipActiveStyles = css({
  background: tokens.accent,
  color: tokens.onAccent,
  borderColor: tokens.accent,
  "&:hover": {
    background: tokens.ink,
    color: tokens.onAccent,
  },
});

export const primaryCtaButtonStyles = css({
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

export const secondaryCtaButtonStyles = css({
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

export const tagPillStyles = css({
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

export const activeGreenPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#dcfce7",
  color: "#15803d",
  flexShrink: 0,
});

export const remotePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#f3e8ff",
  color: "#6b21a8",
});

export const hybridPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#ffedd5",
  color: "#9a3412",
});

export const onsitePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.15rem 0.5rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  background: "#dbeafe",
  color: "#1d4ed8",
});

export const calendarBoxStyles = css({
  background: tokens.surface,
  padding: space(2),
  width: "100%",
  maxWidth: "23rem",
  boxSizing: "border-box",
});

export const calendarBorderedWrapStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  width: "100%",
  maxWidth: "23rem",
  boxSizing: "border-box",
});

export const calendarHeaderGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
  marginBottom: space(1),
  textAlign: "center",
  fontSize: "0.75rem",
  fontWeight: 500,
  color: tokens.muted,
});

export const calendarDaysGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
  columnGap: "0",
  rowGap: "0.25rem",
  textAlign: "center",
});

export const calendarNavBtnStyles = css({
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

export const calendarCellBaseStyles = css({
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

export const calendarCellClickableStyles = css({
  cursor: "pointer",
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

export const ctaBoxStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
  padding: space(2),
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
});

export const urlCardStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1.25),
  padding: `${space(1.25)} ${space(1.5)}`,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
});

export const urlCodeStyles = css({
  flex: "1 1 14rem",
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "0.8125rem",
  fontFamily: tokens.font.mono,
  color: tokens.ink,
});

export const comingSoonBoxStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  background: tokens.elevated,
  padding: `${space(2.5)} ${space(2)}`,
  textAlign: "center",
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
});

export const detailsCardStyles = css({
  border: `1px solid color-mix(in oklab, ${tokens.border} 60%, transparent)`,
  background: tokens.surface,
  "&[open]": {
    borderColor: tokens.border,
  },
});

export const detailsSummaryStyles = css({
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

export const detailsBodyStyles = css({
  padding: `0 ${space(2)} ${space(2)}`,
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
  color: tokens.muted,
  fontSize: "0.9375rem",
  lineHeight: 1.6,
});

export const diagramFrameStyles = css({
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

export const diagramFitSvgStyles = css({
  "& svg": {
    maxWidth: "100%",
  },
});

export const proseHeadingStyles = css({
  margin: `${space(1.5)} 0 0`,
  fontSize: "1.25rem",
  fontWeight: 600,
  color: tokens.ink,
  letterSpacing: "-0.01em",
  scrollMarginTop: "2rem",
});

export const proseSubheadingStyles = css({
  margin: `${space(0.75)} 0 0`,
  fontSize: "0.95rem",
  fontWeight: 600,
  color: tokens.ink,
});

export const proseContainerStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  fontSize: "0.95rem",
  lineHeight: 1.65,
  color: tokens.ink,
});

export const footerStyles = css({
  borderTop: `1px solid color-mix(in oklab, ${tokens.border} 50%, transparent)`,
  padding: `${space(4)} ${space(2)}`,
  background: tokens.surface,
});

export const footerInnerStyles = css({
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

export const footerLinkGroupStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(2),
});

export const footerLinkStyles = css({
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

export const inlineWikiLinkStyles = css({
  color: tokens.ink,
  fontWeight: 500,
  textDecoration: "underline",
  textDecorationColor: `color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  textUnderlineOffset: "2px",
  "&:hover": {
    textDecorationColor: tokens.accent,
  },
});

export const searchBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1),
});

export const jobsCompanyPickerStyles = css({
  width: "auto",
  minWidth: "14rem",
  flex: "0 1 16rem",
});

export const directoryGridStyles = css({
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

export const directoryTabBarStyles = css({
  display: "flex",
  gap: space(0.5),
  borderBottom: `1px solid ${tokens.border}`,
  overflowX: "auto",
});

export const directoryTabStyles = css({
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

export const directoryTabActiveStyles = css({
  color: tokens.ink,
  borderBottomColor: tokens.accent,
});

export const directoryCardStyles = css({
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

export const personCardStyles = css({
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

export const directoryLogoBoxStyles = css({
  width: "4rem",
  height: "4rem",
  flexShrink: 0,
  overflow: "hidden",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.surface,
});

export const techGridStyles = css({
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

export const techCardStyles = css({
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

export const techChipCompactStyles = css({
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

export const techCategoryGroupChipStyles = css({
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

export const techMonogramStyles = css({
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

export const techMiniLogoStyles = css({
  width: "1.25rem",
  height: "1.25rem",
  padding: "1px",
  objectFit: "contain",
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 45%, transparent)`,
});

export const techChipSplitWrapStyles = css({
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

export const techChipMainLinkStyles = css({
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

export const techChipSourceBtnStyles = css({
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

export const newsHeroCardStyles = css({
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

export const newsHeroGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(3),
  "@media (max-width: 720px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

export const newsSubHeroCardStyles = css({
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

export const newsRowLinkStyles = css({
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

export const newsThumbWrapStyles = css({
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

export const newsEntityLogoTileStyles = css({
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

export const newsFallbackTileStyles = css({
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

export const codePreStyles = css({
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

export const apiTableStyles = css({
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
