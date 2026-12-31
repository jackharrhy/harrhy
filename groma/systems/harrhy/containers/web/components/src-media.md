---
type: C4 Component
title: Browser video and voice
status: stable
groma:
  id: src-media
  parent: web
  code:
    - scanner: typescript
      file: computer/hosts/web/src/media.ts
    - scanner: typescript
      file: computer/hosts/web/src/movie.ts
    - scanner: typescript
      file: computer/hosts/web/src/camera.ts
      symbol: CameraInput
    - scanner: typescript
      file: computer/hosts/web/src/clip.ts
    - scanner: typescript
      file: computer/hosts/web/src/visual-stream.ts
    - scanner: typescript
      file: computer/hosts/web/src/earshot.ts
      symbol: earshot
  technology: TypeScript
---
