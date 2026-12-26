import { parseHttpUrl } from "@harrhy/orbit/std";
import {
  parseMediaSize,
  sanitizeInlineStyle,
  sanitizeProseLinkHref,
} from "@harrhy/prose/markdown";
import { css, type RemixNode } from "remix/component";
import { CodeBlock, type CodeToken } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";
import { space } from "@harrhy/ui/spacing";

const CODE_LANG_ALIASES: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  py: "python",
  yml: "yaml",
  md: "markdown",
};

const codeBlockWrapStyles = css({
  margin: "1.7em 0",
});

const taskListItemStyles = css({
  listStyle: "none",
  marginLeft: "-1.35em",
  "& input[type='checkbox']": {
    marginRight: "0.45em",
    verticalAlign: "middle",
    accentColor: "#ea580c",
  },
});

const spotifyEmbedWrapStyles = css({
  margin: "1.5em 0",
  "& iframe": {
    width: "100%",
    border: 0,
    borderRadius: "12px",
    display: "block",
  },
});

function highlightSnippet(
  source: string,
  rawLang: string,
): readonly CodeToken[] | null {
  if (!rawLang || rawLang === "txt" || rawLang === "text") return null;
  const language = CODE_LANG_ALIASES[rawLang] ?? rawLang;
  try {
    const tokens = highlightCode(source, { language });
    return tokens.length > 0 ? tokens : null;
  } catch {
    return null;
  }
}

const markdownRootStyles = css({
  // Dark sites set --markdown-ink; style layers stop them overriding `color`.
  color: "var(--markdown-ink, #100f0f)",
  fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  "& > *:first-child": {
    marginTop: 0,
  },
  "& > *:last-child": {
    marginBottom: 0,
  },
  "& h1": {
    fontSize: "2.25em",
    lineHeight: 1.111,
    fontWeight: 800,
    margin: "0 0 0.888em",
  },
  "& h2": {
    fontSize: "1.5em",
    lineHeight: 1.333,
    fontWeight: 700,
    margin: "2em 0 1em",
  },
  "& h3": {
    fontSize: "1.25em",
    lineHeight: 1.6,
    fontWeight: 600,
    margin: "1.6em 0 0.6em",
  },
  "& p": {
    marginTop: 0,
    marginBottom: "1rem",
  },
  "& a": {
    color: "#ea580c",
    textDecoration: "underline",
    fontWeight: 500,
    textUnderlineOffset: "2px",
  },
  "& ul, & ol": {
    marginTop: "1.25em",
    marginBottom: "1.25em",
    paddingLeft: "1.625em",
  },
  "& li": {
    marginTop: 0,
    marginBottom: 0,
  },
  "& li > p": {
    marginTop: 0,
    marginBottom: "0.75rem",
  },
  "& blockquote": {
    margin: "1.6em 0",
    paddingLeft: "1em",
    borderLeft: "0.25rem solid #cecdc3",
    fontStyle: "italic",
    color: "#403e3c",
  },
  "& code": {
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    fontSize: "0.875em",
    fontWeight: 600,
  },
  "& pre": {
    margin: "1.7em 0",
    padding: "0.85em 1.15em",
    overflowX: "auto",
    borderRadius: "0.375rem",
    background: "#f2f0e5",
    border: "1px solid #cecdc3",
    lineHeight: 1.7,
  },
  "& pre code": {
    fontWeight: 400,
    fontSize: "0.875em",
  },
  "& hr": {
    border: "none",
    borderTop: "1px solid #cecdc3",
    margin: "3em 0",
  },
  "& img": {
    maxWidth: "100%",
    height: "auto",
    margin: "1.5em 0",
  },
  "& video": {
    maxWidth: "100%",
    height: "auto",
    margin: "1.5em 0",
  },
});

const centeredBadgeLinkStyles = css({
  display: "block",
  width: "100%",
  textAlign: "center",
  margin: `${space(3)} 0`,
});

const youtubeEmbedWrapStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "16 / 9",
  margin: "1.5em 0",
  borderRadius: "0.375rem",
  overflow: "hidden",
  border: "1px solid #cecdc3",
  background: "#100f0f",
  "& iframe": {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    border: 0,
  },
});

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function extractYouTubeEmbedUrl(rawUrl: string): string | null {
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();
  let videoId: string | null = null;
  if (host === "youtu.be") {
    videoId = parsed.pathname.replace(/^\/+/, "").split("/")[0] ?? null;
  } else if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    if (parsed.pathname === "/watch") {
      videoId = parsed.searchParams.get("v");
    } else if (
      parsed.pathname.startsWith("/embed/") ||
      parsed.pathname.startsWith("/shorts/")
    ) {
      videoId = parsed.pathname.split("/")[2] ?? null;
    }
  }
  if (!videoId || !YOUTUBE_ID_RE.test(videoId)) return null;
  const startRaw =
    parsed.searchParams.get("start") ?? parsed.searchParams.get("t");
  const startSec = startRaw ? Number.parseInt(startRaw, 10) : NaN;
  const qs =
    Number.isFinite(startSec) && startSec > 0 ? `?start=${startSec}` : "";
  return `https://www.youtube-nocookie.com/embed/${videoId}${qs}`;
}

function renderMarkdownMedia(
  alt: string,
  rawHref: string,
  key: string,
): RemixNode {
  const href = rawHref.trim();
  const ytEmbed = extractYouTubeEmbedUrl(href);
  if (ytEmbed) {
    return (
      <div key={key} mix={youtubeEmbedWrapStyles}>
        <iframe
          src={ytEmbed}
          title={alt || "YouTube video"}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      </div>
    );
  }
  if (isSafeHref(href)) {
    return <img key={key} src={href} alt={alt} loading="lazy" />;
  }
  return alt || href;
}

export interface MarkdownRenderOptions {
  resolveLink?: (target: string) => string;
  renderComponent?: (name: string, props: Record<string, string>) => RemixNode;
}

const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a"]);

function encodeAssetPath(filename: string): string {
  return `/asset/${filename
    .replace(/^\/+/, "")
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/")}`;
}

function isSafeHref(href: string): boolean {
  return sanitizeProseLinkHref(href) !== null;
}

function renderEmbed(inner: string, key: string): RemixNode {
  const [rawTarget, rawSize] = inner.split("|");
  const filename = (rawTarget ?? "").trim();
  const extMatch = /\.([a-z0-9]+)$/i.exec(filename);
  const ext = extMatch ? `.${extMatch[1]!.toLowerCase()}` : "";
  const src = encodeAssetPath(filename);

  if (VIDEO_EXTS.has(ext)) {
    return <video key={key} src={src} controls playsInline />;
  }
  if (AUDIO_EXTS.has(ext)) {
    return <audio key={key} src={src} controls />;
  }
  const { width, height } = parseMediaSize(rawSize);
  return (
    <img
      key={key}
      src={src}
      alt={filename}
      width={width}
      height={height}
      loading="lazy"
    />
  );
}

