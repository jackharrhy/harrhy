import { createBrandUrlHelpers } from "@harrhy/ui/brand-tile";
import {
  SITE_BRAND_IDS,
  SITE_BRANDS,
  type Brand,
  type SiteBrandId,
} from "./brand.gen.ts";

export { SITE_BRANDS, type Brand, type SiteBrandId };

export const {
  brandOrigin,
  brandHref,
  brandDomain,
  currentDomainLabel,
  buildDomainSwitcherItems,
} = createBrandUrlHelpers(SITE_BRANDS, SITE_BRAND_IDS);
