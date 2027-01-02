import { CodeBlock } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";
import type { RemixNode } from "remix/component";
import {
  FBT1_BOND,
  FBT1_GRAPHITE,
  fbt1CssVars,
  type Fbt1Preset,
} from "./fbt1-tokens.gen.ts";
import spec from "./spec.ir.gen.json" with { type: "json" };

interface DocNode {
  kind: string;
  name?: string;
  svg?: string;
  args?: string;
  text?: string;
  sectionId?: string;
  depth?: number;
  children?: readonly DocNode[];
}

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

const styles = `
* { box-sizing: border-box; }
body {
  margin: 0;
  font: 16px/1.62 Inter, system-ui, sans-serif;
  background: var(--fb-bg-surface);
  color: var(--fb-ink-primary);
}
a { color: var(--fb-signal-link); text-underline-offset: .2em; }
a:hover { text-decoration-thickness: 2px; }
a:focus-visible, summary:focus-visible { outline: 2px solid var(--fb-signal-link); outline-offset: 3px; }
nav, article { min-width: 0; }
main { display: grid; grid-template-columns: 15rem minmax(0, 44rem); gap: clamp(2rem, 6vw, 6rem); max-width: 69rem; margin: auto; padding: 3.25rem 2rem 7rem; }
nav { align-self: start; position: sticky; top: 2rem; max-height: calc(100vh - 4rem); overflow: auto; padding: .35rem; font-size: .875rem; }
nav a { text-decoration: none; color: var(--fb-ink-secondary); }
nav a:hover, summary:hover { color: var(--fb-ink-primary); text-decoration: underline; }
nav header { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; border-bottom: 1px solid var(--fb-border-subtle); padding-bottom: 1rem; margin-bottom: 1rem; }
nav header a:first-child { font-weight: 600; color: var(--fb-ink-primary); }
nav header a:last-child { font-size: .8125rem; }
nav section a { display: block; padding: .32rem 0; }
nav .contents { display: none; }
nav .index { margin-top: .85rem; border-top: 1px solid var(--fb-border-subtle); padding-top: .85rem; }
.index a { display: block; padding-top: .35rem; }
h1, h2, h3 { line-height: 1.2; letter-spacing: -.03em; margin: 0; }
h1 { font-size: clamp(1.85rem, 3vw, 2.45rem); font-weight: 650; }
article { overflow-wrap: anywhere; }
h1 + p { font-size: 1.125rem; line-height: 1.55; }
h1 + p + p { color: var(--fb-ink-secondary); font-size: .9375rem; }
article section { margin-top: 2.65rem; }
article h2 { font-size: 1.48rem; font-weight: 625; }
article h3 { font-size: 1.12rem; }
article h2 a, article h3 a { text-decoration: none; color: inherit; }
article :is(h2,h3) a:hover::after { content: " #"; color: var(--fb-ink-muted); }
article :target { scroll-margin-top: 2rem; }
article section:target :is(h2,h3)::before { content: ""; position: absolute; margin-left: -.85rem; border-left: 3px solid var(--fb-signal-accent); height: 1.1em; }
p { margin: .9rem 0; }
pre, code { font: .9em/1.55 "IBM Plex Mono", ui-monospace, monospace; }
p code { background: var(--fb-bg-desk); padding: .07em .23em; border-radius: 3px; }
pre { overflow-x: auto; margin: 1.15rem 0; padding: 1rem 1.1rem; background: var(--fb-bg-desk); tab-size: 4; }
table { width: 100%; border-collapse: collapse; text-align: left; margin: 1.2rem 0; font-size: .9375rem; }
caption { text-align: left; color: var(--fb-ink-secondary); margin-bottom: .625rem; }
caption code { color: var(--fb-ink-primary); font-size: 1rem; margin-right: .6rem; }
th, td { border-bottom: 1px solid var(--fb-border-subtle); padding: .45rem .5rem .45rem 0; vertical-align: top; }
th { font-weight: 550; }
thead { font-size: .8125rem; color: var(--fb-ink-secondary); }
.signature { margin-top: 1.6rem; padding: .65rem .85rem; background: var(--fb-bg-desk); }
.signature a { color: inherit; text-decoration: none; }
.signature a:hover { text-decoration: underline; }
.signature .type { color: var(--fb-signal-link); text-decoration: underline; }
.uses { font-size: .9rem; color: var(--fb-ink-secondary); display: flex; flex-wrap: wrap; gap: .3rem .9rem; }
.requirement { border-left: 2px solid var(--fb-signal-accent); padding-left: 1rem; margin: 1.4rem 0; }
.requirement a, .case-link { font-size: .9rem; }
.requirement p { margin-bottom: .35rem; }
.cart { margin-top: 2rem; }
.cart h3 { margin-bottom: .4rem; }
.cart h3::first-letter { text-transform: uppercase; }
.cart .listing pre { max-height: none; }
.diagram { margin: 1.5rem 0; text-align: center; }
.diagram img { display: block; margin: auto; max-width: 100%; zoom: 1.3; }
.diagram figcaption { margin: .6rem auto 0; color: var(--fb-ink-secondary); font-size: .9rem; max-width: 54ch; }
.listing {
  margin: 1.25rem 0 .8rem;
  --hui-ink: var(--fb-ink-primary);
  --hui-muted: var(--fb-ink-secondary);
  --hui-space: 1rem;
  --hui-surface: var(--fb-bg-bar);
  --hui-font-mono: "IBM Plex Mono", monospace;
  --hui-font-ui: Inter, sans-serif;
  --hui-font-detail: var(--hui-font-mono);
  --hui-border-width: 0;
  --hui-border: var(--fb-border-idle);
  --hui-panel-radius: 3px;
}
.listing figcaption { font-weight: 550; }
.source { margin-top: 1.35rem; font-weight: 550; }
.source + p { margin-top: .3rem; }
summary { cursor: pointer; }
article details { margin: 1rem 0; border-top: 1px solid var(--fb-border-subtle); padding-top: .85rem; }
@media (max-width: 820px) {
  main { display: block; max-width: 46rem; padding: 1rem 1.2rem 4rem; }
  nav { position: static; max-height: none; padding: .3rem 0 1.5rem; }
  nav header + section { display: none; }
  nav .contents { display: block; }
  nav details section { margin-top: .5rem; }
  pre { font-size: .8125rem; white-space: pre-wrap; }
  details pre, .listing pre { white-space: pre; }
  table { font-size: .875rem; }
}
@media print {
  nav { display: none; }
  main { display: block; padding: 0; }
  pre { white-space: pre-wrap; }
  figure, pre, table, h2, .signature { break-inside: avoid; }
  h2, .signature { break-after: avoid; }
}
`;

