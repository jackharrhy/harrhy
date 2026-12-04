/**
 * Event Importer Registry
 * Factory for getting the correct importer based on source type
 */

import type { EventImporter } from "./types.ts";
import { lumaUserImporter } from "./luma-user.ts";
import { lumaCalendarImporter } from "./luma-calendar.ts";
import { technlImporter } from "./technl.ts";
import { netbenefitImporter } from "./netbenefit.ts";
import { eventbriteImporter } from "./eventbrite.ts";
import { bevyImporter } from "./bevy.ts";
import { meetupImporter } from "./meetup.ts";

const importers: Record<string, EventImporter> = {
  "luma-user": lumaUserImporter,
  "luma-calendar": lumaCalendarImporter,
  technl: technlImporter,
  netbenefit: netbenefitImporter,
  eventbrite: eventbriteImporter,
  bevy: bevyImporter,
  meetup: meetupImporter,
};

/**
 * Get an importer for the given source type
 * @throws Error if the source type is not supported
 */
export function getEventImporter(sourceType: string): EventImporter {
  const importer = importers[sourceType];
  if (!importer) {
    throw new Error(`No event importer found for source type: ${sourceType}`);
  }
  return importer;
}

/**
 * Check if a source type has an importer available
 */
export function hasEventImporter(sourceType: string): boolean {
  return sourceType in importers;
}

/**
 * Get list of all available source types
 */
export function getAvailableSourceTypes(): string[] {
  return Object.keys(importers);
}

// Re-export types for convenience
export * from "./types.ts";
