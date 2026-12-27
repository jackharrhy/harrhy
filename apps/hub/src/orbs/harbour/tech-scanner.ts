import {
  parseTechEvidence,
  type HarbourTechEvidence,
} from "../../shared/harbour-tech-icons.ts";

export interface ScannableTechnology {
  entity_id: string;
  entity_slug: string;
  entity_name: string;
}

export interface ScannableJob {
  job_id: string;
  entity_id: string;
  job_title: string;
  job_description?: string | null;
  job_url?: string | null;
  posted_at: number;
}

export interface ExistingTechRelation {
  entity_id: string;
  related_entity_id: string;
  verified_at: number | null;
  evidence_json: string | null;
}

export interface TechMatchResult {
  technologyId: string;
  technologySlug: string;
  technologyName: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Curated high-precision regex patterns per canonical technology slug.
 * Ambiguous short names (`go`, `c-lang`, `r`, `dbt`, `sap`, `ros`, `qt`, `rust`)
 * use strict case-sensitive / contextual boundaries to prevent false positives
 * in non-technical prose.
 */
const SLUG_PATTERNS: Record<string, readonly RegExp[]> = {
  javascript: [/\bjavascript\b/i, /\becmascript\b/i],
  typescript: [/\btypescript\b/i],
  python: [/\bpython3?\b/i],
  java: [/\bjava\b(?!\s*script)/i],
  cpp: [/(?<![A-Za-z0-9_])c\+\+(?![A-Za-z0-9_])/i],
  "c-lang": [
    /(?<![A-Za-z0-9_/-])C\/C\+\+(?![A-Za-z0-9_])/,
    /\bEmbedded\s+C\b/i,
    /\bANSI\s+C\b/,
    /\bC\s+programming(?:\s+language)?\b/i,
    /(?:C\+\+|Assembly|RTOS|FreeRTOS|firmware)\s*(?:,|\/|\band\b|\bor\b)\s*(?<![A-Za-z0-9_#/-])C(?![A-Za-z0-9_#+/-])/,
    /(?<![A-Za-z0-9_#/-])C(?![A-Za-z0-9_#+/-])\s*(?:,|\/|\band\b|\bor\b)\s*(?:C\+\+|Assembly|RTOS|FreeRTOS)/,
  ],
  csharp: [/(?<![A-Za-z0-9_])c#(?![A-Za-z0-9_])/i, /\bcsharp\b/i],
  go: [
    /\bgolang\b/i,
    /(?:experience|proficient|proficiency|languages?|skills?|using|with)\b[^.\n]{0,40}\bGo\b/,
  ],
  rust: [
    /(?:experience|proficient|proficiency|languages?|skills?|systems?|using|with)\b[^.\n]{0,40}\bRust\b/,
  ],
  swift: [/\bSwift(?:UI)?\b/],
  kotlin: [/\bKotlin\b/i],
  ruby: [/\bRuby\b(?!\s+on\s+Rails)/, /\bRuby on Rails\b/i],
  php: [/\bPHP\b/],
  scala: [/\bScala\b/],
  haskell: [/\bHaskell\b/i],
  elixir: [/\bElixir\b/],
  matlab: [/\bMATLAB\b/i],
  r: [
    /(?:python|sql|stata|sas|matlab|languages?|statistical)\s*(?:,|\/|or|and)\s*\bR\b/,
    /\bR\s+(?:programming|Studio|language)\b/,
  ],
  sql: [/\bSQL\b/, /\bPostgreSQL\b/i, /\bMySQL\b/i, /\bSQL\s+Server\b/i],
  bash: [/\bBash\b/i, /\bshell\s+scripting\b/i],
  powershell: [/\bPowerShell\b/i],
  react: [/\bReact(?:\.js|js)?\b(?!\s*Native)/i],
  "react-native": [/\bReact\s*Native\b/i],
  angular: [/\bAngular(?:JS)?\b/i],
  vue: [/\bVue(?:\.js|js)?\b/i],
  nextjs: [/\bNext\.?js\b/i],
  svelte: [/\bSvelte(?:Kit)?\b/i],
  tailwindcss: [/\bTailwind(?:\s*CSS)?\b/i],
  blazor: [/\bBlazor\b/i],
  flutter: [/\bFlutter\b/i],
  figma: [/\bFigma\b/i],
  vite: [/\bVite\b/],
  playwright: [/\bPlaywright\b/i],
  cypress: [/\bCypress\b/],
  storybook: [/\bStorybook\b/i],
  rxjs: [/\bRxJS\b/i],
  ngrx: [/\bNgRx\b/i],
  "fp-ts": [/\bfp-ts\b/i],
  nodejs: [/\bNode\.?js\b/i],
  dotnet: [
    /(?<![A-Za-z0-9_])\.NET(?:\s*Core)?\b/i,
    /\bASP\.NET\b/i,
    /\bdotnet\b/i,
  ],
  graphql: [/\bGraphQL\b/i],
  flask: [/\bFlask\b/],
  django: [/\bDjango\b/i],
  fastapi: [/\bFastAPI\b/i],
  laravel: [/\bLaravel\b/i],
  nestjs: [/\bNestJS\b/i],
  "spring-boot": [/\bSpring\s*Boot\b/i, /\bSpring\s+Framework\b/i],
  rails: [/\bRuby\s+on\s+Rails\b/i],
  aws: [/\bAWS\b/, /\bAmazon\s+Web\s+Services\b/i],
  azure: [/\bAzure\b/i],
  gcp: [/\bGCP\b/, /\bGoogle\s+Cloud(?:\s+Platform)?\b/i],
  docker: [/\bDocker\b/i],
  kubernetes: [/\bKubernetes\b/i, /\bk8s\b/i],
  terraform: [/\bTerraform\b/i],
  ansible: [/\bAnsible\b/i],
  serverless: [/\bServerless\s+Framework\b/i, /\bAWS\s+Lambda\b/i],
  circleci: [/\bCircleCI\b/i],
  datadog: [/\bDatadog\b/i],
  linux: [/\bLinux\b/i],
  "github-actions": [/\bGitHub\s+Actions\b/i],
  gitlab: [/\bGitLab(?:\s*CI)?\b/i],
  jenkins: [/\bJenkins\b/i],
  postgresql: [/\bPostgreSQL\b/i, /\bPostgres\b/i],
  mongodb: [/\bMongoDB\b/i],
  mysql: [/\bMySQL\b/i],
  redis: [/\bRedis\b/i],
  firebase: [/\bFirebase\b/i],
  elasticsearch: [/\bElasticsearch\b/i],
  mssql: [/\bSQL\s+Server\b/i, /\bMSSQL\b/i, /\bT-SQL\b/i],
  dynamodb: [/\bDynamoDB\b/i],
  snowflake: [/\bSnowflake\b/i],
  databricks: [/\bDatabricks\b/i],
  jupyter: [/\bJupyter\b/i],
  pytorch: [/\bPyTorch\b/i],
  tensorflow: [/\bTensorFlow\b/i],
  "scikit-learn": [/\bscikit-learn\b/i, /\bsklearn\b/i],
  "power-bi": [/\bPower\s*BI\b/i],
  airflow: [/\bApache\s+Airflow\b/i, /\bAirflow\b/],
  dbt: [/\bdbt\b/],
  anthropic: [/\bAnthropic\b/i, /\bClaude\b/],
  openai: [/\bOpenAI\b/i],
  gemini: [/\bGoogle\s+Gemini\b/i, /\bGemini\s+(?:API|Pro|Flash)\b/i],
  "large-language-models-llms": [
    /\bLLMs?\b/,
    /\bLarge\s+Language\s+Models?\b/i,
  ],
  "hugging-face": [/\bHugging\s*Face\b/i],
  langchain: [/\bLangChain\b/i, /\bLangGraph\b/i],
  "android-studio": [/\bAndroid\s+Studio\b/i],
  xcode: [/\bXcode\b/i],
  cordova: [/\bCordova\b/i],
  ionic: [/\bIonic\b/],
  nativescript: [/\bNativeScript\b/i],
  xamarin: [/\bXamarin\b/i],
  unity: [/\bUnity(?:3D)?\b/],
  "unreal-engine": [/\bUnreal\s+Engine\b/i],
  blender: [/\bBlender\b/],
  cuda: [/\bCUDA\b/],
  directx: [/\bDirectX\b/i],
  glsl: [/\bGLSL\b/],
  hlsl: [/\bHLSL\b/],
  metal: [/\bApple\s+Metal\b/i, /\bMetal\s+API\b/i],
  opengl: [/\bOpenGL\b/i],
  vulkan: [/\bVulkan\b/i],
  threejs: [/\bThree\.?js\b/i],
  salesforce: [/\bSalesforce\b/i],
  wordpress: [/\bWordPress\b/i],
  hubspot: [/\bHubSpot\b/i],
  sap: [/\bSAP\b/],
  qt: [/\bQt\b/],
  ros: [/\bROS2?\b/],
  wpf: [/\bWPF\b/],
  "microsoft-word": [/\bMicrosoft\s+Word\b/i],
};

function patternsForTech(tech: ScannableTechnology): readonly RegExp[] {
  const curated = SLUG_PATTERNS[tech.entity_slug.toLowerCase()];
  if (curated) return curated;
  // Fallback: exact case-insensitive word-boundary match for longer names (>= 3 chars)
  if (tech.entity_name.trim().length >= 3) {
    return [new RegExp(`\\b${escapeRegex(tech.entity_name.trim())}\\b`, "i")];
  }
  return [];
}

/**
 * Extract all tracked technologies mentioned in a job posting's title + description.
 */
export function scanJobForTechnologies(
  job: Pick<ScannableJob, "job_title" | "job_description">,
  technologies: readonly ScannableTechnology[],
): TechMatchResult[] {
  const haystack = `${job.job_title}\n${job.job_description ?? ""}`.trim();
  if (!haystack) return [];
  const matches: TechMatchResult[] = [];
  for (const tech of technologies) {
    const pats = patternsForTech(tech);
    if (pats.some((re) => re.test(haystack))) {
      matches.push({
        technologyId: tech.entity_id,
        technologySlug: tech.entity_slug,
        technologyName: tech.entity_name,
      });
    }
  }
  return matches;
}

/**
 * Decide whether a newly scanned job posting should update an existing
 * `uses_technology` relation (never downgrades a newer verified timestamp or
 * overwrites a job-linked relation from the same/newer date with a weaker one).
 */
export function shouldUpdateTechEvidence(
  existing: ExistingTechRelation | undefined,
  jobPostedAt: number,
): boolean {
  if (!existing) return true;
  const prevAt = existing.verified_at ?? 0;
  if (jobPostedAt > prevAt) return true;
  if (jobPostedAt === prevAt) {
    const prevEv = parseTechEvidence(existing.evidence_json);
    if (!prevEv?.jobTitle) return true;
  }
  return false;
}

export function buildJobTechEvidenceJson(job: ScannableJob): string {
  const ev: HarbourTechEvidence = {
    sourceType: "job_posting",
    sourceLabel: "Job Postings",
    jobId: job.job_id,
    jobTitle: job.job_title,
    jobUrl: job.job_url ?? null,
    verifiedLabel: new Date(job.posted_at).toISOString().slice(0, 10),
  };
  return JSON.stringify(ev);
}
