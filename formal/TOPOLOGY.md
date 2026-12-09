# Harrhy System Topology & Canonical Schema Catalog

> **AUTO-GENERATED** by `mise run formal` from pure Lean 4 Core (`formal/HarrhyFormal/`). All 31 SQLite tables (BCNF), 25 typed intra-Orb relationships (`SqlType`-matched), 13 runtime edges, 16 ownership-checked cross-DB refs, transitive zero-telemetry-loop, universal `∀ tuples` Zanzibar ReBAC proofs, and 3 domain state machines are machine-checked with zero `sorry`s.

## 1. Runtime Service & Durable Object Topology

```mermaid
flowchart LR
  subgraph Edge
    edge["Cloudflare / Caddy Edge"]
  end
  subgraph Workers
    hub["Hub Worker (TeaCMS + Harbour + Auth)"]
    telemetry["Telemetry Worker (OTLP + Studio)"]
  end
  subgraph Durable_Object_Orbs
    do_SiteOrbObject["SiteOrb (TeaCMS)"]
    do_ContactFormOrbObject["ContactFormOrb"]
    do_GuestbookOrbObject["GuestbookOrb"]
    do_HarbourOrbObject["HarbourOrb (Silicon Harbour)"]
    do_AuthStoreOrbObject["AuthStoreOrb (OAuth + Magic Links)"]
    do_TelemetryOrbObject["TelemetryOrb"]
  end
  subgraph Object_Storage
    r2_site_media["R2 Media Buckets (per-site + Harbour PDFs)"]
    r2_telemetry_archives["R2 Telemetry NDJSON.gz Archives"]
  end
  subgraph External
    atproto_pds["ATProto PDS & Spaces (DIDs + Public/Private Records)"]
    ext_nightmail["nightmail.dev (Magic Links & Newsletters)"]
  end
  edge -->|"http: SSR, API, RSS, MCP, Cap'n Web WS"| hub
  edge -->|"http: Studio UI, OTLP /v1/logs, Cap'n Web WS"| telemetry
  hub -->|"do_rpc: TeaCMS pages, assets, members"| do_SiteOrbObject
  hub -->|"do_rpc: Contact submissions"| do_ContactFormOrbObject
  hub -->|"do_rpc: Guestbook entries"| do_GuestbookOrbObject
  hub -->|"do_rpc: Jobs, entities, events, news, ReBAC, audit"| do_HarbourOrbObject
  hub -->|"do_rpc: Sessions, invite magic links, DID map"| do_AuthStoreOrbObject
  hub -->|"r2: Site uploads, logos, job PDFs, covers"| r2_site_media
  hub -->|"atproto: OAuth, public blog sync, Spaces mirror"| atproto_pds
  hub -->|"nightmail: Transactional magic-link emails"| ext_nightmail
  hub -->|"otlp: Wide-event OTLP logs & spans"| telemetry
  telemetry -->|"do_rpc: Hot SQLite ingest, rollups, policies"| do_TelemetryOrbObject
  do_TelemetryOrbObject -->|"r2: Hourly gzipped NDJSON archival"| r2_telemetry_archives
```

## 2. Cross-SQLite & Cross-Boundary Logical Foreign Keys

Each Durable Object Orb owns its own isolated SQLite database. Every reference below is verified against explicit Orb → Table ownership:

```mermaid
flowchart LR
  do_TelemetryOrbObject -.->|"telemetry_events.site_id"| do_SiteOrbObject
  do_TelemetryOrbObject -.->|"analytics_hourly.site_id"| do_SiteOrbObject
  do_TelemetryOrbObject -.->|"analytics_daily_totals.site_id"| do_SiteOrbObject
  do_SiteOrbObject -.->|"site_members.did"| atproto_pds
  do_SiteOrbObject -.->|"site_pages.published_uri"| atproto_pds
  do_SiteOrbObject -.->|"site_pages.space_uri"| atproto_pds
  do_HarbourOrbObject -.->|"orbit_tuples.subject_id"| atproto_pds
  do_HarbourOrbObject -.->|"audit_log.actor_did"| atproto_pds
  do_HarbourOrbObject -.->|"entity_relations.verified_by"| atproto_pds
  do_TelemetryOrbObject -.->|"telemetry_events.actor_did"| atproto_pds
  do_SiteOrbObject -.->|"site_assets.r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"entities.entity_logo_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"jobs.pdf_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"events.cover_r2_key"| r2_site_media
  do_TelemetryOrbObject -.->|"telemetry_archives.key"| r2_telemetry_archives
```

