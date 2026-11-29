# Stage 2 Consolidation: Persisted State Assessment and Migration Runbook

Stage 2 consolidates `apps/maps-service`, `apps/maps-collaboration`, and
`apps/maps-compiler` into `apps/worldview`, and consolidates `apps/radio`,
`apps/gurgur`, `apps/burger`, and `apps/pool` into `apps/world`. All repository
changes and offline migration helpers execute against local/exported fixtures
only; live production Cloudflare Workers, R2 buckets, Celld SQLite stores,
Docker volumes, and DNS records remain untouched until an operator runs a
scheduled cutover.

## 1. Scope and Safety Boundary

- **Repository-only Stage 2 work**: No remote `wrangler`, R2, Durable Object,
  `celld deploy`, or DNS mutation runs during repository development.
- **Read-only inspection and offline tooling**: Helpers under
  `scripts/migration/` open SQLite databases with `{ readOnly: true }`, verify
  hashes and foreign keys locally, and write deterministic JSON/staging
  bundles.
- **Standalone boundary (`4orm`, `ref`, `slides`)**: `apps/4orm`, `apps/ref`,
  and `apps/slides` remain independent Celld Workers in Stage 2. `apps/world`
  reads them over HTTP using `HARRHY_WORLD_4ORM_ORIGIN`,
  `HARRHY_WORLD_REF_ORIGIN` (with `HARRHY_WORLD_REF_BOARD_ID` /
  `HARRHY_WORLD_REF_TOKEN`), and `HARRHY_WORLD_SLIDES_ORIGIN`, requiring zero
  Stage 2 data migration.

## 2. Celld Durable Storage Mechanics

All containerized Celld apps (`worldview`, `maps-collaboration`, `radio`,
`world`, `ref`) and host-Celld apps (`4orm`, which has no `Dockerfile` and runs
via host Celld `.celld`) use the pinned runtime (`celld.json`) with SQLite
bucket durability:

- **Authoritative store (`CELLD_BUCKET`)**:
  `sqlite:///app/.celld/object-store/objects.sqlite3` (plus `-wal` and `-shm`
  sidecars; `/var/lib/world/objects.sqlite3` on private host units). This
  database holds authoritative Durable Object snapshots and Celld R2 object
  contents.
- **Rebuildable replica (`CELLD_WATCH`)**: `/app/.celld/state` (or
  `/var/lib/world/runtime`) holds materialized per-DO SQLite generation files
  (`.../db.sqlite`) rebuilt automatically from `CELLD_BUCKET` when absent.
  Never treat `CELLD_WATCH` alone as an authoritative backup.
- **Azure / Azurite backend (`az://`)**: `apps/radio` supports
  `CELLD_BUCKET=az://<container>` (without `--no-control-plane`, using
  `AZURE_STORAGE_USE_EMULATOR`, `AZURE_STORAGE_ACCOUNT_NAME`, and
  `AZURITE_BLOB_STORAGE_URL`). Changing `CELLD_BUCKET` does not automatically
  migrate data between SQLite and Azure backends.
- **Mandatory quiesce before snapshotting**: Always stop the running Celld
  process or container before copying `objects.sqlite3` (and `-wal`/`-shm`) or
  `apps/*/data/*.sqlite` / `*.db` files so SQLite WAL frames are quiescent and
  consistent.

## 3. Persisted State and Bindings Matrix

