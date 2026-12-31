---
type: C4 Component
title: Audio cartridges
status: stable
groma:
  id: stitch-audio
  parent: harrhy
  code:
    - scanner: odin
      file: computer/carts/delay/dsp/kernel.odin
    - scanner: odin
      file: computer/carts/delay/main.odin
    - scanner: odin
      file: computer/carts/oscilloscope/dsp/kernel.odin
      symbol: kernel
    - scanner: odin
      file: computer/carts/oscilloscope/main.odin
    - scanner: odin
      file: computer/carts/speakers/dsp/kernel.odin
    - scanner: odin
      file: computer/carts/speakers/main.odin
    - scanner: odin
      file: computer/carts/sweep/dsp/asset.odin
    - scanner: odin
      file: computer/carts/sweep/dsp/kernel.odin
    - scanner: odin
      file: computer/carts/sweep/main.odin
    - scanner: odin
      file: computer/carts/sweep/points.odin
  technology: Odin
description: Supplies Sweep, Delay, Oscilloscope and Speakers panels and kernels.
---
