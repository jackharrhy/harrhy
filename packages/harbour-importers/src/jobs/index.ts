/**
 * Job Importer Registry
 * Factory for getting the correct importer based on source type
 */

import type { JobImporter, JobSourceType } from "./types.ts";
import { greenhouseImporter } from "./greenhouse.ts";
import { ashbyImporter } from "./ashby.ts";
import { workdayImporter } from "./workday.ts";
import { bamboohrImporter } from "./bamboohr.ts";
import { leverImporter } from "./lever.ts";
import { collageImporter } from "./collage.ts";
import { ripplingImporter } from "./rippling.ts";
import { adpImporter } from "./adp.ts";
import { careerbeaconImporter } from "./careerbeacon.ts";
import { kyrixImporter } from "./kyrix.ts";
import { workableImporter } from "./workable.ts";
import { icimsImporter } from "./icims.ts";
import { jibeImporter } from "./jibe.ts";
import { oracleHcmImporter } from "./oracle-hcm.ts";
import { successfactorsImporter } from "./successfactors.ts";
import { dayforceImporter } from "./dayforce.ts";
import { jazzhrImporter } from "./jazzhr.ts";
import { customImporter } from "./custom.ts";

// Registry of all available importers
const importers: Record<string, JobImporter> = {
  greenhouse: greenhouseImporter,
  ashby: ashbyImporter,
  workday: workdayImporter,
  bamboohr: bamboohrImporter,
  lever: leverImporter,
  collage: collageImporter,
  rippling: ripplingImporter,
  adp: adpImporter,
  careerbeacon: careerbeaconImporter,
  kyrix: kyrixImporter,
  workable: workableImporter,
  icims: icimsImporter,
  jibe: jibeImporter,
  "oracle-hcm": oracleHcmImporter,
  successfactors: successfactorsImporter,
  dayforce: dayforceImporter,
  jazzhr: jazzhrImporter,
  custom: customImporter,
};

/**
 * Get an importer for the given source type
 * @throws Error if the source type is not supported
 */
export function getImporter(sourceType: JobSourceType): JobImporter {
  const importer = importers[sourceType];
  if (!importer) {
    throw new Error(
      `Unsupported job source type: ${sourceType}. Supported types: ${Object.keys(importers).join(", ")}`,
    );
  }
  return importer;
}

/**
 * Get metadata for all importers (for documentation/overview pages)
 */
export function getAllImporterMeta() {
  return Object.values(importers).map((imp) => ({
    sourceType: imp.sourceType,
    ...imp.meta,
  }));
}

// Re-export types for convenience
export * from "./types.ts";
