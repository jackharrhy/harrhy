---
type: C4 Component
title: Media codecs
status: stable
groma:
  id: computer-media
  parent: harrhy
  code:
    - scanner: odin
      file: computer/core/media/flac/decoder.odin
      symbol: decode
    - scanner: odin
      file: computer/core/media/xrns/devices.odin
    - scanner: odin
      file: computer/core/media/xrns/pattern.odin
    - scanner: odin
      file: computer/core/media/xrns/read.odin
    - scanner: odin
      file: computer/core/media/xrns/report.odin
      symbol: report
    - scanner: odin
      file: computer/core/media/xrns/xml.odin
    - scanner: odin
      file: computer/core/media/font/native/export.odin
      symbol: fb_bake_font
    - scanner: odin
      file: computer/core/media/font/bake.odin
    - scanner: odin
      file: computer/core/media/assets.odin
      symbol: pack
    - scanner: odin
      file: computer/core/media/playback_test.odin
    - scanner: odin
      file: computer/core/media/song_test.odin
    - scanner: odin
      file: computer/core/media/outline/commands.odin
      symbol: Curve
    - scanner: odin
      file: computer/core/media/outline/face.odin
    - scanner: odin
      file: computer/core/media/outline/glyph.odin
    - scanner: odin
      file: computer/core/media/probe/main.odin
    - scanner: odin
      file: computer/core/media/probe/reference.odin
    - scanner: odin
      file: computer/core/media/probe/verify.odin
    - scanner: odin
      file: computer/core/media/zip/reader.odin
    - scanner: odin
      file: computer/core/media/song/format.odin
    - scanner: odin
      file: computer/core/media/song/pack.odin
    - scanner: odin
      file: computer/core/media/song/report.odin
      symbol: warn
    - scanner: odin
      file: computer/core/media/song/types.odin
    - scanner: odin
      file: computer/core/media/song/xm.odin
    - scanner: odin
      file: computer/tools/song/main.odin
      symbol: main
    - scanner: odin
      file: computer/core/media/wave/bank.odin
    - scanner: odin
      file: computer/core/media/wave/qoa.odin
    - scanner: odin
      file: computer/core/media/wave/tape.odin
    - scanner: odin
      file: computer/core/media/wave/wav.odin
  technology: Odin
description: Reads sample banks, font outlines and tracker modules and converts songs for playback.
---
