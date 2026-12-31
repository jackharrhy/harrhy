---
type: C4 Component
title: QUIC transport
status: stable
groma:
  id: world-transport
  parent: harrhy
  code:
    - scanner: odin
      file: computer/core/network/quic/client.odin
    - scanner: odin
      file: computer/core/network/quic/transport.odin
    - scanner: odin
      file: computer/core/network/socket/socket.odin
  technology: Odin
description: Opens sockets and carries streams and datagrams between peers.
---
