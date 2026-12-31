---
type: C4 Component
title: Room editing
status: stable
groma:
  id: world-editor
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/source/arrays.odin
      symbol: elements
    - scanner: odin
      file: computer/engine/source/brushes.odin
    - scanner: odin
      file: computer/engine/source/changes.odin
    - scanner: odin
      file: computer/engine/source/edit.odin
    - scanner: odin
      file: computer/engine/source/transform.odin
      symbol: rotate
    - scanner: odin
      file: computer/engine/author/editor.odin
    - scanner: odin
      file: computer/engine/author/files.odin
    - scanner: odin
      file: computer/engine/author/print.odin
    - scanner: odin
      file: computer/engine/author/profile.odin
    - scanner: odin
      file: computer/engine/author/project.odin
    - scanner: odin
      file: computer/engine/author/resources.odin
    - scanner: odin
      file: computer/engine/author/script.odin
    - scanner: odin
      file: computer/engine/author/session.odin
    - scanner: odin
      file: computer/engine/author/unpack.odin
    - scanner: odin
      file: computer/engine/author/workers.odin
    - scanner: odin
      file: computer/engine/documents/public.odin
    - scanner: odin
      file: computer/engine/history/history.odin
    - scanner: odin
      file: computer/engine/inspection/check.odin
    - scanner: odin
      file: computer/engine/inspection/definitions.odin
    - scanner: odin
      file: computer/engine/inspection/entrance.odin
    - scanner: odin
      file: computer/engine/inspection/files.odin
    - scanner: odin
      file: computer/engine/inspection/landscape.odin
    - scanner: odin
      file: computer/engine/inspection/overlap.odin
    - scanner: odin
      file: computer/engine/inspection/zoo.odin
    - scanner: odin
      file: computer/core/janet/native.odin
    - scanner: odin
      file: computer/core/janet/values.odin
    - scanner: odin
      file: computer/core/janet/vm.odin
    - scanner: odin
      file: computer/shared/documents/document.odin
    - scanner: odin
      file: computer/shared/documents/links.odin
    - scanner: odin
      file: computer/shared/documents/prediction.odin
  technology: Odin
description: Applies edits to authored room documents and prepares previews and undo history.
---

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/engine/author/editor.odin](../../../../computer/engine/author/editor.odin) | [computer/server/documents/document.odin](../../../../computer/server/documents/document.odin) | Invokes supplied callback: resize | odin |

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [computer/engine/author/editor.odin](../../../../computer/engine/author/editor.odin) | [computer/engine/compiler/session.odin](../../../../computer/engine/compiler/session.odin) | Stages an edit against the current history before publishing a preview (preview → stage). | Odin |