| Source Orb              | Table.Column                     | Target Node             | Target Reference                      | Purpose                               |
| ----------------------- | -------------------------------- | ----------------------- | ------------------------------------- | ------------------------------------- |
| `do:TelemetryOrbObject` | `telemetry_events.site_id`       | `do:SiteOrbObject`      | DO instance key (siteId)              | Links wide events to a TeaCMS site    |
| `do:TelemetryOrbObject` | `analytics_hourly.site_id`       | `do:SiteOrbObject`      | DO instance key (siteId)              | Hourly pageview/vital rollup per site |
| `do:TelemetryOrbObject` | `analytics_daily_totals.site_id` | `do:SiteOrbObject`      | DO instance key (siteId)              | Daily unique visitor totals per site  |
| `do:SiteOrbObject`      | `site_members.did`               | `atproto:pds`           | ATProto DID (did:plc:...)             | Site RBAC member identity             |
| `do:SiteOrbObject`      | `site_pages.published_uri`       | `atproto:pds`           | at:// public record URI               | Mirrored public blog entry            |
| `do:SiteOrbObject`      | `site_pages.space_uri`           | `atproto:pds`           | ATProto Space private record URI      | Mirrored private draft                |
| `do:HarbourOrbObject`   | `orbit_tuples.subject_id`        | `atproto:pds`           | ATProto DID (when subject_type='did') | Mini-Zanzibar principal identity      |
| `do:HarbourOrbObject`   | `audit_log.actor_did`            | `atproto:pds`           | ATProto DID                           | Moderation & mutation actor trail     |
| `do:HarbourOrbObject`   | `entity_relations.verified_by`   | `atproto:pds`           | ATProto DID                           | Who verified an entity relation       |
| `do:TelemetryOrbObject` | `telemetry_events.actor_did`     | `atproto:pds`           | ATProto DID                           | Request actor correlation in traces   |
| `do:SiteOrbObject`      | `site_assets.r2_key`             | `r2:site_media`         | R2 object key                         | Uploaded TeaCMS site asset            |
| `do:HarbourOrbObject`   | `entities.entity_logo_r2_key`    | `r2:site_media`         | R2 object key                         | Entity logo or avatar image           |
| `do:HarbourOrbObject`   | `jobs.pdf_r2_key`                | `r2:site_media`         | R2 object key                         | Manually uploaded job description PDF |
| `do:HarbourOrbObject`   | `events.cover_r2_key`            | `r2:site_media`         | R2 object key                         | Event cover image                     |
| `do:TelemetryOrbObject` | `telemetry_archives.key`         | `r2:telemetry_archives` | R2 NDJSON.gz object key               | Archived wide-event batch             |

## 3. All 31 BCNF-Verified SQLite Tables (Full Schemas & Derived ER Diagrams)

### Orbit ReBAC (`packages/orbit`) (2 tables — BCNF verified)

```mermaid
erDiagram
    ORBIT_TUPLES {
        TEXT object_type PK
        TEXT object_id PK
        TEXT relation PK
        TEXT subject_type PK
        TEXT subject_id PK
        TEXT subject_relation PK
        TEXT created_by
        INTEGER created_at
    }
    ORBIT_AUDIT_LOG {
        TEXT audit_id PK
        TEXT actor_did
        TEXT action
        TEXT entity_kind
        TEXT entity_id
        TEXT scope_type
        TEXT scope_id
        TEXT reason
        TEXT before_json
        TEXT after_json
        INTEGER created_at
    }
    ORBIT_TUPLES }o--o{ ORBIT_AUDIT_LOG : "scoped_by_rebac_tuples"
```

#### `orbit_tuples` (PK: `object_type`, `object_id`, `relation`, `subject_type`, `subject_id`, `subject_relation`)

Indexes: `idx_orbit_tuples_object` (object_type, object_id, relation); `idx_orbit_tuples_subject` (subject_type, subject_id, relation)

| Column             | Type      | Constraints | Default |
| ------------------ | --------- | ----------- | ------- |
| `object_type`      | `TEXT`    | PK          | —       |
| `object_id`        | `TEXT`    | PK          | —       |
| `relation`         | `TEXT`    | PK          | —       |
| `subject_type`     | `TEXT`    | PK          | —       |
| `subject_id`       | `TEXT`    | PK          | —       |
| `subject_relation` | `TEXT`    | PK          | `""`    |
| `created_by`       | `TEXT`    | NOT NULL    | `""`    |
| `created_at`       | `INTEGER` | NOT NULL    | —       |

#### `orbit_audit_log` (PK: `audit_id`)

Indexes: `idx_orbit_audit_scope` (scope_type, scope_id, created_at); `idx_orbit_audit_created` (created_at)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `audit_id`    | `TEXT`    | PK          | —       |
| `actor_did`   | `TEXT`    | NOT NULL    | —       |
| `action`      | `TEXT`    | NOT NULL    | —       |
| `entity_kind` | `TEXT`    | NOT NULL    | —       |
| `entity_id`   | `TEXT`    | NOT NULL    | —       |
| `scope_type`  | `TEXT`    | NOT NULL    | `""`    |
| `scope_id`    | `TEXT`    | NOT NULL    | `""`    |
| `reason`      | `TEXT`    | nullable    | —       |
| `before_json` | `TEXT`    | nullable    | —       |
| `after_json`  | `TEXT`    | nullable    | —       |
| `created_at`  | `INTEGER` | NOT NULL    | —       |

### TeaCMS & Hub Plugins (`apps/teacms`, `apps/hub`) (10 tables — BCNF verified)

```mermaid
erDiagram
    SITE_PAGES {
        TEXT rkey PK
        TEXT path
        TEXT title
        TEXT subtitle
        TEXT og_image
        TEXT custom_layout
        TEXT content
        TEXT visibility
        TEXT theme
        TEXT created_at
        INTEGER updated_at
        TEXT published_uri
        TEXT space_uri
    }
    SITE_ASSETS {
        TEXT name PK
        TEXT mime_type
        INTEGER size_bytes
        TEXT r2_key
        TEXT uploaded_at
    }
    SITE_SETTINGS {
        TEXT key PK
        TEXT value
    }
    SITE_MEMBERS {
        TEXT did PK
        TEXT handle
        TEXT role
        INTEGER joined_at
    }
    CONTACT_SUBMISSIONS {
        TEXT id PK
        TEXT name
        TEXT email
        TEXT subject
        TEXT message
        TEXT status
        TEXT created_at
    }
    GUESTBOOK_ENTRIES {
        TEXT id PK
        TEXT author
        TEXT website
        TEXT message
        TEXT status
        TEXT created_at
    }
    REF_BOARDS {
        TEXT id PK
        TEXT title
        INTEGER created_at
        INTEGER updated_at
    }
    REF_NODES {
        TEXT id PK
        TEXT board_id
        TEXT type
        INTEGER x
        INTEGER y
        INTEGER width
        INTEGER height
        INTEGER z_index
        TEXT color
        TEXT text
        TEXT file
        TEXT subpath
        TEXT url
        TEXT label
        TEXT background
        TEXT background_style
        INTEGER updated_at
    }
    REF_EDGES {
        TEXT id PK
        TEXT board_id
        TEXT from_node
        TEXT from_side
        TEXT from_end
        TEXT to_node
        TEXT to_side
        TEXT to_end
        TEXT color
        TEXT label
    }
    REF_LINK_PREVIEWS {
        TEXT url PK
        TEXT title
        TEXT description
        TEXT image_url
        TEXT video_url
        TEXT site_name
        INTEGER fetched_at
    }
    SITE_ASSETS }o--o{ SITE_PAGES : "embeds_media_asset"
    REF_BOARDS ||--o{ REF_NODES : "on_board"
    REF_BOARDS ||--o{ REF_EDGES : "on_board"
    REF_NODES ||--o{ REF_EDGES : "from"
    REF_NODES ||--o{ REF_EDGES : "to"
```

