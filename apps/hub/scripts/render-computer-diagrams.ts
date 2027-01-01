// Resolve the compiler's diagrams at publication time, outside the Worker.
import { readFileSync } from "node:fs";
import { renderMermaidSVG } from "beautiful-mermaid";

interface Node {
  children?: Node[];
  mermaid?: string;
  svg?: string;
}

function render(node: Node) {
  if (node.mermaid) {
    node.svg = renderMermaidSVG(node.mermaid, {
      bg: "THEME_BG",
      fg: "THEME_FG",
      accent: "THEME_ACCENT",
      line: "THEME_LINE",
      muted: "THEME_MUTED",
      border: "THEME_BORDER",
      surface: "THEME_SURFACE",
      transparent: true,
      padding: 16,
      layerSpacing: 32,
      nodeSpacing: 26,
    }).replace(/@import\s+url\([^)]+\);?\s*/g, "");
  }
  node.children?.forEach(render);
}

const doc = JSON.parse(readFileSync(0, "utf8"));
doc.nodes.forEach(render);
process.stdout.write(JSON.stringify(doc));
