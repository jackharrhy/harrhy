---
type: C4 Component
title: World game
status: stable
groma:
  id: world-game
  parent: harrhy
  code:
    - scanner: odin
      file: games/world/program/cables.odin
    - scanner: odin
      file: games/world/program/entry.odin
    - scanner: odin
      file: games/world/program/leads.odin
    - scanner: odin
      file: games/world/program/visitors.odin
    - scanner: odin
      file: games/world/program/motion/clips.odin
    - scanner: odin
      file: games/world/program/motion/feet.odin
    - scanner: odin
      file: games/world/program/motion/feet_test.odin
    - scanner: odin
      file: games/world/program/motion/gait_test.odin
    - scanner: odin
      file: games/world/program/motion/pose.odin
    - scanner: odin
      file: games/world/program/motion/pose_test.odin
    - scanner: odin
      file: games/world/program/motion/stairs.odin
  technology: Odin
description: Owns the Workshop and Loft game hooks, visitor poses and camera inputs.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [games/world/program/entry.odin](../../../../games/world/program/entry.odin) | [computer/engine/runtime/boot.odin](../../../../computer/engine/runtime/boot.odin) | Starts the room simulation from the game cartridge (fe_cart_init → start). | Odin |
| [games/world/program/motion/pose.odin](../../../../games/world/program/motion/pose.odin) | [computer/shared/animation/blend.odin](../../../../computer/shared/animation/blend.odin) | Blends locomotion samples using the current pose weights (pose → weights). | Odin |
