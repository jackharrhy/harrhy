import { escapeHtml, parseHttpUrl, slugify } from "@harrhy/orbit/std";

export { escapeHtml };

const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v"]);

export function isVideoFilename(filename: string): boolean {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return false;
  return VIDEO_EXTS.has(filename.slice(dot).toLowerCase());
}

function encodeAssetParts(value: string): string {
  return value
    .split("/")
    .map((s) => {
      try {
        return encodeURIComponent(decodeURIComponent(s));
      } catch {
        return encodeURIComponent(s);
      }
    })
    .join("/");
}

export function encodeProseAssetSrc(raw: string, siteId = "jack"): string {
  if (/^https?:\/\//i.test(raw)) return raw;
  const trimmed = raw.trim();
  const siteMatch = /^\/?asset\/site\/([^/]+)\/(.+)$/i.exec(trimmed);
  if (siteMatch) {
    const matchedSite = encodeAssetParts(siteMatch[1]!);
    const rest = encodeAssetParts(siteMatch[2]!.replace(/^\/+/, ""));
    return `/asset/site/${matchedSite}/${rest}`;
  }
  if (
    trimmed.startsWith("/") &&
    !trimmed.startsWith("//") &&
    !/^\/asset\//i.test(trimmed)
  ) {
    return trimmed;
  }
  const clean = trimmed.replace(/^\/?asset\//i, "").replace(/^\/+/, "");
  const encoded = encodeAssetParts(clean);
  if (siteId && siteId !== "jack") {
    return `/asset/site/${encodeURIComponent(siteId)}/${encoded}`;
  }
  return `/asset/${encoded}`;
}

export function slugifyWikilinkTarget(rawTarget: string): string {
  const target = rawTarget
    .split("|")[0]!
    .split("#")[0]!
    .trim()
    .replace(/^Garden\//i, "")
    .replace(/\.(md|mdx)$/i, "");
  return target
    .split("/")
    .map((seg) => slugify(seg.replace(/&/g, " and ").replace(/['’]/g, "")))
    .filter(Boolean)
    .join("/");
}

function stripControlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) out += raw[i]!;
  }
  return out;
}

export function sanitizeProseLinkHref(raw: string): string | null {
  const cleaned = stripControlChars(raw).trim();
  if (!cleaned) return null;
  if (cleaned.startsWith("#")) return cleaned;
  if (cleaned.startsWith("/")) {
    if (cleaned.startsWith("//") || cleaned.startsWith("/\\")) return null;
    try {
      return new URL(cleaned, "https://example.invalid").origin ===
        "https://example.invalid"
        ? cleaned
        : null;
    } catch {
      return null;
    }
  }
  if (parseHttpUrl(cleaned)) return cleaned;
  if (/^mailto:/i.test(cleaned)) {
    try {
      return new URL(cleaned).protocol === "mailto:" ? cleaned : null;
    } catch {
      return null;
    }
  }
  return null;
}

const ALLOWED_INLINE_STYLE_PROPS = new Set([
  "color",
  "font-size",
  "font-family",
  "background-color",
  "letter-spacing",
  "text-decoration",
]);

export function sanitizeInlineStyle(raw: string): string {
  const cleaned = stripControlChars(raw);
  const parts: string[] = [];
  for (const decl of cleaned.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (!ALLOWED_INLINE_STYLE_PROPS.has(prop) || !val) continue;
    if (
      /url\s*\(|expression\s*\(|javascript:|@import|behavior\s*:/i.test(val)
    ) {
      continue;
    }
    parts.push(`${prop}:${val}`);
  }
  return parts.join(";");
}

export function parseMediaSize(sizeSpec?: string): {
  width?: number;
  height?: number;
} {
  if (!sizeSpec) return {};
  const trimmed = sizeSpec.trim();
  const both = /^(\d+)x(\d+)$/i.exec(trimmed);
  if (both) return { width: Number(both[1]), height: Number(both[2]) };
  const single = /^(\d+)$/.exec(trimmed);
  if (single) return { width: Number(single[1]) };
  return {};
}

export function parseComponentFence(bodyLines: string[]): {
  name: string;
  props: Record<string, string>;
} {
  const name = (bodyLines[0] ?? "Component").trim();
  const props: Record<string, string> = {};
  for (let i = 1; i < bodyLines.length; i++) {
    const line = bodyLines[i]!;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim();
    if (key) props[key] = val;
  }
  return { name, props };
}

export function serializeComponentBlock(
  name: string,
  props: Record<string, string>,
): string {
  const lines = ["```component", name];
  for (const [k, v] of Object.entries(props)) {
    if (v.trim() !== "") {
      lines.push(`${k}: ${v.trim()}`);
    }
  }
  lines.push("```");
  return lines.join("\n");
}

function renderInlineMarkdownToHtml(text: string, siteId = "jack"): string {
  // Tokenize inline code first so we don't parse markdown inside backticks.
  // Strip NUL bytes first so NUL-framed stash tokens cannot collide with user text.
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\0PROSE_P_${idx}\0`;
  };

  let out = text
    .replaceAll("\0", "")
    .replace(/`([^`]+)`/g, (_, code: string) =>
      stash(`<code>${escapeHtml(code)}</code>`),
    );

  // Wikilinks [[Target|Label]] or [[Target]]
  out = out.replace(/\[\[([^\]]+)\]\]/g, (_, inner: string) => {
    const pipeIdx = inner.indexOf("|");
    const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner).trim();
    const route = slugifyWikilinkTarget(target) || "home";
    return stash(
      `<a data-prose-wikilink="true" data-target="${escapeHtml(target)}" data-label="${escapeHtml(label)}" href="/${encodeURIComponent(siteId)}/edit/${route}" class="prose-wikilink">${escapeHtml(label)}</a>`,
    );
  });

  // Standard markdown links [text](url)
  out = out.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    (_, label: string, url: string) => {
      const safeHref = sanitizeProseLinkHref(url);
      if (!safeHref) return stash(escapeHtml(label));
      return stash(
        `<a href="${escapeHtml(safeHref)}">${escapeHtml(label)}</a>`,
      );
    },
  );

  // Preserve safe inline HTML tags (<span style="...">, <em>, <strong>, <a href="...">, <br>)
  out = out.replace(
    /<span\s+style=(["'])([^"']+)\1\s*>/gi,
    (_, _q: string, style: string) => {
      const clean = sanitizeInlineStyle(style);
      return clean
        ? stash(`<span style="${escapeHtml(clean)}">`)
        : stash("<span>");
    },
  );
  out = out.replace(
    /<a\s+href=(["'])([^"']+)\1[^>]*>/gi,
    (_, _q: string, href: string) => {
      const safeHref = sanitizeProseLinkHref(href);
      return safeHref
        ? stash(`<a href="${escapeHtml(safeHref)}">`)
        : stash("<a>");
    },
  );
  out = out.replace(/<\/?(span|em|strong|b|i|u|a)\s*>/gi, (m) =>
    stash(m.toLowerCase()),
  );
  out = out.replace(/<br\s*\/?>/gi, () => stash("<br />"));

  // Escape remaining raw text
  out = escapeHtml(out);

  // Bold, italic, strikethrough
  out = out.replace(/~~([^~]+)~~/g, "<s>$1</s>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
  out = out.replace(/(^|\s)_([^_]+)_(?=\s|[.,!?;:]|$)/g, "$1<em>$2</em>");

  // Restore stashed inline HTML
  return out.replace(
    /\0PROSE_P_(\d+)\0/g,
    (_, n: string) => placeholders[Number(n)] ?? "",
  );
}

function parseMarkdownList(
  lines: readonly string[],
  startIndex: number,
  siteId: string,
): { html: string; nextIndex: number } {
  const firstLine = lines[startIndex] ?? "";
  const firstMatch = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(firstLine);
  if (!firstMatch) return { html: "", nextIndex: startIndex + 1 };
  const baseIndent = firstMatch[1]!.replace(/\t/g, "  ").length;
  const isOrdered = /^\d+\.$/.test(firstMatch[2]!);
  const tag = isOrdered ? "ol" : "ul";
  const items: string[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) break;
    const match = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (!match) break;
    const indent = match[1]!.replace(/\t/g, "  ").length;
    const lineOrdered = /^\d+\.$/.test(match[2]!);
    if (indent < baseIndent) break;
    if (indent === baseIndent && lineOrdered !== isOrdered) break;
    if (indent > baseIndent) {
      const nested = parseMarkdownList(lines, i, siteId);
      if (items.length > 0) {
        items[items.length - 1] = items[items.length - 1]!.replace(
          /<\/li>$/,
          `${nested.html}</li>`,
        );
      } else {
        items.push(`<li>${nested.html}</li>`);
      }
      i = nested.nextIndex;
      continue;
    }
    items.push(
      `<li><p>${renderInlineMarkdownToHtml(match[3]!, siteId)}</p></li>`,
    );
    i++;
  }

  return { html: `<${tag}>${items.join("")}</${tag}>`, nextIndex: i };
}

function serializeListNode(node: ProseJsonNode, depth: number): string {
  const indent = "  ".repeat(depth);
  const isOrdered = node.type === "orderedList";
  const isTask = node.type === "taskList";
  const lines: string[] = [];

  (node.content ?? []).forEach((li, idx) => {
    const prefix = isTask
      ? `${indent}- [${li.attrs?.checked ? "x" : " "}] `
      : isOrdered
        ? `${indent}${idx + 1}. `
        : `${indent}- `;
    const children = li.content ?? [];
    const first = children[0];
    const firstText =
      first && first.type === "paragraph"
        ? serializeInlineNodes(first.content)
        : "";
    lines.push(`${prefix}${firstText}`);
    for (let c = 1; c < children.length; c++) {
      const child = children[c]!;
      if (
        child.type === "bulletList" ||
        child.type === "orderedList" ||
        child.type === "taskList"
      ) {
        lines.push(serializeListNode(child, depth + 1));
      } else if (child.type === "paragraph") {
        lines.push(`${indent}  ${serializeInlineNodes(child.content)}`);
      }
    }
  });

  return lines.join("\n");
}

function renderComponentInnerHtml(
  name: string,
  props: Record<string, string>,
  siteId = "jack",
): string {
  if (name === "Project") {
    const thumb = props.image
      ? `<img class="prose-project-thumb" src="${escapeHtml(encodeProseAssetSrc(props.image, siteId))}" alt="" loading="lazy" />`
      : "";
    return `${thumb}<div class="prose-project-meta"><div class="prose-project-head"><span class="prose-pill">Project</span><strong>${escapeHtml(props.name || "Untitled project")}</strong></div>${props.description ? `<div class="prose-project-desc">${escapeHtml(props.description)}</div>` : ""}<div class="prose-project-foot">${escapeHtml([props.date, props.link].filter(Boolean).join(" · "))}</div></div><span class="prose-mini-btn">Edit</span>`;
  }
  if (name === "Image" || name === "RisoImage") {
    const src = props.src ? encodeProseAssetSrc(props.src, siteId) : "";
    const thumb = src
      ? `<img class="prose-project-thumb" src="${escapeHtml(src)}" alt="" loading="lazy" />`
      : "";
    const labelText = props.label || props.caption || props.alt || "Image";
    const badges = [
      props.riso === "true" ? "Riso" : "",
      props.adornment ? props.adornment : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return `${thumb}<div class="prose-project-meta"><div class="prose-project-head"><span class="prose-pill">Riso Image</span><strong>${escapeHtml(labelText)}</strong></div><div class="prose-project-foot">${escapeHtml(badges || "Image block")}</div></div>`;
  }
  if (name === "ContactForm") {
    return `<span class="prose-pill">Contact Form</span><span class="prose-component-summary">${escapeHtml(props.heading || "Send a message")} · saves to TeaCMS Inbox</span>`;
  }
  if (name === "Guestbook") {
    return `<span class="prose-pill">Guestbook</span><span class="prose-component-summary">${escapeHtml(props.heading || "Guestbook")} · moderated in TeaCMS</span>`;
  }
  if (name === "AudioEmbed") {
    return `<span class="prose-pill">Embed</span><span class="prose-component-summary">${escapeHtml(props.title || props.url || "Audio / Video embed")}</span>`;
  }
  const summary =
    name === "Feed"
      ? `${props.source || "linkblog"} · limit ${props.limit || "5"}`
      : name === "FeedTree"
        ? `Archive tree · ${props.source || "linkblog"}`
        : name === "Mug"
          ? "3D spinning tea mug"
          : name === "NowPlaying"
            ? "Last.fm currently playing track"
            : name === "Letterbird"
              ? "Contact form embed"
              : Object.entries(props)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(" · ");
  return `<span class="prose-pill">${escapeHtml(name)}</span><span class="prose-component-summary">${escapeHtml(summary)}</span><span class="prose-mini-btn">YAML</span>`;
}

function renderMediaInnerHtml(
  filename: string,
  sizeSpec?: string,
  siteId = "jack",
): string {
  const src = encodeProseAssetSrc(filename, siteId);
  const { width, height } = parseMediaSize(sizeSpec);
  const styleParts: string[] = [];
  if (width) styleParts.push(`width:${width}px`);
  if (height) styleParts.push(`height:${height}px`);
  const styleAttr =
    styleParts.length > 0 ? ` style="${styleParts.join(";")}"` : "";
  const mediaTag = isVideoFilename(filename)
    ? `<video class="prose-media-el" src="${escapeHtml(src)}" controls playsinline preload="metadata"${styleAttr}></video>`
    : `<img class="prose-media-el" src="${escapeHtml(src)}" alt="${escapeHtml(filename)}" loading="lazy"${styleAttr} />`;
  return `<div class="prose-media-stage">${mediaTag}</div><div class="prose-media-caption">${escapeHtml(filename)}${sizeSpec ? ` (${escapeHtml(sizeSpec)})` : ""}</div>`;
}

/**
 * Converts Obsidian-flavored Markdown into TipTap-compatible HTML.
 * Used identically for zero-flash SSR and TipTap client initialization.
 */
export function markdownToProseHtml(markdown: string, siteId = "jack"): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code or component block
    const fenceMatch = /^```(\w*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = (fenceMatch[1] ?? "").toLowerCase();
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length && lines[i]!.trim() !== "```") {
        bodyLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      if (lang === "component") {
        const { name, props } = parseComponentFence(bodyLines);
        const propsJson = JSON.stringify(props);
        const cls =
          name === "Project"
            ? "prose-component prose-component-project"
            : "prose-component";
        blocks.push(
          `<div data-prose-component="true" data-name="${escapeHtml(name)}" data-props="${escapeHtml(propsJson)}" class="${cls}">${renderComponentInnerHtml(name, props, siteId)}</div>`,
        );
      } else {
        const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : "";
        blocks.push(
          `<pre><code${langAttr}>${escapeHtml(bodyLines.join("\n"))}</code></pre>`,
        );
      }
      continue;
    }

    // Standalone media embed ![[filename|size]]
    const mediaMatch = /^!\[\[([^|\]]+?)(?:\|([^\]]+))?\]\]$/.exec(trimmed);
    if (mediaMatch) {
      const filename = mediaMatch[1]!.trim();
      const sizeSpec = mediaMatch[2]?.trim() ?? "";
      blocks.push(
        `<figure data-prose-media="true" data-filename="${escapeHtml(filename)}" data-size="${escapeHtml(sizeSpec)}" class="prose-media">${renderMediaInnerHtml(filename, sizeSpec || undefined, siteId)}</figure>`,
      );
      i++;
      continue;
    }

    // Standalone standard Markdown image ![alt](url) -> interactive Image block
    // (Skip YouTube URLs so markdown ![alt](https://youtu.be/...) stays intact.)
    const mdImgMatch = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
    if (mdImgMatch) {
      const alt = mdImgMatch[1]!.trim();
      const rawSrc = mdImgMatch[2]!.trim();
      const safeSrc = sanitizeProseLinkHref(rawSrc);
      const isYouTube =
        safeSrc &&
        /^https?:\/\/(?:www\.|m\.)?(?:youtu\.be|youtube\.com|youtube-nocookie\.com)\//i.test(
          safeSrc,
        );
      if (safeSrc && !isYouTube) {
        const props: Record<string, string> = { src: safeSrc };
        if (alt) props.alt = alt;
        blocks.push(
          `<div data-prose-component="true" data-name="Image" data-props="${escapeHtml(JSON.stringify(props))}" class="prose-component prose-component-image">${renderComponentInnerHtml("Image", props, siteId)}</div>`,
        );
        i++;
        continue;
      }
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push("<hr />");
      i++;
      continue;
    }

    // Heading
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const lvl = hMatch[1]!.length;
      blocks.push(
        `<h${lvl}>${renderInlineMarkdownToHtml(hMatch[2]!.trim(), siteId)}</h${lvl}>`,
      );
      i++;
      continue;
    }

    // Standalone HTML paragraph <p>...</p> -> editable rich paragraph
    const htmlParaMatch = /^<p(?:\s[^>]*)?>([\s\S]*)<\/p>$/i.exec(trimmed);
    if (htmlParaMatch) {
      blocks.push(
        `<p>${renderInlineMarkdownToHtml(htmlParaMatch[1] ?? "", siteId)}</p>`,
      );
      i++;
      continue;
    }

    // Standalone raw HTML block (e.g. gossipsweb badge, <link rel="me">, <div>, <table>, etc.)
    if (
      /^<(a|img|link|iframe|div|details|table|script|style|section|figure)\b/i.test(
        trimmed,
      )
    ) {
      blocks.push(
        `<div data-prose-html="true" data-raw="${escapeHtml(trimmed)}" class="prose-raw-html"><pre class="prose-raw-html-preview"><code>${escapeHtml(trimmed)}</code></pre></div>`,
      );
      i++;
      continue;
    }

    // Blockquote (preserving multi-paragraph breaks on bare `>` lines)
    if (trimmed.startsWith(">")) {
      const paragraphs: string[][] = [[]];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        const inner = lines[i]!.trim().replace(/^>\s?/, "");
        if (!inner) {
          if (paragraphs[paragraphs.length - 1]!.length > 0) {
            paragraphs.push([]);
          }
        } else {
          paragraphs[paragraphs.length - 1]!.push(inner);
        }
        i++;
      }
      const pHtml = paragraphs
        .filter((p) => p.length > 0)
        .map((p) => `<p>${renderInlineMarkdownToHtml(p.join(" "), siteId)}</p>`)
        .join("");
      blocks.push(`<blockquote>${pHtml}</blockquote>`);
      continue;
    }

    // Unordered or ordered list (supporting nested indentation)
    if (/^([-*+]|\d+\.)\s+/.test(trimmed)) {
      const parsed = parseMarkdownList(lines, i, siteId);
      blocks.push(parsed.html);
      i = parsed.nextIndex;
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const pLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!.trim();
      if (
        !cur ||
        cur.startsWith("```") ||
        cur.startsWith("![[") ||
        /^!\[[^\]]*\]\([^)\s]+\)$/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        cur.startsWith(">") ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^<(a|img|link|iframe|div|details|table|script|style|section|figure|p)\b/i.test(
          cur,
        )
      ) {
        break;
      }
      pLines.push(lines[i]!);
      i++;
    }
    blocks.push(
      `<p>${renderInlineMarkdownToHtml(pLines.join("\n"), siteId)}</p>`,
    );
  }

  return blocks.join("");
}

