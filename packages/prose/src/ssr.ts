import { markdownToProseHtml } from "./markdown.ts";

/**
 * Renders the exact TipTap `.ProseMirror` HTML tree on the server so first paint
 * matches the hydrated TipTap 3 editor 1-to-1 with zero flash or CLS.
 */
export function renderProseSsrHtml(markdown: string, siteId = "jack"): string {
  const inner = markdownToProseHtml(markdown, siteId) || "<p></p>";
  return `<div class="ProseMirror" role="textbox" aria-multiline="true">${inner}</div>`;
}
