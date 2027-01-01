import { type RemixNode } from "remix/component";
import {
  FBT1_BOND,
  FBT1_GRAPHITE,
  fbt1CssVars,
  type Fbt1Preset,
} from "./fbt1-tokens.gen.ts";
import rawSpec from "./spec.ir.gen.json" with { type: "json" };

interface TocEntry {
  readonly number: string;
  readonly id: string;
  readonly title: string;
  readonly depth: number;
}

interface Backlink {
  readonly kind: "ref" | "transclude";
  readonly file: string;
  readonly line: number;
}

interface AnchorInfo {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly backlinks: readonly Backlink[];
}

interface StructField {
  readonly name: string;
  readonly type: string;
  readonly offset: number;
}

interface StructInfo {
  readonly name: string;
  readonly align: number;
  readonly size: number;
  readonly anchor: string;
  readonly doc: string;
  readonly fields: readonly StructField[];
}

interface FdocNode {
  readonly kind: "text" | "tag";
  readonly text?: string;
  readonly name?: string;
  readonly args?: string;
  readonly file?: string;
  readonly line?: number;
  readonly sectionId?: string;
  readonly sectionNumber?: string;
  readonly depth?: number;
  readonly children?: readonly FdocNode[];
}

interface SpecIr {
  readonly title: string;
  readonly toc: readonly TocEntry[];
  readonly anchors: readonly AnchorInfo[];
  readonly abi: {
    readonly cHeader: string;
    readonly odin: string;
    readonly structs: readonly StructInfo[];
  };
  readonly nodes: readonly FdocNode[];
}

const SPEC = rawSpec as unknown as SpecIr;

// Shared @font-face declarations for InterVariable + IBM Plex Mono served from /fonts/*
export const COMPUTER_FONTS_CSS = `
@font-face {
  font-family: "Inter";
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url("/fonts/InterVariable.woff2") format("woff2");
}
@font-face {
  font-family: "Inter";
  font-style: italic;
  font-weight: 100 900;
  font-display: swap;
  src: url("/fonts/InterVariable-Italic.woff2") format("woff2");
}
@font-face {
  font-family: "IBM Plex Mono";
  font-style: normal;
  font-weight: 100 700;
  font-display: swap;
  src: url("/fonts/ibm-plex-mono-latin.woff2") format("woff2");
}
`;

