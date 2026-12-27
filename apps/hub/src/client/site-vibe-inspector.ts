import {
  parseSiteThemeTokens,
  type SiteThemeBorders,
  type SiteThemeDensity,
  type SiteThemeFontPair,
  type SiteThemePageWidth,
  type SiteThemePreset,
  type SiteThemeRadius,
  type SiteThemeTokens,
} from "@harrhy/ui/theme";
import type { SiteVibeViewport } from "../views/teacms/vibe-panel.tsx";

export function updateSiteThemeToken(
  current: SiteThemeTokens,
  key: keyof SiteThemeTokens,
  rawVal: string,
): SiteThemeTokens {
  const next: SiteThemeTokens = { ...current };
  if (!rawVal) {
    delete next[key];
  } else if (key === "preset") {
    next.preset = rawVal as SiteThemePreset;
  } else if (key === "fontPair") {
    next.fontPair = rawVal as SiteThemeFontPair;
  } else if (key === "radius") {
    next.radius = rawVal as SiteThemeRadius;
  } else if (key === "borders") {
    next.borders = rawVal as SiteThemeBorders;
  } else if (key === "density") {
    next.density = rawVal as SiteThemeDensity;
  } else if (key === "pageWidth") {
    next.pageWidth = rawVal as SiteThemePageWidth;
  } else if (
    key === "accent" ||
    key === "canvas" ||
    key === "surface" ||
    key === "ink"
  ) {
    next[key] = rawVal;
  }
  return parseSiteThemeTokens(next);
}

export function viewportPreviewStyle(
  viewport: SiteVibeViewport,
): Record<string, string> {
  if (viewport === "mobile") {
    return { maxWidth: "390px", marginInline: "auto" };
  }
  if (viewport === "tablet") {
    return { maxWidth: "768px", marginInline: "auto" };
  }
  return {};
}
