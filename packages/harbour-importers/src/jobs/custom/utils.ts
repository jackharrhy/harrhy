import { parseHTML } from "linkedom";
import { publicFetch } from "../../fetch.ts";
import {
  htmlToText as sharedHtmlToText,
  normalizeTextForDisplay,
} from "../../text.ts";
import type { FetchedJob } from "../types.ts";

export type CustomScraper = (careersUrl: string) => Promise<FetchedJob[]>;

export async function fetchPage(url: string): Promise<string> {
  const response = await publicFetch(url, {
    headers: {
      Accept: "text/html",
      "User-Agent":
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
  });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
    );
  }

  return response.text();
}

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await publicFetch(url, {
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
    );
  }

  return response.json() as Promise<T>;
}

/**
 * Runtime-safe PDF text extraction stub (workerd has no `pdftotext` subprocess).
 * Callers fall back cleanly to page snippets + PDF links.
 */
export function extractPdfText(_pdfUrl: string): Promise<string | null> {
  return Promise.resolve(null);
}

export function htmlToText(html: string): string {
  return sharedHtmlToText(html);
}

export function parseHtmlDocument(html: string): Document {
  return parseHTML(html).document;
}

export function getNodeText(node: Element | null | undefined): string {
  if (!node) return "";
  return normalizeTextForDisplay(node.textContent ?? "");
}

export function stripShortcodes(html: string): string {
  return html
    .replace(/\[\/?vc_\w+[^\]]*\]/g, "")
    .replace(/\[\/?et_pb_\w+[^\]]*\]/g, "")
    .replace(/\[\/?\w+_\w+[^\]]*\]/g, "")
    .trim();
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