// W3C / Bikeshed technical report layout driven 100% by compiled FBT1 tokens
const SPEC_CSS = `
:root {
  --fb-font-sans: "Inter", system-ui, -apple-system, sans-serif;
  --fb-font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}

*, *::before, *::after { box-sizing: border-box; }
html { scroll-behavior: smooth; background: var(--fb-bg-surface); color: var(--fb-ink-primary); }
body {
  margin: 0;
  font-family: var(--fb-font-sans);
  font-size: 15px;
  line-height: 1.62;
  color: var(--fb-ink-primary);
  background: var(--fb-bg-surface);
  -webkit-font-smoothing: antialiased;
}

.spec-shell {
  display: grid;
  grid-template-columns: 272px minmax(0, 1fr);
  min-height: 100vh;
}

/* Fixed W3C / Bikeshed left directory */
.spec-toc {
  position: sticky;
  top: 0;
  height: 100vh;
  overflow-y: auto;
  background: var(--fb-bg-desk);
  border-right: 1px solid var(--fb-border-idle);
  padding: 20px 16px 32px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.spec-toc-brand {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--fb-border-idle);
}

.spec-toc-back {
  font-family: var(--fb-font-mono);
  font-size: 11px;
  color: var(--fb-ink-secondary);
  text-decoration: none;
  letter-spacing: 0.02em;
}
.spec-toc-back:hover { color: var(--fb-wire-copper); text-decoration: underline; }

.spec-toc-id {
  font-family: var(--fb-font-mono);
  font-size: 11px;
  font-weight: 600;
  color: var(--fb-wire-copper);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.spec-toc-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--fb-ink-primary);
  letter-spacing: -0.015em;
  line-height: 1.25;
}

.spec-toc-heading {
  font-family: var(--fb-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--fb-ink-muted);
  margin: 0 0 8px;
}

.spec-toc-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.spec-toc-link {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 6px;
  color: var(--fb-ink-primary);
  text-decoration: none;
  font-size: 13px;
  line-height: 1.35;
  border-left: 2px solid transparent;
}
.spec-toc-link:hover {
  background: var(--fb-note-bg);
  border-left-color: var(--fb-wire-copper);
  color: var(--fb-ink-primary);
}
.spec-toc-num {
  font-family: var(--fb-font-mono);
  font-size: 11.5px;
  color: var(--fb-ink-muted);
  min-width: 22px;
  font-variant-numeric: tabular-nums;
}
.spec-toc-def {
  justify-content: space-between;
  font-family: var(--fb-font-mono);
  font-size: 12px;
}
.spec-toc-count {
  font-size: 11px;
  color: var(--fb-wire-copper);
}

/* Main W3C technical report slab */
.spec-main {
  min-width: 0;
  overflow-wrap: anywhere;
  max-width: 820px;
  width: 100%;
  padding: 44px 56px 96px;
}

.spec-header {
  padding-bottom: 24px;
  margin-bottom: 32px;
  border-bottom: 2px solid var(--fb-border-focus);
}

.spec-status {
  font-family: var(--fb-font-mono);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--fb-wire-copper);
  margin: 0 0 10px;
}

.spec-h1 {
  margin: 0 0 18px;
  font-size: 32px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.028em;
  color: var(--fb-ink-primary);
}

.spec-meta {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  gap: 5px 16px;
  margin: 0;
  font-size: 13px;
}
.spec-meta dt {
  font-family: var(--fb-font-mono);
  font-size: 11.5px;
  color: var(--fb-ink-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding-top: 2px;
}
.spec-meta dd {
  margin: 0;
  color: var(--fb-ink-secondary);
}
.spec-meta a {
  color: var(--fb-signal-link);
  text-decoration: none;
}
.spec-meta a:hover { text-decoration: underline; }

.spec-section {
  margin-top: 40px;
  scroll-margin-top: 24px;
}

.spec-h2 {
  margin: 0 0 16px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--fb-border-idle);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.018em;
  color: var(--fb-ink-primary);
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.spec-secno {
  font-family: var(--fb-font-mono);
  font-size: 15px;
  font-weight: 600;
  color: var(--fb-wire-copper);
  text-decoration: none;
}
.spec-secno:hover { text-decoration: underline; }

.spec-p {
  margin: 0 0 14px;
  color: var(--fb-ink-primary);
}

.spec-code-inline {
  font-family: var(--fb-font-mono);
  font-size: 0.87em;
  background: var(--fb-bg-desk);
  padding: 1px 5px;
  border: 1px solid var(--fb-border-subtle);
  color: var(--fb-ink-primary);
}

.spec-ref {
  font-family: var(--fb-font-mono);
  font-size: 0.9em;
  color: var(--fb-signal-link);
  text-decoration: none;
  border-bottom: 1px dotted var(--fb-signal-link);
}
.spec-ref:hover { border-bottom-style: solid; }

/* W3C / Bikeshed definition block (flat, crisp, no SaaS card soup) */
.spec-def {
  margin: 20px 0;
  padding: 12px 0 12px 18px;
  border-left: 3px solid var(--fb-wire-copper);
  scroll-margin-top: 24px;
}

.spec-def-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 8px;
  font-family: var(--fb-font-mono);
  font-size: 12px;
}

.spec-def-id {
  color: var(--fb-wire-copper);
  font-weight: 600;
  text-decoration: none;
}
.spec-def-id:hover { text-decoration: underline; }

.spec-def-loc {
  color: var(--fb-ink-muted);
  font-size: 11.5px;
}

.spec-provenance {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dotted var(--fb-border-idle);
  font-family: var(--fb-font-mono);
  font-size: 11.5px;
  color: var(--fb-ink-muted);
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
}

/* Xanadu transclusion block */
.spec-transclude {
  margin: 18px 0;
  padding: 14px 18px;
  background: var(--fb-note-bg);
  border: 1px solid var(--fb-border-subtle);
  border-left: 3px solid var(--fb-signal-link);
}

.spec-transclude-head {
  display: inline-block;
  margin-bottom: 10px;
  font-family: var(--fb-font-mono);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--fb-signal-link);
  text-decoration: none;
}
.spec-transclude-head:hover { text-decoration: underline; }

/* Flat W3C / RFC specification table */
.spec-table-wrap {
  margin: 14px 0;
  border: 1px solid var(--fb-border-idle);
  background: var(--fb-bg-surface);
}

.spec-table-cap {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 7px 12px;
  background: var(--fb-bg-desk);
  border-bottom: 1px solid var(--fb-border-idle);
  font-family: var(--fb-font-mono);
  font-size: 12.5px;
}
.spec-table-cap strong { color: var(--fb-ink-primary); }
.spec-table-cap span { color: var(--fb-ink-muted); font-size: 11.5px; }

.spec-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--fb-font-mono);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.spec-table th {
  text-align: left;
  padding: 6px 12px;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--fb-ink-muted);
  background: var(--fb-note-bg);
  border-bottom: 1px solid var(--fb-border-idle);
}
.spec-table td {
  padding: 6px 12px;
  border-top: 1px solid var(--fb-border-subtle);
}
.spec-table td.ty { color: var(--fb-signal-link); }
.spec-table td.off { color: var(--fb-ink-secondary); }

/* Flat code & bitflags block */
.spec-pre {
  margin: 14px 0;
  padding: 12px 14px;
  background: var(--fb-note-bg);
  border: 1px solid var(--fb-border-idle);
  font-family: var(--fb-font-mono);
  font-size: 12.5px;
  line-height: 1.55;
  overflow-x: auto;
  color: var(--fb-ink-primary);
}
.spec-pre-head {
  color: var(--fb-wire-copper);
  font-weight: 600;
  margin-bottom: 6px;
}

/* Function signature entry */
.spec-fn {
  margin: 14px 0;
  padding: 2px 0 2px 14px;
  border-left: 2px solid var(--fb-border-idle);
}
.spec-fn-sig {
  display: block;
  font-family: var(--fb-font-mono);
  font-size: 13px;
  font-weight: 600;
  color: var(--fb-signal-link);
  margin-bottom: 4px;
}
.spec-fn-doc {
  margin: 0;
  font-size: 14px;
  color: var(--fb-ink-secondary);
}

/* W3C Note callout */
.spec-note {
  margin: 18px 0;
  padding: 12px 16px;
  background: var(--fb-note-bg);
  border-left: 4px solid var(--fb-signal-ok);
  font-size: 14px;
  color: var(--fb-ink-secondary);
}
.spec-note-label {
  display: block;
  font-family: var(--fb-font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--fb-signal-ok);
  margin-bottom: 4px;
}

/* Drafting-paper inline SVG diagram */
.spec-diagram {
  margin: 18px 0;
  padding: 16px;
  background: var(--fb-bg-desk);
  border: 1px solid var(--fb-border-idle);
  overflow-x: auto;
}

.spec-details {
  margin: 12px 0;
  border: 1px solid var(--fb-border-idle);
  background: var(--fb-bg-surface);
}
.spec-details summary {
  cursor: pointer;
  padding: 8px 12px;
  background: var(--fb-bg-desk);
  font-family: var(--fb-font-mono);
  font-size: 12.5px;
  font-weight: 600;
  color: var(--fb-ink-primary);
}
.spec-details[open] summary {
  border-bottom: 1px solid var(--fb-border-idle);
}
.spec-details .spec-pre {
  margin: 0;
  border: none;
}

@media (max-width: 900px) {
  .spec-shell { grid-template-columns: minmax(0, 1fr); }
  .spec-toc { position: static; height: auto; border-right: none; border-bottom: 1px solid var(--fb-border-idle); }
  .spec-main { padding: 28px 20px 64px; }
}
@media (max-width: 540px) {
  .spec-meta { grid-template-columns: minmax(0, 1fr); }
  .spec-meta dt:not(:first-child) { margin-top: 6px; }
  .spec-table th, .spec-table td { padding: 6px; }
}
`;

