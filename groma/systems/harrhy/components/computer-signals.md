---
type: C4 Component
title: Signal SDK
status: stable
groma:
  id: computer-signals
  parent: harrhy
  code:
    - scanner: odin
      file: computer/sdk/odin/signal/module/main.odin
    - scanner: odin
      file: computer/sdk/odin/monitor/kernel.odin
    - scanner: odin
      file: computer/sdk/odin/audio/graph.odin
    - scanner: odin
      file: computer/sdk/odin/audio/mix.odin
    - scanner: odin
      file: computer/sdk/odin/audio/patch.odin
    - scanner: odin
      file: computer/sdk/odin/audio/studio.odin
    - scanner: odin
      file: computer/sdk/odin/audio/sweep.odin
    - scanner: odin
      file: computer/sdk/odin/signal/packet/packet.odin
    - scanner: odin
      file: computer/sdk/odin/rack/rack.odin
    - scanner: odin
      file: computer/sdk/odin/visualizer/signal.odin
    - scanner: odin
      file: computer/sdk/odin/signal/kernel.odin
    - scanner: odin
      file: computer/sdk/odin/spectrum/spectrum.odin
  technology: Odin
description: Defines audio packets, kernel calls and rack monitoring for cartridges.
---
