/**
 * Canonical Silicon Harbour technology metadata:
 * - Official SVG logo resolution (`/tech-icons/<slug>.svg` fallback when no custom logo is uploaded)
 * - Canonical category labels & ordering
 * - Evidence/provenance parsing, relative age formatting, and >2-year staleness detection
 */

export const TECH_CATEGORY_ORDER = [
  "language",
  "frontend",
  "backend",
  "cloud",
  "database",
  "data-science",
  "llm",
  "mobile",
  "games-and-graphics",
  "platform",
  "specialized",
] as const;

export type TechCategorySlug = (typeof TECH_CATEGORY_ORDER)[number];

export const TECH_CATEGORY_META: Record<
  string,
  { label: string; order: number }
> = {
  language: { label: "Languages", order: 0 },
  frontend: { label: "Frontend", order: 1 },
  backend: { label: "Backend", order: 2 },
  cloud: { label: "Cloud & DevOps", order: 3 },
  database: { label: "Databases", order: 4 },
  "data-science": { label: "Data Science", order: 5 },
  llm: { label: "AI & LLMs", order: 6 },
  mobile: { label: "Mobile", order: 7 },
  "games-and-graphics": { label: "Games & Graphics", order: 8 },
  platform: { label: "Platforms", order: 9 },
  specialized: { label: "Specialized", order: 10 },
};

export function formatTechCategory(cat: string): string {
  return (
    TECH_CATEGORY_META[cat]?.label ??
    cat
      .split("-")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ")
  );
}

/**
 * Bundled canonical SVG logos under `apps/hub/public/tech-icons/<slug>.svg`.
 * Any uploaded `entity_logo_r2_key` takes precedence over these defaults.
 */
export const BUNDLED_TECH_ICON_SLUGS: ReadonlySet<string> = new Set([
  "airflow",
  "android-studio",
  "angular",
  "ansible",
  "anthropic",
  "aws",
  "azure",
  "bash",
  "blazor",
  "blender",
  "c-lang",
  "circleci",
  "cordova",
  "cpp",
  "csharp",
  "cuda",
  "cypress",
  "databricks",
  "datadog",
  "dbt",
  "directx",
  "docker",
  "dotnet",
  "dynamodb",
  "elasticsearch",
  "elixir",
  "figma",
  "firebase",
  "flask",
  "flutter",
  "fp-ts",
  "gcp",
  "gemini",
  "github-actions",
  "gitlab",
  "glsl",
  "graphql",
  "haskell",
  "hlsl",
  "hubspot",
  "hugging-face",
  "ionic",
  "java",
  "javascript",
  "jenkins",
  "jupyter",
  "kubernetes",
  "langchain",
  "large-language-models-llms",
  "laravel",
  "linux",
  "matlab",
  "metal",
  "microsoft-word",
  "mongodb",
  "mssql",
  "mysql",
  "nativescript",
  "nestjs",
  "ngrx",
  "nodejs",
  "openai",
  "opengl",
  "php",
  "playwright",
  "postgresql",
  "power-bi",
  "powershell",
  "python",
  "pytorch",
  "qt",
  "r",
  "react",
  "react-native",
  "ros",
  "ruby",
  "rust",
  "rxjs",
  "salesforce",
  "sap",
  "scala",
  "scikit-learn",
  "serverless",
  "snowflake",
  "sql",
  "storybook",
  "swift",
  "tensorflow",
  "terraform",
  "threejs",
  "typescript",
  "unity",
  "unreal-engine",
  "vite",
  "vulkan",
  "wordpress",
  "wpf",
  "xamarin",
  "xcode",
]);

export function getBundledTechIconSrc(slug: string): string | null {
  const normalized = slug.trim().toLowerCase();
  if (!BUNDLED_TECH_ICON_SLUGS.has(normalized)) return null;
  return `/tech-icons/${normalized}.svg`;
}

export interface HarbourTechEvidence {
  sourceType: "job_posting" | "survey" | "manual";
  sourceLabel: string;
  jobId?: string | null;
  jobTitle?: string | null;
  jobUrl?: string | null;
  verifiedLabel?: string | null;
}

export function parseTechEvidence(
  raw: string | null | undefined,
): HarbourTechEvidence | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<HarbourTechEvidence>;
    if (!parsed || typeof parsed !== "object") return null;
    const sourceType =
      parsed.sourceType === "job_posting" ||
      parsed.sourceType === "survey" ||
      parsed.sourceType === "manual"
        ? parsed.sourceType
        : "manual";
    const sourceLabel =
      typeof parsed.sourceLabel === "string" && parsed.sourceLabel.trim()
        ? parsed.sourceLabel.trim()
        : sourceType === "job_posting"
          ? "Job Posting"
          : "Manual";
    return {
      sourceType,
      sourceLabel,
      jobId: typeof parsed.jobId === "string" ? parsed.jobId : null,
      jobTitle: typeof parsed.jobTitle === "string" ? parsed.jobTitle : null,
      jobUrl: typeof parsed.jobUrl === "string" ? parsed.jobUrl : null,
      verifiedLabel:
        typeof parsed.verifiedLabel === "string" ? parsed.verifiedLabel : null,
    };
  } catch {
    return null;
  }
}

export const TWO_YEARS_MS = Math.round(2 * 365.25 * 24 * 60 * 60 * 1000);

export function isTechEvidenceStale(
  verifiedAt: number | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (typeof verifiedAt !== "number" || !Number.isFinite(verifiedAt)) {
    return false;
  }
  return nowMs - verifiedAt > TWO_YEARS_MS;
}

export function formatRelativeAge(
  timestampMs: number | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs)) {
    return null;
  }
  const diffMs = Math.max(0, nowMs - timestampMs);
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  if (days < 1) return "today";
  if (days === 1) return "1 day ago";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return months === 1 ? "1 month ago" : `${months} months ago`;
  const years = Math.floor(days / 365.25);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

export function formatCompactAge(
  timestampMs: number | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs)) {
    return null;
  }
  const diffMs = Math.max(0, nowMs - timestampMs);
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  if (days < 30) return `${Math.max(1, days)}d`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months}mo`;
  const years = Math.floor(days / 365.25);
  return `${years}y`;
}

export function formatTechEvidenceTooltip(
  verifiedAt: number | null | undefined,
  evidence: HarbourTechEvidence | null | undefined,
  nowMs: number = Date.now(),
): string {
  const age = formatRelativeAge(verifiedAt, nowMs);
  const stale = isTechEvidenceStale(verifiedAt, nowMs);
  const parts: string[] = [];

  if (evidence?.jobTitle) {
    parts.push(`Seen in job: "${evidence.jobTitle}"`);
  } else if (evidence?.sourceLabel) {
    parts.push(`Source: ${evidence.sourceLabel}`);
  }

  if (age) {
    parts.push(
      evidence?.sourceType === "job_posting"
        ? `Last seen ${age}`
        : `Verified ${age}`,
    );
  }

  if (stale) {
    parts.push("Over 2 years old");
  }

  return parts.length > 0 ? parts.join(" · ") : "Tracked technology";
}
