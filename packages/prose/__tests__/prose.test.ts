import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import {
  GardenComponentNodeView,
  MediaEmbedNodeView,
  RawHtmlNodeView,
} from "../src/components.ts";
import {
  encodeProseAssetSrc,
  markdownToProseHtml,
  proseJsonToMarkdown,
  sanitizeInlineStyle,
  sanitizeProseLinkHref,
  slugifyWikilinkTarget,
  type ProseJsonNode,
} from "../src/markdown.ts";
import { renderProseSsrHtml } from "../src/ssr.ts";

test("markdownToProseHtml renders normal Markdown, embeds, links, headings, lists, and code blocks cleanly", () => {
  const md = [
    "# Main Title",
    "",
    "Paragraph with **bold**, *italic*, `const x = 1`, [safe link](https://harrhy.xyz/about), and [[Garden/My Note|My Note]].",
    "",
    "![[score.png|420]]",
    "",
    "- First item",
    "- Second item",
    "",
    "1. Step one",
    "2. Step two",
    "",
    "> Quoted thought",
    "",
    "---",
    "",
    "```ts",
    'const msg = "<tag>";',
    "```",
    "",
    "```component",
    "Project",
    "name: TeaCMS",
    "image: demo.webp",
    "description: Collaborative CMS",
    "```",
  ].join("\n");

  const jackHtml = markdownToProseHtml(md, "jack");
  assert.match(jackHtml, /<h1>Main Title<\/h1>/);
  assert.match(jackHtml, /<strong>bold<\/strong>/);
  assert.match(jackHtml, /<em>italic<\/em>/);
  assert.match(jackHtml, /<code>const x = 1<\/code>/);
  assert.match(
    jackHtml,
    /<a href="https:\/\/harrhy\.xyz\/about">safe link<\/a>/,
  );
  assert.match(
    jackHtml,
    /data-prose-wikilink="true" data-target="Garden\/My Note" data-label="My Note" href="\/jack\/edit\/my-note"/,
  );
  assert.match(jackHtml, /src="\/asset\/score\.png"/);
  assert.match(jackHtml, /style="width:420px"/);
  assert.match(
    jackHtml,
    /<ul><li><p>First item<\/p><\/li><li><p>Second item<\/p><\/li><\/ul>/,
  );
  assert.match(
    jackHtml,
    /<ol><li><p>Step one<\/p><\/li><li><p>Step two<\/p><\/li><\/ol>/,
  );
  assert.match(jackHtml, /<blockquote><p>Quoted thought<\/p><\/blockquote>/);
  assert.match(jackHtml, /<hr \/>/);
  assert.match(
    jackHtml,
    /<pre><code class="language-ts">const msg = &quot;&lt;tag&gt;&quot;;<\/code><\/pre>/,
  );
  assert.match(jackHtml, /src="\/asset\/demo\.webp"/);

  // Non-jack sites resolve bare media filenames to /asset/site/<siteId>/<name>
  const andrewHtml = markdownToProseHtml("![[score.png|300]]", "andrew");
  assert.match(andrewHtml, /src="\/asset\/site\/andrew\/score\.png"/);
  assert.equal(
    encodeProseAssetSrc("/asset/site/andrew/score.png", "andrew"),
    "/asset/site/andrew/score.png",
  );
  assert.equal(
    slugifyWikilinkTarget("Garden/Hello & World.md#intro"),
    "hello-and-world",
  );

  const ssr = renderProseSsrHtml("# Hello", "luke");
  assert.equal(
    ssr,
    '<div class="ProseMirror" role="textbox" aria-multiline="true"><h1>Hello</h1></div>',
  );
});

test("@harrhy/prose blocks unsafe link protocols, /\\ origin confusion, raw <script>, and unsafe inline CSS in SSR and JSON serialization", () => {
  for (const unsafe of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "\tjavascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.example/phish",
    "/\\evil.example/phish",
    "",
    "   ",
  ]) {
    assert.equal(
      sanitizeProseLinkHref(unsafe),
      null,
      `expected unsafe href "${unsafe}" to be rejected`,
    );
  }

  for (const safe of [
    "https://harrhy.xyz/notes",
    "http://localhost:4200/test",
    "mailto:jack@harrhy.xyz",
    "/about/me",
    "#footnote-1",
  ]) {
    assert.equal(sanitizeProseLinkHref(safe), safe);
  }

  assert.equal(
    sanitizeInlineStyle(
      "color: #da702c; position: fixed; background-color: url(https://evil.example/x); font-size: 1.2rem",
    ),
    "color:#da702c;font-size:1.2rem",
  );

  const hostileMd = [
    "Literal placeholder @@PROSE_P_0@@ with [safe](https://example.com) and [xss](javascript:alert(1)) and [slash](/\\evil.example).",
    'Inline tags: <span style="color:red;position:fixed;inset:0;background:url(javascript:alert(1))">styled</span> and <a href="javascript:alert(2)" onclick="alert(3)">inline link</a>.',
    "Paragraph line followed immediately by script:",
    "<script>alert('mid-paragraph')</script>",
    "",
    "<script>alert('standalone')</script>",
  ].join("\n");

  const html = markdownToProseHtml(hostileMd, "jack");
  assert.ok(html.includes("Literal placeholder @@PROSE_P_0@@"));
  assert.ok(!html.includes("javascript:"));
  assert.ok(!html.includes("onclick="));
  assert.ok(!html.includes("/\\evil.example"));
  assert.ok(!html.includes("position:fixed"));
  assert.ok(!html.includes("<script>"));
  assert.ok(
    html.includes(
      "&lt;script&gt;alert(&#39;mid-paragraph&#39;)&lt;/script&gt;",
    ),
  );
  assert.ok(
    html.includes("&lt;script&gt;alert(&#39;standalone&#39;)&lt;/script&gt;"),
  );
  assert.ok(html.includes('<span style="color:red">styled</span>'));
  assert.ok(html.includes("<a>inline link</a>"));

  // proseJsonToMarkdown also strips hostile Yjs/DOM link marks & inline styles
  const doc: ProseJsonNode = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "evil",
            marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
          },
          { type: "text", text: " " },
          {
            type: "text",
            text: "good",
            marks: [
              { type: "link", attrs: { href: "https://harrhy.xyz" } },
              {
                type: "styledText",
                attrs: {
                  style: "color:blue;position:absolute;background:url(x)",
                },
              },
            ],
          },
        ],
      },
    ],
  };
  assert.equal(
    proseJsonToMarkdown(doc),
    'evil <span style="color:blue">[good](https://harrhy.xyz)</span>',
  );
});