#### `site_pages` (PK: `rkey`)

Indexes: `idx_site_pages_path` (path)

| Column          | Type              | Constraints | Default  |
| --------------- | ----------------- | ----------- | -------- |
| `rkey`          | `TEXT`            | PK          | —        |
| `path`          | `TEXT`            | NOT NULL    | —        |
| `title`         | `TEXT`            | NOT NULL    | —        |
| `subtitle`      | `TEXT`            | NOT NULL    | `""`     |
| `og_image`      | `TEXT`            | NOT NULL    | `""`     |
| `custom_layout` | `TEXT`            | NOT NULL    | `""`     |
| `content`       | `TEXT`            | NOT NULL    | `""`     |
| `visibility`    | `TEXT` (`"public" | "private"`) | NOT NULL | `"public"` |
| `theme`         | `TEXT`            | NOT NULL    | `""`     |
| `created_at`    | `TEXT`            | NOT NULL    | —        |
| `updated_at`    | `INTEGER`         | NOT NULL    | —        |
| `published_uri` | `TEXT`            | NOT NULL    | `""`     |
| `space_uri`     | `TEXT`            | NOT NULL    | `""`     |

#### `site_assets` (PK: `name`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `name`        | `TEXT`    | PK          | —       |
| `mime_type`   | `TEXT`    | NOT NULL    | —       |
| `size_bytes`  | `INTEGER` | NOT NULL    | —       |
| `r2_key`      | `TEXT`    | NOT NULL    | —       |
| `uploaded_at` | `TEXT`    | NOT NULL    | —       |

#### `site_settings` (PK: `key`)

| Column  | Type   | Constraints | Default |
| ------- | ------ | ----------- | ------- |
| `key`   | `TEXT` | PK          | —       |
| `value` | `TEXT` | NOT NULL    | —       |

#### `site_members` (PK: `did`)

| Column      | Type               | Constraints | Default |
| ----------- | ------------------ | ----------- | ------- |
| `did`       | `TEXT`             | PK          | —       |
| `handle`    | `TEXT`             | NOT NULL    | —       |
| `role`      | `TEXT` (`OrbRole`) | NOT NULL    | —       |
| `joined_at` | `INTEGER`          | NOT NULL    | —       |

#### `contact_submissions` (PK: `id`)

| Column       | Type   | Constraints | Default    |
| ------------ | ------ | ----------- | ---------- |
| `id`         | `TEXT` | PK          | —          |
| `name`       | `TEXT` | NOT NULL    | —          |
| `email`      | `TEXT` | NOT NULL    | —          |
| `subject`    | `TEXT` | NOT NULL    | `""`       |
| `message`    | `TEXT` | NOT NULL    | —          |
| `status`     | `TEXT` | NOT NULL    | `"unread"` |
| `created_at` | `TEXT` | NOT NULL    | —          |

#### `guestbook_entries` (PK: `id`)

| Column       | Type   | Constraints | Default     |
| ------------ | ------ | ----------- | ----------- |
| `id`         | `TEXT` | PK          | —           |
| `author`     | `TEXT` | NOT NULL    | —           |
| `website`    | `TEXT` | NOT NULL    | `""`        |
| `message`    | `TEXT` | NOT NULL    | —           |
| `status`     | `TEXT` | NOT NULL    | `"pending"` |
| `created_at` | `TEXT` | NOT NULL    | —           |

#### `ref_boards` (PK: `id`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `id`         | `TEXT`    | PK          | —       |
| `title`      | `TEXT`    | NOT NULL    | —       |
| `created_at` | `INTEGER` | NOT NULL    | —       |
| `updated_at` | `INTEGER` | NOT NULL    | —       |

#### `ref_nodes` (PK: `id`)

Indexes: `idx_ref_nodes_board` (board_id, z_index)

| Column             | Type            | Constraints | Default |
| ------------------ | --------------- | ----------- | ------- |
| `id`               | `TEXT`          | PK          | —       |
| `board_id`         | `TEXT`          | NOT NULL    | —       |
| `type`             | `TEXT` (`"text" | "file"      | "link"  | "group"`) | NOT NULL | —   |
| `x`                | `INTEGER`       | NOT NULL    | —       |
| `y`                | `INTEGER`       | NOT NULL    | —       |
| `width`            | `INTEGER`       | NOT NULL    | —       |
| `height`           | `INTEGER`       | NOT NULL    | —       |
| `z_index`          | `INTEGER`       | NOT NULL    | `0`     |
| `color`            | `TEXT`          | nullable    | —       |
| `text`             | `TEXT`          | nullable    | —       |
| `file`             | `TEXT`          | nullable    | —       |
| `subpath`          | `TEXT`          | nullable    | —       |
| `url`              | `TEXT`          | nullable    | —       |
| `label`            | `TEXT`          | nullable    | —       |
| `background`       | `TEXT`          | nullable    | —       |
| `background_style` | `TEXT`          | nullable    | —       |
| `updated_at`       | `INTEGER`       | NOT NULL    | —       |

#### `ref_edges` (PK: `id`)

