---
type: C4 Component
title: Cartridge SDK
status: stable
groma:
  id: computer-sdk
  parent: harrhy
  code:
    - scanner: odin
      file: computer/sdk/odin/actions/actions.odin
    - scanner: odin
      file: computer/sdk/odin/kv3/buffer.odin
    - scanner: odin
      file: computer/sdk/odin/kv3/parse.odin
    - scanner: odin
      file: computer/sdk/odin/kv3/views.odin
    - scanner: odin
      file: computer/sdk/odin/posix/caps.odin
    - scanner: odin
      file: computer/sdk/odin/posix/context.odin
    - scanner: odin
      file: computer/sdk/odin/posix/doc.odin
    - scanner: odin
      file: computer/sdk/odin/posix/document.odin
    - scanner: odin
      file: computer/sdk/odin/posix/files.odin
    - scanner: odin
      file: computer/sdk/odin/posix/input.odin
    - scanner: odin
      file: computer/sdk/odin/checkpoint/checkpoint.odin
    - scanner: odin
      file: computer/sdk/odin/draw/clip.odin
    - scanner: odin
      file: computer/sdk/odin/draw/frame.odin
    - scanner: odin
      file: computer/sdk/odin/draw/instances.odin
    - scanner: odin
      file: computer/sdk/odin/draw/intent.odin
    - scanner: odin
      file: computer/sdk/odin/draw/levels.odin
    - scanner: odin
      file: computer/sdk/odin/draw/packets.odin
    - scanner: odin
      file: computer/sdk/odin/draw/resources.odin
    - scanner: odin
      file: computer/sdk/odin/draw/surfaces.odin
    - scanner: odin
      file: computer/sdk/odin/draw/view.odin
    - scanner: odin
      file: computer/core/abi/fe.odin
    - scanner: odin
      file: computer/sdk/odin/jobs/jobs.odin
    - scanner: odin
      file: computer/sdk/odin/controls/controls.odin
    - scanner: odin
      file: computer/sdk/odin/probe/board.odin
    - scanner: odin
      file: computer/sdk/odin/probe/wire.odin
    - scanner: odin
      file: computer/sdk/odin/registry/registry.odin
  technology: Odin
description: Exposes guest events, drawing, file access, controls, jobs and checkpoints.
---
