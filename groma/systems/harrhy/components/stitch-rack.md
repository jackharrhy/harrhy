---
type: C4 Component
title: Audio graph
status: stable
groma:
  id: stitch-rack
  parent: harrhy
  code:
    - scanner: odin
      file: computer/shared/chip/chip.odin
    - scanner: odin
      file: computer/shared/chip/midi.odin
    - scanner: odin
      file: computer/shared/chip/parts.odin
    - scanner: odin
      file: computer/shared/chip/polyphony.odin
    - scanner: odin
      file: computer/shared/chip/routing.odin
    - scanner: odin
      file: computer/shared/chip/timeline.odin
  technology: Odin
description: Schedules processors and mixes MIDI voices and audio blocks.
---