Indexes: `idx_ref_edges_board` (board_id)

| Column      | Type   | Constraints | Default |
| ----------- | ------ | ----------- | ------- |
| `id`        | `TEXT` | PK          | —       |
| `board_id`  | `TEXT` | NOT NULL    | —       |
| `from_node` | `TEXT` | NOT NULL    | —       |
| `from_side` | `TEXT` | nullable    | —       |
| `from_end`  | `TEXT` | nullable    | —       |
| `to_node`   | `TEXT` | NOT NULL    | —       |
| `to_side`   | `TEXT` | nullable    | —       |
| `to_end`    | `TEXT` | nullable    | —       |
| `color`     | `TEXT` | nullable    | —       |
| `label`     | `TEXT` | nullable    | —       |

#### `ref_link_previews` (PK: `url`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `url`         | `TEXT`    | PK          | —       |
| `title`       | `TEXT`    | NOT NULL    | —       |
| `description` | `TEXT`    | NOT NULL    | `""`    |
| `image_url`   | `TEXT`    | nullable    | —       |
| `video_url`   | `TEXT`    | nullable    | —       |
| `site_name`   | `TEXT`    | NOT NULL    | `""`    |
| `fetched_at`  | `INTEGER` | NOT NULL    | —       |

### Telemetry (`apps/telemetry`) (7 tables — BCNF verified)

```mermaid
erDiagram
    TELEMETRY_EVENTS {
        TEXT id PK
        INTEGER ts
        INTEGER start_ms
        INTEGER received_at
        TEXT severity
        TEXT service
        TEXT environment
        TEXT event_kind
        TEXT operation
        TEXT outcome
        TEXT trace_id
        TEXT span_id
        TEXT parent_span_id
        TEXT peer_service
        TEXT span_kind
        TEXT request_id
        REAL duration_ms
        TEXT site_id
        TEXT actor_did
        TEXT http_method
        TEXT http_route
        INTEGER http_status
        TEXT error_type
        TEXT error_message
        TEXT geo_country
        TEXT geo_city
        TEXT geo_colo
        REAL geo_lat
        REAL geo_lng
        TEXT referer_host
        TEXT ua_browser
        TEXT ua_os
        TEXT ua_device
        INTEGER is_bot
        TEXT visitor_hash
        TEXT viewport_bucket
        REAL lcp_ms
        REAL inp_ms
        REAL cls
        INTEGER archived
        TEXT raw_json
    }
    TELEMETRY_ARCHIVES {
        TEXT key PK
        INTEGER event_count
        INTEGER byte_size
        INTEGER created_at
    }
    TELEMETRY_META {
        TEXT key PK
        TEXT value
    }
    SOURCE_POLICIES {
        TEXT service PK
        TEXT gear
        REAL sample_asset_rate
        INTEGER slow_ms
        INTEGER auto_brake
        INTEGER version
        INTEGER updated_at
    }
    ANALYTICS_HOURLY {
        TEXT bucket_key PK
        INTEGER hour_ts
        TEXT site_id
        TEXT path
        TEXT country
        TEXT referer_host
        TEXT browser
        TEXT os
        TEXT device
        TEXT viewport_bucket
        INTEGER views
        INTEGER errors
        REAL duration_sum_ms
        REAL lcp_sum_ms
        INTEGER lcp_count
        REAL inp_sum_ms
        INTEGER inp_count
        REAL cls_sum
        INTEGER cls_count
    }
    ANALYTICS_DAILY_VISITORS {
        TEXT day_utc PK
        TEXT site_id PK
        TEXT visitor_hash PK
    }
    ANALYTICS_DAILY_TOTALS {
        TEXT day_utc PK
        TEXT site_id PK
        INTEGER views
        INTEGER unique_visitors
    }
    SOURCE_POLICIES ||--o{ TELEMETRY_EVENTS : "governed_by_policy"
    ANALYTICS_HOURLY }o--o{ TELEMETRY_EVENTS : "rolls_up_hourly"
    ANALYTICS_DAILY_VISITORS }o--o{ TELEMETRY_EVENTS : "dedupes_daily_visitor"
    ANALYTICS_DAILY_TOTALS }o--o{ ANALYTICS_DAILY_VISITORS : "increments_daily_uniques"
```

#### `telemetry_events` (PK: `id`)

Indexes: `idx_telemetry_ts` (ts, received_at); `idx_telemetry_trace` (trace_id, ts); `idx_telemetry_service_outcome` (service, outcome, ts)

