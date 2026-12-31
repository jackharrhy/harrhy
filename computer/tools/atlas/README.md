# Atlas

Atlas imports a square geographic survey as a World project document. Run these
commands from the Computer directory. One native World build can edit any number
of surveys using the project's material library. Changes to the game code or
its packed material catalog still require a build.

## Setup

Use Node with native TypeScript support, pnpm, Odin and Computer's normal native
build dependencies. Install GDAL 3 with the OSM and GeoJSON drivers and GEOS
with constrained triangulation. Set `ATLAS_GDAL` and `ATLAS_GEOS` to the shared
library paths where needed. GDAL may also need `GDAL_DATA` and `PROJ_DATA`.

```sh
(cd tools/atlas && pnpm --ignore-workspace install --frozen-lockfile)
node tools/atlas/atlas.ts build
node build.ts native target/world ../games/world
node build.ts desktop
```

The desktop build is needed only for Stitch. The Atlas tool has its own
optional GIS dependencies. The World player can open a complete survey folder
inside a World project without Node, GDAL, an internet connection or Python.

## Select and edit

```sh
node tools/atlas/atlas.ts stitch
```

This command starts a local survey session and opens the Atlas pane in
Stitch. Opening Atlas from Run alone shows the launch command. The picker
and local survey files stay off the shared Workshop wall.

Click to centre the map, drag to pan, scroll to zoom, or drag a corner to
resize. Choose **Create World map**. The arrows browse saved surveys. **Open in
World editor** launches the existing World player. **Show Blender file** reveals
the original import as a metre-scale GLB. Changes saved in World update the
document and do not round-trip to the GLB.

The CLI also works without Stitch. Supply latitude, longitude and width in
metres. Select an area in the UTM range on one side of the antimeridian.

```sh
node tools/atlas/atlas.ts survey harbour 47.56055 -52.7112 320
node tools/atlas/atlas.ts open harbour
target/world/native/player play --map "$PWD/target/atlas-world/data/maps/harbour/map.fmap"
```

Use the World console to switch with `map harbour`. Save changes first.
Use `edit ID` to focus an object, `set ID mat brick` to change its main finish,
and `save` to persist. Existing map names are protected against reimport.
Local path selection is host-only. A connected client cannot change the
authority's map by selecting a local path.

The default scratch project is **target/atlas-world**. Back it up before
cleaning target, or set `ATLAS_PROJECT` to a persistent copy of the World
project before importing. Set `ATLAS_PLAYER` to point at a different compatible
World executable. Keep the complete map folder together. The document refers
to its FBMD meshes by project-relative path and its FHM terrain by filename.

## Data and verification

Node fetches OpenStreetMap XML via Overpass and uses Overture's STAC index to
query intersecting building shards with DuckDB. The first query downloads its
HTTP and spatial extensions. The importer uses OSM building parts and fills
non-overlapping gaps from Microsoft building footprints via Overture. In the
St. John's survey area, one-metre imports request Natural Resources Canada
HRDEM terrain and surface data. Outside coverage or at coarser resolution,
Mapzen terrain tiles provide elevation only. Inspect survey.json for the actual
source. Widths, inferred heights, colours, roofs and vegetation are estimates.
Retain source credits and review data licensing before redistributing a map.

Source caches in target/atlas-data include survey.json, map.osm,
buildings.geojson, dtm.tif and optional dsm.tif on a common north-up square
metre grid. The source DTM stays in the survey cache. The exported terrain
is excavated at grounded footprints so it does not poke through the floors.

## Editable buildings

The shared Odin building package takes boundary rings, constrained cap
triangles, levels, thickness, grade and a roof plane in local metres. It
doesn't import a host, World, GEOS or a GIS library. Atlas resolves the
source geometry and elevation, subtracts child footprints from parents,
and assigns materials. It sends the same solids to World and Blender.

Atlas resolves finishes through the World project's .fmat library. Tagged
metal uses enamel, untagged links use glass and plain trim uses cast concrete.
World supplies the edge charts when a finish needs them or a cut intersects
a brush. Blender gets the same stock names, linear base colours, roughness
and metallic values. Its GLB preview omits the procedural Bento effects.

Each wall segment, slab and roof cell is an ordinary convex brush with a
document ID, material and editable vertices. Group names retain the source
feature ID. Concave outlines and courtyards use multiple convex cells.
Use a subtractive box to cut a door. Set csg_targets to an array of wall IDs
to protect the floor, or use an unrestricted cutter to cut across brushes.
Q selects a finish on level extrusions. Pitched faces still use the inspector.
Buildings are empty shells. Storeys inferred from height, floor positions
and wall thickness are editable starting assumptions. No stair or entrance
positions are inferred. Adjacent parts can still need connecting openings.

Roads, paths, water and vegetation remain visual FBMD layers over FHM terrain.
The GLB contains the original generated brushes as separate objects. Later
World edits live in map.fmap and do not update the GLB.

```sh
node tools/atlas/atlas.ts import another /path/to/cached-survey
odin test shared/building -vet -strict-style
odin test shared/site -vet -strict-style
odin test engine/compiler -vet -strict-style
node tools/atlas/verify.ts another
```

The last test edits a wall in a disposable project and checks that its
finish survives reopening, switching maps keeps the right camera, and
neither the executable nor game.pack changes.

For the original 512 m MUN survey at 47.571682584715774, -52.734507023722756,
run `node tools/atlas/qeii.ts mun-csg` after a fresh import as mun-csg. Add
`--unscoped` for the ordinary unrestricted cutter. The test copies the
map and checks that Q changes only the targeted diagonal wall from
cast_in_place to painted_concrete. It then
restores the original finish, stages an additive box against the library,
uses the editor to carve and save, reopens, and checks the signed distance after the same
forward input with and without the opening. It keeps the edited project,
native camera logs and 2560×1600 BGRA frames in the printed target directory.
