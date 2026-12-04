export const jobSourceTypes = [
  "greenhouse",
  "ashby",
  "workday",
  "bamboohr",
  "lever",
  "collage",
  "rippling",
  "adp",
  "careerbeacon",
  "kyrix",
  "workable",
  "icims",
  "jibe",
  "oracle-hcm",
  "successfactors",
  "dayforce",
  "jazzhr",
  "custom",
] as const;

export type JobSourceType = (typeof jobSourceTypes)[number];

export const importedJobStatuses = [
  "active",
  "removed",
  "filled",
  "expired",
  "hidden",
] as const;
export type ImportedJobStatus = (typeof importedJobStatuses)[number];

export const fetchStatuses = ["pending", "success", "error"] as const;
export type FetchStatus = (typeof fetchStatuses)[number];

export const workplaceTypes = ["remote", "onsite", "hybrid"] as const;
export type WorkplaceType = (typeof workplaceTypes)[number];

export interface ImportSourceConfig {
  id: number;
  companyId: number;
  sourceType: JobSourceType;
  sourceIdentifier: string;
  sourceUrl?: string | null;
}

export interface FetchedJob {
  salaryRange?: string;
  externalId: string;
  title: string;
  location?: string;
  department?: string;
  descriptionHtml?: string;
  descriptionText?: string;
  url: string;
  workplaceType?: WorkplaceType;
  postedAt?: Date;
  updatedAt?: Date;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  jobCount?: number;
}

export interface SyncResult {
  success: boolean;
  error?: string;
  added: number;
  updated: number;
  removed: number;
  reactivated: number;
  totalActive: number;
}

export type ImporterReliability =
  | "high"
  | "medium-high"
  | "medium"
  | "medium-low"
  | "low"
  | "mixed";

export interface ImporterMeta {
  name: string;
  approach: string;
  style: string;
  reliability: ImporterReliability;
  quirks?: string;
}

export interface JobImporter {
  readonly sourceType: JobSourceType;
  readonly meta: ImporterMeta;
  fetchJobs(config: ImportSourceConfig): Promise<FetchedJob[]>;
  fetchJobDetails?(
    jobId: string,
    config: ImportSourceConfig,
  ): Promise<FetchedJob | null>;
  validateConfig(
    config: Omit<ImportSourceConfig, "id">,
  ): Promise<ValidationResult>;
}

export const sourceTypeLabels: Record<JobSourceType, string> = {
  greenhouse: "Greenhouse",
  ashby: "Ashby",
  workday: "Workday",
  bamboohr: "BambooHR",
  lever: "Lever",
  collage: "Collage",
  rippling: "Rippling",
  adp: "ADP",
  careerbeacon: "CareerBeacon",
  kyrix: "Kyrix",
  workable: "Workable",
  icims: "iCIMS",
  jibe: "Jibe",
  "oracle-hcm": "Oracle HCM",
  successfactors: "SuccessFactors",
  dayforce: "Dayforce",
  jazzhr: "JazzHR",
  custom: "Custom",
};

export const sourceIdentifierPlaceholders: Record<JobSourceType, string> = {
  greenhouse:
    "e.g., colabsoftware (from job-boards.greenhouse.io/colabsoftware)",
  ashby: "e.g., spellbook.legal (from jobs.ashbyhq.com/spellbook.legal)",
  workday:
    "e.g., nasdaq:Global_External_Site:verafin (company:site:searchText)",
  bamboohr: "e.g., trophiai (from trophiai.bamboohr.com)",
  lever: "e.g., getmysa (from jobs.lever.co/getmysa)",
  collage: "e.g., heyorca (from secure.collage.co/jobs/heyorca)",
  rippling:
    "e.g., kraken-robotics-inc (from ats.rippling.com/kraken-robotics-inc/jobs)",
  adp: "e.g., cid:ccId or full ADP URL (from workforcenow.adp.com recruitment link)",
  careerbeacon:
    "Job URL(s), company ID, or employer slug. e.g., https://www.careerbeacon.com/en/job/2223407/... or 216642 or genesis",
  kyrix: "e.g., 9316ejt0 (from kyrix.ai/j/embed/9316ejt0)",
  workable: "e.g., upstream (from apply.workable.com/upstream)",
  icims: "e.g., uscareers-repairify (from uscareers-repairify.icims.com)",
  jibe: "e.g., jobs.symphonyai.com (the full Jibe careers domain)",
  "oracle-hcm":
    "e.g., emit.fa.ca3.oraclecloud.com:CX_2001:St. John's (host:siteNumber:keyword)",
  successfactors: "e.g., jobs.hatch.com:St. John's (host:location)",
  dayforce: "e.g., tml:CANDIDATEPORTALTML (namespace:boardCode)",
  jazzhr: "e.g., fonemed (from fonemed.applytojob.com/apply)",
  custom: "Custom identifier or URL",
};
