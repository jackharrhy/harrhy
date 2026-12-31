---
type: C4 Component
title: Board firmware
status: stable
groma:
  id: computer-firmware
  parent: harrhy
  code:
    - scanner: odin
      file: computer/core/validator/rules/arena.odin
    - scanner: odin
      file: computer/core/validator/rules/catalog_test.odin
      symbol: catalog_indices_are_bounded_by_the_actual_manifest
    - scanner: odin
      file: computer/core/validator/rules/constants.odin
    - scanner: odin
      file: computer/core/validator/rules/helpers.odin
    - scanner: odin
      file: computer/core/validator/rules/inventory.odin
    - scanner: odin
      file: computer/core/validator/rules/pack.odin
    - scanner: odin
      file: computer/core/validator/rules/prepare.odin
    - scanner: odin
      file: computer/core/validator/rules/provision.odin
    - scanner: odin
      file: computer/core/validator/rules/publish.odin
    - scanner: odin
      file: computer/core/validator/rules/raster.odin
    - scanner: odin
      file: computer/core/validator/rules/receive.odin
    - scanner: odin
      file: computer/core/validator/rules/sdk.odin
    - scanner: odin
      file: computer/core/validator/rules/slug.odin
    - scanner: odin
      file: computer/core/validator/rules/theme.odin
      symbol: stitch_rx_next
    - scanner: odin
      file: computer/core/validator/rules/types.odin
    - scanner: odin
      file: computer/core/validator/firmware/main.odin
    - scanner: odin
      file: computer/core/board/layout.odin
    - scanner: odin
      file: computer/core/board/native/board.odin
    - scanner: odin
      file: computer/core/board/native/bridge.odin
    - scanner: odin
      file: computer/core/board/native/guest.odin
    - scanner: odin
      file: computer/core/board/firmware_runtime/runtime.odin
    - scanner: odin
      file: computer/core/board/silicon/board.odin
    - scanner: odin
      file: computer/core/board/silicon/circuit.odin
    - scanner: odin
      file: computer/core/board/silicon/clock.odin
    - scanner: odin
      file: computer/core/board/silicon/crt.odin
    - scanner: odin
      file: computer/core/board/silicon/dac.odin
    - scanner: odin
      file: computer/core/board/silicon/devices.odin
    - scanner: odin
      file: computer/core/board/silicon/execution.odin
    - scanner: odin
      file: computer/core/board/silicon/mailbox.odin
    - scanner: odin
      file: computer/core/board/silicon/peripherals.odin
    - scanner: odin
      file: computer/core/board/silicon/routing.odin
    - scanner: odin
      file: computer/core/board/silicon/storage.odin
    - scanner: odin
      file: computer/core/validator/kernel.odin
      symbol: invoke
    - scanner: odin
      file: computer/core/validator/session.odin
  technology: Odin
description: Models board devices, runs firmware and validates guest commands.
---
