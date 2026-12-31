---
type: C4 Component
title: Bento compiler
status: stable
groma:
  id: computer-bento
  parent: harrhy
  code:
    - scanner: odin
      file: computer/core/shaders/bento/compiler.odin
    - scanner: odin
      file: computer/core/shaders/bento/link.odin
    - scanner: odin
      file: computer/core/shaders/bento/suite.odin
  technology: Odin
description: Checks shader programs and lowers them to WGSL.
---