<!-- prettier-ignore -->
| Source App | Source Store, Bindings & Volumes | Target in Consolidated Repo | Disposition |
|---|---|---|---|
| `apps/maps-service` | `$HARRHY_MAPS_DATA_ROOT/maps.db` (12 tables) + `FileBlobStore` `blobs/<2hex>/<62hex>` (`maps-service-data:/app/data`) | `apps/worldview`: `MAPS_SERVICE` (`MapsServiceCell`, `getByName("main")`) + `BLOBS` R2 (`tea-maps-blobs`, key `blobs/<64hex>`) | **Migrate** (8 durable tables; drop 4 auth tables; re-key blobs) |
| `apps/maps-collaboration` | `MAP_CELLS` (`MapCell`, `getByName(mapId)`, 5 tables) in `maps-collaboration-data:/app/.celld` | `apps/worldview`: `MAP_CELLS` (`MapCell`, `getByName(mapId)`) in `maps-data:/app/.celld` | **Migrate** (preserve `map_state`, `checkpoints`, `operations`, `operation_receipts`) |
| `apps/maps-compiler` | Stateless (`tmpfs` `/tmp` only) | Optional external `HARRHY_MAPS_*_COMPILER_URL` | **None** |
| `apps/worldview` | `tea-maps` (`ASSETS` only, `maps-data:/app/.celld`) | `tea-maps` (`MAP_CELLS`, `MAPS_SERVICE`, `BLOBS`, `ASSETS`) | **Keeper** (target host) |
| `apps/radio` | `ROOM_DIRECTORY` (`"global"`), `RADIO_ROOMS` (`slug`), `TRACKS` R2 (`tea-radio-tracks` or Mug `radio-tracks`), keys `rooms/<slug>/tracks/<trackId>` (`radio-data:/app/.celld`) | `apps/world`: `ROOM_DIRECTORY` (`"global"`), `RADIO_ROOMS` (`slug`), `TRACKS` R2 (`tea-radio-tracks`), same keys | **Migrate / Rebind** (transfer `rooms`, `tracks`, `playback` + R2 objects; reconcile bucket name) |
| `apps/gurgur` | `$DATABASE_PATH` (`world.sqlite`: `world_snapshot`, `body_state`, `player_state`; `gurgur-data:/app/data`) | `apps/world`: ephemeral `WorldRoomCell` + repo-bundled `systems-garden.{map,bin}` and `GURGUR` assets | **Archive & Drop** |
| `apps/burger` | `$DB_PATH` (`burger.db`: 10 tables; `burger-data:/app/data`) | `apps/world`: procedural `street-v1` (`shared/street.ts`) + `public/street/{atlas,player}.png` | **Archive & Drop** |
| `apps/pool` | `$DATA_DIR/8ball.sqlite` (`app_migrations`, `matches`, `recorded_*`; `pool-data:/app/data`) | `apps/world`: ephemeral tables + `@harrhy/pool/assets/audio` symlink | **Archive & Drop** |
| `apps/world` | `WORLD_ROOM` (`"hall"` only, ephemeral), `ASSETS` | `WORLD_ROOM` (`hall`, `street`, `systems-garden`), `RADIO_ROOMS`, `ROOM_DIRECTORY`, `TRACKS` R2, `ASSETS` | **Keeper** (target host) |
| `apps/4orm` | `CommunityCell` (`COMMUNITIES`), `MEDIA` R2 (`harrhy-fourm-candidate-media`), 18+ SQLite tables | Unchanged (`HARRHY_WORLD_4ORM_ORIGIN` read-only) | **None** (standalone) |
| `apps/ref` | `DirectoryCell`, `BoardCell`, `ExportCell`, `MEDIA` R2 (`tea-ref-media`), `ref-data:/app/.celld` | Unchanged (`HARRHY_WORLD_REF_ORIGIN` read-only) | **None** (standalone) |
| `apps/slides` | `PresentationCell`, `DeckCell`, `MEDIA` R2 (`harrhy-slides-media`) | Unchanged (`HARRHY_WORLD_SLIDES_ORIGIN` read-only) | **None** (standalone) |

## 4. Cutover Runbooks

### 4A. `maps-service` and `maps-collaboration` into `apps/worldview`

#### 1. Schema and Table Disposition (`maps.db` to `MapsServiceCell`)

`MapsServiceCell` (`env.MAPS_SERVICE.getByName("main")`) shares exact column
definitions with `apps/maps-service` `maps.db`, adding only
`_sql_schema_migrations (version = 1)`.

