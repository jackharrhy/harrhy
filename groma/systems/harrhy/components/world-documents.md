---
type: C4 Component
title: Shared documents
status: stable
groma:
  id: world-documents
  parent: harrhy
  code:
    - scanner: odin
      file: computer/server/documents/document.odin
  technology: Odin
description: Owns editable room state, history and preview updates for the authority.
---

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/server/documents/document.odin](../../../../computer/server/documents/document.odin) | [computer/engine/author/editor.odin](../../../../computer/engine/author/editor.odin) | Requests an editable preview with a resize callback (compile_preview → preview). | Odin |
