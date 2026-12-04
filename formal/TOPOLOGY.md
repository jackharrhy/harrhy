# Harrhy System Topology & Cross-SQLite Reference Map

> **AUTO-GENERATED** by `mise run formal` from `formal/HarrhyFormal/Schemas/System.lean`. All 31 SQLite tables (BCNF & 3NF), 19 Harbour FKs, 13 runtime edges, 16 cross-DB references, and zero-telemetry-loop invariants are machine-checked in Lean 4 + Mathlib.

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

Each Durable Object Orb owns its own isolated SQLite database. These are every verified reference that crosses a SQLite boundary (into another Orb, R2, or ATProto PDS):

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

## 3. All 31 BCNF-Verified SQLite Tables

### Orbit ReBAC (`packages/orbit`) (2 tables)

| Table             | Columns | FDs | Verified   |
| ----------------- | ------: | --: | ---------- |
| `orbit_tuples`    |       8 |   1 | BCNF & 3NF |
| `orbit_audit_log` |      11 |   1 | BCNF & 3NF |

### TeaCMS & Hub Plugins (`apps/teacms`, `apps/hub`) (6 tables)

| Table                 | Columns | FDs | Verified   |
| --------------------- | ------: | --: | ---------- |
| `site_pages`          |      13 |   1 | BCNF & 3NF |
| `site_assets`         |       5 |   1 | BCNF & 3NF |
| `site_settings`       |       2 |   1 | BCNF & 3NF |
| `site_members`        |       4 |   1 | BCNF & 3NF |
| `contact_submissions` |       7 |   1 | BCNF & 3NF |
| `guestbook_entries`   |       6 |   1 | BCNF & 3NF |

### Telemetry (`apps/telemetry`) (7 tables)

| Table                      | Columns | FDs | Verified   |
| -------------------------- | ------: | --: | ---------- |
| `telemetry_events`         |      41 |   1 | BCNF & 3NF |
| `telemetry_archives`       |       4 |   1 | BCNF & 3NF |
| `telemetry_meta`           |       2 |   1 | BCNF & 3NF |
| `source_policies`          |       7 |   1 | BCNF & 3NF |
| `analytics_hourly`         |      19 |   1 | BCNF & 3NF |
| `analytics_daily_visitors` |       3 |   1 | BCNF & 3NF |
| `analytics_daily_totals`   |       4 |   1 | BCNF & 3NF |

### Harbour (`apps/hub`) (16 tables)

| Table                       | Columns | FDs | Verified   |
| --------------------------- | ------: | --: | ---------- |
| `organizations`             |       8 |   2 | BCNF & 3NF |
| `organization_affiliations` |       5 |   1 | BCNF & 3NF |
| `people`                    |       5 |   2 | BCNF & 3NF |
| `projects`                  |       7 |   2 | BCNF & 3NF |
| `jobs`                      |      11 |   1 | BCNF & 3NF |
| `events`                    |      10 |   2 | BCNF & 3NF |
| `news_items`                |       8 |   2 | BCNF & 3NF |
| `tags`                      |       2 |   1 | BCNF & 3NF |
| `org_tags`                  |       2 |   1 | BCNF & 3NF |
| `job_tags`                  |       2 |   1 | BCNF & 3NF |
| `event_tags`                |       2 |   1 | BCNF & 3NF |
| `news_tags`                 |       2 |   1 | BCNF & 3NF |
| `import_sources`            |       8 |   1 | BCNF & 3NF |
| `imported_records`          |       7 |   1 | BCNF & 3NF |
| `partner_policies`          |       4 |   1 | BCNF & 3NF |
| `audit_log`                 |      10 |   1 | BCNF & 3NF |
