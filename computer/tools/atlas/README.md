# Atlas

Atlas imports a square geographic survey as a World project document. Run these
commands from the Computer directory. One native World build can edit any number
of surveys using the project's material library. Changes to the game code or
its packed material catalog still require a build.

## Open Atlas

On the personal Stitch desktop, choose **Run**, type **Atlas** and press
Return. Use **Tiles** to fill an empty desktop. Drag the map to pan, click to
centre, scroll to zoom around the pointer, or drag a yellow corner to resize
the survey. **Buildings** and **Labels** change only the preview.

The installed native cart owns the camera and draws with Slug. It loads
OpenFreeMap tiles on a worker with vtzero and protozero, keeping a week of
cached tiles in `target/atlas-tiles` (override with `ATLAS_CACHE`). Dense
views may use a lower source detail at the same scale. Browsing, creating and opening
surveys run natively. Atlas is local to this desktop and does
not appear on the shared Workshop wall.

The arrows browse saved surveys. **Open in World editor** opens the local
document. **Show Blender file** reveals the original metre-scale GLB. Editor
changes update the document and do not round-trip to the GLB.

## Build and import

**Create World map** launches the adjacent Odin executable `atlas-import`.
It downloads survey data, builds the editable World document and exports the
same geometry directly to glTF. The helper exits when complete. Stitch keeps
drawing while the import runs. The saved map appears only after publication.
**Open in World editor** starts a separate native World window.

The normal development build uses Node and Odin. No Atlas npm install or
Node runtime is required to create, open or edit a survey. From `computer/`:

```sh
node build.ts native target/world ../games/world
node build.ts desktop
```

The cart build needs clang++, curl and tar plus libcurl development headers
on Linux. It verifies and caches the pinned headers in `target/deps/atlas`.
The development bundle uses the checkout for World resources, osmconf.ini,
GIS data and the project. Keep the importer alongside the desktop executable.

Install these native shared libraries for **Create**, or place them under
`target/atlas-libs`. Environment overrides take absolute library paths.

- `ATLAS_GDAL` for GDAL 3.7+ with GeoTIFF, PNG, OSM, GeoJSON, PROJ and curl.
  Provide GDAL_DATA and PROJ_DATA if needed. A private installation can use
  `target/atlas-libs/{gdal_data,proj_data}`.
- `ATLAS_GEOS` for the GEOS C library with constrained triangulation.
- `ATLAS_DUCKDB` for the [DuckDB shared library](https://github.com/duckdb/duckdb/releases/tag/v2.0.1)
  (tested with 2.0.1). Its signed httpfs and spatial extensions are cached
  under `target/atlas-extensions`. Reimporting a cached survey uses GDAL and
  GEOS only. Preview tiles are independent of the survey data.

Run `node tools/atlas/verify-picker.ts` for a native smoke test of St. John's,
Manhattan and Paris. Set `ATLAS_DESKTOP=computerjack` to check the installed
CLI. After warming the cache, exercise the actual Run menu and pointer path
from an empty personal canvas with the compositor probe.

```sh
node hosts/native/computer/build.mjs --verify-compositor $(sed 's|^|carts/|' carts/catalog.txt carts/desktop.txt)
COMPUTER_STITCH_PROFILE='' target/desktop/verify-compositor hosts/native/boot.kv3 target/atlas-run --atlas
```

On macOS/Linux, run `tools/atlas/check-create.sh` after building the probe
and World. It creates an isolated project under target, drives Run → Atlas →
Create → Open, then uses the World console to edit a facade, save and compare
a fresh launch at the same camera. It requires the live survey services.
Run the offline tests with
`odin test tools/atlas -collection:engine=engine -collection:shared=shared -vet -strict-style`.

The CLI also works without Stitch. Supply latitude, longitude and width in
metres. Select an area in the UTM range on one side of the antimeridian.

```sh
target/desktop/atlas-import survey harbour 47.56055 -52.7112 320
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

The Odin helper fetches OpenStreetMap XML via Overpass and uses Overture's STAC index to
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
target/desktop/atlas-import import another /path/to/cached-survey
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
`--unscoped` for the ordinary unrestricted cutter. Add `--enamel` to reproduce
the heavy coating upload on four campus links in the private copy. The test copies the
map and checks that Q changes only the targeted diagonal wall from
cast_in_place to painted_concrete. It then
restores the original finish, stages an additive box against the library,
uses the editor to carve and save, reopens, and checks the signed distance after the same
forward input with and without the opening. It keeps the edited project,
native camera logs and 2560×1600 BGRA frames in the printed target directory.
