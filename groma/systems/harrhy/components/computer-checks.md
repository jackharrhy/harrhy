---
type: C4 Component
title: Verification
status: stable
groma:
  id: computer-checks
  parent: harrhy
  code:
    - scanner: odin
      file: computer/tools/verify/rack/compositor/atlas.odin
      symbol: verify_atlas
    - scanner: odin
      file: computer/tools/verify/rack/compositor/main.odin
    - scanner: odin
      file: computer/tools/atlas/tests/camera_test.odin
    - scanner: odin
      file: computer/tools/verify/network/channel/main.odin
    - scanner: odin
      file: computer/tools/verify/csg/main.odin
    - scanner: odin
      file: computer/tools/verify/csg/shadow.odin
    - scanner: odin
      file: computer/tools/verify/rack/native/live.odin
    - scanner: odin
      file: computer/tools/verify/rack/native/main.odin
    - scanner: odin
      file: computer/tools/verify/rack/native/performance.odin
      symbol: performance
    - scanner: odin
      file: computer/tools/verify/rack/native/profile.odin
    - scanner: odin
      file: computer/tools/verify/rack/native/recovery.odin
    - scanner: odin
      file: computer/tools/verify/rack/native/variants.odin
      symbol: prepare_images
    - scanner: odin
      file: computer/tools/verify/rack/vcv/voices/math_test.odin
      symbol: oscillator_accuracy
    - scanner: odin
      file: computer/tools/verify/rack/vcv/voices/voices.odin
    - scanner: odin
      file: computer/tools/verify/rack/verify/midi_source.odin
    - scanner: odin
      file: computer/tools/verify/resources/main.odin
    - scanner: odin
      file: computer/tools/verify/rope/main.odin
    - scanner: odin
      file: computer/sdk/odin/tests/audio_graph.odin
    - scanner: odin
      file: computer/sdk/odin/tests/context.odin
    - scanner: odin
      file: computer/sdk/odin/tests/display.odin
    - scanner: odin
      file: computer/sdk/odin/tests/jobs.odin
    - scanner: odin
      file: computer/sdk/odin/tests/kv3.odin
    - scanner: odin
      file: computer/sdk/odin/tests/rack.odin
      symbol: rack_views
    - scanner: odin
      file: computer/sdk/odin/tests/resources.odin
    - scanner: odin
      file: computer/sdk/odin/tests/scanout.odin
      symbol: scanout_clips_each_row
    - scanner: odin
      file: computer/sdk/odin/tests/spectrum.odin
    - scanner: odin
      file: computer/sdk/odin/tests/studio.odin
    - scanner: odin
      file: computer/shared/tests/cartridge.odin
    - scanner: odin
      file: computer/shared/tests/chip.odin
    - scanner: odin
      file: computer/shared/tests/dispatch.odin
    - scanner: odin
      file: computer/shared/tests/graph.odin
    - scanner: odin
      file: computer/shared/tests/positions.odin
      symbol: committed_listener
    - scanner: odin
      file: computer/shared/tests/projection.odin
    - scanner: odin
      file: computer/shared/tests/stitch.odin
    - scanner: odin
      file: computer/shared/tests/tracker_output.odin
      symbol: tracker_playback
    - scanner: odin
      file: computer/programs/tests/midi.odin
    - scanner: odin
      file: computer/shared/project/tests/project.odin
    - scanner: odin
      file: computer/tools/verify/rack/vcv/main.odin
    - scanner: odin
      file: computer/tools/verify/song/main.odin
  technology: Odin
description: Exercises game, cartridge, networking and desktop integrations with fixtures and replay tools.
---
