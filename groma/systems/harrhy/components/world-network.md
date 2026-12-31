---
type: C4 Component
title: Session protocol
status: stable
groma:
  id: world-network
  parent: harrhy
  code:
    - scanner: odin
      file: computer/core/network/entities.odin
    - scanner: odin
      file: computer/core/network/journal.odin
    - scanner: odin
      file: computer/core/network/pages.odin
    - scanner: odin
      file: computer/core/network/records.odin
    - scanner: odin
      file: computer/core/network/session.odin
    - scanner: odin
      file: computer/core/network/snapshots.odin
    - scanner: odin
      file: computer/core/network/voice.odin
    - scanner: odin
      file: computer/core/network/wire.odin
  technology: Odin
description: Decodes room messages and dispatches authentication and command acceptance to the supplied handlers.
---

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/core/network/session.odin](../../../../computer/core/network/session.odin) | [computer/server/game/authority.odin](../../../../computer/server/game/authority.odin) | Invokes supplied callbacks: accept, authenticate | odin |
