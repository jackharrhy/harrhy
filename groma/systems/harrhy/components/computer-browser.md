---
type: C4 Component
title: Browser modules
status: stable
groma:
  id: computer-browser
  parent: harrhy
  code:
    - scanner: odin
      file: computer/hosts/web/chip/main.odin
    - scanner: odin
      file: computer/hosts/web/chip/parallel.odin
    - scanner: odin
      file: computer/hosts/web/session/core.odin
    - scanner: odin
      file: computer/hosts/web/session/movie.odin
    - scanner: odin
      file: computer/hosts/web/session/project.odin
    - scanner: odin
      file: computer/hosts/web/session/quality.odin
    - scanner: odin
      file: computer/hosts/web/session/wires.odin
    - scanner: odin
      file: computer/hosts/web/fields/field.odin
  technology: Odin
description: Exports the session, field compiler and audio chip for the browser host.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/hosts/web/chip/main.odin](../../../../computer/hosts/web/chip/main.odin) | [computer/shared/chip/chip.odin](../../../../computer/shared/chip/chip.odin) | Bakes the browser patch with the supplied DSP callbacks (publish → bake). | Odin |
| [computer/hosts/web/fields/field.odin](../../../../computer/hosts/web/fields/field.odin) | [computer/core/shaders/bento/compiler.odin](../../../../computer/core/shaders/bento/compiler.odin) | Compiles live mesh shader source with Bento (compile_mesh → cart). | Odin |
| [computer/hosts/web/session/core.odin](../../../../computer/hosts/web/session/core.odin) | [computer/server/game/controls/controls.odin](../../../../computer/server/game/controls/controls.odin) | Forecasts pending player controls in the browser (forecast → forecast). | Odin |
| [computer/hosts/web/session/core.odin](../../../../computer/hosts/web/session/core.odin) | [computer/core/network/pages.odin](../../../../computer/core/network/pages.odin) | Assembles incoming snapshot pages (snapshot → receive_page). | Odin |