| Column            | Type      | Constraints | Default    |
| ----------------- | --------- | ----------- | ---------- |
| `id`              | `TEXT`    | PK          | —          |
| `ts`              | `INTEGER` | NOT NULL    | —          |
| `start_ms`        | `INTEGER` | NOT NULL    | `0`        |
| `received_at`     | `INTEGER` | NOT NULL    | —          |
| `severity`        | `TEXT`    | NOT NULL    | —          |
| `service`         | `TEXT`    | NOT NULL    | `""`       |
| `environment`     | `TEXT`    | NOT NULL    | `""`       |
| `event_kind`      | `TEXT`    | NOT NULL    | `"event"`  |
| `operation`       | `TEXT`    | NOT NULL    | `""`       |
| `outcome`         | `TEXT`    | NOT NULL    | `"ok"`     |
| `trace_id`        | `TEXT`    | NOT NULL    | `""`       |
| `span_id`         | `TEXT`    | NOT NULL    | `""`       |
| `parent_span_id`  | `TEXT`    | NOT NULL    | `""`       |
| `peer_service`    | `TEXT`    | NOT NULL    | `""`       |
| `span_kind`       | `TEXT`    | NOT NULL    | `"server"` |
| `request_id`      | `TEXT`    | NOT NULL    | `""`       |
| `duration_ms`     | `REAL`    | nullable    | —          |
| `site_id`         | `TEXT`    | NOT NULL    | `""`       |
| `actor_did`       | `TEXT`    | NOT NULL    | `""`       |
| `http_method`     | `TEXT`    | NOT NULL    | `""`       |
| `http_route`      | `TEXT`    | NOT NULL    | `""`       |
| `http_status`     | `INTEGER` | nullable    | —          |
| `error_type`      | `TEXT`    | NOT NULL    | `""`       |
| `error_message`   | `TEXT`    | NOT NULL    | `""`       |
| `geo_country`     | `TEXT`    | NOT NULL    | `""`       |
| `geo_city`        | `TEXT`    | NOT NULL    | `""`       |
| `geo_colo`        | `TEXT`    | NOT NULL    | `""`       |
| `geo_lat`         | `REAL`    | nullable    | —          |
| `geo_lng`         | `REAL`    | nullable    | —          |
| `referer_host`    | `TEXT`    | NOT NULL    | `""`       |
| `ua_browser`      | `TEXT`    | NOT NULL    | `""`       |
| `ua_os`           | `TEXT`    | NOT NULL    | `""`       |
| `ua_device`       | `TEXT`    | NOT NULL    | `""`       |
| `is_bot`          | `INTEGER` | NOT NULL    | `0`        |
| `visitor_hash`    | `TEXT`    | NOT NULL    | `""`       |
| `viewport_bucket` | `TEXT`    | NOT NULL    | `""`       |
| `lcp_ms`          | `REAL`    | nullable    | —          |
| `inp_ms`          | `REAL`    | nullable    | —          |
| `cls`             | `REAL`    | nullable    | —          |
| `archived`        | `INTEGER` | NOT NULL    | `0`        |
| `raw_json`        | `TEXT`    | NOT NULL    | —          |

#### `telemetry_archives` (PK: `key`)

Indexes: `idx_telemetry_archives_created` (created_at)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `key`         | `TEXT`    | PK          | —       |
| `event_count` | `INTEGER` | NOT NULL    | —       |
| `byte_size`   | `INTEGER` | NOT NULL    | —       |
| `created_at`  | `INTEGER` | NOT NULL    | —       |

#### `telemetry_meta` (PK: `key`)

| Column  | Type   | Constraints | Default |
| ------- | ------ | ----------- | ------- |
| `key`   | `TEXT` | PK          | —       |
| `value` | `TEXT` | NOT NULL    | —       |

#### `source_policies` (PK: `service`)

| Column              | Type      | Constraints | Default    |
| ------------------- | --------- | ----------- | ---------- |
| `service`           | `TEXT`    | PK          | —          |
| `gear`              | `TEXT`    | NOT NULL    | `"sneeze"` |
| `sample_asset_rate` | `REAL`    | NOT NULL    | `0.05`     |
| `slow_ms`           | `INTEGER` | NOT NULL    | `250`      |
| `auto_brake`        | `INTEGER` | NOT NULL    | `1`        |
| `version`           | `INTEGER` | NOT NULL    | `1`        |
| `updated_at`        | `INTEGER` | NOT NULL    | `0`        |

#### `analytics_hourly` (PK: `bucket_key`)

Indexes: `idx_analytics_hourly_site_hour` (site_id, hour_ts)

| Column            | Type      | Constraints | Default |
| ----------------- | --------- | ----------- | ------- |
| `bucket_key`      | `TEXT`    | PK          | —       |
| `hour_ts`         | `INTEGER` | NOT NULL    | —       |
| `site_id`         | `TEXT`    | NOT NULL    | —       |
| `path`            | `TEXT`    | NOT NULL    | —       |
| `country`         | `TEXT`    | NOT NULL    | `""`    |
| `referer_host`    | `TEXT`    | NOT NULL    | `""`    |
| `browser`         | `TEXT`    | NOT NULL    | `""`    |
| `os`              | `TEXT`    | NOT NULL    | `""`    |
| `device`          | `TEXT`    | NOT NULL    | `""`    |
| `viewport_bucket` | `TEXT`    | NOT NULL    | `""`    |
| `views`           | `INTEGER` | NOT NULL    | `0`     |
| `errors`          | `INTEGER` | NOT NULL    | `0`     |
| `duration_sum_ms` | `REAL`    | NOT NULL    | `0`     |
| `lcp_sum_ms`      | `REAL`    | NOT NULL    | `0`     |
| `lcp_count`       | `INTEGER` | NOT NULL    | `0`     |
| `inp_sum_ms`      | `REAL`    | NOT NULL    | `0`     |
| `inp_count`       | `INTEGER` | NOT NULL    | `0`     |
| `cls_sum`         | `REAL`    | NOT NULL    | `0`     |
| `cls_count`       | `INTEGER` | NOT NULL    | `0`     |

#### `analytics_daily_visitors` (PK: `day_utc`, `site_id`, `visitor_hash`)

| Column         | Type   | Constraints | Default |
| -------------- | ------ | ----------- | ------- |
| `day_utc`      | `TEXT` | PK          | —       |
| `site_id`      | `TEXT` | PK          | —       |
| `visitor_hash` | `TEXT` | PK          | —       |

#### `analytics_daily_totals` (PK: `day_utc`, `site_id`)

| Column            | Type      | Constraints | Default |
| ----------------- | --------- | ----------- | ------- |
| `day_utc`         | `TEXT`    | PK          | —       |
| `site_id`         | `TEXT`    | PK          | —       |
| `views`           | `INTEGER` | NOT NULL    | `0`     |
| `unique_visitors` | `INTEGER` | NOT NULL    | `0`     |

### Harbour (`apps/hub`) (13 tables — BCNF verified)

