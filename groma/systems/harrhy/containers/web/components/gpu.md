---
type: C4 Component
title: WebGPU presentation
status: stable
groma:
  id: gpu
  parent: web
  code:
    - scanner: typescript
      file: computer/hosts/web/src/gpu.ts
    - scanner: typescript
      file: computer/hosts/web/src/optics.ts
      symbol: createOptics
    - scanner: typescript
      file: computer/hosts/web/src/programs.ts
    - scanner: typescript
      file: computer/hosts/web/src/queries.ts
    - scanner: typescript
      file: computer/hosts/web/src/display.ts
      symbol: shareDisplay
    - scanner: typescript
      file: computer/hosts/web/src/quality.ts
  technology: TypeScript
---
