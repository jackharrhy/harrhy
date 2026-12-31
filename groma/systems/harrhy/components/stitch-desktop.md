---
type: C4 Component
title: Stitch desktop
status: stable
groma:
  id: stitch-desktop
  parent: harrhy
  code:
    - scanner: odin
      file: computer/programs/stitch/audio_settings.odin
    - scanner: odin
      file: computer/programs/stitch/canvas_graph.odin
    - scanner: odin
      file: computer/programs/stitch/cards.odin
    - scanner: odin
      file: computer/programs/stitch/checkpoint.odin
    - scanner: odin
      file: computer/programs/stitch/desktop.odin
    - scanner: odin
      file: computer/programs/stitch/document.odin
    - scanner: odin
      file: computer/programs/stitch/events.odin
    - scanner: odin
      file: computer/programs/stitch/execution.odin
    - scanner: odin
      file: computer/programs/stitch/field_ui.odin
    - scanner: odin
      file: computer/programs/stitch/fields.odin
    - scanner: odin
      file: computer/programs/stitch/gestures.odin
    - scanner: odin
      file: computer/programs/stitch/graph.odin
    - scanner: odin
      file: computer/programs/stitch/groups.odin
    - scanner: odin
      file: computer/programs/stitch/input.odin
    - scanner: odin
      file: computer/programs/stitch/instances.odin
    - scanner: odin
      file: computer/programs/stitch/instrument.odin
    - scanner: odin
      file: computer/programs/stitch/library.odin
    - scanner: odin
      file: computer/programs/stitch/magnets.odin
    - scanner: odin
      file: computer/programs/stitch/material_document.odin
    - scanner: odin
      file: computer/programs/stitch/music.odin
    - scanner: odin
      file: computer/programs/stitch/panels.odin
    - scanner: odin
      file: computer/programs/stitch/panes.odin
    - scanner: odin
      file: computer/programs/stitch/patch.odin
    - scanner: odin
      file: computer/programs/stitch/prediction.odin
    - scanner: odin
      file: computer/programs/stitch/presence.odin
    - scanner: odin
      file: computer/programs/stitch/properties.odin
    - scanner: odin
      file: computer/programs/stitch/rack.odin
    - scanner: odin
      file: computer/programs/stitch/rack_storage.odin
    - scanner: odin
      file: computer/programs/stitch/resources.odin
    - scanner: odin
      file: computer/programs/stitch/run.odin
    - scanner: odin
      file: computer/programs/stitch/shared.odin
    - scanner: odin
      file: computer/programs/stitch/state.odin
    - scanner: odin
      file: computer/programs/stitch/storage.odin
    - scanner: odin
      file: computer/programs/stitch/surface.odin
    - scanner: odin
      file: computer/programs/stitch/tracker.odin
    - scanner: odin
      file: computer/programs/stitch/tracker_output.odin
    - scanner: odin
      file: computer/programs/stitch/ui.odin
    - scanner: odin
      file: computer/programs/stitch/ui_bar.odin
    - scanner: odin
      file: computer/programs/stitch/ui_canvas.odin
    - scanner: odin
      file: computer/programs/stitch/ui_chrome.odin
    - scanner: odin
      file: computer/programs/stitch/ui_menus.odin
    - scanner: odin
      file: computer/programs/stitch/ui_render.odin
    - scanner: odin
      file: computer/programs/stitch/windows.odin
    - scanner: odin
      file: computer/programs/stitch/wires.odin
    - scanner: odin
      file: computer/programs/stitch/workspace.odin
    - scanner: odin
      file: computer/carts/stitch/entry.odin
  technology: Odin
description: Runs nested desktops, routes window input and draws the typed canvas.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/programs/stitch/canvas_graph.odin](../../../../computer/programs/stitch/canvas_graph.odin) | [computer/shared/graph/graph.odin](../../../../computer/shared/graph/graph.odin) | Checks socket compatibility before connecting a cable (accept_cable → accepts). | Odin |
| [computer/programs/stitch/canvas_graph.odin](../../../../computer/programs/stitch/canvas_graph.odin) | [computer/programs/materials/sockets.odin](../../../../computer/programs/materials/sockets.odin) | Resolves the material node port shown on the canvas (field_port → port). | Odin |
| [computer/programs/stitch/cards.odin](../../../../computer/programs/stitch/cards.odin) | [computer/programs/tracker/midi.odin](../../../../computer/programs/tracker/midi.odin) | Imports a dropped MIDI file into the tracker (receive_drop → import_midi). | Odin |
