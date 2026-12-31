---
type: C4 Component
title: Motion and physics
status: stable
groma:
  id: world-motion
  parent: harrhy
  code:
    - scanner: odin
      file: computer/shared/animation/blend.odin
    - scanner: odin
      file: computer/shared/animation/spring.odin
    - scanner: odin
      file: computer/engine/physics/mass.odin
    - scanner: odin
      file: computer/engine/physics/member.odin
    - scanner: odin
      file: computer/engine/physics/rope.odin
    - scanner: odin
      file: computer/engine/physics/solver.odin
  technology: Odin
description: Blends animation samples and integrates physical motion for the simulation.
---
