---
type: C4 Component
title: Browser audio devices and chip
status: stable
groma:
  id: audio-chip
  parent: web
  code:
    - scanner: typescript
      file: computer/hosts/web/src/audio-chip.ts
    - scanner: typescript
      file: computer/hosts/web/src/audio-devices.ts
      symbol: AudioDevices
    - scanner: typescript
      file: computer/hosts/web/src/rack-profile.ts
  technology: TypeScript
---
