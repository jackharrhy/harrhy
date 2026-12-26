import { createBrandUrlHelpers } from "@harrhy/ui/brand-tile";
import {
  SITE_BRAND_IDS,
  SITE_BRANDS,
  type SiteBrandId,
} from "@harrhy/orbit/brand";

export { type SiteBrandId };

export const { brandDomain, currentDomainLabel, buildDomainSwitcherItems } =
  createBrandUrlHelpers(SITE_BRANDS, SITE_BRAND_IDS);
