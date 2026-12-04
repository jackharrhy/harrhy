---
type: C4 Component
title: '@harrhy/prose'
status: stable
groma:
  id: harrhy-prose
  parent: packages
  code:
    - scanner: typescript
      file: packages/prose/src/index.ts
    - scanner: typescript
      file: packages/prose/src/markdown.ts
    - scanner: typescript
      file: packages/prose/src/ssr.ts
      symbol: renderProseSsrHtml
    - scanner: typescript
      file: packages/prose/src/styles.ts
      symbol: proseEditorStyles
  technology: ProseMirror / Markdown, Remix 3
description: Rich markdown editor and safe component-fence SSR renderer.
---

Powers TeaCMS document editing and public markdown rendering.

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [packages/prose/src/index.ts](../../../../../../packages/prose/src/index.ts) | [apps/hub/src/client/site-editor-client.ts](../../../../../../apps/hub/src/client/site-editor-client.ts) | Invokes supplied callbacks: onChange, onSave | typescript |
