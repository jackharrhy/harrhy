---
type: C4 Component
title: Asset mounts
status: stable
groma:
  id: computer-assets
  parent: harrhy
  code:
    - scanner: odin
      file: computer/core/assets/application.odin
    - scanner: odin
      file: computer/core/assets/archive.odin
    - scanner: odin
      file: computer/core/assets/bsp.odin
    - scanner: odin
      file: computer/core/assets/cartridge.odin
    - scanner: odin
      file: computer/core/assets/catalog.odin
    - scanner: odin
      file: computer/core/assets/classic.odin
    - scanner: odin
      file: computer/core/assets/info.odin
    - scanner: odin
      file: computer/core/assets/media.odin
    - scanner: odin
      file: computer/core/assets/overlay.odin
    - scanner: odin
      file: computer/core/assets/paged.odin
    - scanner: odin
      file: computer/core/assets/patch.odin
    - scanner: odin
      file: computer/core/assets/paths.odin
    - scanner: odin
      file: computer/core/assets/registry.odin
    - scanner: odin
      file: computer/core/assets/slab.odin
    - scanner: odin
      file: computer/core/assets/wasm.odin
    - scanner: odin
      file: computer/core/assets/wasm_pack.odin
    - scanner: odin
      file: computer/core/assets/native/catalog.odin
    - scanner: odin
      file: computer/core/assets/native/export.odin
    - scanner: odin
      file: computer/core/assets/native/media.odin
    - scanner: odin
      file: computer/core/assets/mount/read.odin
    - scanner: odin
      file: computer/core/assets/mount/read_posix.odin
      symbol: load
    - scanner: odin
      file: computer/core/assets/mount/read_windows.odin
      symbol: load
  technology: Odin
description: Resolves packed game assets through guest mounts and native readers.
---
