---
type: C4 Component
title: GPU presentation
status: stable
groma:
  id: computer-graphics
  parent: harrhy
  code:
    - scanner: odin
      file: computer/hosts/native/odin/device/attachments.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/bindings.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/cache.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/cartridge.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/compute.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/device.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/draw.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/geometry.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/image.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/indexed.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/layers.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/optics.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/pane.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/pipeline.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/programs.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/quality.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/queries.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/spall.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/submission.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/textures.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/tiles.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/transfer.odin
    - scanner: odin
      file: computer/hosts/native/odin/device/triangles.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/commands.odin
      symbol: decode
    - scanner: odin
      file: computer/hosts/native/odin/graphics/composite.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/copy.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/damage.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/damage_test.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/execution.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/index.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/layers.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/optics.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/pass.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/pipelines.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/plan.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/program.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/scene.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/submission.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/types.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/validation.odin
    - scanner: odin
      file: computer/hosts/native/odin/graphics/world.odin
    - scanner: odin
      file: computer/hosts/native/odin/presenter/inspection.odin
    - scanner: odin
      file: computer/hosts/native/odin/presenter/live_bento.odin
      symbol: Live_Source
    - scanner: odin
      file: computer/hosts/native/odin/presenter/main.odin
    - scanner: odin
      file: computer/hosts/native/odin/presenter/returns.odin
    - scanner: odin
      file: computer/hosts/native/odin/presenter/scene.odin
    - scanner: odin
      file: computer/hosts/native/odin/presenter/specialise.odin
    - scanner: odin
      file: computer/hosts/native/odin/presenter/window.odin
    - scanner: odin
      file: computer/hosts/native/odin/residency/cache.odin
    - scanner: odin
      file: computer/hosts/native/odin/screen/surface.odin
  technology: Odin
description: Validates and presents drawing work, manages surface lifetimes and texture residency.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/hosts/native/odin/device/quality.odin](../../../../computer/hosts/native/odin/device/quality.odin) | [computer/shared/quality/quality.odin](../../../../computer/shared/quality/quality.odin) | Feeds measured GPU time to adaptive scene resolution (sample_scene → observe_scene). | Odin |