```mermaid
erDiagram
    ENTITIES {
        TEXT entity_id PK
        TEXT entity_slug UK
        TEXT entity_name
        TEXT entity_kind
        TEXT entity_website
        TEXT entity_description
        TEXT entity_logo_r2_key
        INTEGER entity_created_at
    }
    ENTITY_RELATIONS {
        TEXT entity_id PK
        TEXT related_entity_id PK
        TEXT relation_kind PK
        INTEGER verified_at
        TEXT verified_by
    }
    JOBS {
        TEXT job_id PK
        TEXT entity_id
        TEXT job_title
        TEXT job_url
        TEXT workplace_type
        TEXT department
        TEXT pdf_r2_key
        TEXT job_status
        INTEGER posted_at
        INTEGER expires_at
        INTEGER archived_at
    }
    EVENTS {
        TEXT event_id PK
        TEXT event_slug UK
        TEXT organizer_entity_id
        TEXT organizer_name
        TEXT event_title
        TEXT event_description
        TEXT event_location
        TEXT event_url
        TEXT cover_r2_key
        TEXT icon_r2_key
        TEXT recurrence_rule
        INTEGER starts_at
        INTEGER ends_at
        TEXT event_status
    }
    NEWS_ITEMS {
        TEXT news_id PK
        TEXT news_slug UK
        TEXT entity_id
        TEXT news_title
        TEXT news_excerpt
        TEXT news_url
        TEXT cover_r2_key
        TEXT news_kind
        INTEGER published_at
        TEXT news_status
    }
    TAGS {
        TEXT tag_slug PK
        TEXT tag_label
    }
    ENTITY_TAGS {
        TEXT entity_id PK
        TEXT tag_slug PK
    }
    JOB_TAGS {
        TEXT job_id PK
        TEXT tag_slug PK
    }
    EVENT_TAGS {
        TEXT event_id PK
        TEXT tag_slug PK
    }
    NEWS_TAGS {
        TEXT news_id PK
        TEXT tag_slug PK
    }
    IMPORT_SOURCES {
        TEXT source_id PK
        TEXT adapter
        TEXT entity_id
        TEXT config_json
        INTEGER enabled
        INTEGER last_run_at
        TEXT last_status
        TEXT last_error
    }
    IMPORTED_RECORDS {
        TEXT source_id PK
        TEXT external_id PK
        TEXT entity_kind
        TEXT entity_id
        TEXT import_state
        TEXT content_hash
        INTEGER last_seen_at
    }
    AUDIT_LOG {
        TEXT audit_id PK
        TEXT actor_did
        TEXT action
        TEXT entity_kind
        TEXT entity_id
        TEXT scope_entity_id
        TEXT reason
        TEXT before_json
        TEXT after_json
        INTEGER created_at
    }
    ENTITIES ||--o{ ENTITY_RELATIONS : "subject"
    ENTITIES ||--o{ ENTITY_RELATIONS : "related"
    ENTITIES ||--o{ JOBS : "posts"
    ENTITIES ||--o{ EVENTS : "organizes"
    ENTITIES ||--o{ NEWS_ITEMS : "publishes"
    ENTITIES ||--o{ ENTITY_TAGS : "tagged"
    TAGS ||--o{ ENTITY_TAGS : "in"
    JOBS ||--o{ JOB_TAGS : "tagged"
    TAGS ||--o{ JOB_TAGS : "in"
    EVENTS ||--o{ EVENT_TAGS : "tagged"
    TAGS ||--o{ EVENT_TAGS : "in"
    NEWS_ITEMS ||--o{ NEWS_TAGS : "tagged"
    TAGS ||--o{ NEWS_TAGS : "in"
    ENTITIES ||--o{ IMPORT_SOURCES : "scraped_by"
    IMPORT_SOURCES ||--o{ IMPORTED_RECORDS : "tracks"
    ENTITIES ||--o{ AUDIT_LOG : "scoped_to"
```

#### `entities` (PK: `entity_id`)

| Column               | Type      | Constraints      | Default |
| -------------------- | --------- | ---------------- | ------- |
| `entity_id`          | `TEXT`    | PK               | —       |
| `entity_slug`        | `TEXT`    | UNIQUE, NOT NULL | —       |
| `entity_name`        | `TEXT`    | NOT NULL         | —       |
| `entity_kind`        | `TEXT`    | NOT NULL         | —       |
| `entity_website`     | `TEXT`    | nullable         | —       |
| `entity_description` | `TEXT`    | nullable         | —       |
| `entity_logo_r2_key` | `TEXT`    | nullable         | —       |
| `entity_created_at`  | `INTEGER` | NOT NULL         | —       |

#### `entity_relations` (PK: `entity_id`, `related_entity_id`, `relation_kind`)

| Column              | Type      | Constraints | Default |
| ------------------- | --------- | ----------- | ------- |
| `entity_id`         | `TEXT`    | PK          | —       |
| `related_entity_id` | `TEXT`    | PK          | —       |
| `relation_kind`     | `TEXT`    | PK          | —       |
| `verified_at`       | `INTEGER` | nullable    | —       |
| `verified_by`       | `TEXT`    | nullable    | —       |

#### `jobs` (PK: `job_id`)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `job_id`         | `TEXT`    | PK          | —       |
| `entity_id`      | `TEXT`    | NOT NULL    | —       |
| `job_title`      | `TEXT`    | NOT NULL    | —       |
| `job_url`        | `TEXT`    | nullable    | —       |
| `workplace_type` | `TEXT`    | nullable    | —       |
| `department`     | `TEXT`    | nullable    | —       |
| `pdf_r2_key`     | `TEXT`    | nullable    | —       |
| `job_status`     | `TEXT`    | NOT NULL    | —       |
| `posted_at`      | `INTEGER` | NOT NULL    | —       |
| `expires_at`     | `INTEGER` | nullable    | —       |
| `archived_at`    | `INTEGER` | nullable    | —       |

#### `events` (PK: `event_id`)

