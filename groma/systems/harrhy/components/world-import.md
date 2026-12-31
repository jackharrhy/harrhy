---
type: C4 Component
title: Source formats
status: stable
groma:
  id: world-import
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/valve/coordinates.odin
    - scanner: odin
      file: computer/engine/valve/export.odin
    - scanner: odin
      file: computer/engine/valve/fixtures.odin
    - scanner: odin
      file: computer/engine/valve/hull.odin
    - scanner: odin
      file: computer/engine/valve/import.odin
    - scanner: odin
      file: computer/engine/valve/planes.odin
    - scanner: odin
      file: computer/engine/valve/properties.odin
    - scanner: odin
      file: computer/engine/valve/solids.odin
    - scanner: odin
      file: computer/engine/valve/textures.odin
    - scanner: odin
      file: computer/engine/valve/formats/bsp.odin
    - scanner: odin
      file: computer/engine/valve/formats/fs.odin
    - scanner: odin
      file: computer/engine/valve/formats/fs_test.odin
      symbol: pakfile_entries
    - scanner: odin
      file: computer/engine/valve/formats/studio.odin
    - scanner: odin
      file: computer/engine/valve/formats/vmt.odin
    - scanner: odin
      file: computer/engine/valve/formats/vpk.odin
    - scanner: odin
      file: computer/engine/valve/formats/vtf.odin
    - scanner: odin
      file: games/world/tools/goldsrc/viewer/shader.odin
      symbol: main
  technology: Odin
description: Reads Valve maps, textures and models and converts brush data for World.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/engine/valve/export.odin](../../../../computer/engine/valve/export.odin) | [computer/engine/solid/solve.odin](../../../../computer/engine/solid/solve.odin) | Solves solid cells before exporting brush planes (entity → solve). | Odin |
