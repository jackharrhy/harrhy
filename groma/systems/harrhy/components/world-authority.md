---
type: C4 Component
title: Room authority
status: stable
groma:
  id: world-authority
  parent: harrhy
  code:
    - scanner: odin
      file: computer/server/game/admission.odin
    - scanner: odin
      file: computer/server/game/authority.odin
    - scanner: odin
      file: computer/server/game/client.odin
    - scanner: odin
      file: computer/server/game/document.odin
    - scanner: odin
      file: computer/server/game/media.odin
    - scanner: odin
      file: computer/server/game/media_test.odin
    - scanner: odin
      file: computer/server/game/pins.odin
    - scanner: odin
      file: computer/server/game/presence.odin
    - scanner: odin
      file: computer/server/game/signals.odin
    - scanner: odin
      file: computer/server/game/transport.odin
    - scanner: odin
      file: computer/server/game/workbench.odin
    - scanner: odin
      file: computer/server/game/controls/controls.odin
    - scanner: odin
      file: computer/server/game/controls/playback.odin
  technology: Odin
description: Validates invitations and commands, advances shared rooms and accepts live edits.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/server/game/authority.odin](../../../../computer/server/game/authority.odin) | [computer/core/network/quic/transport.odin](../../../../computer/core/network/quic/transport.odin) | Obtains the QUIC identity for a private room (serve → fb_quic_identity). | Odin |
| [computer/server/game/authority.odin](../../../../computer/server/game/authority.odin) | [computer/core/network/session.odin](../../../../computer/core/network/session.odin) | Handles room requests with the authority’s authentication and acceptance callbacks (submit → handle). | Odin |
