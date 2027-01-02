---
type: C4 Component
title: Native audio and MIDI
status: stable
groma:
  id: computer-audio
  parent: harrhy
  code:
    - scanner: odin
      file: computer/hosts/native/odin/platform/capture.odin
    - scanner: odin
      file: computer/hosts/native/odin/platform/cocoa_darwin.odin
    - scanner: odin
      file: computer/hosts/native/odin/platform/exclusive_windows.odin
    - scanner: odin
      file: computer/hosts/native/odin/platform/input.odin
    - scanner: odin
      file: computer/hosts/native/odin/platform/sound.odin
    - scanner: odin
      file: computer/hosts/native/odin/platform/sound_darwin.odin
    - scanner: odin
      file: computer/hosts/native/odin/platform/window.odin
    - scanner: odin
      file: computer/hosts/native/odin/instruments/midi.odin
    - scanner: odin
      file: computer/hosts/native/odin/instruments/midi_darwin.odin
    - scanner: odin
      file: computer/hosts/native/odin/instruments/preferences_darwin.odin
    - scanner: odin
      file: computer/hosts/native/odin/instruments/sound.odin
    - scanner: odin
      file: computer/hosts/native/odin/processors/linked.odin
    - scanner: odin
      file: computer/hosts/native/odin/processors/processor.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/chip.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/chip_test.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/mixer.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/queue.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/reader.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/render_ring.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/render_ring_test.odin
    - scanner: odin
      file: computer/hosts/native/odin/audio/room.odin
    - scanner: odin
      file: computer/hosts/native/odin/phonon/phonon.odin
    - scanner: odin
      file: computer/hosts/native/odin/workers/pool.odin
    - scanner: odin
      file: computer/hosts/native/odin/workers/realtime.odin
    - scanner: odin
      file: computer/hosts/native/odin/workers/realtime_test.odin
      symbol: resize_dispatch
  technology: Odin
description: Connects the audio graph to processors, instruments, workers and platform output.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/hosts/native/odin/audio/mixer.odin](../../../../computer/hosts/native/odin/audio/mixer.odin) | [computer/shared/chip/timeline.odin](../../../../computer/shared/chip/timeline.odin) | Renders the audio graph at the requested sample time (pull → render_at). | Odin |