<!-- prettier-ignore -->
| Table | Disposition | Migration Rule |
|---|---|---|
| `users` | **Migrate** | Preserve UUID `id` and unique `auth_subject` so all project/map/checkpoint foreign and actor references remain valid. |
| `projects` | **Migrate** | Validate 12-char base32 `id` (`/^[0-9a-hjkmnp-tv-z]{12}$/`) and `game IN ('quake','goldsrc','gower')`. |
| `project_members` | **Migrate** | Insert after `users` and `projects`; validate `role IN ('owner','editor','viewer')`. |
| `folders` | **Migrate** | Self-referential `parent_id`: insert in strict topological order (roots where `parent_id IS NULL` before children); reject any cycle. |
| `folder_projects` | **Migrate** | Insert after `folders` and `projects`. |
| `maps` | **Migrate** | Validate 12-char hosted `id` and `format IN ('valve-220','quake')`. Each row maps 1:1 to `MAP_CELLS.getByName(map.id)`. |
| `resource_mounts` | **Migrate** | Validate lowercase 64-hex `expected_sha256` and `metadata_json.size` against `FileBlobStore`. |
| `builds` | **Migrate** | Normalize any `status IN ('queued','running')` to `'failed'` with `result_json = '{"error":"Build interrupted by service migration"}'`; verify `result_json.artifacts[].sha256` blobs for succeeded builds. |
| `sessions` | **Drop** | Ephemeral OIDC session; users re-authenticate after cutover. |
| `automation_grants` | **Drop** | Ephemeral 10-minute authorization code. |
| `automation_sessions` | **Drop** | Ephemeral 60-minute automation bearer token. |
| `oauth_transactions` | **Drop** | Ephemeral 10-minute PKCE state. |

#### 2. `FileBlobStore` to R2 `BLOBS` (`tea-maps-blobs`)

- **Key transformation**: `$HARRHY_MAPS_DATA_ROOT/blobs/<sha256[0..1]>/<sha256[2..63]>`
  moves to R2 key `blobs/<sha256>` in bucket `tea-maps-blobs` (binding `BLOBS`).
- **Limits and integrity**: Verify every referenced `resource_mounts` and
  succeeded `builds.result_json.artifacts[]` SHA-256 exists on disk, recompute
  SHA-256, confirm byte size matches metadata and obeys `MAX_RESOURCE_FILE_BYTES`
  (`512 MiB`) and per-project `MAX_PROJECT_ASSET_BYTES` (`1 GiB`). Report
  unreferenced files on disk as orphan blobs rather than deleting them
  automatically.
- **Upload mode**: Objects `<= 100 MiB` can be written with a single R2 `PUT`;
  objects `> 100 MiB` use `8 MiB` multipart uploads matching `R2BlobStore`.

#### 3. `MapCell` (`MAP_CELLS.getByName(mapId)`)

- **Do not call `MapCell.initialize()`** for migrated maps: `initialize()` sets
  `map_version = 0` with empty `checkpoints`, `operations`, and
  `operation_receipts`.
- Migrate all 5 identical tables directly per `mapId`:
  `_sql_schema_migrations`, `map_state`, `operation_receipts`, `operations`
  (retains latest `2048` entries), and `checkpoints` (retains latest `100`
  entries).
- Validate `map_state.singleton === 1`, `map_state.map_id === mapId`,
  `Buffer.byteLength(source_text, "utf8") <= 2 * 1024 * 1024`, and
  `sha256(source_text) === source_sha256` on both `map_state` and every
  checkpoint row.

#### 4. Cutover Sequence (`worldview`)

1. Quiesce and stop `worldview`, `maps-collaboration`, and `maps-service`.
2. Back up `maps-data`, `maps-collaboration-data`, and `maps-service-data`
   (`maps.db` + WAL + `blobs/`) to cold archive storage.
3. Run `scripts/migration/maps-export.mjs` against the backed-up `maps.db` and
   `blobs/` directory with `--copy-blobs` to stage verified `blobs/<64hex>`
   files and `maps-service-export.json`.
