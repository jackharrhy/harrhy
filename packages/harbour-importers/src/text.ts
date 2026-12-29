/**
 * Shared text normalization for Harbour importers.
 */

import { decodeHTML } from "entities";
import { parseHTML } from "linkedom";

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "META"]);

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "ASIDE",
  "MAIN",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "TABLE",
  "TR",
]);

export function normalizeTextForDisplay(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201c\u201d\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function decodeHtmlEntities(text: string): string {
  return decodeHTML(text);
}

function collectNodeText(node: Node, out: string[]): void {
  if (node.nodeType === 3) {
    out.push(node.nodeValue ?? "");
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (SKIP_TAGS.has(tag)) return;
  if (tag === "BR") {
    out.push("\n");
    return;
  }
  if (tag === "LI") {
    out.push("- ");
  }
  for (const child of el.childNodes) {
    collectNodeText(child, out);
  }
  if (BLOCK_TAGS.has(tag)) {
    out.push("\n");
  }
}

export function htmlToText(html: string): string {
  if (!html) return "";
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  const out: string[] = [];
  if (document.body) {
    for (const child of document.body.childNodes) {
      collectNodeText(child, out);
    }
  }
  return normalizeTextForDisplay(out.join(""));
}
