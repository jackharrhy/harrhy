---
type: C4 Component
title: Cartridge execution
status: stable
groma:
  id: computer-execution
  parent: harrhy
  code:
    - scanner: odin
      file: computer/core/wasm/firmware/debug.odin
    - scanner: odin
      file: computer/core/wasm/firmware/flash.odin
    - scanner: odin
      file: computer/core/wasm/firmware/guest.odin
    - scanner: odin
      file: computer/core/wasm/firmware/machine.odin
    - scanner: odin
      file: computer/core/wasm/firmware/media.odin
      symbol: builtin_rom
    - scanner: odin
      file: computer/core/wasm/edge/api.odin
    - scanner: odin
      file: computer/core/wasm/edge/instance.odin
    - scanner: odin
      file: computer/core/wasm/edge/modules.odin
    - scanner: odin
      file: computer/hosts/native/odin/linked/game.odin
    - scanner: odin
      file: computer/hosts/native/odin/memory/offer.odin
    - scanner: odin
      file: computer/core/wasm/boot.odin
    - scanner: odin
      file: computer/core/wasm/cache.odin
    - scanner: odin
      file: computer/core/wasm/events.odin
    - scanner: odin
      file: computer/core/wasm/frame.odin
    - scanner: odin
      file: computer/core/wasm/service.odin
  technology: Odin
description: Loads portable modules and connects trusted linked code and guest memory to the host.
---
