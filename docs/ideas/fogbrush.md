# Fogbrush (MUN / GIS & Archival Plans to Quake Geometry)

Deferred product idea and technical reference for a **Fogbrush mode** inside [Worldview Native](worldview-native.md). Turns real Memorial University terrain, building footprints, aerial imagery, and archival drawings into editable Valve 220 Quake geometry without overwriting hand-authored level work.

## Goal & First Vertical Slice

Keep the first real slice deliberately MUN-specific (96–100 m centered near QEII Library). Success is a building you can recognize, correct, compile, and walk around in — not a generic GIS viewer.

1. **Two-file Quake pipeline:** Emit generated terrain prisms + building solids into `shell.map`, imported by hand-authored `scene.map` via `misc_external_map` (`func_detail`). Structural enclosure, spawn, lights, and WAD declarations stay in `scene.map`. Changing a generated height updates `shell.map` while leaving `scene.map` byte-for-byte unchanged.
2. **Leak & compile verification:** Pin `ericw-tools` (`qbsp -leaktest`), verify the sealed fixture compiles, deliberately break the enclosure to verify leak failure, then restore. Open in TrenchBroom / Worldview Native and walk in the target engine.
3. **One reference edit:** Select a footprint by stable ID, adjust a plane or height, inspect the brush, rebuild, and attach one archival floorplan sheet (2D similarity transform on a floor plane) or rectify one user-owned façade photo (4-corner homography) with anchors persisted in project data.

Defer full photogrammetry, project sharing, custom GIS tile rendering, built-in agent chat, whole-campus reconstruction, and basemap/photo redistribution until the core loop works.

## Pipeline Architecture

```mermaid
flowchart LR
  S["Public GIS & local photos"] --> I["Ingest & normalize"]
  A["DAI archive sheets & anchors"] --> E["Editable scene (wv-core)"]
  I --> E
  E --> V["Worldview Native (Rune + wgpu)"]
  E --> G["GLB reference mesh"]
  E --> Q["shell.map (Valve 220)"]
  H["scene.map (hand-authored)"] --> B["Pinned QBSP"]
  Q --> B
  B --> P["Playable BSP"]
```

- Explicit stage graph: `fetch -> normalize -> fit -> apply-overrides -> emit -> compile`, with registration and texturing as dependent branches.
- Keep immutable sources, editable overrides, and generated artifacts separate; hash inputs, parameters, schema, and worker versions so changing one photo never redownloads a DEM or refits a roof.
- Track source URL, retrieval date, acquisition vintage, checksum, horizontal CRS, vertical datum, license, and permitted use in a cache manifest. Never commit large point clouds or scan binaries.
- Use one project CRS (`EPSG:32622`), a fixed local origin, double precision for geodesy, and one documented East/North/Up convention.

## Verified Memorial & DAI Source Pack

### Built QEII (1982, Charles H. Cullum)