function anchorHtmlId(id: string): string {
  return `def-${id.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

function flattenText(nodes: readonly FdocNode[] | undefined): string {
  if (!nodes) return "";
  let out = "";
  for (const n of nodes) {
    if (n.kind === "text") out += n.text ?? "";
    else out += flattenText(n.children);
  }
  return out;
}

function renderInlineText(text: string): RemixNode[] {
  const parts = text.split(/(`[^`\n]+`)/g);
  return parts.map((part) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code class="spec-code-inline">{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

function renderProse(raw: string): RemixNode[] {
  const paragraphs = raw
    .split(/\n\s*\n/g)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return paragraphs.map((p) => <p class="spec-p">{renderInlineText(p)}</p>);
}

function renderPicSvg(raw: string, diagramIdx: number): RemixNode {
  const edges: Array<{ lhs: string; rhs: string; label: string }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("//")) continue;
    const arrow = t.indexOf("->");
    if (arrow < 0) continue;
    const lhs = t.slice(0, arrow).trim();
    const rhsAll = t.slice(arrow + 2).trim();
    const colon = rhsAll.indexOf(":");
    const rhs = colon >= 0 ? rhsAll.slice(0, colon).trim() : rhsAll;
    const label = colon >= 0 ? rhsAll.slice(colon + 1).trim() : "";
    edges.push({ lhs, rhs, label });
  }
  if (edges.length === 0) return null;

  const width = 660;
  const rowH = 50;
  const pad = 12;
  const height = edges.length * rowH + pad * 2;
  const boxW = 200;
  const boxH = 32;
  const markerId = `fdoc-arrow-${diagramIdx}`;

  return (
    <figure class="spec-diagram">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        role="img"
        aria-label="Architecture diagram"
        style="display:block;max-width:660px;margin:0 auto;"
      >
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="var(--fb-wire-copper)" />
          </marker>
        </defs>
        {edges.map((e, idx) => {
          const y = pad + idx * rowH + 8;
          const midY = y + boxH / 2;
          const lx = 8;
          const rx = width - 8 - boxW;
          const ax0 = lx + boxW + 6;
          const ax1 = rx - 8;
          return (
            <g>
              <rect
                x={lx}
                y={y}
                width={boxW}
                height={boxH}
                fill="var(--fb-bg-surface)"
                stroke="var(--fb-border-focus)"
                stroke-width="1.2"
              />
              <text
                x={lx + boxW / 2}
                y={midY + 4}
                text-anchor="middle"
                fill="var(--fb-ink-primary)"
                font-size="12"
                font-weight="600"
                font-family="var(--fb-font-sans)"
              >
                {e.lhs}
              </text>
              <line
                x1={ax0}
                y1={midY}
                x2={ax1}
                y2={midY}
                stroke="var(--fb-wire-copper)"
                stroke-width="1.35"
                marker-end={`url(#${markerId})`}
              />
              {e.label && (
                <text
                  x={(ax0 + ax1) / 2}
                  y={midY - 6}
                  text-anchor="middle"
                  fill="var(--fb-ink-secondary)"
                  font-size="10.5"
                  font-family="var(--fb-font-mono)"
                >
                  {e.label}
                </text>
              )}
              <rect
                x={rx}
                y={y}
                width={boxW}
                height={boxH}
                fill="var(--fb-bg-surface)"
                stroke="var(--fb-border-focus)"
                stroke-width="1.2"
              />
              <text
                x={rx + boxW / 2}
                y={midY + 4}
                text-anchor="middle"
                fill="var(--fb-ink-primary)"
                font-size="12"
                font-weight="600"
                font-family="var(--fb-font-sans)"
              >
                {e.rhs}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

function renderStructTable(args: string): RemixNode {
  const name = args.trim().split(/\s+/, 1)[0];
  const layout = SPEC.abi.structs.find((s) => s.name === name);
  if (!layout) throw new Error(`Missing ABI layout for ${name}`);
  return (
    <div class="spec-table-wrap">
      <div class="spec-table-cap">
        <strong>struct {name}</strong>
        <span>{`align=${layout.align} · size=${layout.size}`}</span>
      </div>
      <table class="spec-table">
        <thead>
          <tr>
            <th>Field</th>
            <th>Type</th>
            <th>Byte Offset</th>
          </tr>
        </thead>
        <tbody>
          {layout.fields.map((r) => (
            <tr>
              <td>{r.name}</td>
              <td class="ty">{r.type}</td>
              <td class="off">+{r.offset} B</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderCodeBlock(header: string, body: string): RemixNode {
  const cleaned = body
    .replace(/^\r?\n+|\r?\n+$/g, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[ \t]+/, ""))
    .join("\n");
  return (
    <pre class="spec-pre">
      {header && <div class="spec-pre-head">{header}</div>}
      <code>{cleaned}</code>
    </pre>
  );
}

export function renderComputerSpecPage(
  presetName: "bond" | "graphite" = "bond",
): RemixNode {
  const preset: Fbt1Preset =
    presetName === "graphite" ? FBT1_GRAPHITE : FBT1_BOND;
  const altName = preset.dark ? "bond" : "graphite";
  const altLabel = preset.dark ? "Archival Bond" : "Playground Graphite";
  const anchorMap = new Map<string, AnchorInfo>();
  for (const a of SPEC.anchors) anchorMap.set(a.id, a);
  let picCounter = 0;

  function renderNodes(nodes: readonly FdocNode[] | undefined): RemixNode[] {
    if (!nodes) return [];
    const out: RemixNode[] = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i]!;
      if (n.kind === "text") {
        if (
          i + 1 < nodes.length &&
          nodes[i + 1]?.kind === "tag" &&
          nodes[i + 1]?.name === "ref"
        ) {
          const inlineRuns: RemixNode[] = [...renderInlineText(n.text ?? "")];
          let flushed = false;
          while (i + 1 < nodes.length) {
            const next = nodes[i + 1]!;
            if (next.kind === "tag" && next.name === "ref") {
              const target = (next.args ?? "").trim();
              const label = flattenText(next.children).trim() || target;
              inlineRuns.push(
                <a href={`#${anchorHtmlId(target)}`} class="spec-ref">
                  {label}
                </a>,
              );
              i += 1;
              if (i + 1 < nodes.length && nodes[i + 1]?.kind === "text") {
                const after = nodes[i + 1]!.text ?? "";
                const splitIdx = after.indexOf("\n\n");
                if (splitIdx >= 0) {
                  inlineRuns.push(
                    ...renderInlineText(after.slice(0, splitIdx)),
                  );
                  out.push(<p class="spec-p">{inlineRuns}</p>);
                  out.push(...renderProse(after.slice(splitIdx + 2)));
                  flushed = true;
                  i += 1;
                  break;
                }
                inlineRuns.push(...renderInlineText(after));
                i += 1;
              }
            } else {
              break;
            }
          }
          if (!flushed && inlineRuns.length > 0) {
            out.push(<p class="spec-p">{inlineRuns}</p>);
          }
          continue;
        }
        out.push(...renderProse(n.text ?? ""));
        continue;
      }

      switch (n.name) {
        case "title":
          break;
        case "section": {
          const secId = n.sectionId ?? "sec";
          const num = n.sectionNumber ?? "";
          out.push(
            <section id={secId} class="spec-section">
              <h2 class="spec-h2">
                <a href={`#${secId}`} class="spec-secno">
                  {num}.
                </a>
                <span>{n.args}</span>
              </h2>
              {renderNodes(n.children)}
            </section>,
          );
          break;
        }
        case "def": {
          const id = (n.args ?? "").trim();
          const info = anchorMap.get(id);
          out.push(
            <div id={anchorHtmlId(id)} class="spec-def">
              <div class="spec-def-head">
                <a href={`#${anchorHtmlId(id)}`} class="spec-def-id">
                  @def[{id}]
                </a>
                {info && (
                  <span class="spec-def-loc">
                    {info.file}:{info.line}
                  </span>
                )}
              </div>
              {renderNodes(n.children)}
              {info && info.backlinks.length > 0 && (
                <div class="spec-provenance">
                  <span>Backlinks:</span>
                  {info.backlinks.map((bl) => (
                    <span>
                      {bl.kind} ({bl.file}:{bl.line})
                    </span>
                  ))}
                </div>
              )}
            </div>,
          );
          break;
        }
        case "transcluded": {
          const id = (n.args ?? "").trim();
          out.push(
            <div class="spec-transclude">
              <a href={`#${anchorHtmlId(id)}`} class="spec-transclude-head">
                Transcluded from @def[{id}] ↑
              </a>
              {renderNodes(n.children)}
            </div>,
          );
          break;
        }
        case "struct":
          out.push(renderStructTable(n.args ?? ""));
          break;
        case "bitflags":
          out.push(
            renderCodeBlock(
              `bitflags ${(n.args ?? "").trim()}`,
              flattenText(n.children),
            ),
          );
          break;
        case "code":
          out.push(
            renderCodeBlock((n.args ?? "").trim(), flattenText(n.children)),
          );
          break;
        case "fn": {
          const doc = flattenText(n.children).trim();
          out.push(
            <div class="spec-fn">
              <code class="spec-fn-sig">{n.args}</code>
              {doc && <p class="spec-fn-doc">{renderInlineText(doc)}</p>}
            </div>,
          );
          break;
        }
        case "pic":
          picCounter += 1;
          out.push(renderPicSvg(flattenText(n.children), picCounter));
          break;
        case "note":
          out.push(
            <aside class="spec-note">
              <span class="spec-note-label">Note</span>
              {renderInlineText(flattenText(n.children).trim())}
            </aside>,
          );
          break;
        case "ref": {
          const target = (n.args ?? "").trim();
          const label = flattenText(n.children).trim() || target;
          out.push(
            <a href={`#${anchorHtmlId(target)}`} class="spec-ref">
              {label}
            </a>,
          );
          break;
        }
        default:
          out.push(...renderNodes(n.children));
      }
    }
    return out;
  }

  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>{SPEC.title || "ComputerJack Specification"}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{`${COMPUTER_FONTS_CSS}\n:root {\n  ${fbt1CssVars(preset)}\n}\n${SPEC_CSS}`}</style>
      </head>
      <body>
        <div class="spec-shell">
          <aside class="spec-toc" aria-label="Table of Contents">
            <div class="spec-toc-brand">
              <a href="/" class="spec-toc-back">
                ← computer.harrhy.xyz
              </a>
              <span class="spec-toc-id">FB-SPEC-000 · {preset.name}</span>
              <span class="spec-toc-title">{SPEC.title}</span>
              <a href={`/spec?theme=${altName}`} class="spec-toc-back">
                Switch to {altLabel} →
              </a>
            </div>

            <nav aria-label="Sections">
              <h2 class="spec-toc-heading">Table of Contents</h2>
              <ol class="spec-toc-list">
                {SPEC.toc.map((item) => (
                  <li>
                    <a href={`#${item.id}`} class="spec-toc-link">
                      <span class="spec-toc-num">{item.number}.</span>
                      <span>{item.title}</span>
                    </a>
                  </li>
                ))}
                <li>
                  <a href="#abi-headers" class="spec-toc-link">
                    <span class="spec-toc-num">A.</span>
                    <span>Generated ABI Bindings</span>
                  </a>
                </li>
              </ol>
            </nav>

            <nav aria-label="Definitions">
              <h2 class="spec-toc-heading">Definitions (@def)</h2>
              <ul class="spec-toc-list">
                {SPEC.anchors.map((a) => (
                  <li>
                    <a
                      href={`#${anchorHtmlId(a.id)}`}
                      class="spec-toc-link spec-toc-def"
                    >
                      <span>{a.id}</span>
                      {a.backlinks.length > 0 && (
                        <span class="spec-toc-count">
                          ×{a.backlinks.length}
                        </span>
                      )}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          <main class="spec-main">
            <header class="spec-header">
              <p class="spec-status">
                ComputerJack Technical Report · Working Draft
              </p>
              <h1 class="spec-h1">{SPEC.title}</h1>
              <dl class="spec-meta">
                <dt>Entrypoint</dt>
                <dd>
                  <code class="spec-code-inline">computer/spec/spec.fdoc</code>
                </dd>
                <dt>Compiler</dt>
                <dd>
                  <code class="spec-code-inline">shared/fdoc</code> (Odin) →
                  JSON IR, PDF 1.4, C11, Odin
                </dd>
                <dt>Surface</dt>
                <dd>
                  {SPEC.anchors.length} canonical anchors ·{" "}
                  {SPEC.abi.structs.length} ABI structs ·{" "}
                  <a href="#abi-headers">Jump to generated headers ↓</a>
                </dd>
                <dt>Palette</dt>
                <dd>FB-STD-008 {preset.name} (Oklab perceptual palette)</dd>
              </dl>
            </header>

            {renderNodes(SPEC.nodes)}

            <section id="abi-headers" class="spec-section">
              <h2 class="spec-h2">
                <a href="#abi-headers" class="spec-secno">
                  A.
                </a>
                <span>Generated ABI Bindings</span>
              </h2>
              <details class="spec-details" open>
                <summary>
                  computer.h — C11 ABI header with _Static_assert
                </summary>
                {renderCodeBlock("", SPEC.abi.cHeader)}
              </details>
              <details class="spec-details">
                <summary>spec.odin — Odin bindings with #assert</summary>
                {renderCodeBlock("", SPEC.abi.odin)}
              </details>
            </section>
          </main>
        </div>
      </body>
    </html>
  );
}
