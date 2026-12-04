---
type: C4 Component
title: Hub Site Plugins
status: stable
groma:
  id: hub-site-plugins
  parent: hub
  code:
    - scanner: typescript
      file: apps/hub/src/plugins/registry.tsx
    - scanner: typescript
      file: apps/hub/src/plugins/shared-styles.ts
    - scanner: typescript
      file: apps/hub/src/plugins/analytics/index.tsx
      symbol: analyticsPlugin
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/editor.ts
      symbol: renderEightMbNode
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/index.tsx
      symbol: eightMbPlugin
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/ssr.tsx
      symbol: renderEightMbPublic
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/styles.ts
      symbol: legacyStyles
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/advanced.ts
      symbol: initAdvanced
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/types.ts
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/diagnostics.ts
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/domain.ts
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/legacy-cache.ts
      symbol: clearLegacyCache
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/main.ts
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/media.worker.ts
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/preview.ts
      symbol: createPreview
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/storage.ts
      symbol: clearStaleExports
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/client/ui.ts
    - scanner: typescript
      file: apps/hub/src/plugins/8mb/workspace-html.ts
      symbol: EIGHT_MB_WORKSPACE_HTML
    - scanner: typescript
      file: apps/hub/src/plugins/contact-form/editor.ts
      symbol: renderContactFormNode
    - scanner: typescript
      file: apps/hub/src/plugins/contact-form/index.tsx
      symbol: contactFormPlugin
    - scanner: typescript
      file: apps/hub/src/plugins/contact-form/orb.ts
    - scanner: typescript
      file: apps/hub/src/plugins/contact-form/schema.gen.ts
    - scanner: typescript
      file: apps/hub/src/plugins/contact-form/ssr.tsx
      symbol: renderContactFormPublic
    - scanner: typescript
      file: apps/hub/src/plugins/guestbook/editor.ts
      symbol: renderGuestbookNode
    - scanner: typescript
      file: apps/hub/src/plugins/guestbook/index.tsx
      symbol: guestbookPlugin
    - scanner: typescript
      file: apps/hub/src/plugins/guestbook/orb.ts
    - scanner: typescript
      file: apps/hub/src/plugins/guestbook/schema.gen.ts
    - scanner: typescript
      file: apps/hub/src/plugins/guestbook/ssr.tsx
      symbol: renderGuestbookPublic
    - scanner: typescript
      file: apps/hub/src/plugins/riso/editor.ts
    - scanner: typescript
      file: apps/hub/src/plugins/riso/index.tsx
      symbol: andrewRisoPlugin
    - scanner: typescript
      file: apps/hub/src/plugins/riso/ssr.tsx
      symbol: renderRisoImagePublic
  technology: TeaCMS Plugin SDK, WASM, Orbs
description: 'Built-in site plugins: 8mb (FFmpeg WASM), Contact Form, Guestbook, Riso, Analytics.'
---

Registers site plugins with optional child Orbs, Prose components, TeaCMS admin tabs, and public /_plugins/:id/* handlers.
