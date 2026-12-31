---
type: C4 Component
title: Scene construction
status: stable
groma:
  id: world-scene
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/actors/actors.odin
    - scanner: odin
      file: computer/engine/actors/assembly.odin
    - scanner: odin
      file: computer/engine/actors/drawing.odin
      symbol: drawing_plate
    - scanner: odin
      file: computer/engine/actors/fascia.odin
    - scanner: odin
      file: computer/engine/actors/finishing.odin
    - scanner: odin
      file: computer/engine/actors/gantry.odin
    - scanner: odin
      file: computer/engine/actors/gcode.odin
    - scanner: odin
      file: computer/engine/actors/graph.odin
    - scanner: odin
      file: computer/engine/actors/instruments.odin
    - scanner: odin
      file: computer/engine/actors/job.odin
    - scanner: odin
      file: computer/engine/actors/plates.odin
    - scanner: odin
      file: computer/engine/actors/portals.odin
    - scanner: odin
      file: computer/engine/actors/selector.odin
      symbol: selector
    - scanner: odin
      file: computer/engine/actors/workstation.odin
    - scanner: odin
      file: computer/shared/building/shell.odin
    - scanner: odin
      file: computer/shared/building/shell_test.odin
    - scanner: odin
      file: computer/engine/print/curves.odin
    - scanner: odin
      file: computer/engine/print/mount.odin
      symbol: mount
    - scanner: odin
      file: computer/engine/print/pack.odin
    - scanner: odin
      file: computer/engine/print/paper.odin
    - scanner: odin
      file: computer/engine/props/fittings.odin
    - scanner: odin
      file: computer/engine/props/labels.odin
      symbol: label
    - scanner: odin
      file: computer/engine/props/mesh.odin
    - scanner: odin
      file: computer/engine/panel/board.odin
    - scanner: odin
      file: computer/engine/panel/chips.odin
    - scanner: odin
      file: computer/engine/panel/copper.odin
    - scanner: odin
      file: computer/engine/panel/device.odin
    - scanner: odin
      file: computer/engine/panel/drawing.odin
      symbol: drawing
    - scanner: odin
      file: computer/engine/panel/housing.odin
    - scanner: odin
      file: computer/engine/panel/pattern.odin
      symbol: pattern
    - scanner: odin
      file: computer/engine/panel/stock.odin
    - scanner: odin
      file: computer/core/projection/view.odin
    - scanner: odin
      file: computer/engine/scene/camera.odin
    - scanner: odin
      file: computer/engine/scene/field.odin
    - scanner: odin
      file: computer/engine/scene/frame.odin
    - scanner: odin
      file: computer/engine/scene/rows.odin
    - scanner: odin
      file: computer/engine/scene/splat.odin
  technology: Odin
description: Builds actors, props and interactive panels and computes scene projections.
---
