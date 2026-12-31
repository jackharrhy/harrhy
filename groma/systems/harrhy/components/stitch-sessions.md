---
type: C4 Component
title: Desktop sessions
status: stable
groma:
  id: stitch-sessions
  parent: harrhy
  code:
    - scanner: odin
      file: computer/shared/resource/namespace.odin
    - scanner: odin
      file: computer/shared/resource/namespace_test.odin
    - scanner: odin
      file: computer/shared/resource/transport.odin
    - scanner: odin
      file: computer/shared/relay/movie.odin
    - scanner: odin
      file: computer/shared/relay/movie_test.odin
    - scanner: odin
      file: computer/shared/relay/profile.odin
    - scanner: odin
      file: computer/shared/session/bank.odin
    - scanner: odin
      file: computer/shared/session/children.odin
    - scanner: odin
      file: computer/shared/session/graph.odin
    - scanner: odin
      file: computer/shared/session/graph_test.odin
    - scanner: odin
      file: computer/shared/session/guest.odin
    - scanner: odin
      file: computer/shared/session/lifecycle.odin
    - scanner: odin
      file: computer/shared/session/media.odin
    - scanner: odin
      file: computer/shared/session/panel.odin
    - scanner: odin
      file: computer/shared/session/panes.odin
    - scanner: odin
      file: computer/shared/session/panes_test.odin
    - scanner: odin
      file: computer/shared/session/permissions.odin
    - scanner: odin
      file: computer/shared/session/scanout.odin
    - scanner: odin
      file: computer/shared/session/schedule.odin
    - scanner: odin
      file: computer/shared/session/surface.odin
    - scanner: odin
      file: computer/shared/session/terminal.odin
    - scanner: odin
      file: computer/shared/session/transaction.odin
    - scanner: odin
      file: computer/shared/session/wires.odin
  technology: Odin
description: Resolves resource access, window sessions and media forwarding.
---
