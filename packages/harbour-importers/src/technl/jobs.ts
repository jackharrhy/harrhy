import { DOMParser } from "linkedom";
import { publicFetch } from "../fetch.ts";
import { htmlToText } from "../text.ts";

export const TECHNL_JOB_FEED_URL = "https://technl.ca/?feed=job_feed";

export interface TechNLJob {
  link: string;
  title: string;
  company: string;
  location: string | null;
  jobType: string | null;
  salary: string | null;
  descriptionHtml: string;
  descriptionText: string;
  postedAt: string | null;
}

export interface ExistingJobMatchCandidate {
  id: number;
  title: string;
  url: string | null;
  status: string;
  companyId: number | null;
}

export function normalizeJobTitle(value: string): string {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function findExistingTechNLJob(
  posting: Pick<TechNLJob, "link" | "title">,
  companyId: number | null,
  candidates: ExistingJobMatchCandidate[],
): {
  job: ExistingJobMatchCandidate | null;
  confidence: "exact_url" | "company_title" | null;
} {
  const exactUrlMatch = candidates.find(
    (candidate) => candidate.url === posting.link,
  );
  if (exactUrlMatch) return { job: exactUrlMatch, confidence: "exact_url" };

  if (companyId === null) return { job: null, confidence: null };
  const normalizedTitle = normalizeJobTitle(posting.title);
  const companyTitleMatch = candidates.find(
    (candidate) =>
      candidate.companyId === companyId &&
      normalizeJobTitle(candidate.title) === normalizedTitle,
  );
  return companyTitleMatch
    ? { job: companyTitleMatch, confidence: "company_title" }
    : { job: null, confidence: null };
}

export async function fetchTechNLJobs(
  feedUrl = TECHNL_JOB_FEED_URL,
): Promise<TechNLJob[]> {
  const response = await publicFetch(feedUrl, {
    headers: { Accept: "application/rss+xml, application/xml, text/xml" },
  });
  if (!response.ok) {
    throw new Error(
      `TechNL feed fetch failed: ${response.status} ${response.statusText}`,
    );
  }
  const xml = await response.text();
  return parseTechNLFeed(xml);
}

export function parseTechNLFeed(xml: string): TechNLJob[] {
  const document = new DOMParser().parseFromString(xml, "text/xml");
  const items = Array.from<Element>(document.querySelectorAll("item"));
  const jobs: TechNLJob[] = [];

  for (const item of items) {
    const title = textOf(item, "title");
    const link = textOf(item, "link");
    if (!title || !link) continue;

    const descriptionHtml =
      textOf(item, "content\\:encoded") || textOf(item, "description") || "";

    jobs.push({
      link,
      title: decodeEntities(title),
      company: decodeEntities(textOf(item, "job_listing\\:company") || ""),
      location: nullable(
        decodeEntities(textOf(item, "job_listing\\:location") || ""),
      ),
      jobType: nullable(
        decodeEntities(textOf(item, "job_listing\\:job_type") || ""),
      ),
      salary: nullable(
        decodeEntities(textOf(item, "job_listing\\:salary") || ""),
      ),
      descriptionHtml,
      descriptionText: descriptionHtml ? htmlToText(descriptionHtml) : "",
      postedAt: rfc2822ToIso(textOf(item, "pubDate")),
    });
  }

  return jobs;
}

function textOf(item: Element, selector: string): string {
  const node = item.querySelector(selector);
  return (node?.textContent ?? "").trim();
}

function nullable(value: string): string | null {
  return value.length > 0 ? value : null;
}

function rfc2822ToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#0?39;/g, "'")
    .replace(/&#0?38;/g, "&")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}