- [QEII visitor diagrams (DAI)](https://dai.mun.ca/PDFs/cns/AWalkingTourofTheQueenElizabethIILibrary.pdf#page=3) — PDF page 3 (levels 3–5), page 4 (levels 1–2). Visitor diagrams for proportions/public spaces, not dimensioned drawings.
- [Newer QEII five-floor PDF](https://library.mun.ca/media/MUNLibrary/pdf/FLOORPLAN_1223.pdf) — compare against historical diagrams before committing to an era.
- [Opening-era QEII photos](https://dai.mun.ca/pdfs/mun_gazette/MUNGaz_V14N09.pdf#page=10), [MUN architectural timeline](https://www.mun.ca/100/timeline/), [library history](https://gazette.mun.ca/campus-and-community/heart-of-campus/).
- [MUN campus map](https://www.mun.ca/images/campusmap.pdf), [2012 campus map](https://www.mun.ca/serg/campusmap2012.pdf), [Carew collection](https://dai.mun.ca/digital/sjcarew), [Looking Back collection](https://dai.mun.ca/digital/lookingback).

### Unbuilt 1968 Library (Frederick Gibberd & Partners)

- [1968 MUN Master Plan](https://dai.mun.ca/PDFs/cns/MemorialUniversityOfNewfoundlandTheMasterPlan.pdf) — [page 88 concourse plan](https://dai.mun.ca/PDFs/cns/MemorialUniversityOfNewfoundlandTheMasterPlan.pdf#page=88), [page 90 section with scale bar](https://dai.mun.ca/PDFs/cns/MemorialUniversityOfNewfoundlandTheMasterPlan.pdf#page=90).
- Keep the 1968 unbuilt sheets and actual 1982 building records in **strictly separate reference sets**; mark traced elements as `observed`, `inferred`, or `invented`.

## Verified Geospatial Inputs & Gotchas

Request bounds over MUN in WGS84 (`lon,lat`): `-52.741,47.568,-52.722,47.578`.

- **Federal 1 m DEM (NRCan CanElevation HRDEM):**
  - [STAC item `NRCAN-St_Johns_2020_2-1m`](https://datacube.services.geo.ca/stac/api/collections/hrdem-lidar/items/NRCAN-St_Johns_2020_2-1m), [DTM COG](https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-lidar/NRCAN-St_Johns_2020_2-1m-dtm.tif), [DSM COG](https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-lidar/NRCAN-St_Johns_2020_2-1m-dsm.tif).
  - _Gotcha:_ A broader 2024 STAC item returned no valid pixels on this cut — always validate actual raster coverage, not just STAC bounds.
  - Sample cut command (`gdalwarp` via `/vsicurl/`):
    ```sh
    gdalwarp -te -52.741 47.568 -52.722 47.578 -te_srs EPSG:4326 \
      -t_srs EPSG:32622 -tr 2 2 -r bilinear \
      "/vsicurl/$SOURCE_COG_URL" campus-cut.tif
    ```
- **Federal LiDAR (COPC):** [Tile index layer](https://maps-cartes.services.geo.ca/server_serveur/rest/services/NRCan/lidar_point_cloud_canelevation_en/MapServer/1) and tested campus tile (`NL_StJohns_20210205_NAD83CSRS_UTMZ22_1km_E3690_N52700_CQL1_CLASS.copc.laz`, 12.2M points, HTTP 206 range-verified). Use PDAL `readers.copc` with spatial bounds.
- **OSM Footprints:** Pin a dated [Geofabrik NL PBF](https://download.geofabrik.de/north-america/canada/newfoundland-and-labrador.html), crop with `osmium extract`, import via GDAL OSM driver; preserve relation holes and typed OSM IDs. Track ODbL attribution.
- **City of St. John’s Imagery:** [ArcGIS Imagery folder](https://map.stjohns.ca/mapsrv/rest/services/Imagery) (2021 & 2026 verified). Request `f=json` and store the returned extent + SRS (aspect fitting changes effective bounds; tested TIFFs lacked georef). Reference only unless reuse rights are confirmed. [Pictometry viewer](https://map.stjohns.ca/PictometryView/default.aspx?Lat=47.57171508977951&Lon=-52.734320954916626) is click-through reference only.

## Reconstruction & Quake Output Notes

- **Buildings:** Start with DTM/DSM extrusion; graduate to [3DBAG Roofer](https://github.com/3DBAG/roofer) (`CityJSONSeq`) when point clouds and cleaned roofprints are aligned.
- **Photos & Plans:** Start with 2D similarity transform for floorplans and 4-corner homography for single user-owned façades; use OpenCV `solvePnP` / PyCOLMAP later for full camera poses.
- **Terrain brushes:** Two closed triangular prisms per 8 m cell, common base, shared corner elevations, no 8-bit height quantization (288 brushes for a 96 m square).
- **Textures & Coordinates:** Valve 220 faces require planar baked patches + affine axes (not arbitrary GLB UVs). At 32 Quake units/m, 200 m spans ±3,200 units (approaching original Quake 16-bit coordinate limits); pin an RMQ-capable engine (e.g. Ironwail) if growing past the first pocket.

## Unresolved Decisions

- **Target engine:** Quake 1 (default for first test) vs Quake II (`q2tool` / BSP38).
- **Art direction:** Contemporary QEII exterior + fictional public interior vs alternate-history 1968 Gibberd library.
- **Shippable textures:** User-owned photos or explicitly licensed materials only; keep municipal imagery and archival scans as local references.
