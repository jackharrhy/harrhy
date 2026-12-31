---
type: C4 Component
title: Game packaging
status: stable
groma:
  id: computer-build
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/archive/contacts.odin
      symbol: contact_stride
    - scanner: odin
      file: computer/engine/archive/edit.odin
    - scanner: odin
      file: computer/engine/archive/pack.odin
      symbol: pack
    - scanner: odin
      file: computer/engine/archive/room.odin
    - scanner: odin
      file: computer/engine/archive/unpack.odin
      symbol: unpack
    - scanner: odin
      file: computer/engine/archive/writer.odin
    - scanner: odin
      file: computer/tools/bake/main.odin
    - scanner: odin
      file: computer/engine/baker/bake.odin
    - scanner: odin
      file: computer/engine/baker/inputs.odin
    - scanner: odin
      file: computer/engine/baker/recook.odin
      symbol: recook
    - scanner: odin
      file: computer/engine/baker/report.odin
    - scanner: odin
      file: computer/engine/baker/stitch.odin
    - scanner: odin
      file: computer/tools/build/abi.odin
      symbol: wire_constants
    - scanner: odin
      file: computer/tools/build/assets.odin
    - scanner: odin
      file: computer/tools/build/libraries.odin
    - scanner: odin
      file: computer/tools/build/main.odin
    - scanner: odin
      file: computer/tools/build/native.odin
    - scanner: odin
      file: computer/tools/cart/build.odin
    - scanner: odin
      file: computer/tools/cart/compiler.odin
    - scanner: odin
      file: computer/tools/cart/profile.odin
    - scanner: odin
      file: computer/tools/cart/program.odin
      symbol: program
    - scanner: odin
      file: computer/tools/cart/shaders.odin
    - scanner: odin
      file: computer/engine/cartridge/assets.odin
    - scanner: odin
      file: computer/engine/cartridge/coverage_test.odin
      symbol: base_coverage
    - scanner: odin
      file: computer/engine/cartridge/edits.odin
    - scanner: odin
      file: computer/engine/cartridge/manifest.odin
    - scanner: odin
      file: computer/engine/cartridge/package.odin
    - scanner: odin
      file: computer/engine/cartridge/rooms.odin
    - scanner: odin
      file: computer/engine/cartridge/sound.odin
    - scanner: odin
      file: computer/engine/cartridge/source.odin
    - scanner: odin
      file: computer/engine/cartridge/tuning.odin
    - scanner: odin
      file: computer/tools/cart/wasm/firmware.odin
    - scanner: odin
      file: computer/tools/cart/wasm/link.odin
    - scanner: odin
      file: computer/tools/cart/wasm/toolchain.odin
    - scanner: odin
      file: computer/engine/project/games/catalog.odin
    - scanner: odin
      file: computer/engine/project/games/catalog_test.odin
    - scanner: odin
      file: computer/engine/project/games/games.odin
    - scanner: odin
      file: computer/tools/cart/patch/main.odin
    - scanner: odin
      file: computer/engine/project/assets.odin
    - scanner: odin
      file: computer/engine/project/lineage.odin
    - scanner: odin
      file: computer/engine/project/links.odin
    - scanner: odin
      file: computer/engine/project/manifest.odin
    - scanner: odin
      file: computer/tools/cart/split/main.odin
      symbol: main
  technology: Odin
description: Builds the SDK and game bundles, bakes projects and packs cartridge resources.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/tools/build/main.odin](../../../../computer/tools/build/main.odin) | [computer/hosts/web/bundle.odin](../../../../computer/hosts/web/bundle.odin) | Publishes the browser bundle with its selected applications (target → publish). | Odin |
| [computer/engine/baker/bake.odin](../../../../computer/engine/baker/bake.odin) | [computer/engine/compiler/bake.odin](../../../../computer/engine/compiler/bake.odin) | Bakes the room into its runtime representation (compile_room → bake). | Odin |
| [computer/engine/baker/stitch.odin](../../../../computer/engine/baker/stitch.odin) | [computer/shared/project/project.odin](../../../../computer/shared/project/project.odin) | Compiles the Stitch project against its cartridge layouts (stitch_contract → compile). | Odin |
| [computer/tools/cart/shaders.odin](../../../../computer/tools/cart/shaders.odin) | [computer/core/shaders/bento/compiler.odin](../../../../computer/core/shaders/bento/compiler.odin) | Compiles cartridge shaders during packaging (programs → cart). | Odin |