| Column                | Type      | Constraints      | Default |
| --------------------- | --------- | ---------------- | ------- |
| `event_id`            | `TEXT`    | PK               | —       |
| `event_slug`          | `TEXT`    | UNIQUE, NOT NULL | —       |
| `organizer_entity_id` | `TEXT`    | nullable         | —       |
| `organizer_name`      | `TEXT`    | nullable         | —       |
| `event_title`         | `TEXT`    | NOT NULL         | —       |
| `event_description`   | `TEXT`    | nullable         | —       |
| `event_location`      | `TEXT`    | nullable         | —       |
| `event_url`           | `TEXT`    | nullable         | —       |
| `cover_r2_key`        | `TEXT`    | nullable         | —       |
| `icon_r2_key`         | `TEXT`    | nullable         | —       |
| `recurrence_rule`     | `TEXT`    | nullable         | —       |
| `starts_at`           | `INTEGER` | NOT NULL         | —       |
| `ends_at`             | `INTEGER` | nullable         | —       |
| `event_status`        | `TEXT`    | NOT NULL         | —       |

#### `news_items` (PK: `news_id`)

| Column         | Type      | Constraints      | Default |
| -------------- | --------- | ---------------- | ------- |
| `news_id`      | `TEXT`    | PK               | —       |
| `news_slug`    | `TEXT`    | UNIQUE, NOT NULL | —       |
| `entity_id`    | `TEXT`    | nullable         | —       |
| `news_title`   | `TEXT`    | NOT NULL         | —       |
| `news_excerpt` | `TEXT`    | nullable         | —       |
| `news_url`     | `TEXT`    | nullable         | —       |
| `cover_r2_key` | `TEXT`    | nullable         | —       |
| `news_kind`    | `TEXT`    | NOT NULL         | —       |
| `published_at` | `INTEGER` | NOT NULL         | —       |
| `news_status`  | `TEXT`    | NOT NULL         | —       |

#### `tags` (PK: `tag_slug`)

| Column      | Type   | Constraints | Default |
| ----------- | ------ | ----------- | ------- |
| `tag_slug`  | `TEXT` | PK          | —       |
| `tag_label` | `TEXT` | NOT NULL    | —       |

#### `entity_tags` (PK: `entity_id`, `tag_slug`)

| Column      | Type   | Constraints | Default |
| ----------- | ------ | ----------- | ------- |
| `entity_id` | `TEXT` | PK          | —       |
| `tag_slug`  | `TEXT` | PK          | —       |

#### `job_tags` (PK: `job_id`, `tag_slug`)

| Column     | Type   | Constraints | Default |
| ---------- | ------ | ----------- | ------- |
| `job_id`   | `TEXT` | PK          | —       |
| `tag_slug` | `TEXT` | PK          | —       |

#### `event_tags` (PK: `event_id`, `tag_slug`)

| Column     | Type   | Constraints | Default |
| ---------- | ------ | ----------- | ------- |
| `event_id` | `TEXT` | PK          | —       |
| `tag_slug` | `TEXT` | PK          | —       |

#### `news_tags` (PK: `news_id`, `tag_slug`)

| Column     | Type   | Constraints | Default |
| ---------- | ------ | ----------- | ------- |
| `news_id`  | `TEXT` | PK          | —       |
| `tag_slug` | `TEXT` | PK          | —       |

#### `import_sources` (PK: `source_id`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `source_id`   | `TEXT`    | PK          | —       |
| `adapter`     | `TEXT`    | NOT NULL    | —       |
| `entity_id`   | `TEXT`    | nullable    | —       |
| `config_json` | `TEXT`    | NOT NULL    | —       |
| `enabled`     | `INTEGER` | NOT NULL    | —       |
| `last_run_at` | `INTEGER` | nullable    | —       |
| `last_status` | `TEXT`    | nullable    | —       |
| `last_error`  | `TEXT`    | nullable    | —       |

#### `imported_records` (PK: `source_id`, `external_id`)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `source_id`    | `TEXT`    | PK          | —       |
| `external_id`  | `TEXT`    | PK          | —       |
| `entity_kind`  | `TEXT`    | NOT NULL    | —       |
| `entity_id`    | `TEXT`    | NOT NULL    | —       |
| `import_state` | `TEXT`    | NOT NULL    | —       |
| `content_hash` | `TEXT`    | nullable    | —       |
| `last_seen_at` | `INTEGER` | NOT NULL    | —       |

#### `audit_log` (PK: `audit_id`)

| Column            | Type      | Constraints | Default |
| ----------------- | --------- | ----------- | ------- |
| `audit_id`        | `TEXT`    | PK          | —       |
| `actor_did`       | `TEXT`    | NOT NULL    | —       |
| `action`          | `TEXT`    | NOT NULL    | —       |
| `entity_kind`     | `TEXT`    | NOT NULL    | —       |
| `entity_id`       | `TEXT`    | NOT NULL    | —       |
| `scope_entity_id` | `TEXT`    | nullable    | —       |
| `reason`          | `TEXT`    | nullable    | —       |
| `before_json`     | `TEXT`    | nullable    | —       |
| `after_json`      | `TEXT`    | nullable    | —       |
| `created_at`      | `INTEGER` | NOT NULL    | —       |

## 4. Verified Domain State Machines

Every high-value lifecycle state machine is declared in `Data/Machines.lean`, proved in `Proofs/StateMachines.lean`, and emitted to TypeScript (`*.machine.gen.ts`).

### Harbour Job Moderation & Ingestion

- **Owning Orb:** `do:HarbourOrbObject`
- **Governs:** `jobs / imported_records`
- **Initial State:** `pending`

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> published: approve
    pending --> hidden: hide
    pending --> rejected: reject
    pending --> blocked: block
    pending --> pending: scraper_seen
    published --> hidden: hide
    published --> rejected: reject
    published --> blocked: block
    published --> archived: archive
    published --> published: scraper_seen
    published --> archived: scraper_missing
    hidden --> published: approve
    hidden --> rejected: reject
    hidden --> blocked: block
    hidden --> hidden: scraper_seen
    rejected --> pending: reopen
    rejected --> blocked: block
    rejected --> rejected: scraper_seen
    archived --> pending: reopen
    archived --> published: scraper_seen
