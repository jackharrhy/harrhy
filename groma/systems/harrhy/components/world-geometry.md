---
type: C4 Component
title: World geometry
status: stable
groma:
  id: world-geometry
  parent: harrhy
  code:
    - scanner: odin
      file: computer/engine/csg/adaptive.odin
    - scanner: odin
      file: computer/engine/csg/clip.odin
    - scanner: odin
      file: computer/engine/csg/contour.odin
    - scanner: odin
      file: computer/engine/csg/crossings.odin
    - scanner: odin
      file: computer/engine/csg/field.odin
    - scanner: odin
      file: computer/engine/csg/finish.odin
    - scanner: odin
      file: computer/engine/csg/inspection.odin
    - scanner: odin
      file: computer/engine/csg/islands.odin
    - scanner: odin
      file: computer/engine/csg/plate.odin
    - scanner: odin
      file: computer/engine/csg/shapes.odin
    - scanner: odin
      file: computer/engine/csg/smooth.odin
    - scanner: odin
      file: computer/engine/csg/walls.odin
    - scanner: odin
      file: computer/engine/manifold/bindings.odin
    - scanner: odin
      file: computer/engine/manifold/kernel.odin
    - scanner: odin
      file: computer/engine/manifold/letters.odin
    - scanner: odin
      file: computer/engine/world/children.odin
    - scanner: odin
      file: computer/engine/world/ground.odin
    - scanner: odin
      file: computer/engine/world/index.odin
    - scanner: odin
      file: computer/engine/world/instances.odin
    - scanner: odin
      file: computer/engine/world/landscape.odin
    - scanner: odin
      file: computer/engine/world/paths.odin
    - scanner: odin
      file: computer/engine/world/quintic.odin
      symbol: shell
    - scanner: odin
      file: computer/engine/world/relight.odin
    - scanner: odin
      file: computer/engine/world/roads.odin
    - scanner: odin
      file: computer/engine/world/skirt.odin
    - scanner: odin
      file: computer/engine/world/space.odin
    - scanner: odin
      file: computer/engine/world/strips.odin
    - scanner: odin
      file: computer/engine/world/surface.odin
    - scanner: odin
      file: computer/engine/scatter/cover.odin
    - scanner: odin
      file: computer/engine/scatter/forest.odin
    - scanner: odin
      file: computer/engine/scatter/habitat.odin
    - scanner: odin
      file: computer/engine/scatter/model.odin
    - scanner: odin
      file: computer/engine/scatter/place.odin
    - scanner: odin
      file: computer/engine/scatter/random.odin
    - scanner: odin
      file: computer/engine/scatter/tree.odin
    - scanner: odin
      file: computer/engine/terrain/erosion.odin
    - scanner: odin
      file: computer/engine/terrain/generate.odin
    - scanner: odin
      file: computer/engine/terrain/layers.odin
    - scanner: odin
      file: computer/engine/terrain/noise.odin
    - scanner: odin
      file: computer/engine/terrain/sample.odin
    - scanner: odin
      file: computer/engine/terrain/terrain.odin
    - scanner: odin
      file: computer/engine/terrain/weather.odin
      symbol: weather
    - scanner: odin
      file: computer/engine/generator/expand.odin
    - scanner: odin
      file: computer/engine/generator/overrides.odin
    - scanner: odin
      file: computer/engine/generator/room.odin
    - scanner: odin
      file: computer/engine/generator/socket.odin
      symbol: socket
    - scanner: odin
      file: computer/engine/heightfield/fhm.odin
    - scanner: odin
      file: computer/engine/mesh/contacts.odin
    - scanner: odin
      file: computer/engine/mesh/drape.odin
    - scanner: odin
      file: computer/engine/mesh/face.odin
    - scanner: odin
      file: computer/engine/mesh/face_test.odin
    - scanner: odin
      file: computer/engine/mesh/grid.odin
    - scanner: odin
      file: computer/engine/mesh/ground.odin
      symbol: ground_normal
    - scanner: odin
      file: computer/engine/mesh/index.odin
    - scanner: odin
      file: computer/engine/mesh/path.odin
    - scanner: odin
      file: computer/engine/mesh/sky.odin
    - scanner: odin
      file: computer/engine/mesh/sun.odin
    - scanner: odin
      file: computer/engine/mesh/surface.odin
    - scanner: odin
      file: computer/engine/quintic/shell.odin
    - scanner: odin
      file: computer/engine/ribbon/road.odin
    - scanner: odin
      file: computer/engine/ribbon/sweep.odin
    - scanner: odin
      file: computer/engine/solid/brush.odin
    - scanner: odin
      file: computer/engine/solid/cells.odin
    - scanner: odin
      file: computer/engine/solid/hull.odin
    - scanner: odin
      file: computer/engine/solid/operations.odin
    - scanner: odin
      file: computer/engine/solid/outline.odin
    - scanner: odin
      file: computer/engine/solid/skin.odin
    - scanner: odin
      file: computer/engine/solid/solve.odin
    - scanner: odin
      file: computer/engine/solid/text.odin
  technology: Odin
description: Solves solid geometry, meshes cuts and builds terrain and road surfaces.
---
