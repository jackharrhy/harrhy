---
type: C4 Component
title: Video cartridges
status: stable
groma:
  id: stitch-video
  parent: harrhy
  code:
    - scanner: odin
      file: computer/carts/camera/main.odin
    - scanner: odin
      file: computer/carts/composite/main.odin
    - scanner: odin
      file: computer/carts/crt/main.odin
    - scanner: odin
      file: computer/carts/datamosh/main.odin
    - scanner: odin
      file: computer/carts/prism/dsp/kernel.odin
      symbol: kernel
    - scanner: odin
      file: computer/carts/prism/main.odin
    - scanner: odin
      file: computer/carts/projector/main.odin
    - scanner: odin
      file: computer/carts/room_camera/main.odin
  technology: Odin
description: Provides camera inputs, compositing, visual effects and projector outputs.
---