test("Remix 3 NodeView components render declarative markup for RawHtml, GardenComponent, and MediaEmbed", async () => {
  const rawHtmlMarkup = await renderToString(
    createElement(RawHtmlNodeView, {
      raw: "<div>hello</div>",
      onChangeRaw: () => {},
    }),
  );
  assert.match(rawHtmlMarkup, /class="prose-raw-html-preview"/);
  assert.match(rawHtmlMarkup, /&lt;div&gt;hello&lt;\/div&gt;/);
  assert.match(rawHtmlMarkup, /Edit HTML/);

  const projectMarkup = await renderToString(
    createElement(GardenComponentNodeView, {
      name: "Project",
      props: {
        name: "TeaCMS",
        image: "demo.webp",
        description: "Collaborative CMS",
        date: "2026",
        link: "https://harrhy.xyz",
      },
      siteId: "jack",
      showYamlToggle: true,
      onUpdateAttrs: () => {},
    }),
  );
  assert.match(projectMarkup, /class="prose-project-thumb"/);
  assert.match(projectMarkup, /src="\/asset\/demo\.webp"/);
  assert.match(projectMarkup, /<strong>TeaCMS<\/strong>/);
  assert.match(projectMarkup, /2026 · https:\/\/harrhy\.xyz/);

  const feedMarkup = await renderToString(
    createElement(GardenComponentNodeView, {
      name: "Feed",
      props: { source: "devblog", limit: "10" },
      siteId: "jack",
      showYamlToggle: false,
      onUpdateAttrs: () => {},
    }),
  );
  assert.match(feedMarkup, /class="prose-inline-select"/);
  assert.match(feedMarkup, /value="devblog" selected/);
  assert.match(feedMarkup, /value="10"/);

  const mediaMarkup = await renderToString(
    createElement(MediaEmbedNodeView, {
      filename: "clip.mp4",
      sizeSpec: "480x270",
      siteId: "andrew",
      onCommitSize: () => {},
    }),
  );
  assert.match(
    mediaMarkup,
    /<video[^>]*src="\/asset\/site\/andrew\/clip\.mp4"/,
  );
  assert.match(mediaMarkup, /class="prose-resize-handle"/);
  assert.match(mediaMarkup, /class="prose-media-controls"/);
  assert.match(mediaMarkup, /disabled/);
});

test("proseJsonToMarkdown converts leaked /<site>/edit/<slug> link marks back into wikilinks", () => {
  const md = proseJsonToMarkdown({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Check " },
          {
            type: "text",
            text: "Garden/now",
            marks: [{ type: "link", attrs: { href: "/jack/edit/now" } }],
          },
          { type: "text", text: " and " },
          {
            type: "text",
            text: "say hi",
            marks: [{ type: "link", attrs: { href: "/jack/edit/contact" } }],
          },
        ],
      },
    ],
  });
  assert.equal(md, "Check [[now]] and [[contact|say hi]]");
});

test("markdownToProseHtml and proseJsonToMarkdown preserve nested lists, task lists, multi-paragraph blockquotes, and strikethrough", () => {
  const md = [
    "- parent",
    "  - child a",
    "  - child b",
    "- sibling",
    "",
    "> first quote paragraph",
    ">",
    "> second ~~struck~~ paragraph",
  ].join("\n");

  const html = markdownToProseHtml(md, "jack");
  assert.match(
    html,
    /<ul><li><p>parent<\/p><ul><li><p>child a<\/p><\/li><li><p>child b<\/p><\/li><\/ul><\/li><li><p>sibling<\/p><\/li><\/ul>/,
  );
  assert.match(
    html,
    /<blockquote><p>first quote paragraph<\/p><p>second <s>struck<\/s> paragraph<\/p><\/blockquote>/,
  );

  const roundTripped = proseJsonToMarkdown({
    type: "doc",
    content: [
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "parent" }],
              },
              {
                type: "bulletList",
                content: [
                  {
                    type: "listItem",
                    content: [
                      {
                        type: "paragraph",
                        content: [{ type: "text", text: "child a" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: true },
            content: [
              { type: "paragraph", content: [{ type: "text", text: "done" }] },
            ],
          },
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [
              { type: "paragraph", content: [{ type: "text", text: "todo" }] },
            ],
          },
        ],
      },
      {
        type: "blockquote",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "one" }] },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "two", marks: [{ type: "strike" }] },
            ],
          },
        ],
      },
    ],
  });

  assert.equal(
    roundTripped,
    [
      "- parent",
      "  - child a",
      "",
      "- [x] done",
      "- [ ] todo",
      "",
      "> one",
      ">",
      "> ~~two~~",
    ].join("\n"),
  );
});
