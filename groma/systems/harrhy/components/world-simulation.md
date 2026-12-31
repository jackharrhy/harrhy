---
type: C4 Component
title: World simulation
status: stable
groma:
  id: world-simulation
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/runtime/assembly.odin
    - scanner: odin
      file: computer/engine/runtime/board.odin
    - scanner: odin
      file: computer/engine/runtime/boot.odin
    - scanner: odin
      file: computer/engine/runtime/bores.odin
    - scanner: odin
      file: computer/engine/runtime/brush.odin
    - scanner: odin
      file: computer/engine/runtime/camera.odin
    - scanner: odin
      file: computer/engine/runtime/coat_geometry.odin
    - scanner: odin
      file: computer/engine/runtime/coat_mask.odin
    - scanner: odin
      file: computer/engine/runtime/coating.odin
    - scanner: odin
      file: computer/engine/runtime/commands.odin
    - scanner: odin
      file: computer/engine/runtime/console.odin
    - scanner: odin
      file: computer/engine/runtime/contacts.odin
    - scanner: odin
      file: computer/engine/runtime/cutters.odin
    - scanner: odin
      file: computer/engine/runtime/deck.odin
    - scanner: odin
      file: computer/engine/runtime/device.odin
      symbol: configure_device
    - scanner: odin
      file: computer/engine/runtime/document.odin
    - scanner: odin
      file: computer/engine/runtime/dynamics.odin
    - scanner: odin
      file: computer/engine/runtime/edits.odin
    - scanner: odin
      file: computer/engine/runtime/entities.odin
    - scanner: odin
      file: computer/engine/runtime/fasteners.odin
    - scanner: odin
      file: computer/engine/runtime/finish_layers.odin
    - scanner: odin
      file: computer/engine/runtime/fixture.odin
    - scanner: odin
      file: computer/engine/runtime/frame.odin
    - scanner: odin
      file: computer/engine/runtime/geometry.odin
    - scanner: odin
      file: computer/engine/runtime/gpu_bvh.odin
    - scanner: odin
      file: computer/engine/runtime/history.odin
      symbol: record_change
    - scanner: odin
      file: computer/engine/runtime/hooks.odin
      symbol: Hooks
    - scanner: odin
      file: computer/engine/runtime/input.odin
    - scanner: odin
      file: computer/engine/runtime/inspector.odin
    - scanner: odin
      file: computer/engine/runtime/instruments.odin
    - scanner: odin
      file: computer/engine/runtime/joints.odin
    - scanner: odin
      file: computer/engine/runtime/lift.odin
    - scanner: odin
      file: computer/engine/runtime/lights.odin
    - scanner: odin
      file: computer/engine/runtime/load.odin
    - scanner: odin
      file: computer/engine/runtime/materials.odin
    - scanner: odin
      file: computer/engine/runtime/movement.odin
    - scanner: odin
      file: computer/engine/runtime/notes.odin
    - scanner: odin
      file: computer/engine/runtime/optics.odin
    - scanner: odin
      file: computer/engine/runtime/overlay.odin
    - scanner: odin
      file: computer/engine/runtime/palette.odin
    - scanner: odin
      file: computer/engine/runtime/participants.odin
    - scanner: odin
      file: computer/engine/runtime/parts.odin
    - scanner: odin
      file: computer/engine/runtime/patch.odin
    - scanner: odin
      file: computer/engine/runtime/patch_light.odin
    - scanner: odin
      file: computer/engine/runtime/path.odin
    - scanner: odin
      file: computer/engine/runtime/picking.odin
    - scanner: odin
      file: computer/engine/runtime/portal.odin
    - scanner: odin
      file: computer/engine/runtime/probes.odin
    - scanner: odin
      file: computer/engine/runtime/rack.odin
    - scanner: odin
      file: computer/engine/runtime/radial.odin
    - scanner: odin
      file: computer/engine/runtime/radiosity.odin
    - scanner: odin
      file: computer/engine/runtime/records.odin
    - scanner: odin
      file: computer/engine/runtime/reflections.odin
    - scanner: odin
      file: computer/engine/runtime/regions.odin
    - scanner: odin
      file: computer/engine/runtime/render.odin
    - scanner: odin
      file: computer/engine/runtime/residency.odin
    - scanner: odin
      file: computer/engine/runtime/room.odin
    - scanner: odin
      file: computer/engine/runtime/rope.odin
    - scanner: odin
      file: computer/engine/runtime/shadow_debug.odin
    - scanner: odin
      file: computer/engine/runtime/shadow_instances.odin
    - scanner: odin
      file: computer/engine/runtime/shadows.odin
    - scanner: odin
      file: computer/engine/runtime/shared_canvas.odin
    - scanner: odin
      file: computer/engine/runtime/snapshot.odin
    - scanner: odin
      file: computer/engine/runtime/solve.odin
    - scanner: odin
      file: computer/engine/runtime/sound.odin
    - scanner: odin
      file: computer/engine/runtime/spawn.odin
    - scanner: odin
      file: computer/engine/runtime/stock.odin
    - scanner: odin
      file: computer/engine/runtime/storage.odin
    - scanner: odin
      file: computer/engine/runtime/studio.odin
    - scanner: odin
      file: computer/engine/runtime/sun.odin
    - scanner: odin
      file: computer/engine/runtime/surface_pick.odin
    - scanner: odin
      file: computer/engine/runtime/sweep.odin
    - scanner: odin
      file: computer/engine/runtime/terminal.odin
    - scanner: odin
      file: computer/engine/runtime/terrain.odin
    - scanner: odin
      file: computer/engine/runtime/things.odin
    - scanner: odin
      file: computer/engine/runtime/tools.odin
    - scanner: odin
      file: computer/engine/runtime/transform.odin
    - scanner: odin
      file: computer/engine/runtime/upload.odin
    - scanner: odin
      file: computer/engine/runtime/visibility.odin
    - scanner: odin
      file: computer/engine/runtime/workspace_graph.odin
    - scanner: odin
      file: computer/engine/runtime/world_edit.odin
      symbol: world_edit
  technology: Odin
description: Simulates the room, processes input and submits the scene for rendering.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/engine/runtime/deck.odin](../../../../computer/engine/runtime/deck.odin) | [computer/shared/studio/instrument.odin](../../../../computer/shared/studio/instrument.odin) | Compiles the inserted instrument for the deck (seat_card → compile). | Odin |
| [computer/engine/runtime/probes.odin](../../../../computer/engine/runtime/probes.odin) | [computer/engine/irradiance/rays.odin](../../../../computer/engine/irradiance/rays.odin) | Tests contact occlusion along the ambient probe axes (eval_ambient_cube → blocked). | Odin |
