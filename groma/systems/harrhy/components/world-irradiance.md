---
type: C4 Component
title: World lighting
status: stable
groma:
  id: world-irradiance
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/irradiance/bounce.odin
    - scanner: odin
      file: computer/engine/irradiance/clusters.odin
    - scanner: odin
      file: computer/engine/irradiance/packet.odin
    - scanner: odin
      file: computer/engine/irradiance/rays.odin
    - scanner: odin
      file: computer/engine/irradiance/seams.odin
    - scanner: odin
      file: computer/engine/irradiance/shade.odin
    - scanner: odin
      file: computer/engine/irradiance/transport.odin
    - scanner: odin
      file: computer/engine/lighting/paint.odin
    - scanner: odin
      file: computer/engine/lighting/presets.odin
    - scanner: odin
      file: computer/engine/lighting/samples.odin
    - scanner: odin
      file: computer/engine/lighting/scene.odin
    - scanner: odin
      file: computer/engine/lighting/sky.odin
    - scanner: odin
      file: computer/engine/lighting/tree.odin
  technology: Odin
description: Builds lighting inputs and evaluates irradiance for room surfaces.
---
