---
type: C4 Component
title: TeaCMS & Site Views
status: stable
groma:
  id: hub-teacms-views
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/views/teacms-editor.tsx
      symbol: renderTeaCmsEditor
    - scanner: typescript
      file: apps/hub/src/views/teacms-assets.tsx
      symbol: renderTeaCmsAssets
    - scanner: typescript
      file: apps/hub/src/views/teacms-chrome.tsx
    - scanner: typescript
      file: apps/hub/src/views/teacms-plugins.tsx
      symbol: renderTeaCmsPluginPage
    - scanner: typescript
      file: apps/hub/src/views/standalone-site.tsx
    - scanner: typescript
      file: apps/hub/src/views/core-components.tsx
      symbol: renderCoreMediaComponent
    - scanner: typescript
      file: apps/hub/src/views/html.ts
    - scanner: typescript
      file: apps/hub/src/client/site-editor-client.ts
    - scanner: typescript
      file: apps/hub/src/client/prose-core-components.ts
      symbol: CORE_PROSE_COMPONENT_RENDERERS
    - scanner: typescript
      file: apps/hub/src/client/prose-node-ui.ts
    - scanner: typescript
      file: apps/hub/src/client/prose-plugins.ts
      symbol: HUB_PROSE_COMPONENT_RENDERERS
    - scanner: typescript
      file: apps/hub/src/shared/component-layout.ts
    - scanner: typescript
      file: apps/hub/src/shared/file-tree.ts
    - scanner: typescript
      file: apps/hub/src/shared/markdown.tsx
    - scanner: typescript
      file: apps/hub/src/shared/site-styles.ts
    - scanner: typescript
      file: apps/hub/src/shared/sites.ts
  technology: Remix 3, @harrhy/ui, @harrhy/prose
description: SSR views and browser editor client for TeaCMS and standalone hosted sites.
---

Renders the TeaCMS editor, asset manager, plugin tabs, and standalone site layouts.

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/hub/src/shared/markdown.tsx](../../../../../../apps/hub/src/shared/markdown.tsx) | [apps/hub/src/views/garden.tsx](../../../../../../apps/hub/src/views/garden.tsx) | Invokes supplied callbacks: renderComponent, resolveLink | typescript |
