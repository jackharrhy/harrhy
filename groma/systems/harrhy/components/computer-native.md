---
type: C4 Component
title: ComputerJack native player
status: stable
groma:
  id: computer-native
  parent: harrhy
  code:
    - scanner: odin
      file: computer/hosts/native/computer/attach.odin
    - scanner: odin
      file: computer/hosts/native/computer/computer.odin
    - scanner: odin
      file: computer/hosts/native/computer/desktop.odin
    - scanner: odin
      file: computer/hosts/native/computer/latency.odin
    - scanner: odin
      file: computer/hosts/native/computer/launch.odin
    - scanner: odin
      file: computer/hosts/native/computer/lock_unix.odin
    - scanner: odin
      file: computer/hosts/native/computer/lock_windows.odin
    - scanner: odin
      file: computer/hosts/native/computer/playback.odin
      symbol: test_playback
    - scanner: odin
      file: computer/hosts/native/odin/services/callback.odin
      symbol: direct_service
    - scanner: odin
      file: computer/hosts/native/odin/installed/catalog.odin
    - scanner: odin
      file: computer/hosts/native/odin/commands.odin
    - scanner: odin
      file: computer/hosts/native/odin/guest.odin
    - scanner: odin
      file: computer/hosts/native/odin/host.odin
    - scanner: odin
      file: computer/hosts/native/odin/layout.odin
      symbol: fb_native_layout
    - scanner: odin
      file: computer/hosts/native/odin/platform.odin
    - scanner: odin
      file: computer/hosts/native/odin/propagation.odin
    - scanner: odin
      file: computer/hosts/native/odin/scheduler.odin
    - scanner: odin
      file: computer/hosts/native/odin/sound.odin
    - scanner: odin
      file: computer/hosts/native/odin/spatial.odin
    - scanner: odin
      file: computer/hosts/native/odin/workers.odin
    - scanner: odin
      file: computer/hosts/native/play/main.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/boot.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/canvas.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/catalog.odin
      symbol: application
    - scanner: odin
      file: computer/hosts/native/odin/player/delegation.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/desktop.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/executor.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/fields.odin
      symbol: collect_fields
    - scanner: odin
      file: computer/hosts/native/odin/player/input.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/lifecycle.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/movie.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/pins.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/player.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/profile.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/rack.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/resources.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/room.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/stitch.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/stream.odin
    - scanner: odin
      file: computer/hosts/native/odin/player/traffic.odin
    - scanner: odin
      file: computer/hosts/native/computer/standalone/main.odin
      symbol: main
  technology: Odin
description: Boots the native player, coordinates desktop and game sessions and serves host requests.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/hosts/native/play/main.odin](../../../../computer/hosts/native/play/main.odin) | [computer/server/game/authority.odin](../../../../computer/server/game/authority.odin) | Starts the multiplayer room authority in server mode (run → serve). | Odin |
| [computer/hosts/native/computer/computer.odin](../../../../computer/hosts/native/computer/computer.odin) | [computer/hosts/native/odin/presenter/main.odin](../../../../computer/hosts/native/odin/presenter/main.odin) | Creates the GPU presenter for the desktop (accept_request → create). | Odin |
| [computer/hosts/native/odin/player/canvas.odin](../../../../computer/hosts/native/odin/player/canvas.odin) | [computer/shared/session/terminal.odin](../../../../computer/shared/session/terminal.odin) | Sends canvas changes through a session graph request (send_changes → graph_request). | Odin |
| [computer/hosts/native/odin/player/executor.odin](../../../../computer/hosts/native/odin/player/executor.odin) | [computer/core/network/stitch/reply.odin](../../../../computer/core/network/stitch/reply.odin) | Encodes the checkpoint reply for a delegated pane (offer → encode). | Odin |
| [computer/hosts/native/play/main.odin](../../../../computer/hosts/native/play/main.odin) | [computer/server/documents/document.odin](../../../../computer/server/documents/document.odin) | Opens the editable workspace when starting a player (run → open_workspace). | Odin |
