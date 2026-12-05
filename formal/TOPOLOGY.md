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
  hub -->|"do_rpc: Jobs, orgs, events, news, ReBAC, audit"| do_HarbourOrbObject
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
  do_HarbourOrbObject -.->|"organization_affiliations.verified_by"| atproto_pds
  do_HarbourOrbObject -.->|"partner_policies.updated_by"| atproto_pds
  do_TelemetryOrbObject -.->|"telemetry_events.actor_did"| atproto_pds
  do_SiteOrbObject -.->|"site_assets.r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"organizations.org_logo_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"jobs.pdf_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"events.cover_r2_key"| r2_site_media
  do_TelemetryOrbObject -.->|"telemetry_archives.key"| r2_telemetry_archives
```

| Source Orb              | Table.Column                            | Target Node             | Target Reference                      | Purpose                               |
| ----------------------- | --------------------------------------- | ----------------------- | ------------------------------------- | ------------------------------------- |
| `do:TelemetryOrbObject` | `telemetry_events.site_id`              | `do:SiteOrbObject`      | DO instance key (siteId)              | Links wide events to a TeaCMS site    |
| `do:TelemetryOrbObject` | `analytics_hourly.site_id`              | `do:SiteOrbObject`      | DO instance key (siteId)              | Hourly pageview/vital rollup per site |
| `do:TelemetryOrbObject` | `analytics_daily_totals.site_id`        | `do:SiteOrbObject`      | DO instance key (siteId)              | Daily unique visitor totals per site  |
| `do:SiteOrbObject`      | `site_members.did`                      | `atproto:pds`           | ATProto DID (did:plc:...)             | Site RBAC member identity             |
| `do:SiteOrbObject`      | `site_pages.published_uri`              | `atproto:pds`           | at:// public record URI               | Mirrored public blog entry            |
| `do:SiteOrbObject`      | `site_pages.space_uri`                  | `atproto:pds`           | ATProto Space private record URI      | Mirrored private draft                |
| `do:HarbourOrbObject`   | `orbit_tuples.subject_id`               | `atproto:pds`           | ATProto DID (when subject_type='did') | Mini-Zanzibar principal identity      |
| `do:HarbourOrbObject`   | `audit_log.actor_did`                   | `atproto:pds`           | ATProto DID                           | Moderation & mutation actor trail     |
| `do:HarbourOrbObject`   | `organization_affiliations.verified_by` | `atproto:pds`           | ATProto DID                           | Who verified an org affiliation       |
| `do:HarbourOrbObject`   | `partner_policies.updated_by`           | `atproto:pds`           | ATProto DID                           | Who toggled a partner flood lever     |
| `do:TelemetryOrbObject` | `telemetry_events.actor_did`            | `atproto:pds`           | ATProto DID                           | Request actor correlation in traces   |
| `do:SiteOrbObject`      | `site_assets.r2_key`                    | `r2:site_media`         | R2 object key                         | Uploaded TeaCMS site asset            |
| `do:HarbourOrbObject`   | `organizations.org_logo_r2_key`         | `r2:site_media`         | R2 object key                         | Organization logo image               |
| `do:HarbourOrbObject`   | `jobs.pdf_r2_key`                       | `r2:site_media`         | R2 object key                         | Manually uploaded job description PDF |
| `do:HarbourOrbObject`   | `events.cover_r2_key`                   | `r2:site_media`         | R2 object key                         | Event cover image                     |
| `do:TelemetryOrbObject` | `telemetry_archives.key`                | `r2:telemetry_archives` | R2 NDJSON.gz object key               | Archived wide-event batch             |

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

### TeaCMS & Hub Plugins (`apps/teacms`, `apps/hub`) (6 tables — BCNF verified)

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
    SITE_ASSETS }o--o{ SITE_PAGES : "embeds_media_asset"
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

### Harbour (`apps/hub`) (16 tables — BCNF verified)

```mermaid
erDiagram
    ORGANIZATIONS {
        TEXT org_id PK
        TEXT org_slug UK
        TEXT org_name
        TEXT org_kind
        TEXT org_website
        TEXT org_description
        TEXT org_logo_r2_key
        INTEGER org_created_at
    }
    ORGANIZATION_AFFILIATIONS {
        TEXT org_id PK
        TEXT parent_org_id PK
        TEXT affiliation_kind PK
        INTEGER verified_at
        TEXT verified_by
    }
    PEOPLE {
        TEXT person_id PK
        TEXT person_slug UK
        TEXT person_name
        TEXT person_bio
        TEXT person_website
    }
    PROJECTS {
        TEXT project_id PK
        TEXT project_slug UK
        TEXT project_name
        TEXT project_url
        TEXT project_description
        TEXT org_id
        TEXT person_id
    }
    JOBS {
        TEXT job_id PK
        TEXT org_id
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
        TEXT organizer_org_id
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
        TEXT org_id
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
    ORG_TAGS {
        TEXT org_id PK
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
        TEXT org_id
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
    PARTNER_POLICIES {
        TEXT partner_org_id PK
        TEXT flood_mode
        INTEGER updated_at
        TEXT updated_by
    }
    AUDIT_LOG {
        TEXT audit_id PK
        TEXT actor_did
        TEXT action
        TEXT entity_kind
        TEXT entity_id
        TEXT scope_org_id
        TEXT reason
        TEXT before_json
        TEXT after_json
        INTEGER created_at
    }
    ORGANIZATIONS ||--o{ ORGANIZATION_AFFILIATIONS : "member"
    ORGANIZATIONS ||--o{ ORGANIZATION_AFFILIATIONS : "parent"
    ORGANIZATIONS ||--o| PARTNER_POLICIES : "governs"
    ORGANIZATIONS ||--o{ PROJECTS : "owns"
    PEOPLE ||--o{ PROJECTS : "creates"
    ORGANIZATIONS ||--o{ JOBS : "posts"
    ORGANIZATIONS ||--o{ EVENTS : "organizes"
    ORGANIZATIONS ||--o{ NEWS_ITEMS : "publishes"
    ORGANIZATIONS ||--o{ ORG_TAGS : "tagged"
    TAGS ||--o{ ORG_TAGS : "in"
    JOBS ||--o{ JOB_TAGS : "tagged"
    TAGS ||--o{ JOB_TAGS : "in"
    EVENTS ||--o{ EVENT_TAGS : "tagged"
    TAGS ||--o{ EVENT_TAGS : "in"
    NEWS_ITEMS ||--o{ NEWS_TAGS : "tagged"
    TAGS ||--o{ NEWS_TAGS : "in"
    ORGANIZATIONS ||--o{ IMPORT_SOURCES : "scraped_by"
    IMPORT_SOURCES ||--o{ IMPORTED_RECORDS : "tracks"
    ORGANIZATIONS ||--o{ AUDIT_LOG : "scoped_to"
```

#### `organizations` (PK: `org_id`)

| Column            | Type      | Constraints      | Default |
| ----------------- | --------- | ---------------- | ------- |
| `org_id`          | `TEXT`    | PK               | —       |
| `org_slug`        | `TEXT`    | UNIQUE, NOT NULL | —       |
| `org_name`        | `TEXT`    | NOT NULL         | —       |
| `org_kind`        | `TEXT`    | NOT NULL         | —       |
| `org_website`     | `TEXT`    | nullable         | —       |
| `org_description` | `TEXT`    | nullable         | —       |
| `org_logo_r2_key` | `TEXT`    | nullable         | —       |
| `org_created_at`  | `INTEGER` | NOT NULL         | —       |

#### `organization_affiliations` (PK: `org_id`, `parent_org_id`, `affiliation_kind`)

| Column             | Type      | Constraints | Default |
| ------------------ | --------- | ----------- | ------- |
| `org_id`           | `TEXT`    | PK          | —       |
| `parent_org_id`    | `TEXT`    | PK          | —       |
| `affiliation_kind` | `TEXT`    | PK          | —       |
| `verified_at`      | `INTEGER` | nullable    | —       |
| `verified_by`      | `TEXT`    | nullable    | —       |

#### `people` (PK: `person_id`)

| Column           | Type   | Constraints      | Default |
| ---------------- | ------ | ---------------- | ------- |
| `person_id`      | `TEXT` | PK               | —       |
| `person_slug`    | `TEXT` | UNIQUE, NOT NULL | —       |
| `person_name`    | `TEXT` | NOT NULL         | —       |
| `person_bio`     | `TEXT` | nullable         | —       |
| `person_website` | `TEXT` | nullable         | —       |

#### `projects` (PK: `project_id`)

| Column                | Type   | Constraints      | Default |
| --------------------- | ------ | ---------------- | ------- |
| `project_id`          | `TEXT` | PK               | —       |
| `project_slug`        | `TEXT` | UNIQUE, NOT NULL | —       |
| `project_name`        | `TEXT` | NOT NULL         | —       |
| `project_url`         | `TEXT` | nullable         | —       |
| `project_description` | `TEXT` | nullable         | —       |
| `org_id`              | `TEXT` | nullable         | —       |
| `person_id`           | `TEXT` | nullable         | —       |

#### `jobs` (PK: `job_id`)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `job_id`         | `TEXT`    | PK          | —       |
| `org_id`         | `TEXT`    | NOT NULL    | —       |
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

| Column              | Type      | Constraints      | Default |
| ------------------- | --------- | ---------------- | ------- |
| `event_id`          | `TEXT`    | PK               | —       |
| `event_slug`        | `TEXT`    | UNIQUE, NOT NULL | —       |
| `organizer_org_id`  | `TEXT`    | nullable         | —       |
| `organizer_name`    | `TEXT`    | nullable         | —       |
| `event_title`       | `TEXT`    | NOT NULL         | —       |
| `event_description` | `TEXT`    | nullable         | —       |
| `event_location`    | `TEXT`    | nullable         | —       |
| `event_url`         | `TEXT`    | nullable         | —       |
| `cover_r2_key`      | `TEXT`    | nullable         | —       |
| `icon_r2_key`       | `TEXT`    | nullable         | —       |
| `recurrence_rule`   | `TEXT`    | nullable         | —       |
| `starts_at`         | `INTEGER` | NOT NULL         | —       |
| `ends_at`           | `INTEGER` | nullable         | —       |
| `event_status`      | `TEXT`    | NOT NULL         | —       |

#### `news_items` (PK: `news_id`)

| Column         | Type      | Constraints      | Default |
| -------------- | --------- | ---------------- | ------- |
| `news_id`      | `TEXT`    | PK               | —       |
| `news_slug`    | `TEXT`    | UNIQUE, NOT NULL | —       |
| `org_id`       | `TEXT`    | nullable         | —       |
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

#### `org_tags` (PK: `org_id`, `tag_slug`)

| Column     | Type   | Constraints | Default |
| ---------- | ------ | ----------- | ------- |
| `org_id`   | `TEXT` | PK          | —       |
| `tag_slug` | `TEXT` | PK          | —       |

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
| `org_id`      | `TEXT`    | nullable    | —       |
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

#### `partner_policies` (PK: `partner_org_id`)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `partner_org_id` | `TEXT`    | PK          | —       |
| `flood_mode`     | `TEXT`    | NOT NULL    | —       |
| `updated_at`     | `INTEGER` | NOT NULL    | —       |
| `updated_by`     | `TEXT`    | NOT NULL    | —       |

#### `audit_log` (PK: `audit_id`)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `audit_id`     | `TEXT`    | PK          | —       |
| `actor_did`    | `TEXT`    | NOT NULL    | —       |
| `action`       | `TEXT`    | NOT NULL    | —       |
| `entity_kind`  | `TEXT`    | NOT NULL    | —       |
| `entity_id`    | `TEXT`    | NOT NULL    | —       |
| `scope_org_id` | `TEXT`    | nullable    | —       |
| `reason`       | `TEXT`    | nullable    | —       |
| `before_json`  | `TEXT`    | nullable    | —       |
| `after_json`   | `TEXT`    | nullable    | —       |
| `created_at`   | `INTEGER` | NOT NULL    | —       |

## 4. Verified Domain State Machines

Every high-value lifecycle state machine is declared in `Data/Machines.lean`, proved in `Proofs/StateMachines.lean`, and emitted to TypeScript (`*.machine.gen.ts`).

### Harbour Job Moderation & Ingestion

- **Owning Orb:** `do:HarbourOrbObject`
- **Governs:** `jobs / imported_records / partner_policies`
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

## 5. Verified `HarbourOrb` Mutation Catalog (22 Operations)

Every mutable table in `HarbourOrb` is covered, every Zanzibar guard exists in `harbourModel`, every mutation is audited, and `audit_log` is strictly append-only.

| Operation            | Group              | Zanzibar Guard            | Tables Written                                                                       | Audited |
| -------------------- | ------------------ | ------------------------- | ------------------------------------------------------------------------------------ | ------- |
| `upsertOrganization` | Organizations      | `org#admin`               | `organizations`                                                                      | true    |
| `deleteOrganization` | Organizations      | `system#superadmin`       | `organizations`                                                                      | true    |
| `setAffiliation`     | Organizations      | `org#admin`               | `organization_affiliations`, `orbit_tuples`                                          | true    |
| `removeAffiliation`  | Organizations      | `org#admin`               | `organization_affiliations`, `orbit_tuples`                                          | true    |
| `upsertPerson`       | Directory          | `system#superadmin`       | `people`                                                                             | true    |
| `deletePerson`       | Directory          | `system#superadmin`       | `people`                                                                             | true    |
| `upsertProject`      | Directory          | `org#moderator`           | `projects`                                                                           | true    |
| `deleteProject`      | Directory          | `system#superadmin`       | `projects`                                                                           | true    |
| `upsertJob`          | Jobs               | `org#moderator`           | `jobs`, `orbit_tuples`                                                               | true    |
| `moderateJob`        | Jobs               | `job#moderate`            | `jobs`                                                                               | true    |
| `deleteJob`          | Jobs               | `system#superadmin`       | `jobs`, `orbit_tuples`                                                               | true    |
| `upsertEvent`        | Events & News      | `org#moderator`           | `events`                                                                             | true    |
| `deleteEvent`        | Events & News      | `system#superadmin`       | `events`                                                                             | true    |
| `upsertNewsItem`     | Events & News      | `org#moderator`           | `news_items`                                                                         | true    |
| `deleteNewsItem`     | Events & News      | `system#superadmin`       | `news_items`                                                                         | true    |
| `upsertTag`          | Taxonomy           | `system#superadmin`       | `tags`                                                                               | true    |
| `setEntityTags`      | Taxonomy           | `org#moderator`           | `org_tags`, `job_tags`, `event_tags`, `news_tags`                                    | true    |
| `upsertImportSource` | Ingestion          | `system#superadmin`       | `import_sources`                                                                     | true    |
| `recordImportRun`    | Ingestion          | `system#superadmin`       | `import_sources`, `imported_records`, `jobs`, `events`, `news_items`, `orbit_tuples` | true    |
| `setPartnerPolicy`   | Governance & ReBAC | `org#admin`               | `partner_policies`                                                                   | true    |
| `grantRole`          | Governance & ReBAC | `org#can_grant_moderator` | `orbit_tuples`                                                                       | true    |
| `revokeRole`         | Governance & ReBAC | `org#can_grant_moderator` | `orbit_tuples`                                                                       | true    |