export interface ProseJsonMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface ProseJsonNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: ProseJsonNode[];
  marks?: ProseJsonMark[];
  text?: string;
}

function serializeInlineNodes(nodes: ProseJsonNode[] | undefined): string {
  if (!nodes) return "";
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "\n";
      if (node.type === "wikilink") {
        const target = String(node.attrs?.target ?? "");
        const label = String(node.attrs?.label ?? target);
        return label && label !== target
          ? `[[${target}|${label}]]`
          : `[[${target}]]`;
      }
      if (node.type !== "text") return "";
      let text = node.text ?? "";
      for (const mark of node.marks ?? []) {
        if (mark.type === "code") {
          text = `\`${text}\``;
        } else if (mark.type === "bold") {
          text = `**${text}**`;
        } else if (mark.type === "italic") {
          text = `_${text}_`;
        } else if (mark.type === "strike") {
          text = `~~${text}~~`;
        } else if (mark.type === "link") {
          const safeHref = sanitizeProseLinkHref(
            String(mark.attrs?.href ?? ""),
          );
          if (safeHref) {
            const leakedEdit = /^\/[a-z0-9-]+\/edit\/([^?#]+)$/i.exec(safeHref);
            if (leakedEdit) {
              const target = leakedEdit[1]!.replace(/^\/+/, "");
              const cleanLabel = text.replace(/^Garden\//i, "").trim();
              text =
                cleanLabel && cleanLabel !== target
                  ? `[[${target}|${cleanLabel}]]`
                  : `[[${target}]]`;
            } else {
              text = `[${text}](${safeHref})`;
            }
          }
        } else if (mark.type === "styledText") {
          const style = sanitizeInlineStyle(String(mark.attrs?.style ?? ""));
          if (style) {
            text = `<span style="${style}">${text}</span>`;
          }
        }
      }
      return text;
    })
    .join("");
}

/**
 * Serializes a TipTap 3 JSON document back to clean Obsidian-flavored Markdown.
 */
export function proseJsonToMarkdown(doc: ProseJsonNode): string {
  const blocks: string[] = [];
  for (const node of doc.content ?? []) {
    switch (node.type) {
      case "heading": {
        const lvl = Number(node.attrs?.level ?? 2);
        const prefix = "#".repeat(Math.min(4, Math.max(1, lvl)));
        blocks.push(`${prefix} ${serializeInlineNodes(node.content)}`);
        break;
      }
      case "paragraph": {
        const line = serializeInlineNodes(node.content);
        blocks.push(line);
        break;
      }
      case "horizontalRule": {
        blocks.push("---");
        break;
      }
      case "codeBlock": {
        const lang = String(node.attrs?.language ?? "");
        const code = (node.content ?? []).map((c) => c.text ?? "").join("");
        blocks.push(`\`\`\`${lang}\n${code}\n\`\`\``);
        break;
      }
      case "blockquote": {
        const inner = (node.content ?? [])
          .map((c) => `> ${serializeInlineNodes(c.content)}`)
          .join("\n>\n");
        blocks.push(inner);
        break;
      }
      case "bulletList":
      case "orderedList":
      case "taskList": {
        blocks.push(serializeListNode(node, 0));
        break;
      }
      case "gardenComponent": {
        const name = String(node.attrs?.name ?? "Component");
        const props = (node.attrs?.props as Record<string, string>) ?? {};
        blocks.push(serializeComponentBlock(name, props));
        break;
      }
      case "mediaEmbed": {
        const filename = String(node.attrs?.filename ?? "");
        const size = String(node.attrs?.size ?? "").trim();
        blocks.push(size ? `![[${filename}|${size}]]` : `![[${filename}]]`);
        break;
      }
      case "rawHtml": {
        const raw = String(node.attrs?.raw ?? "");
        if (raw) blocks.push(raw);
        break;
      }
      default: {
        const fallback = serializeInlineNodes(node.content);
        if (fallback) blocks.push(fallback);
        break;
      }
    }
  }
  return blocks.join("\n\n").trim();
}