4. Run `scripts/migration/map-cell-bundle.mjs` on each exported `MapCell` SQLite
   file (from the stopped replica or Celld export) and cross-check `--maps-export`
   so every live `map_id` matches an exported `maps` row.
5. Stage `blobs/<64hex>` objects into the target `tea-maps-blobs` R2 store,
   import `maps-service-export.json` into `MapsServiceCell` (`"main"`) in FK
   topological order, and restore each `MapCell` into `MAP_CELLS.getByName(mapId)`.
6. Deploy the consolidated `apps/worldview` Celld Worker and verify project
   listing, resource downloads, BSP editing, and collaboration WebSocket
   reconnects before retiring `maps-collaboration-data` and `maps-service-data`.

---

### 4B. `radio` into `apps/world`

#### 1. Durable Objects and Tables

- **`RoomDirectoryCell` (`env.ROOM_DIRECTORY.getByName("global")`)**: Table
  `rooms (slug, name, created_at)` plus `'cozy'` default seed is 100% identical
  between `apps/radio` and `apps/world`.
- **`RadioRoomCell` (`env.RADIO_ROOMS.getByName(slug)`)**: Migrate `room`,
  `tracks`, and `playback`. Drop transient `pending_play` and `pending_ready`
  rows so rooms resume cleanly in their persisted playback/paused state without
  stale client barrier deadlines.
- **Non-persisted URL change**: `RadioRoomStore.toTrack()` derives
  `/media/<slug>/<id>` in `apps/radio` and `/radio/media/<slug>/<id>` in
  `apps/world`; no database rewrite is required.

#### 2. `TRACKS` R2 Bucket Reconciliation

<!-- prettier-ignore -->
| Config / Environment | Worker Name | `TRACKS` Bucket Name | Object Key Pattern |
|---|---|---|---|
| `apps/radio/wrangler.jsonc` | `tea-radio` | `tea-radio-tracks` | `rooms/<slug>/tracks/<trackId>` |
| `apps/radio/wrangler.celld-cutover.jsonc` (Mug prod) | `radio` | `radio-tracks` | `rooms/<slug>/tracks/<trackId>` |
| `apps/world/wrangler.jsonc` | `harrhy-world-room` | `tea-radio-tracks` | `rooms/<slug>/tracks/<trackId>` |

`apps/world` currently declares only `tea-radio-tracks` in `wrangler.jsonc`.
At cutover on Mug (or any host running `wrangler.celld-cutover.jsonc`), either:

1. Add a cutover Wrangler config for `apps/world` binding `TRACKS` to
   `radio-tracks`, **or**
2. Copy every `rooms/<slug>/tracks/<trackId>` object from `radio-tracks` into
   `tea-radio-tracks` using the manifest emitted by
   `scripts/migration/radio-bundle.mjs`.

#### 3. Cutover Sequence (`radio` to `world`)

1. Stop `radio` and `world`, then back up `radio-data:/app/.celld` and
   `world`'s `objects.sqlite3`.
2. Export `RoomDirectoryCell`, per-room `RadioRoomCell` databases, and `TRACKS`
   files locally, then run `scripts/migration/radio-bundle.mjs` to validate
   room slugs, track IDs, `upload_status === null`, byte sizes (`<= 1 GiB`),
   `playback.track_id` references, and emit `tracks-copy-plan.json`.
3. Import `rooms`, `tracks`, and `playback` into `apps/world`'s `ROOM_DIRECTORY`
   and `RADIO_ROOMS` cells and copy/rebind `TRACKS` objects under
   `rooms/<slug>/tracks/<trackId>`.
4. Deploy `apps/world`, confirm `/radio/media/<slug>/<trackId>` streaming and
   synchronized playback, and update reverse-proxy routes before retiring
   `radio-data`.

---

### 4C. Retired Apps: Archive and Drop (`gurgur`, `burger`, `pool`)

Live simulation/session state from these three apps is not imported into
`apps/world`; archive cold backups before removing Docker volumes.

