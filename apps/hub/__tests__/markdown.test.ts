import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "remix/component/server";
import { renderMarkdown } from "../src/shared/markdown.tsx";

describe("renderMarkdown", () => {
  it("renders YouTube <iframe> embeds without hanging", async () => {
    const md = [
      "## Current Demo Reel",
      '<iframe width="100%" height="400" src="https://www.youtube.com/embed/pdywMS_s5BI?si=PA2wkrv_8nw32eL-" title="YouTube video player" frameborder="0" allowfullscreen></iframe>',
      "Hello world",
    ].join("\n\n");
    const html = await renderToString(renderMarkdown(md));
    assert.match(html, /youtube-nocookie\.com\/embed\/pdywMS_s5BI/);
    assert.match(html, /Hello world/);
  });

  it("never infinite-loops on untrusted iframes, raw <a> tags, raw <div> tags, or weird fences", async () => {
    const md = [
      '<iframe src="https://evil.example/x"></iframe>',
      '<a href="https://example.com">just a link</a>',
      '<div class="unknown">content</div>',
      "``` not a valid fence with spaces",
      "<link rel=\"stylesheet\" href=\"/x.css\"",
      "Still finishes cleanly.",
    ].join("\n");
    const html = await renderToString(renderMarkdown(md));
    assert.match(html, /Still finishes cleanly\./);
    assert.doesNotMatch(html, /evil\.example\/x"[^>]*><\/iframe>/);
  });

  it("renders <hr /> and Luke action-link divs with outline-link classes", async () => {
    const md = [
      "<hr />",
      '<div class="works-links"><a class="outline-link" href="/media">recordings</a></div>',
    ].join("\n\n");
    const html = await renderToString(renderMarkdown(md));
    assert.match(html, /<hr\s*\/?>/);
    assert.match(html, /class="works-links"/);
    assert.match(html, /class="outline-link"/);
    assert.match(html, /href="\/media"/);
  });
});
