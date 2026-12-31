---
type: C4 Component
title: Survey terrain
status: stable
groma:
  id: atlas-terrain
  parent: harrhy
  code:
    - scanner: odin
      file: computer/shared/site/coverage.odin
    - scanner: odin
      file: computer/shared/site/landscape.odin
    - scanner: odin
      file: computer/shared/site/mesh.odin
    - scanner: odin
      file: computer/shared/site/mesh_test.odin
    - scanner: odin
      file: computer/shared/site/survey.odin
    - scanner: odin
      file: computer/shared/site/survey_test.odin
    - scanner: odin
      file: computer/shared/site/terrain.odin
  technology: Odin
description: Builds terrain surfaces from elevation samples and survey coverage.
---