```

### TeaCMS Page Visibility & ATProto Mirror

- **Owning Orb:** `do:SiteOrbObject`
- **Governs:** `site_pages`
- **Initial State:** `draft_private`

```mermaid
stateDiagram-v2
    [*] --> draft_private
    draft_private --> draft_private: save_private
    draft_private --> published_public: publish_public
    draft_private --> deleted: delete
    published_public --> published_public: save_public
    published_public --> draft_private: unpublish_to_private
    published_public --> deleted: delete
```

### Telemetry Gear Shift & Auto-Brake

- **Owning Orb:** `do:TelemetryOrbObject`
- **Governs:** `source_policies`
- **Initial State:** `sneeze`

```mermaid
stateDiagram-v2
    [*] --> sneeze
    sneeze --> sneeze: set_sneeze
    sneeze --> cruise: set_cruise
    sneeze --> eco: set_eco
    sneeze --> shed: set_shed
    sneeze --> shed: auto_brake
    cruise --> sneeze: set_sneeze
    cruise --> cruise: set_cruise
    cruise --> eco: set_eco
    cruise --> shed: set_shed
    cruise --> shed: auto_brake
    eco --> sneeze: set_sneeze
    eco --> cruise: set_cruise
    eco --> eco: set_eco
    eco --> shed: set_shed
    eco --> shed: auto_brake
    shed --> sneeze: set_sneeze
    shed --> cruise: set_cruise
    shed --> eco: set_eco
    shed --> shed: set_shed
    shed --> shed: auto_brake
```

## 5. Verified `HarbourOrb` Mutation Catalog (19 Operations)

Every mutable table in `HarbourOrb` is covered, every Zanzibar guard exists in `harbourModel`, every mutation is audited, and `audit_log` is strictly append-only.

| Operation              | Group              | Zanzibar Guard               | Tables Written                                                                       | Audited |
| ---------------------- | ------------------ | ---------------------------- | ------------------------------------------------------------------------------------ | ------- |
| `upsertEntity`         | Entities           | `entity#manage_entities`     | `entities`, `orbit_tuples`                                                           | true    |
| `deleteEntity`         | Entities           | `system#manage_entities`     | `entities`, `orbit_tuples`                                                           | true    |
| `setEntityRelation`    | Entities           | `entity#manage_entities`     | `entity_relations`, `orbit_tuples`                                                   | true    |
| `removeEntityRelation` | Entities           | `entity#manage_entities`     | `entity_relations`, `orbit_tuples`                                                   | true    |
| `upsertJob`            | Jobs               | `entity#moderator`           | `jobs`, `orbit_tuples`                                                               | true    |
| `moderateJob`          | Jobs               | `job#moderate`               | `jobs`                                                                               | true    |
| `deleteJob`            | Jobs               | `system#manage_jobs`         | `jobs`, `orbit_tuples`                                                               | true    |
| `upsertEvent`          | Events & News      | `entity#manage_events`       | `events`                                                                             | true    |
| `deleteEvent`          | Events & News      | `system#manage_events`       | `events`                                                                             | true    |
| `upsertNewsItem`       | Events & News      | `entity#manage_news`         | `news_items`                                                                         | true    |
| `deleteNewsItem`       | Events & News      | `system#manage_news`         | `news_items`                                                                         | true    |
| `upsertTag`            | Taxonomy           | `system#manage_entities`     | `tags`                                                                               | true    |
| `setEntityTags`        | Taxonomy           | `entity#moderator`           | `entity_tags`, `job_tags`, `event_tags`, `news_tags`                                 | true    |
| `upsertImportSource`   | Ingestion          | `system#manage_imports`      | `import_sources`                                                                     | true    |
| `recordImportRun`      | Ingestion          | `system#manage_imports`      | `import_sources`, `imported_records`, `jobs`, `events`, `news_items`, `orbit_tuples` | true    |
| `grantRole`            | Governance & ReBAC | `entity#can_grant_moderator` | `orbit_tuples`                                                                       | true    |
| `revokeRole`           | Governance & ReBAC | `entity#can_grant_moderator` | `orbit_tuples`                                                                       | true    |
| `grantCapability`      | Governance & ReBAC | `system#superadmin`          | `orbit_tuples`                                                                       | true    |
| `revokeCapability`     | Governance & ReBAC | `system#superadmin`          | `orbit_tuples`                                                                       | true    |

## 6. Verified Silicon Harbour Entity-Kind Access Matrix

Granting access to an entity implies a fixed capability profile determined by its kind (proven in `Proofs/Zanzibar.lean`; affiliation edges never escalate edit rights).

| Entity Kind                   | Edit Self | Direct Publish | Jobs | Events | News | Affiliations | Manage Companies | Review Member Jobs | Team |
| ----------------------------- | --------- | -------------- | ---- | ------ | ---- | ------------ | ---------------- | ------------------ | ---- |
| `person` (Person)             | Yes       | Yes            | No   | Yes    | No   | Yes          | No               | No                 | No   |
| `group` (Group)               | Yes       | Yes            | No   | Yes    | No   | No           | No               | No                 | Yes  |
| `company` (Company)           | Yes       | Yes            | Yes  | Yes    | No   | Yes          | No               | No                 | Yes  |
| `education` (Education)       | Yes       | Yes            | Yes  | Yes    | No   | Yes          | No               | No                 | Yes  |
| `organization` (Organization) | Yes       | Yes            | No   | No     | No   | No           | Yes              | Yes                | Yes  |
