---
type: C4 Component
title: Room compiler
status: stable
groma:
  id: world-compiler
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/compiler/bake.odin
      symbol: bake
    - scanner: odin
      file: computer/engine/compiler/batch.odin
    - scanner: odin
      file: computer/engine/compiler/batch_test.odin
    - scanner: odin
      file: computer/engine/compiler/compiler.odin
    - scanner: odin
      file: computer/engine/compiler/coverage.odin
    - scanner: odin
      file: computer/engine/compiler/document.odin
    - scanner: odin
      file: computer/engine/compiler/encode.odin
    - scanner: odin
      file: computer/engine/compiler/model.odin
    - scanner: odin
      file: computer/engine/compiler/model_contacts_test.odin
      symbol: walkable_model_contacts
    - scanner: odin
      file: computer/engine/compiler/model_wear.odin
    - scanner: odin
      file: computer/engine/compiler/model_wear_test.odin
    - scanner: odin
      file: computer/engine/compiler/objects.odin
    - scanner: odin
      file: computer/engine/compiler/patch.odin
    - scanner: odin
      file: computer/engine/compiler/report.odin
    - scanner: odin
      file: computer/engine/compiler/session.odin
    - scanner: odin
      file: computer/engine/compiler/socket.odin
    - scanner: odin
      file: computer/engine/compiler/solids.odin
    - scanner: odin
      file: computer/engine/compiler/storage.odin
    - scanner: odin
      file: computer/engine/compiler/terrain.odin
    - scanner: odin
      file: computer/engine/layout/types.odin
  technology: Odin
description: Compiles authored room geometry, materials and objects into runtime records.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/engine/compiler/objects.odin](../../../../computer/engine/compiler/objects.odin) | [computer/engine/material/faces.odin](../../../../computer/engine/material/faces.odin) | Resolves model surface materials while emitting objects (emit → resolve). | Odin |
| [computer/engine/compiler/batch.odin](../../../../computer/engine/compiler/batch.odin) | [computer/engine/mesh/surface.odin](../../../../computer/engine/mesh/surface.odin) | Rebases mesh indices when extending an existing batch (extend → rebase). | Odin |
| [computer/engine/compiler/compiler.odin](../../../../computer/engine/compiler/compiler.odin) | [computer/engine/lighting/scene.odin](../../../../computer/engine/lighting/scene.odin) | Chooses lighting sample spacing for the scene (setup → spacing). | Odin |
