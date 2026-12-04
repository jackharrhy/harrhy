/**
 * Custom Job Importer - Dispatcher
 *
 * Routes to per-company scraper functions based on sourceIdentifier.
 * Each company has a custom scraper in ./custom/ that handles their
 * specific career page format (WordPress, Webflow, Squarespace, etc.)
 *
 * sourceIdentifier is the company slug (e.g., "c-core")
 */

import type {
  JobImporter,
  ImportSourceConfig,
  FetchedJob,
  ValidationResult,
} from "./types.ts";
import type { CustomScraper } from "./custom/utils.ts";
import { scrapeCCore } from "./custom/c-core.ts";
import { scrapeVirtualMarine } from "./custom/virtual-marine.ts";
import { scrapeNetbenefit } from "./custom/netbenefit.ts";
import { scrapeRutter } from "./custom/rutter.ts";
import { scrapeCompusult } from "./custom/compusult.ts";
import { scrapeTriware } from "./custom/triware.ts";
import { scrapeFocusfs } from "./custom/focusfs.ts";
import { scrapeBluedrop } from "./custom/bluedrop.ts";
import { scrapeVish } from "./custom/vish.ts";
import { scrapeAkerSolutions } from "./custom/aker-solutions.ts";
import { scrapeDataFarms } from "./custom/data-farms.ts";
import { scrapeDigitalSix } from "./custom/digital-six.ts";
import { scrapeCanadianBloodServices } from "./custom/canadian-blood-services.ts";
import { scrapeVerlo } from "./custom/verlo.ts";
import { scrapeAudyse } from "./custom/audyse.ts";
import { scrapeCarnegie } from "./custom/carnegie-learning.ts";
import { scrapeIntact } from "./custom/intact.ts";
import { scrapeGenesis } from "./custom/genesis.ts";
import { scrapeGovernmentNewfoundlandLabrador } from "./custom/government-newfoundland-labrador.ts";
/**
 * Registry of custom scrapers by company identifier
 */
const scrapers: Record<string, CustomScraper> = {
  "c-core": () => scrapeCCore(),
  "virtual-marine": () => scrapeVirtualMarine(),
  netbenefit: () => scrapeNetbenefit(),
  rutter: () => scrapeRutter(),
  compusult: () => scrapeCompusult(),
  triware: () => scrapeTriware(),
  focusfs: () => scrapeFocusfs(),
  bluedrop: () => scrapeBluedrop(),
  vish: (careersUrl: string) => scrapeVish(careersUrl),
  "aker-solutions": () => scrapeAkerSolutions(),
  "data-farms": (careersUrl: string) => scrapeDataFarms(careersUrl),
  "digital-six-consulting": () => scrapeDigitalSix(),
  "canadian-blood-services": (careersUrl: string) =>
    scrapeCanadianBloodServices(careersUrl),
  verlo: (careersUrl: string) => scrapeVerlo(careersUrl),
  audyse: () => scrapeAudyse(),
  "carnegie-learning": () => scrapeCarnegie(),
  intact: () => scrapeIntact(),
  genesis: (careersUrl: string) => scrapeGenesis(careersUrl),
  "government-newfoundland-labrador": () =>
    scrapeGovernmentNewfoundlandLabrador(),
};

export const customImporter: JobImporter = {
  sourceType: "custom",
  meta: {
    name: "Custom",
    approach:
      "Dispatches to per-company custom scrapers based on sourceIdentifier. Some use APIs; many parse bespoke HTML.",
    style: "Mixed, site-specific",
    reliability: "mixed",
    quirks:
      'Use sourceIdentifier "government-newfoundland-labrador" for the filtered GNL public-service technology feed.',
  },

  async fetchJobs(config: ImportSourceConfig): Promise<FetchedJob[]> {
    const scraper = scrapers[config.sourceIdentifier];
    if (!scraper) {
      throw new Error(
        `No custom scraper found for "${config.sourceIdentifier}". ` +
          `Available: ${Object.keys(scrapers).join(", ")}`,
      );
    }

    return scraper(config.sourceUrl || "");
  },

  async validateConfig(
    config: Omit<ImportSourceConfig, "id">,
  ): Promise<ValidationResult> {
    if (!config.sourceIdentifier || config.sourceIdentifier.trim() === "") {
      return {
        valid: false,
        error: `Company identifier required. Available: ${Object.keys(scrapers).join(", ")}`,
      };
    }

    const scraper = scrapers[config.sourceIdentifier];
    if (!scraper) {
      return {
        valid: false,
        error: `No custom scraper for "${config.sourceIdentifier}". Available: ${Object.keys(scrapers).join(", ")}`,
      };
    }

    try {
      const jobs = await scraper(config.sourceUrl || "");
      return {
        valid: true,
        jobCount: jobs.length,
      };
    } catch (e) {
      return {
        valid: false,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  },
};
