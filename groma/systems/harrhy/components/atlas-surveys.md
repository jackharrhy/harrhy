---
type: C4 Component
title: Atlas surveys
status: stable
groma:
  id: atlas-surveys
  parent: harrhy
  code:
    - scanner: odin
      file: computer/carts/atlas/camera.odin
    - scanner: odin
      file: computer/carts/atlas/main.odin
    - scanner: odin
      file: computer/carts/atlas/map.odin
    - scanner: odin
      file: computer/tools/atlas/blender.odin
    - scanner: odin
      file: computer/tools/atlas/buildings.odin
    - scanner: odin
      file: computer/tools/atlas/elevation.odin
    - scanner: odin
      file: computer/tools/atlas/gdal.odin
    - scanner: odin
      file: computer/tools/atlas/import.odin
    - scanner: odin
      file: computer/tools/atlas/importer_test.odin
    - scanner: odin
      file: computer/tools/atlas/main.odin
    - scanner: odin
      file: computer/tools/atlas/output.odin
    - scanner: odin
      file: computer/tools/atlas/overture.odin
      symbol: additions
    - scanner: odin
      file: computer/tools/atlas/survey.odin
    - scanner: odin
      file: computer/tools/atlas/tri.odin
    - scanner: odin
      file: computer/tools/atlas/world.odin
  technology: Odin
description: Navigates the survey view and imports local geographic data into World maps.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/tools/atlas/main.odin](../../../../computer/tools/atlas/main.odin) | [computer/shared/site/survey.odin](../../../../computer/shared/site/survey.odin) | Assigns surveyed building parts to parent outlines (build_map → assign_parents). | Odin |
| [computer/tools/atlas/world.odin](../../../../computer/tools/atlas/world.odin) | [computer/engine/author/project.odin](../../../../computer/engine/author/project.odin) | Opens the World project to resolve survey finishes (resolve_palette → open_project). | Odin |
| [computer/tools/atlas/world.odin](../../../../computer/tools/atlas/world.odin) | [computer/engine/compiler/model.odin](../../../../computer/engine/compiler/model.odin) | Encodes survey models for the World project (write_world → save_model_bytes). | Odin |
