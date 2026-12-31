---
type: C4 Component
title: Shared projects
status: stable
groma:
  id: stitch-graph
  parent: harrhy
  code:
    - scanner: odin
      file: computer/shared/canvas/routes.odin
    - scanner: odin
      file: computer/shared/canvas/view.odin
    - scanner: odin
      file: computer/shared/graph/graph.odin
    - scanner: odin
      file: computer/shared/project/project.odin
    - scanner: odin
      file: computer/shared/studio/cartridge.odin
    - scanner: odin
      file: computer/shared/studio/instrument.odin
    - scanner: odin
      file: computer/shared/studio/patch.odin
  technology: Odin
description: Compiles nested projects, validates cables and applies shared graph edits.
---