1. **`apps/gurgur` (`gurgur-data:/app/data/world.sqlite`)**
   - Tables: `world_snapshot`, `body_state`, `player_state`.
   - Before removing `gurgur-data`, verify `world.sqlite` integrity with
     `scripts/migration/retired-sqlite-audit.mjs --kind gurgur` and confirm
     repo-bundled assets exist in `apps/world`:
     `content/systems-garden.{map,bin}`, `public/textures/GURGUR/*.png`,
     `public/sprites/{crystal,fern,lamp,sign,terminal}.png`, and
     `public/gurgur-audio/dylan.mp3`.
   - Copy `world.sqlite` (+ WAL/SHM) to cold archive storage, then drop volume.
2. **`apps/burger` (`burger-data:/app/data/burger.db` or `burger.sqlite`)**
   - Tables: `users`, `sessions` (ephemeral, omit from JSON export),
     `tile_catalog`, `tiles`, `tile_edits`, `settings`, `palettes`, `zones`,
     `zone_cells`, `zone_members`.
   - `apps/world` replaces the room with procedural `STREET_REVISION = "street-v1"`
     (`apps/world/shared/street.ts`) and bundled `public/street/{atlas,player}.png`.
   - Run `scripts/migration/retired-sqlite-audit.mjs --kind burger --out <dir>`
     to verify integrity and export `burger-archive.json` (durable tables only),
     back up `burger.db` to cold storage, then drop volume.
3. **`apps/pool` (`pool-data:/app/data/8ball.sqlite`)**
   - Tables: `app_migrations`, `matches`, `recorded_games`, `recorded_shots`,
     `recorded_chunks`, `recorded_diagnostics`, `recorded_client_traces`.
   - `apps/world` keeps `@harrhy/pool` (`apps/world/public/audio` symlink to
     `packages/pool/assets/audio`) with ephemeral in-memory tables.
   - Run `scripts/migration/retired-sqlite-audit.mjs --kind pool --out <dir>`
     (and optionally `apps/pool/scripts/recordings.ts` before retirement) to
     archive match and shot metadata, copy `8ball.sqlite` (+ WAL/SHM) to cold
     storage, then drop volume.

---

### 4D. Offline Helper CLI Reference and Rollback

All helpers run under Node `>= 26.13.0` using built-in `node:sqlite`
(`DatabaseSync` with `{ readOnly: true }`) and make zero network requests:

```sh
# 1. Export and verify maps-service SQLite + FileBlobStore blobs
node scripts/migration/maps-export.mjs \
  --db /backup/maps-service/maps.db \
  --blobs /backup/maps-service/blobs \
  --out /staging/worldview \
  --copy-blobs

# 2. Validate and export a MapCell SQLite snapshot
node scripts/migration/map-cell-bundle.mjs \
  --db /backup/maps-collab/map-abc/db.sqlite \
  --map-id <12-char-id> \
  --maps-export /staging/worldview/maps-service-export.json \
  --out /staging/worldview/map-cells/<12-char-id>.json

# 3. Export and plan Radio room state + TRACKS R2 copy
node scripts/migration/radio-bundle.mjs \
  --directory-db /backup/radio/directory.sqlite \
  --rooms-dir /backup/radio/rooms \
  --tracks-dir /backup/radio/tracks \
  --source-bucket radio-tracks \
  --target-bucket tea-radio-tracks \
  --out /staging/radio

# 4. Audit and archive retired SQLite databases before volume removal
node scripts/migration/retired-sqlite-audit.mjs \
  --kind burger \
  --db /backup/burger/burger.db \
  --out /staging/archive/burger \
  --repo-root .
```

#### Rollback Procedure

1. Stop the consolidated `apps/worldview` or `apps/world` service.
2. Restore the pre-cutover `objects.sqlite3` (and `-wal`/`-shm`),
   `maps.db`/`blobs/`, or retired volume backups to their original volume paths.
3. Re-point reverse-proxy / DNS / Compose service routes back to the
   pre-cutover Worker/container deployments and clear `CELLD_WATCH` state dirs
   if rolling back a Celld store so replicas rebuild cleanly from restored
   `objects.sqlite3`.
