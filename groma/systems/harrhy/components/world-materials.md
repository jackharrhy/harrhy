---
type: C4 Component
title: Surface materials
status: stable
groma:
  id: world-materials
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/material/blocks.odin
    - scanner: odin
      file: computer/engine/material/catalog.odin
    - scanner: odin
      file: computer/engine/material/faces.odin
    - scanner: odin
      file: computer/engine/material/goldsrc_tile_test.odin
      symbol: rectangular_cutout
    - scanner: odin
      file: computer/engine/material/inspect.odin
    - scanner: odin
      file: computer/engine/material/key.odin
    - scanner: odin
      file: computer/engine/material/library.odin
    - scanner: odin
      file: computer/engine/material/mips.odin
    - scanner: odin
      file: computer/engine/material/refs.odin
    - scanner: odin
      file: computer/engine/material/resize.odin
    - scanner: odin
      file: computer/engine/material/resize_test.odin
    - scanner: odin
      file: computer/engine/material/sheet.odin
    - scanner: odin
      file: computer/engine/fields/cache.odin
    - scanner: odin
      file: computer/engine/fields/cache_test.odin
    - scanner: odin
      file: computer/engine/fields/compiler.odin
    - scanner: odin
      file: computer/engine/texture/png.odin
    - scanner: odin
      file: computer/engine/material/sheetlayout/sheet.odin
      symbol: origin
    - scanner: odin
      file: computer/engine/wear/brush.odin
    - scanner: odin
      file: computer/engine/wear/geometry.odin
    - scanner: odin
      file: computer/engine/wear/grid.odin
    - scanner: odin
      file: computer/engine/wear/model.odin
    - scanner: odin
      file: computer/engine/wear/model_test.odin
    - scanner: odin
      file: computer/engine/wear/sources.odin
      symbol: same_sources
    - scanner: odin
      file: computer/engine/wear/sources_test.odin
      symbol: brush_dependencies
  technology: Odin
description: Compiles procedural fields, builds material sheets and computes wear and texture data.
---
