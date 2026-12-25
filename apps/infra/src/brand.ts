import { createBrandUrlHelpers } from "@harrhy/ui/brand-tile";
import { SITE_BRANDS, type Brand, type SiteBrandId } from "./brand.gen.ts";

export { SITE_BRANDS, type Brand, type SiteBrandId };

export const DOMAIN_SWITCHER_BRAND_IDS: readonly SiteBrandId[] = [
  "infra",
  "app:cms",
  "hub:lists",
  "hub:plow",
  "hub:siliconharbour",
  "hub:fourm",
  "app:ui",
  "app:auth",
  "hub:jack",
  "hub:andrew",
  "hub:luke",
];

export const {
  brandOrigin,
  brandHref,
  brandDomain,
  currentDomainLabel,
  buildDomainSwitcherItems,
} = createBrandUrlHelpers(SITE_BRANDS, DOMAIN_SWITCHER_BRAND_IDS);
