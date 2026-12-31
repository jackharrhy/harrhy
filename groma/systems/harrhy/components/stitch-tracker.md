---
type: C4 Component
title: Tracker and songs
status: stable
groma:
  id: stitch-tracker
  parent: harrhy
  code:
    - scanner: odin
      file: computer/carts/song/main.odin
    - scanner: odin
      file: computer/shared/song/bank.odin
      symbol: decode
    - scanner: odin
      file: computer/shared/song/bank_test.odin
    - scanner: odin
      file: computer/shared/song/channel.odin
    - scanner: odin
      file: computer/shared/song/effects.odin
    - scanner: odin
      file: computer/shared/song/format.odin
    - scanner: odin
      file: computer/shared/song/player.odin
    - scanner: odin
      file: computer/shared/song/reader.odin
    - scanner: odin
      file: computer/shared/song/sampler.odin
    - scanner: odin
      file: computer/carts/song/dsp/asset.odin
    - scanner: odin
      file: computer/carts/song/dsp/kernel.odin
    - scanner: odin
      file: computer/programs/tracker/midi.odin
    - scanner: odin
      file: computer/programs/tracker/performance.odin
    - scanner: odin
      file: computer/programs/tracker/score.odin
    - scanner: odin
      file: computer/carts/tracker_out/dsp/asset.odin
    - scanner: odin
      file: computer/carts/tracker_out/dsp/kernel.odin
    - scanner: odin
      file: computer/carts/tracker_out/main.odin
  technology: Odin
description: Edits patterns and plays compiled song data.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/carts/tracker_out/dsp/asset.odin](../../../../computer/carts/tracker_out/dsp/asset.odin) | [computer/shared/studio/cartridge.odin](../../../../computer/shared/studio/cartridge.odin) | Restores the instrument graph for tracker playback (prepare → thaw). | Odin |