function parseSafeInlineStyle(raw: string): Record<string, string> | undefined {
  const sanitized = sanitizeInlineStyle(raw);
  if (!sanitized) return undefined;
  const out: Record<string, string> = {};
  for (const decl of sanitized.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const camel = decl
      .slice(0, idx)
      .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    out[camel] = decl.slice(idx + 1);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function renderInline(
  text: string,
  keyPrefix: string,
  options: MarkdownRenderOptions,
): RemixNode[] {
  const nodes: RemixNode[] = [];
  const pattern =
    /(`[^`]+`|!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|<span\s+style="([^"]+)"\s*>([\s\S]*?)<\/span>|<em\s*>([\s\S]*?)<\/em>|<strong\s*>([\s\S]*?)<\/strong>|<a\s+([^>]+)>([\s\S]*?)<\/a>|<br\s*\/?>|<i\s+class="([^"]+)"\s*>\s*<\/i>|~~[^~\n]+~~|\*\*[^*]+\*\*|\*[^*\n]+\*|(?<![a-zA-Z0-9])_[^_\n]+_(?![a-zA-Z0-9])|https?:\/\/[^\s<>"')]+)/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("![[") && token.endsWith("]]")) {
      nodes.push(renderEmbed(token.slice(3, -2), key));
    } else if (token.startsWith("![")) {
      const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      if (imgMatch) {
        nodes.push(
          renderMarkdownMedia(imgMatch[1] ?? "", imgMatch[2] ?? "", key),
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("[[") && token.endsWith("]]")) {
      const inner = token.slice(2, -2);
      const [rawTarget, rawAlias] = inner.split("|");
      const target = (rawTarget ?? "").trim();
      const label = (
        rawAlias ??
        target.replace(/^Garden\//i, "").split("#")[0] ??
        target
      ).trim();
      const href = options.resolveLink
        ? options.resolveLink(target)
        : `/${target.toLowerCase().replace(/[^a-z0-9/]+/g, "-")}`;
      nodes.push(
        <a key={key} href={href}>
          {label}
        </a>,
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, rawLabel, rawHref] = linkMatch;
        const leakedEdit = rawHref
          ? /^\/[a-z0-9-]+\/edit\/([^?#]+)$/i.exec(rawHref)
          : null;
        const href = leakedEdit
          ? options.resolveLink
            ? options.resolveLink(leakedEdit[1]!)
            : `/${leakedEdit[1]!.replace(/^\/+/, "")}`
          : rawHref;
        const label =
          leakedEdit && rawLabel
            ? rawLabel.replace(/^Garden\//i, "")
            : rawLabel;
        if (href && isSafeHref(href)) {
          const external =
            href.startsWith("http://") || href.startsWith("https://");
          nodes.push(
            <a
              key={key}
              href={href}
              target={external ? "_blank" : undefined}
              rel={external ? "noopener noreferrer" : undefined}
            >
              {renderInline(label ?? "", `${key}-lbl`, options)}
            </a>,
          );
        } else {
          nodes.push(label ?? token);
        }
      } else {
        nodes.push(token);
      }
    } else if (/^<span\s/i.test(token)) {
      const styleObj = parseSafeInlineStyle(match[2] ?? "");
      const inner = match[3] ?? "";
      nodes.push(
        <span key={key} style={styleObj}>
          {renderInline(inner, `${key}-sp`, options)}
        </span>,
      );
    } else if (/^<em\b/i.test(token)) {
      nodes.push(
        <em key={key}>{renderInline(match[4] ?? "", `${key}-em`, options)}</em>,
      );
    } else if (/^<strong\b/i.test(token)) {
      nodes.push(
        <strong key={key}>
          {renderInline(match[5] ?? "", `${key}-st`, options)}
        </strong>,
      );
    } else if (/^<a\s/i.test(token)) {
      const attrs = match[6] ?? "";
      const href = /\bhref="([^"]+)"/i.exec(attrs)?.[1] ?? "";
      const rawClass = /\bclass="([a-zA-Z0-9 _-]+)"/i.exec(attrs)?.[1];
      const inner = match[7] ?? "";
      if (href && isSafeHref(href)) {
        const external =
          href.startsWith("http://") || href.startsWith("https://");
        nodes.push(
          <a
            key={key}
            href={href}
            class={rawClass}
            target={external ? "_blank" : undefined}
            rel={external ? "noopener noreferrer" : undefined}
          >
            {renderInline(inner, `${key}-a`, options)}
          </a>,
        );
      } else {
        nodes.push(inner);
      }
    } else if (/^<br\b/i.test(token)) {
      nodes.push(<br key={key} />);
    } else if (token.startsWith("<i ")) {
      const cls = match[8] ?? "";
      nodes.push(<i key={key} class={cls} aria-hidden="true" />);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(<del key={key}>{token.slice(2, -2)}</del>);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (/^https?:\/\//i.test(token)) {
      const cleaned = token.replace(/[.,;:!?]+$/, "");
      const trailing = token.slice(cleaned.length);
      nodes.push(
        <a key={key} href={cleaned} target="_blank" rel="noopener noreferrer">
          {cleaned}
        </a>,
      );
      if (trailing) nodes.push(trailing);
    } else {
      nodes.push(token);
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function stripFrontmatter(source: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(source);
  return match ? source.slice(match[0].length) : source;
}

/**
 * Extracts `<link href="..." rel="me">` tags from a note so they can be
 * included in `<head>` for IndieWeb / Fediverse verification.
 */
export function extractRelMeLinks(source: string): string[] {
  const links: string[] = [];
  const rx = /<link\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(source)) !== null) {
    const tag = m[0];
    if (!/\brel=["']me["']/i.test(tag)) continue;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(tag);
    if (hrefMatch?.[1] && isSafeHref(hrefMatch[1])) {
      links.push(hrefMatch[1]);
    }
  }
  return links;
}

function parseComponentBlock(lines: string[]): {
  name: string;
  props: Record<string, string>;
} | null {
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return null;
  const name = nonEmpty[0]!;
  const props: Record<string, string> = {};
  for (const line of nonEmpty.slice(1)) {
    const sep = line.indexOf(":");
    if (sep === -1) continue;
    const k = line.slice(0, sep).trim();
    const v = line.slice(sep + 1).trim();
    if (k) props[k] = v;
  }
  return { name, props };
}

const SAFE_HTML_DIV_CLASSES = new Set([
  "download-links",
  "works-links",
  "works-end",
]);

const SAFE_BADGE_HEIGHT_RE =
  /^(?:(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%)?|auto)$/i;
const SAFE_BORDER_WIDTH_RE =
  /^(?:(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em)|0|thin|medium|thick)$/i;
const SAFE_BORDER_STYLE_RE =
  /^(?:none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i;
const SAFE_BORDER_COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]{3,25}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i;

function sanitizeBadgeHeight(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || !SAFE_BADGE_HEIGHT_RE.test(trimmed)) return "auto";
  return trimmed;
}

function sanitizeBadgeBorder(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (
    !trimmed ||
    /[{};\\@<>]|url\s*\(|expression\s*\(|var\s*\(/i.test(trimmed)
  ) {
    return "none";
  }
  const tokens = trimmed.match(/rgba?\([^)]*\)|\S+/gi);
  if (!tokens || tokens.length === 0 || tokens.length > 3) return "none";
  let sawWidth = false;
  let sawStyle = false;
  let sawColor = false;
  for (const tok of tokens) {
    if (!sawWidth && SAFE_BORDER_WIDTH_RE.test(tok)) {
      sawWidth = true;
    } else if (!sawStyle && SAFE_BORDER_STYLE_RE.test(tok)) {
      sawStyle = true;
    } else if (!sawColor && SAFE_BORDER_COLOR_RE.test(tok)) {
      sawColor = true;
    } else {
      return "none";
    }
  }
  return tokens.join(" ");
}

function renderTrustedHtmlLine(
  line: string,
  key: string,
  options: MarkdownRenderOptions,
): RemixNode | null {
  const trimmed = line.trim();

  // <link href="..." rel="me"> (already hoisted to <head>, emit nothing in body)
  if (/^<link\b[^>]*>$/i.test(trimmed)) {
    return null;
  }

  // Trusted <iframe> embeds (YouTube & Spotify)
  if (/^<iframe\b[^>]*><\/iframe>$/i.test(trimmed)) {
    const src = /\bsrc=["']([^"']+)["']/i.exec(trimmed)?.[1] ?? "";
    const ytEmbed = extractYouTubeEmbedUrl(src);
    if (ytEmbed) {
      const title =
        /\btitle=["']([^"']+)["']/i.exec(trimmed)?.[1] ?? "YouTube video";
      return (
        <div key={key} mix={youtubeEmbedWrapStyles}>
          <iframe
            src={ytEmbed}
            title={title}
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      );
    }
    if (src.startsWith("https://open.spotify.com/embed/")) {
      const rawH = Number.parseInt(
        /\bheight=["'](\d+)["']/i.exec(trimmed)?.[1] ?? "152",
        10,
      );
      const height = Number.isFinite(rawH)
        ? Math.min(400, Math.max(80, rawH))
        : 152;
      return (
        <div key={key} mix={spotifyEmbedWrapStyles}>
          <iframe
            src={src}
            title="Spotify embed"
            height={height}
            loading="lazy"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
          />
        </div>
      );
    }
  }

  // Trusted single-line <div class="download-links|works-links|works-end">...</div>
  const divMatch =
    /^<div\s+class=["']([a-zA-Z0-9 _-]+)["']\s*>([\s\S]*?)<\/div>$/i.exec(
      trimmed,
    );
  if (divMatch) {
    const cls = divMatch[1]!.trim();
    if (SAFE_HTML_DIV_CLASSES.has(cls)) {
      return (
        <div key={key} class={cls}>
          {renderInline(divMatch[2] ?? "", `${key}-div`, options)}
        </div>
      );
    }
  }

  // <a href="..."><img src="..." alt="..." .../></a> (e.g. Gossip's Web badge)
  const linkedImg = /^<a\b([^>]*)>\s*<img\b([^>]*)\/?>\s*<\/a>$/i.exec(trimmed);
  if (linkedImg) {
    const aAttrs = linkedImg[1] ?? "";
    const imgAttrs = linkedImg[2] ?? "";
    const href = /\bhref=["']([^"']+)["']/i.exec(aAttrs)?.[1];
    const src = /\bsrc=["']([^"']+)["']/i.exec(imgAttrs)?.[1];
    const alt = /\balt=["']([^"']*)["']/i.exec(imgAttrs)?.[1] ?? "";
    if (href && src && isSafeHref(href) && isSafeHref(src)) {
      const styleRaw = /\bstyle=["']([^"']+)["']/i.exec(imgAttrs)?.[1] ?? "";
      const heightMatch = /(?:^|;)\s*height:\s*([^;]+)/i.exec(styleRaw);
      const borderMatch = /(?:^|;)\s*border:\s*([^;]+)/i.exec(styleRaw);
      const safeHeight = sanitizeBadgeHeight(heightMatch?.[1]);
      const safeBorder = sanitizeBadgeBorder(borderMatch?.[1]);
      return (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          mix={centeredBadgeLinkStyles}
        >
          <img
            src={src}
            alt={alt}
            mix={css({
              display: "inline-block",
              height: safeHeight,
              border: safeBorder,
            })}
          />
        </a>
      );
    }
  }

  return undefined as unknown as RemixNode;
}

export function renderMarkdown(
  source: string,
  options: MarkdownRenderOptions = {},
): RemixNode {
  const lines = stripFrontmatter(source).replace(/\r\n/g, "\n").split("\n");
  const blocks: RemixNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Fenced code block or ```component block
    const fenceMatch = /^(\s*)```([^\s`]*)\s*$/.exec(line);
    if (fenceMatch) {
      const lang = (fenceMatch[2] ?? "").toLowerCase();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;

      if (lang === "component" && options.renderComponent) {
        const parsed = parseComponentBlock(codeLines);
        if (parsed) {
          const rendered = options.renderComponent(parsed.name, parsed.props);
          if (rendered !== null && rendered !== undefined) {
            blocks.push(<span key={`b-${blockKey++}`}>{rendered}</span>);
          }
        }
        continue;
      }

      const code = codeLines.join("\n");
      const tokens = highlightSnippet(code, lang);
      if (tokens) {
        blocks.push(
          <div key={`b-${blockKey++}`} mix={codeBlockWrapStyles}>
            <CodeBlock
              label={lang}
              source={code}
              tokens={tokens}
              language={CODE_LANG_ALIASES[lang] ?? lang}
            />
          </div>,
        );
      } else {
        blocks.push(
          <pre key={`b-${blockKey++}`}>
            <code>{code}</code>
          </pre>,
        );
      }
      continue;
    }

    // Trusted single-line HTML (e.g. Gossip's Web badge, <link rel="me">, YouTube/Spotify iframe, Luke action-link divs)
    if (
      line.trim().startsWith("<a ") ||
      line.trim().startsWith("<link ") ||
      line.trim().startsWith("<iframe ") ||
      line.trim().startsWith("<div ")
    ) {
      const htmlNode = renderTrustedHtmlLine(line, `b-${blockKey}`, options);
      if (htmlNode !== undefined) {
        if (htmlNode !== null) {
          blocks.push(htmlNode);
          blockKey += 1;
        }
        i += 1;
        continue;
      }
    }

    // Standalone markdown image / YouTube embed ![alt](url)
    const mdMediaMatch = /^\s*!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(line);
    if (mdMediaMatch) {
      blocks.push(
        renderMarkdownMedia(
          mdMediaMatch[1] ?? "",
          mdMediaMatch[2] ?? "",
          `b-${blockKey++}`,
        ),
      );
      i += 1;
      continue;
    }

    // Horizontal rule (markdown or <hr /> HTML)
    if (/^\s*(?:---|\*\*\*|___|<hr\s*\/?>)\s*$/i.test(line)) {
      blocks.push(<hr key={`b-${blockKey++}`} />);
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = renderInline(
        headingMatch[2]!.trim(),
        `h-${blockKey}`,
        options,
      );
      const key = `b-${blockKey++}`;
      if (level === 1) blocks.push(<h1 key={key}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={key}>{content}</h2>);
      else if (level === 3) blocks.push(<h3 key={key}>{content}</h3>);
      else blocks.push(<h4 key={key}>{content}</h4>);
      i += 1;
      continue;
    }

    // Blockquote (recursively renders embeds / code / paragraphs inside)
    if (line.trimStart().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trimStart().startsWith(">")) {
        quoteLines.push(lines[i]!.trimStart().replace(/^>\s?/, ""));
        i += 1;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <blockquote key={key}>
          {renderMarkdown(quoteLines.join("\n"), options)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list (supports nested indentation + task list checkboxes)
    if (/^\s*[-*]\s+/.test(line)) {
      const listKey = `b-${blockKey++}`;
      const listLines: Array<{ indent: number; text: string }> = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        const m = /^(\s*)[-*]\s+(.*)$/.exec(lines[i]!)!;
        const indent = m[1]!.replace(/\t/g, "  ").length;
        listLines.push({ indent, text: m[2]! });
        i += 1;
      }
      const renderNestedUl = (
        startIdx: number,
        baseIndent: number,
        keyPrefix: string,
      ): { node: RemixNode; nextIdx: number } => {
        const items: RemixNode[] = [];
        let cursor = startIdx;
        let idx = 0;
        while (
          cursor < listLines.length &&
          listLines[cursor]!.indent >= baseIndent
        ) {
          const cur = listLines[cursor]!;
          const itemKey = `${keyPrefix}-${idx++}`;
          cursor += 1;
          let nested: RemixNode | null = null;
          if (
            cursor < listLines.length &&
            listLines[cursor]!.indent > cur.indent
          ) {
            const sub = renderNestedUl(
              cursor,
              listLines[cursor]!.indent,
              `${itemKey}-sub`,
            );
            nested = sub.node;
            cursor = sub.nextIdx;
          }
          const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(cur.text);
          if (taskMatch) {
            const checked = taskMatch[1]!.toLowerCase() === "x";
            items.push(
              <li key={itemKey} mix={taskListItemStyles}>
                <input type="checkbox" checked={checked} disabled />
                {renderInline(taskMatch[2]!, itemKey, options)}
                {nested}
              </li>,
            );
          } else {
            items.push(
              <li key={itemKey}>
                {renderInline(cur.text, itemKey, options)}
                {nested}
              </li>,
            );
          }
        }
        return { node: <ul key={keyPrefix}>{items}</ul>, nextIdx: cursor };
      };
      const built = renderNestedUl(0, listLines[0]!.indent, listKey);
      blocks.push(built.node);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: RemixNode[] = [];
      const listKey = `b-${blockKey++}`;
      let itemIdx = 0;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        const itemText = lines[i]!.replace(/^\s*\d+\.\s+/, "");
        const itemKey = `${listKey}-li-${itemIdx++}`;
        items.push(
          <li key={itemKey}>{renderInline(itemText, itemKey, options)}</li>,
        );
        i += 1;
      }
      blocks.push(<ol key={listKey}>{items}</ol>);
      continue;
    }

    // Paragraph (always consume at least the current line so the outer loop
    // is guaranteed to make progress even on unrecognized HTML or fences)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      (paraLines.length === 0 ||
        (lines[i]!.trim() !== "" &&
          !/^\s*```/.test(lines[i]!) &&
          !lines[i]!.trimStart().startsWith(">") &&
          !lines[i]!.trim().startsWith("<a ") &&
          !lines[i]!.trim().startsWith("<link ") &&
          !lines[i]!.trim().startsWith("<iframe ") &&
          !lines[i]!.trim().startsWith("<div ") &&
          !/^(#{1,4})\s+/.test(lines[i]!) &&
          !/^\s*[-*]\s+/.test(lines[i]!) &&
          !/^\s*\d+\.\s+/.test(lines[i]!) &&
          !/^\s*!\[[^\]]*\]\([^)]+\)\s*$/.test(lines[i]!) &&
          !/^\s*(?:---|\*\*\*|___|<hr\s*\/?>)\s*$/i.test(lines[i]!)))
    ) {
      paraLines.push(lines[i]!);
      i += 1;
    }
    const key = `b-${blockKey++}`;
    blocks.push(
      <p key={key}>{renderInline(paraLines.join(" "), key, options)}</p>,
    );
  }

  return <div mix={markdownRootStyles}>{blocks}</div>;
}
