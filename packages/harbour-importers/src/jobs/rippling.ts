import { publicFetch } from "../fetch.ts";
import type {
  FetchedJob,
  ImportSourceConfig,
  JobImporter,
  ValidationResult,
  WorkplaceType,
} from "./types.ts";

/**
 * Rippling Job Importer
 *
 * Uses Rippling's public ATS v1 JSON API:
 *   https://api.rippling.com/platform/api/ats/v1/board/{company}/jobs
 *
 * The sourceIdentifier is the company slug (e.g., "kraken-robotics-inc", "groundcontrol").
 */

const BASE_URL = "https://ats.rippling.com";
const API_BASE_URL = "https://api.rippling.com/platform/api/ats/v1/board";

interface RipplingApiJob {
  uuid: string;
  name: string;
  url?: string;
  department?: { id?: string; label?: string } | null;
  workLocation?: { id?: string; label?: string } | null;
  workLocations?: Array<{ id?: string; label?: string }>;
}

function detectWorkplaceFromLabel(
  label: string | undefined,
): WorkplaceType | undefined {
  if (!label) return undefined;
  const lower = label.toLowerCase();
  if (lower.includes("hybrid")) return "hybrid";
  if (lower.includes("remote")) return "remote";
  return "onsite";
}

function toFetchedJob(company: string, job: RipplingApiJob): FetchedJob {
  const locationLabel =
    job.workLocation?.label ||
    job.workLocations
      ?.map((l) => l.label)
      .filter(Boolean)
      .join("; ") ||
    undefined;

  return {
    externalId: job.uuid,
    title: job.name,
    location: locationLabel,
    department: job.department?.label || undefined,
    url: job.url || `${BASE_URL}/${company}/jobs/${job.uuid}`,
    workplaceType: detectWorkplaceFromLabel(locationLabel),
  };
}

async function fetchRipplingBoardApi(
  company: string,
): Promise<RipplingApiJob[]> {
  const url = `${API_BASE_URL}/${encodeURIComponent(company)}/jobs`;
  const response = await publicFetch(url, {
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`Rippling career site not found at ${url}`);
    }
    throw new Error(
      `Rippling API error: ${response.status} ${response.statusText}`,
    );
  }

  const data = (await response.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error("Unexpected Rippling API response format");
  }
  return data as RipplingApiJob[];
}

export const ripplingImporter: JobImporter = {
  sourceType: "rippling",
  meta: {
    name: "Rippling",
    approach:
      "Fetches public JSON listings from Rippling's ATS v1 board API (api.rippling.com/platform/api/ats/v1/board/{slug}/jobs).",
    style: "Public JSON API",
    reliability: "high",
  },

  async fetchJobs(config: ImportSourceConfig): Promise<FetchedJob[]> {
    const company = config.sourceIdentifier.trim();
    const apiJobs = await fetchRipplingBoardApi(company);
    return apiJobs.map((job) => toFetchedJob(company, job));
  },

  async fetchJobDetails(
    jobId: string,
    config: ImportSourceConfig,
  ): Promise<FetchedJob | null> {
    const company = config.sourceIdentifier.trim();
    try {
      const apiJobs = await fetchRipplingBoardApi(company);
      const match = apiJobs.find((j) => j.uuid === jobId);
      return match ? toFetchedJob(company, match) : null;
    } catch {
      return null;
    }
  },

  async validateConfig(
    config: Omit<ImportSourceConfig, "id">,
  ): Promise<ValidationResult> {
    const company = config.sourceIdentifier?.trim();
    if (!company) {
      return {
        valid: false,
        error:
          "Company slug is required (e.g., 'kraken-robotics-inc' from ats.rippling.com/kraken-robotics-inc/jobs)",
      };
    }

    try {
      const apiJobs = await fetchRipplingBoardApi(company);
      return {
        valid: true,
        jobCount: apiJobs.length,
      };
    } catch (e) {
      return {
        valid: false,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  },
};
