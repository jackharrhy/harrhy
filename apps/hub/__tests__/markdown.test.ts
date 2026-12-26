import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import { renderMarkdown } from "../src/shared/markdown.tsx";
import { CoreMediaComponent } from "../src/views/core-components.tsx";
import { GardenPreview } from "../src/views/garden.tsx";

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
      '<link rel="stylesheet" href="/x.css"',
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

  it("blocks CSS rule breakout in linked badge <img> inline styles while preserving valid height/border", async () => {
    const breakoutMd = [
      `<a href="https://gossipsweb.net"><img src="https://gossipsweb.net/badge.png" alt="badge" style="height: 31px } body { background: url(https://evil.example/exfil)" /></a>`,
      `<a href="https://gossipsweb.net"><img src="https://gossipsweb.net/badge2.png" alt="badge2" style="border: 1px solid red } * { display: none" /></a>`,
      `<a href="https://gossipsweb.net"><img src="https://gossipsweb.net/badge3.png" alt="badge3" style="border: url(https://evil.example/bg.png)" /></a>`,
    ].join("\n\n");
    const breakoutHtml = await renderToString(renderMarkdown(breakoutMd));
    assert.doesNotMatch(breakoutHtml, /evil\.example/);
    assert.doesNotMatch(breakoutHtml, /body\s*\{/);
    assert.doesNotMatch(breakoutHtml, /display:\s*none/);
    assert.match(breakoutHtml, /src="https:\/\/gossipsweb\.net\/badge\.png"/);

    const validMd = `<a href="https://gossipsweb.net"><img src="https://gossipsweb.net/ok.png" alt="ok" style="height: 31px; border: 1px solid #cecdc3" /></a>`;
    const validHtml = await renderToString(renderMarkdown(validMd));
    assert.match(validHtml, /height:\s*31px/);
    assert.match(validHtml, /border:\s*1px solid #cecdc3/);
  });
});

describe("CoreMediaComponent & Garden Project XSS hardening", () => {
  it("requires https: URLs for TeaCMS AudioEmbed iframes and blocks javascript:, data:, and http:", async () => {
    for (const unsafeUrl of [
      "javascript:alert(document.domain)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://insecure.example/embed/track",
      "//evil.example/embed",
    ]) {
      const html = await renderToString(
        createElement(CoreMediaComponent, {
          name: "AudioEmbed",
          props: { url: unsafeUrl, title: "Track" },
        }),
      );
      assert.equal(html, "", `expected empty render for ${unsafeUrl}`);
    }

    const safeEmbedHtml = await renderToString(
      createElement(CoreMediaComponent, {
        name: "AudioEmbed",
        props: {
          url: "https://bandcamp.com/EmbeddedPlayer/album=12345/size=large",
          title: "Ambient Piece",
        },
      }),
    );
    assert.match(
      safeEmbedHtml,
      /<iframe[^>]+src="https:\/\/bandcamp\.com\/EmbeddedPlayer\/album=12345\/size=large"/,
    );

    const ytViaAudioHtml = await renderToString(
      createElement(CoreMediaComponent, {
        name: "AudioEmbed",
        props: { url: "https://youtu.be/dQw4w9WgXcQ" },
      }),
    );
    assert.match(
      ytViaAudioHtml,
      /src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ"/,
    );
  });

  it("sanitizes Garden Project component link prop via sanitizeProseLinkHref", async () => {
    const md = [
      "```component",
      "Project",
      "name: Evil JS Project",
      "link: javascript:alert(document.cookie)",
      "```",
      "",
      "```component",
      "Project",
      "name: Evil Proto-Rel Project",
      "link: //evil.example/phish",
      "```",
      "",
      "```component",
      "Project",
      "name: Safe External Project",
      "link: https://siliconharbour.dev",
      "```",
      "",
      "```component",
      "Project",
      "name: Safe Relative Project",
      "link: /projects/mug",
      "```",
    ].join("\n");

    const html = await renderToString(
      createElement(GardenPreview, {
        path: "projects",
        title: "Projects",
        content: md,
        allNotes: [],
        origin: "https://jackharrhy.com",
      }),
    );

    assert.doesNotMatch(html, /javascript:/i);
    assert.doesNotMatch(html, /\/\/evil\.example/);
    assert.equal((html.match(/href="#"/g) ?? []).length, 2);
    assert.match(
      html,
      /<a[^>]*href="https:\/\/siliconharbour\.dev"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/,
    );
    assert.match(html, /<a[^>]*href="\/projects\/mug"/);
  });

  it("rewrites leaked TeaCMS /<site>/edit/<slug> links to public routes and strips Garden/ prefix", async () => {
    const html = await renderToString(
      createElement(GardenPreview, {
        path: "about",
        title: "About",
        content:
          "See my [Garden/now](/jack/edit/now) and [Garden/contact](/jack/edit/contact) pages.",
        allNotes: [],
        origin: "https://harrhy.xyz",
      }),
    );

    assert.doesNotMatch(html, /\/jack\/edit\//);
    assert.match(html, /<a[^>]*href="\/now"[^>]*>now<\/a>/);
    assert.match(html, /<a[^>]*href="\/contact"[^>]*>contact<\/a>/);
  });
});