function textOf(nodes: readonly DocNode[] = []): string {
  return nodes.map((n) => n.text ?? textOf(n.children)).join("");
}

function inline(text: string): RemixNode[] {
  return text
    .split(/(`[^`\n]+`)/g)
    .map((part, i) =>
      i % 2 ? <code>{linkedType(part.slice(1, -1))}</code> : part,
    );
}

function layout(name: string) {
  const item = spec.abi.structs.find((s) => s.name === name);
  if (!item) throw new Error("Missing layout for " + name);
  return (
    <table>
      <caption>
        <code>{name}</code> {item.size} bytes · {item.align}-byte alignment
      </caption>
      <thead>
        <tr>
          <th>Field</th>
          <th>Type</th>
          <th>Byte offset</th>
        </tr>
      </thead>
      <tbody>
        {item.fields.map((f) => (
          <tr>
            <th scope="row">
              <code>{f.name}</code>
            </th>
            <td>
              <code>{linkedType(f.type)}</code>
            </td>
            <td>{f.offset}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const types = [...spec.abi.structs, ...spec.abi.enums];

function linkedType(name: string) {
  const type = types.find((t) => t.name === name);
  return type ? (
    <a class="type" href={"#" + type.anchor}>
      {name}
    </a>
  ) : (
    name
  );
}

const decisions: Record<string, readonly string[]> = spec.decisions;
function rationale(id: string) {
  return decisions[id]?.map((reason) => (
    <p class="uses">
      <a href={"#" + reason}>Design decision · {decisionTitle(reason)}</a>
    </p>
  ));
}

function decisionTitle(id: string) {
  return id.replace(/^why\//, "").replaceAll("-", " ");
}

function usedBy(name: string) {
  const anchor = types.find((t) => t.name === name)?.anchor;
  const uses = [
    ...spec.abi.fns.filter(
      (fn) =>
        fn.ret === name ||
        fn.params.some((p) => p.type === name) ||
        (anchor && (fn.refs as readonly string[]).includes(anchor)),
    ),
    ...spec.abi.structs.filter((s) => s.fields.some((f) => f.type === name)),
  ];
  return uses.length ? (
    <p class="uses">
      Used by{" "}
      {uses.map((u) => (
        <a href={"#" + (u.anchor || u.name)}>
          <code>{u.name}</code>
        </a>
      ))}
    </p>
  ) : null;
}

function listing(
  theme: Fbt1Preset,
  label: string,
  source: string,
  language = "Odin",
) {
  const tokens = highlightCode(source, {
    language: language.toLowerCase(),
    theme: theme.dark ? "github-dark" : "github-light",
  }).map((token) =>
    token.text.startsWith("//")
      ? { ...token, color: theme.inkSecondary }
      : token,
  );
  return (
    <div class="listing">
      <CodeBlock
        label={label}
        language={language}
        source={source}
        tokens={tokens}
      />
    </div>
  );
}

function diagram(node: DocNode, theme: Fbt1Preset) {
  if (!node.svg) throw new Error("Diagram has no SVG");
  const svg = node.svg
    .replaceAll("THEME_BG", theme.bgSurface)
    .replaceAll("THEME_FG", theme.inkPrimary)
    .replaceAll("THEME_LINE", theme.inkSecondary)
    .replaceAll("THEME_MUTED", theme.inkSecondary)
    .replaceAll("THEME_ACCENT", theme.signalAccent)
    .replaceAll("THEME_SURFACE", theme.bgBar)
    .replaceAll("THEME_BORDER", theme.borderIdle);
  return (
    <figure class="diagram">
      <img
        src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)}
        alt={textOf(node.children).trim()}
      />
      <figcaption>{node.args}</figcaption>
    </figure>
  );
}

function blocks(
  nodes: readonly DocNode[] | undefined,
  theme: Fbt1Preset,
): RemixNode[] {
  const out: RemixNode[] = [];
  let paragraph: RemixNode[] = [];
  function flush() {
    if (paragraph.length) out.push(<p>{paragraph}</p>);
    paragraph = [];
  }
  for (const node of nodes ?? []) {
    const args = node.args?.trim() ?? "";
    if (node.kind === "text") {
      for (const [i, part] of (node.text ?? "").split(/\n\s*\n/).entries()) {
        if (i) flush();
        if (part.trim()) paragraph.push(...inline(part));
      }
      continue;
    }
    if (node.name === "ref") {
      paragraph.push(<a href={"#" + args}>{textOf(node.children) || args}</a>);
      continue;
    }
    flush();
    switch (node.name) {
      case "title":
        break;
      case "section": {
        const heading = <a href={"#" + node.sectionId}>{args}</a>;
        out.push(
          <section id={node.sectionId}>
            {node.depth === 1 ? <h2>{heading}</h2> : <h3>{heading}</h3>}
            {blocks(node.children, theme)}
            {node.sectionId === "conformance-profiles" && (
              <details>
                <summary>Specification fingerprint</summary>
                <code>{spec.specDigest}</code>
              </details>
            )}
            {node.sectionId === "conformance" &&
              spec.carts.map((cart) => (
                <div class="cart" id={"cart-" + cart.id}>
                  <h3>{cart.id.replaceAll("-", " ")}</h3>
                  <a class="case-link" href={"#" + cart.id}>
                    Back to requirement
                  </a>
                  {listing(theme, "Guest cartridge", cart.source, "C")}
                </div>
              ))}
          </section>,
        );
        break;
      }
      case "profile":
        out.push(
          <div id={"profile-" + args}>
            <strong>{args}</strong>
            {blocks(node.children, theme)}
          </div>,
        );
        break;
      case "decision":
        out.push(
          <div id={args}>
            <h3>{decisionTitle(args)}</h3>
            {blocks(node.children, theme)}
          </div>,
        );
        break;
      case "transcluded":
        out.push(
          <blockquote>
            {blocks(node.children, theme)}
            <a href={"#" + args}>Source · {args}</a>
          </blockquote>,
        );
        break;
      case "def":
        out.push(
          <div id={args}>
            {blocks(node.children, theme)}
            {rationale(args)}
          </div>,
        );
        break;
      case "require": {
        const check = spec.cases.find((entry) => entry.id === args);
        out.push(
          <div class="requirement" id={args}>
            {blocks(node.children, theme)}
            {rationale(args)}
            {check ? (
              <details>
                <summary>Run {args}</summary>
                <pre>{check.command}</pre>
                <code>{check.file}</code>
              </details>
            ) : (
              <a href={"#cart-" + args}>View conformance cart · {args}</a>
            )}
          </div>,
        );
        break;
      }
      case "struct": {
        const name = args.split(/\s+/)[0]!;
        out.push(layout(name), usedBy(name));
        break;
      }
      case "enum":
      case "bitflags": {
        const name = args.split(/\s+/)[0]!;
        const item = spec.abi.enums.find((e) => e.name === name);
        if (!item) throw new Error("Missing enum " + name);
        out.push(listing(theme, name, item.odin.trim()), usedBy(name));
        break;
      }
      case "code": {
        const src = textOf(node.children).trim();
        out.push(
          args === "odin" ? listing(theme, "Example", src) : <pre>{src}</pre>,
        );
        break;
      }
      case "sequence":
      case "pic":
        out.push(diagram(node, theme));
        break;
      case "fn": {
        const id = args.split("(")[0]!;
        const fn = spec.abi.fns.find((f) => f.name === id);
        if (!fn) throw new Error("Missing function " + id);
        out.push(
          <div id={id} class="signature">
            <code>
              <a href={"#" + id}>{id}</a>(
              {fn.params.map((p, i) => [
                i ? ", " : "",
                p.name,
                ": ",
                linkedType(p.type),
              ])}
              ){" -> "}
              {linkedType(fn.ret)}
            </code>
          </div>,
          ...blocks(node.children, theme),
        );
        break;
      }
      case "source": {
        if (!args.startsWith("https://"))
          throw new Error("Expected an HTTPS reference");
        out.push(
          <p class="source">
            <a href={args}>{textOf(node.children)}</a>
          </p>,
        );
        break;
      }
      default:
        out.push(...blocks(node.children, theme));
    }
  }
  flush();
  return out;
}

export function renderComputerSpecPage(dark: boolean) {
  const theme = dark ? FBT1_GRAPHITE : FBT1_BOND;
  const links = (
    <section>
      {spec.toc.map((item) => (
        <a href={"#" + item.id}>{item.title}</a>
      ))}
      <a href="#declarations">C and Odin declarations</a>
      <details class="index">
        <summary>Symbol index</summary>
        {[...types, ...spec.abi.fns]
          .toSorted((a, b) => a.name.localeCompare(b.name, "en"))
          .map((t) => (
            <a href={"#" + (t.anchor || t.name)}>
              <code>{t.name}</code>
            </a>
          ))}
      </details>
    </section>
  );
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>{spec.title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{`${COMPUTER_FONTS_CSS}\n:root { ${fbt1CssVars(theme)} }\n${styles}`}</style>
      </head>
      <body>
        <main>
          <nav aria-label="Contents">
            <header>
              <a href="/">← ComputerJack</a>
              <a href={dark ? "/spec" : "/spec?theme=dark"}>
                {dark ? "Light" : "Dark"}
              </a>
            </header>
            {links}
            <details class="contents">
              <summary>Contents</summary>
              {links}
            </details>
          </nav>
          <article>
            <h1>{spec.title}</h1>
            {blocks(spec.nodes, theme)}
            <section id="declarations">
              <h2>
                <a href="#declarations">C and Odin declarations</a>
              </h2>
              <details>
                <summary>C</summary>
                {listing(theme, "Declarations", spec.abi.cHeader, "C")}
              </details>
              <details>
                <summary>Odin</summary>
                {listing(theme, "Declarations", spec.abi.odin)}
              </details>
            </section>
          </article>
        </main>
      </body>
    </html>
  );
}
