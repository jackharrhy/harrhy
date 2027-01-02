# Harrhy System Topology & Canonical Schema Catalog

> **AUTO-GENERATED** by `mise run formal` from pure Lean 4 Core (`formal/ir.gen.json`). All 132 SQLite tables (BCNF), 105 typed intra-Orb relationships (`SqlType`-matched), 96 runtime edges, 33 ownership-checked cross-DB refs, transitive zero-telemetry-loop, universal `∀ tuples` Zanzibar ReBAC proofs, 11 domain state machines, and 40 verified Orb mutations are machine-checked with zero `sorry`s.

## 1. Runtime Service & Durable Object Topology

```mermaid
flowchart LR
  subgraph Edge
    edge["Caddy on bowring (OVH VPS, Quebec)"]
  end
  subgraph Workers
    hub["Hub Worker (TeaCMS + Harbour + Auth)"]
    infra["Infra (OTLP, traces, Orb inspector)"]
    hostd["hostd (host stats on bowring)"]
  end
  subgraph Durable_Object_Orbs
    do_SiteOrbObject["SiteOrb (TeaCMS)"]
    do_ContactFormOrbObject["ContactFormOrb"]
    do_GuestbookOrbObject["GuestbookOrb"]
    do_RefBoardOrbObject["RefBoardOrb (Reference Boards, Link Previews)"]
    do_SlidesOrbObject["SlidesOrb (Live Presentation Decks)"]
    do_LettersOrbObject["LettersOrb (Letters Inbox & Published Issues)"]
    do_AuthStoreOrbObject["AuthStoreOrb (OAuth + Magic Links)"]
    do_HarbourOrbObject["HarbourOrb (Silicon Harbour)"]
    do_InfraOrbObject["InfraOrb"]
    do_PlowOrbObject["PlowOrb (Live Board, Subscribers, Campaigns)"]
    do_PlowSourceOrbObject["PlowSourceOrb (AVL Poller + Positions)"]
    do_CameraOrbObject["CameraOrb (Cameras & Frame Archive)"]
    do_WeatherOrbObject["WeatherOrb (Radar Frames, Warnings, Observations)"]
    do_StreetsOrbObject["StreetsOrb (Street Priority, Plow Passes, Snow Removal)"]
    do_PowerOrbObject["PowerOrb (Power Outages + History)"]
    do_ClosuresOrbObject["ClosuresOrb (School Closures + Town Notices)"]
    do_TransitOrbObject["TransitOrb (Metrobus Positions + History)"]
    do_MarineOrbObject["MarineOrb (CHS Tides + SmartAtlantic Buoys)"]
    do_FuelOrbObject["FuelOrb (NL PUB Regulated Fuel Prices)"]
    do_CouncilOrbObject["CouncilOrb (St. John's City Council)"]
    do_FoodOrbObject["FoodOrb (Service NL Food Inspections)"]
    do_RoadsOrbObject["RoadsOrb (511 NL Road Conditions + Events)"]
    do_FerriesOrbObject["FerriesOrb (511 NL Provincial Ferries)"]
    do_FourmOrbObject["FourmOrb (4orm Community Forum, Profiles, Chat)"]
    do_ListsOrbObject["ListsOrb (Mailing Lists, Subscriptions, Campaigns)"]
    do_FireOrbObject["FireOrb (Blocklists, Tripwire Bans, Allow List)"]
    do_ArtbinOrbObject["ArtbinOrb (Game Asset & Texture Archive)"]
    do_AwsOrbObject["AwsOrb (AWS Billing & Lambda Canary)"]
    do_SluggersDirectoryOrbObject["SluggersDirectoryOrb (League Registry, Memberships & Invites)"]
    do_SluggersOrbObject["SluggersOrb (Per-League Baseball Scorebook & Archive)"]
    do_StorageOrbObject["StorageOrb (Daily Bucket Ownership & Drift Auditor)"]
  end
  subgraph Object_Storage
    r2_site_media["R2 Media Buckets (per-site + Harbour PDFs)"]
    r2_telemetry_archives["R2 Telemetry NDJSON.gz Archives"]
    r2_plow_archives["R2 Plow Archives (Positions, Camera + Radar Frames)"]
    r2_fourm_media["R2 4orm Member Uploads"]
    r2_artbin_media["R2 Artbin Game Asset Archive"]
    r2_sluggers_media["R2 Sluggers League Assets (Fonts & Portraits)"]
  end
  subgraph External
    host_newport["newport (home server, over Tailscale)"]
    host_stash["stash (Synology DS920+, over Tailscale)"]
    atproto_pds["ATProto PDS & Spaces (DIDs + Public/Private Records)"]
    ext_blocklists["IP Blocklists (Spamhaus DROP, FireHOL level1)"]
    ext_nightmail["nightmail.dev (Magic Links & Newsletters)"]
    ext_plow_avl["Municipal & Provincial Plow AVL Feeds"]
    ext_nl511["511 NL / gov.nl.ca Highway Cameras"]
    ext_ntv["NTV Webcams (ntvplus.ca)"]
    ext_eccc["Environment and Climate Change Canada (GeoMet, MSC API)"]
    ext_nlpower["Newfoundland Power Outage Map (ArcGIS)"]
    ext_metrobus["Metrobus FleetView & GTFS"]
    ext_closures["NL Schools status page, town and MUN news feeds"]
    ext_stjohns_gis["City of St. John's GIS (Street Priority, Snow Removal)"]
    ext_marine["CHS IWLS Tides & SmartAtlantic ERDDAP Buoys"]
    ext_pub_nl["NL Public Utilities Board (Regulated Fuel Prices)"]
    ext_stjohns_council["City of St. John's eSCRIBE Council Calendar"]
    ext_gov_nl["Service NL Public Food Inspections"]
    ext_aws["AWS STS (OIDC), CloudWatch Billing & aws.harrhy.xyz Canary"]
  end
  edge -->|"http: SSR, API, RSS, MCP, Cap'n Web WS"| hub
  edge -->|"http: Infra UI, OTLP /v1/logs, Cap'n Web WS"| infra
  edge -->|"tailscale: Proxied side apps"| host_newport
  hostd -->|"http: Host stats every 30s"| infra
  hostd -->|"tailscale: Ping & HTTP probe"| host_newport
  hostd -->|"tailscale: Ping & HTTP probe"| host_stash
  hub -->|"do_rpc: TeaCMS pages, assets, members"| do_SiteOrbObject
  hub -->|"do_rpc: Contact submissions"| do_ContactFormOrbObject
  hub -->|"do_rpc: Reference boards & link previews"| do_RefBoardOrbObject
  hub -->|"do_rpc: Slide decks & live playback"| do_SlidesOrbObject
  hub -->|"do_rpc: Letters inbox & published issues"| do_LettersOrbObject
  hub -->|"do_rpc: Guestbook entries"| do_GuestbookOrbObject
  hub -->|"do_rpc: Jobs, entities, events, news, ReBAC, audit"| do_HarbourOrbObject
  hub -->|"do_rpc: Sessions, invite magic links, DID map"| do_AuthStoreOrbObject
  hub -->|"r2: Site uploads, logos, job PDFs, covers"| r2_site_media
  hub -->|"atproto: OAuth, public blog sync, Spaces mirror"| atproto_pds
  hub -->|"nightmail: Transactional magic-link emails"| ext_nightmail
  hub -->|"otlp: Wide-event OTLP logs & spans"| infra
  hub -->|"do_rpc: Live board WS, subscribers, campaigns"| do_PlowOrbObject
  hub -->|"do_rpc: Coverage & source health queries"| do_PlowSourceOrbObject
  do_PlowSourceOrbObject -->|"http: Alarm-driven AVL polling"| ext_plow_avl
  do_PlowSourceOrbObject -->|"do_rpc: Live snapshot push"| do_PlowOrbObject
  do_PlowSourceOrbObject -->|"r2: Daily gzipped NDJSON position archives"| r2_plow_archives
  do_PlowOrbObject -->|"nightmail: Double opt-in confirmations & campaigns"| ext_nightmail
  hub -->|"do_rpc: Camera list, frames, coverage"| do_CameraOrbObject
  do_CameraOrbObject -->|"http: Camera registry & still polling"| ext_nl511
  do_CameraOrbObject -->|"http: Webcam registry & HLS keyframe polling"| ext_ntv
  do_CameraOrbObject -->|"r2: Camera frame archive"| r2_plow_archives
  r2_plow_archives -->|"s3: Cold camera frames tiered to VersityGW on terrabud"| host_newport
  hub -->|"do_rpc: Radar frames, warnings, conditions"| do_WeatherOrbObject
  do_WeatherOrbObject -->|"http: Radar WMS, alerts & SWOB polling"| ext_eccc
  do_WeatherOrbObject -->|"r2: Radar frame archive"| r2_plow_archives
  hub -->|"do_rpc: Street priority, time since plowed, snow removal"| do_StreetsOrbObject
  do_StreetsOrbObject -->|"http: Street layer & snow-removal polling"| ext_stjohns_gis
  do_StreetsOrbObject -->|"do_rpc: Reads St. John's plow trails"| do_PlowSourceOrbObject
  hub -->|"do_rpc: Lists, double opt-in subscriptions, campaigns"| do_ListsOrbObject
  do_ListsOrbObject -->|"nightmail: Confirmations & campaign sends"| ext_nightmail
  hub -->|"do_rpc: Firewall table refresh, hit counts & tripwire bans"| do_FireOrbObject
  do_FireOrbObject -->|"http: Blocklist feed fetch"| ext_blocklists
  hub -->|"do_rpc: Current outages & outage history"| do_PowerOrbObject
  do_PowerOrbObject -->|"http: Outage & area polling"| ext_nlpower
  hub -->|"do_rpc: Closures & notices"| do_ClosuresOrbObject
  do_ClosuresOrbObject -->|"http: School status & news feed polling"| ext_closures
  hub -->|"do_rpc: Live buses, routes & lateness"| do_TransitOrbObject
  do_TransitOrbObject -->|"http: FleetView & GTFS polling"| ext_metrobus
  do_TransitOrbObject -->|"r2: Daily gzipped NDJSON bus position archives"| r2_plow_archives
  hub -->|"do_rpc: Harbour tides & SmartAtlantic ocean buoys"| do_MarineOrbObject
  do_MarineOrbObject -->|"http: CHS IWLS & SmartAtlantic ERDDAP polling"| ext_marine
  do_MarineOrbObject -->|"r2: Daily gzipped NDJSON tide & buoy archives"| r2_plow_archives
  hub -->|"do_rpc: NL PUB regulated fuel prices & history"| do_FuelOrbObject
  do_FuelOrbObject -->|"http: PUB fuel price polling"| ext_pub_nl
  hub -->|"do_rpc: St. John's City Council meetings & agendas"| do_CouncilOrbObject
  do_CouncilOrbObject -->|"http: eSCRIBE meeting calendar polling"| ext_stjohns_council
  hub -->|"do_rpc: Service NL food premises inspections"| do_FoodOrbObject
  do_FoodOrbObject -->|"http: Service NL inspection listing polling"| ext_gov_nl
  hub -->|"do_rpc: 511 NL road conditions & events with span history"| do_RoadsOrbObject
  do_RoadsOrbObject -->|"http: 511 NL winter roads & events polling"| ext_nl511
  hub -->|"do_rpc: 511 NL provincial ferry statuses & history"| do_FerriesOrbObject
  do_FerriesOrbObject -->|"http: 511 NL ferry terminals polling"| ext_nl511
  hub -->|"do_rpc: Members, profiles, pages, forum, chat, invites"| do_FourmOrbObject
  hub -->|"do_rpc: Artbin folders, assets, tags & search"| do_ArtbinOrbObject
  hub -->|"do_rpc: AWS spend snapshots, alerts & Lambda canary"| do_AwsOrbObject
  hub -->|"do_rpc: League directory, memberships & invite codes"| do_SluggersDirectoryOrbObject
  hub -->|"do_rpc: Per-league Sluggers archive, rosters, box scores & chemistry"| do_SluggersOrbObject
  do_AwsOrbObject -->|"http: Keyless OIDC STS, CloudWatch Billing & canary polling"| ext_aws
  do_AwsOrbObject -->|"nightmail: AWS spend-spike email alerts"| ext_nightmail
  do_AwsOrbObject -->|"http: Push live AWS spend samples to /v1/cloud/spend"| infra
  hub -->|"r2: Artbin asset uploads & previews"| r2_artbin_media
  r2_artbin_media -->|"s3: VersityGW on terrabud over Tailscale (cached on VPS)"| host_newport
  hub -->|"r2: Sluggers fonts, Mii portraits & team logos"| r2_sluggers_media
  r2_sluggers_media -->|"s3: VersityGW on terrabud over Tailscale (cached on VPS)"| host_newport
  hub -->|"r2: 4orm member media uploads"| r2_fourm_media
  hub -->|"do_rpc: Daily storage integrity auditor"| do_StorageOrbObject
  do_StorageOrbObject -->|"r2: Read-only media bucket audit"| r2_site_media
  do_StorageOrbObject -->|"r2: Read-only 4orm bucket audit"| r2_fourm_media
  do_StorageOrbObject -->|"do_rpc: Read-only site asset & page audit"| do_SiteOrbObject
  do_StorageOrbObject -->|"do_rpc: Read-only ref board URL & scope audit"| do_RefBoardOrbObject
  do_StorageOrbObject -->|"do_rpc: Read-only Harbour media key audit"| do_HarbourOrbObject
  do_StorageOrbObject -->|"do_rpc: Read-only 4orm media key audit"| do_FourmOrbObject
  infra -->|"do_rpc: Hot SQLite ingest, rollups, policies"| do_InfraOrbObject
  infra -->|"inspect: Read-only Orb inspection (untraced, operator only)"| hub
  do_InfraOrbObject -->|"r2: Hourly gzipped NDJSON archival"| r2_telemetry_archives
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_CameraOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_WeatherOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_StreetsOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_PowerOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_ClosuresOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_TransitOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_MarineOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_FuelOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_CouncilOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_FoodOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_RoadsOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_FerriesOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_AwsOrbObject
  do_PlowOrbObject -->|"do_rpc: Watchdog arms its alarm"| do_StorageOrbObject
```

## 2. Cross-SQLite & Cross-Boundary Logical Foreign Keys

Each Durable Object Orb owns its own isolated SQLite database. Every reference below is verified against explicit Orb → Table ownership:

```mermaid
flowchart LR
  do_InfraOrbObject -.->|"telemetry_events.site_id"| do_SiteOrbObject
  do_InfraOrbObject -.->|"analytics_hourly.site_id"| do_SiteOrbObject
  do_InfraOrbObject -.->|"analytics_daily_totals.site_id"| do_SiteOrbObject
  do_SiteOrbObject -.->|"site_members.did"| atproto_pds
  do_SiteOrbObject -.->|"site_pages.published_uri"| atproto_pds
  do_SiteOrbObject -.->|"site_pages.space_uri"| atproto_pds
  do_HarbourOrbObject -.->|"orbit_tuples.subject_id"| atproto_pds
  do_HarbourOrbObject -.->|"audit_log.actor_did"| atproto_pds
  do_HarbourOrbObject -.->|"entity_relations.verified_by"| atproto_pds
  do_InfraOrbObject -.->|"telemetry_events.actor_did"| atproto_pds
  do_SiteOrbObject -.->|"site_assets.r2_key"| r2_site_media
  do_RefBoardOrbObject -.->|"ref_nodes.file"| r2_site_media
  do_RefBoardOrbObject -.->|"ref_link_previews.image_url"| r2_site_media
  do_HarbourOrbObject -.->|"entities.entity_logo_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"jobs.pdf_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"events.cover_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"events.icon_r2_key"| r2_site_media
  do_HarbourOrbObject -.->|"news_items.cover_r2_key"| r2_site_media
  do_InfraOrbObject -.->|"telemetry_archives.key"| r2_telemetry_archives
  do_PlowSourceOrbObject -.->|"plow_archives.r2_key"| r2_plow_archives
  do_CameraOrbObject -.->|"camera_frames.r2_key"| r2_plow_archives
  do_WeatherOrbObject -.->|"weather_frames.r2_key"| r2_plow_archives
  do_MarineOrbObject -.->|"marine_archives.r2_key"| r2_plow_archives
  do_TransitOrbObject -.->|"bus_archives.r2_key"| r2_plow_archives
  do_StreetsOrbObject -.->|"street_passes.vehicle_id"| do_PlowSourceOrbObject
  do_PlowOrbObject -.->|"plow_live_vehicles.source_id"| do_PlowSourceOrbObject
  do_PlowOrbObject -.->|"plow_subscribers.nightmail_contact_id"| ext_nightmail
  do_PlowOrbObject -.->|"plow_campaigns.nightmail_campaign_id"| ext_nightmail
  do_PlowOrbObject -.->|"orbit_tuples.subject_id"| atproto_pds
  do_FourmOrbObject -.->|"fourm_users.did"| atproto_pds
  do_FourmOrbObject -.->|"fourm_media.storage_path"| r2_fourm_media
  do_ArtbinOrbObject -.->|"artbin_files.path"| r2_artbin_media
  do_ArtbinOrbObject -.->|"artbin_folders.preview_path"| r2_artbin_media
```

| Source Orb               | Table.Column                            | Target Node              | Target Reference                              | Purpose                                             |
| ------------------------ | --------------------------------------- | ------------------------ | --------------------------------------------- | --------------------------------------------------- |
| `do:InfraOrbObject`      | `telemetry_events.site_id`              | `do:SiteOrbObject`       | DO instance key (siteId)                      | Links wide events to a TeaCMS site                  |
| `do:InfraOrbObject`      | `analytics_hourly.site_id`              | `do:SiteOrbObject`       | DO instance key (siteId)                      | Hourly pageview/vital rollup per site               |
| `do:InfraOrbObject`      | `analytics_daily_totals.site_id`        | `do:SiteOrbObject`       | DO instance key (siteId)                      | Daily unique visitor totals per site                |
| `do:SiteOrbObject`       | `site_members.did`                      | `atproto:pds`            | ATProto DID (did:plc:...)                     | Site RBAC member identity                           |
| `do:SiteOrbObject`       | `site_pages.published_uri`              | `atproto:pds`            | at:// public record URI                       | Mirrored public blog entry                          |
| `do:SiteOrbObject`       | `site_pages.space_uri`                  | `atproto:pds`            | ATProto Space private record URI              | Mirrored private draft                              |
| `do:HarbourOrbObject`    | `orbit_tuples.subject_id`               | `atproto:pds`            | ATProto DID (when subject_type='did')         | Mini-Zanzibar principal identity                    |
| `do:HarbourOrbObject`    | `audit_log.actor_did`                   | `atproto:pds`            | ATProto DID                                   | Moderation & mutation actor trail                   |
| `do:HarbourOrbObject`    | `entity_relations.verified_by`          | `atproto:pds`            | ATProto DID                                   | Who verified an entity relation                     |
| `do:InfraOrbObject`      | `telemetry_events.actor_did`            | `atproto:pds`            | ATProto DID                                   | Request actor correlation in traces                 |
| `do:SiteOrbObject`       | `site_assets.r2_key`                    | `r2:site_media`          | R2 object key                                 | Uploaded TeaCMS site asset                          |
| `do:RefBoardOrbObject`   | `ref_nodes.file`                        | `r2:site_media`          | Canonical /asset/site/jack/ref/... URL        | Ref board uploaded file node                        |
| `do:RefBoardOrbObject`   | `ref_link_previews.image_url`           | `r2:site_media`          | Canonical /asset/site/jack/ref/... URL        | Cached OpenGraph preview image                      |
| `do:HarbourOrbObject`    | `entities.entity_logo_r2_key`           | `r2:site_media`          | Harbour media URL (/media/... -> harbour/...) | Entity logo or avatar image                         |
| `do:HarbourOrbObject`    | `jobs.pdf_r2_key`                       | `r2:site_media`          | R2 object key                                 | Manually uploaded job description PDF               |
| `do:HarbourOrbObject`    | `events.cover_r2_key`                   | `r2:site_media`          | Harbour media URL (/media/... -> harbour/...) | Event cover image                                   |
| `do:HarbourOrbObject`    | `events.icon_r2_key`                    | `r2:site_media`          | Harbour media URL (/media/... -> harbour/...) | Event icon image                                    |
| `do:HarbourOrbObject`    | `news_items.cover_r2_key`               | `r2:site_media`          | Harbour media URL (/media/... -> harbour/...) | News item cover image                               |
| `do:InfraOrbObject`      | `telemetry_archives.key`                | `r2:telemetry_archives`  | R2 NDJSON.gz object key                       | Archived wide-event batch                           |
| `do:PlowSourceOrbObject` | `plow_archives.r2_key`                  | `r2:plow_archives`       | R2 NDJSON.gz object key                       | Archived day of plow positions                      |
| `do:CameraOrbObject`     | `camera_frames.r2_key`                  | `r2:plow_archives`       | R2 JPEG or H.264 object key                   | Archived camera frame                               |
| `do:WeatherOrbObject`    | `weather_frames.r2_key`                 | `r2:plow_archives`       | R2 PNG object key                             | Archived radar frame                                |
| `do:MarineOrbObject`     | `marine_archives.r2_key`                | `r2:plow_archives`       | R2 NDJSON.gz object key                       | Archived day of tide or buoy observations           |
| `do:TransitOrbObject`    | `bus_archives.r2_key`                   | `r2:plow_archives`       | R2 NDJSON.gz object key                       | Archived day of bus positions                       |
| `do:StreetsOrbObject`    | `street_passes.vehicle_id`              | `do:PlowSourceOrbObject` | Vehicle id in source `st_johns`               | The plow that passed                                |
| `do:PlowOrbObject`       | `plow_live_vehicles.source_id`          | `do:PlowSourceOrbObject` | DO instance key (sourceId)                    | Live vehicle pushed by its source poller            |
| `do:PlowOrbObject`       | `plow_subscribers.nightmail_contact_id` | `ext:nightmail`          | Nightmail contact id                          | Confirmed subscriber mirrored to the Nightmail list |
| `do:PlowOrbObject`       | `plow_campaigns.nightmail_campaign_id`  | `ext:nightmail`          | Nightmail campaign id                         | Campaign delivered by Nightmail                     |
| `do:PlowOrbObject`       | `orbit_tuples.subject_id`               | `atproto:pds`            | ATProto DID (when subject_type='did')         | Plow owner & delegate identity                      |
| `do:FourmOrbObject`      | `fourm_users.did`                       | `atproto:pds`            | ATProto DID (did:plc:...)                     | 4orm member identity via auth.harrhy.xyz            |
| `do:FourmOrbObject`      | `fourm_media.storage_path`              | `r2:fourm_media`         | R2 object key                                 | Uploaded 4orm member media asset                    |
| `do:ArtbinOrbObject`     | `artbin_files.path`                     | `r2:artbin_media`        | R2 / Remote VersityGW object key              | Uploaded Artbin game asset blob                     |
| `do:ArtbinOrbObject`     | `artbin_folders.preview_path`           | `r2:artbin_media`        | R2 / Remote VersityGW object key              | Artbin folder preview image                         |

## 3. All 132 BCNF-Verified SQLite Tables (Full Schemas & Derived ER Diagrams)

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

Indexes: `idx_orbit_tuples_subject` (subject_type, subject_id, relation)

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

### SiteOrb (TeaCMS) (`do:SiteOrbObject`) (4 tables — BCNF verified)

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
    SITE_ASSETS }o--o{ SITE_PAGES : "embeds_media_asset"
```

#### `site_pages` (PK: `rkey`)

Indexes: `idx_site_pages_path` (path)

| Column          | Type             | Constraints | Default  |
| --------------- | ---------------- | ----------- | -------- |
| `rkey`          | `TEXT`           | PK          | —        |
| `path`          | `TEXT`           | NOT NULL    | —        |
| `title`         | `TEXT`           | NOT NULL    | —        |
| `subtitle`      | `TEXT`           | NOT NULL    | `""`     |
| `og_image`      | `TEXT`           | NOT NULL    | `""`     |
| `custom_layout` | `TEXT`           | NOT NULL    | `""`     |
| `content`       | `TEXT`           | NOT NULL    | `""`     |
| `visibility`    | `TEXT` (`public` | `private`)  | NOT NULL | `"public"` |
| `theme`         | `TEXT`           | NOT NULL    | `""`     |
| `created_at`    | `TEXT`           | NOT NULL    | —        |
| `updated_at`    | `INTEGER`        | NOT NULL    | —        |
| `published_uri` | `TEXT`           | NOT NULL    | `""`     |
| `space_uri`     | `TEXT`           | NOT NULL    | `""`     |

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

| Column      | Type             | Constraints | Default  |
| ----------- | ---------------- | ----------- | -------- |
| `did`       | `TEXT`           | PK          | —        |
| `handle`    | `TEXT`           | NOT NULL    | —        |
| `role`      | `TEXT` (`viewer` | `editor`    | `owner`) | NOT NULL | —   |
| `joined_at` | `INTEGER`        | NOT NULL    | —        |

### ContactFormOrb (`do:ContactFormOrbObject`) (1 tables — BCNF verified)

```mermaid
erDiagram
    CONTACT_SUBMISSIONS {
        TEXT id PK
        TEXT name
        TEXT email
        TEXT subject
        TEXT message
        TEXT status
        TEXT created_at
    }
```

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

### GuestbookOrb (`do:GuestbookOrbObject`) (1 tables — BCNF verified)

```mermaid
erDiagram
    GUESTBOOK_ENTRIES {
        TEXT id PK
        TEXT author
        TEXT website
        TEXT message
        TEXT status
        TEXT created_at
    }
```

#### `guestbook_entries` (PK: `id`)

| Column       | Type   | Constraints | Default     |
| ------------ | ------ | ----------- | ----------- |
| `id`         | `TEXT` | PK          | —           |
| `author`     | `TEXT` | NOT NULL    | —           |
| `website`    | `TEXT` | NOT NULL    | `""`        |
| `message`    | `TEXT` | NOT NULL    | —           |
| `status`     | `TEXT` | NOT NULL    | `"pending"` |
| `created_at` | `TEXT` | NOT NULL    | —           |

### RefBoardOrb (Reference Boards, Link Previews) (`do:RefBoardOrbObject`) (4 tables — BCNF verified)

```mermaid
erDiagram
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
    REF_BOARDS ||--o{ REF_NODES : "on_board"
    REF_BOARDS ||--o{ REF_EDGES : "on_board"
    REF_NODES ||--o{ REF_EDGES : "from"
    REF_NODES ||--o{ REF_EDGES : "to"
```

#### `ref_boards` (PK: `id`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `id`         | `TEXT`    | PK          | —       |
| `title`      | `TEXT`    | NOT NULL    | —       |
| `created_at` | `INTEGER` | NOT NULL    | —       |
| `updated_at` | `INTEGER` | NOT NULL    | —       |

#### `ref_nodes` (PK: `id`)

Indexes: `idx_ref_nodes_board` (board_id, z_index)

| Column             | Type           | Constraints | Default |
| ------------------ | -------------- | ----------- | ------- |
| `id`               | `TEXT`         | PK          | —       |
| `board_id`         | `TEXT`         | NOT NULL    | —       |
| `type`             | `TEXT` (`text` | `file`      | `link`  | `group`) | NOT NULL | —   |
| `x`                | `INTEGER`      | NOT NULL    | —       |
| `y`                | `INTEGER`      | NOT NULL    | —       |
| `width`            | `INTEGER`      | NOT NULL    | —       |
| `height`           | `INTEGER`      | NOT NULL    | —       |
| `z_index`          | `INTEGER`      | NOT NULL    | `0`     |
| `color`            | `TEXT`         | nullable    | —       |
| `text`             | `TEXT`         | nullable    | —       |
| `file`             | `TEXT`         | nullable    | —       |
| `subpath`          | `TEXT`         | nullable    | —       |
| `url`              | `TEXT`         | nullable    | —       |
| `label`            | `TEXT`         | nullable    | —       |
| `background`       | `TEXT`         | nullable    | —       |
| `background_style` | `TEXT`         | nullable    | —       |
| `updated_at`       | `INTEGER`      | NOT NULL    | —       |

#### `ref_edges` (PK: `id`)

Indexes: `idx_ref_edges_board` (board_id); `idx_ref_edges_from_node` (from_node); `idx_ref_edges_to_node` (to_node)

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

### SlidesOrb (Live Presentation Decks) (`do:SlidesOrbObject`) (1 tables — BCNF verified)

```mermaid
erDiagram
    SLIDE_DECKS {
        TEXT id PK
        TEXT slug UK
        TEXT title
        TEXT draft_json
        TEXT published_json
        INTEGER draft_revision
        INTEGER published_revision
        TEXT current_slide_id
        INTEGER alternate_mode
        INTEGER created_at
        INTEGER updated_at
    }
```

#### `slide_decks` (PK: `id`)

| Column               | Type      | Constraints      | Default |
| -------------------- | --------- | ---------------- | ------- |
| `id`                 | `TEXT`    | PK               | —       |
| `slug`               | `TEXT`    | UNIQUE, NOT NULL | —       |
| `title`              | `TEXT`    | NOT NULL         | —       |
| `draft_json`         | `TEXT`    | NOT NULL         | —       |
| `published_json`     | `TEXT`    | NOT NULL         | —       |
| `draft_revision`     | `INTEGER` | NOT NULL         | `1`     |
| `published_revision` | `INTEGER` | NOT NULL         | `1`     |
| `current_slide_id`   | `TEXT`    | NOT NULL         | `""`    |
| `alternate_mode`     | `INTEGER` | NOT NULL         | `0`     |
| `created_at`         | `INTEGER` | NOT NULL         | —       |
| `updated_at`         | `INTEGER` | NOT NULL         | —       |

### LettersOrb (Letters Inbox & Published Issues) (`do:LettersOrbObject`) (3 tables — BCNF verified)

```mermaid
erDiagram
    LETTER_ISSUES {
        TEXT id PK
        TEXT title
        TEXT response
        TEXT state
        INTEGER created_at
        INTEGER updated_at
        INTEGER published_at
    }
    LETTER_SUBMISSIONS {
        TEXT id PK
        TEXT author
        TEXT email
        TEXT body
        TEXT font_key
        INTEGER can_publish
        TEXT state
        TEXT issue_id
        INTEGER created_at
    }
    LETTER_SETTINGS {
        TEXT id PK
        INTEGER is_enabled
        INTEGER updated_at
    }
    LETTER_ISSUES ||--o{ LETTER_SUBMISSIONS : "published_in"
```

#### `letter_issues` (PK: `id`)

| Column         | Type            | Constraints  | Default  |
| -------------- | --------------- | ------------ | -------- |
| `id`           | `TEXT`          | PK           | —        |
| `title`        | `TEXT`          | NOT NULL     | `""`     |
| `response`     | `TEXT`          | NOT NULL     | `""`     |
| `state`        | `TEXT` (`draft` | `published`) | NOT NULL | `"draft"` |
| `created_at`   | `INTEGER`       | NOT NULL     | —        |
| `updated_at`   | `INTEGER`       | NOT NULL     | —        |
| `published_at` | `INTEGER`       | nullable     | —        |

#### `letter_submissions` (PK: `id`)

Indexes: `idx_letter_submissions_state` (state, created_at); `idx_letter_submissions_issue` (issue_id)

| Column        | Type                  | Constraints | Default     |
| ------------- | --------------------- | ----------- | ----------- |
| `id`          | `TEXT`                | PK          | —           |
| `author`      | `TEXT`                | NOT NULL    | —           |
| `email`       | `TEXT`                | nullable    | —           |
| `body`        | `TEXT`                | NOT NULL    | —           |
| `font_key`    | `TEXT` (`handwritten` | `book`      | `plain`)    | NOT NULL    | `"handwritten"` |
| `can_publish` | `INTEGER`             | NOT NULL    | `1`         |
| `state`       | `TEXT` (`inbox`       | `draft`     | `published` | `archived`) | NOT NULL        | `"inbox"` |
| `issue_id`    | `TEXT`                | nullable    | —           |
| `created_at`  | `INTEGER`             | NOT NULL    | —           |

#### `letter_settings` (PK: `id`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `id`         | `TEXT`    | PK          | —       |
| `is_enabled` | `INTEGER` | NOT NULL    | `0`     |
| `updated_at` | `INTEGER` | NOT NULL    | —       |

### HarbourOrb (Silicon Harbour) (`do:HarbourOrbObject`) (13 tables — BCNF verified)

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
        TEXT evidence_json
    }
    JOBS {
        TEXT job_id PK
        TEXT entity_id
        TEXT job_title
        TEXT job_url
        TEXT job_description
        TEXT job_location
        TEXT apply_instructions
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

Indexes: `idx_harbour_entity_relations_related` (related_entity_id)

| Column              | Type      | Constraints | Default |
| ------------------- | --------- | ----------- | ------- |
| `entity_id`         | `TEXT`    | PK          | —       |
| `related_entity_id` | `TEXT`    | PK          | —       |
| `relation_kind`     | `TEXT`    | PK          | —       |
| `verified_at`       | `INTEGER` | nullable    | —       |
| `verified_by`       | `TEXT`    | nullable    | —       |
| `evidence_json`     | `TEXT`    | nullable    | —       |

#### `jobs` (PK: `job_id`)

| Column               | Type              | Constraints | Default  |
| -------------------- | ----------------- | ----------- | -------- |
| `job_id`             | `TEXT`            | PK          | —        |
| `entity_id`          | `TEXT`            | NOT NULL    | —        |
| `job_title`          | `TEXT`            | NOT NULL    | —        |
| `job_url`            | `TEXT`            | nullable    | —        |
| `job_description`    | `TEXT`            | nullable    | —        |
| `job_location`       | `TEXT`            | nullable    | —        |
| `apply_instructions` | `TEXT`            | nullable    | —        |
| `workplace_type`     | `TEXT`            | nullable    | —        |
| `department`         | `TEXT`            | nullable    | —        |
| `pdf_r2_key`         | `TEXT`            | nullable    | —        |
| `job_status`         | `TEXT` (`pending` | `published` | `hidden` | `rejected` | `blocked` | `archived`) | NOT NULL | —   |
| `posted_at`          | `INTEGER`         | NOT NULL    | —        |
| `expires_at`         | `INTEGER`         | nullable    | —        |
| `archived_at`        | `INTEGER`         | nullable    | —        |

#### `events` (PK: `event_id`)

Indexes: `idx_harbour_events_organizer` (organizer_entity_id)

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

Indexes: `idx_harbour_news_items_entity` (entity_id)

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

Indexes: `idx_harbour_entity_tags_tag` (tag_slug)

| Column      | Type   | Constraints | Default |
| ----------- | ------ | ----------- | ------- |
| `entity_id` | `TEXT` | PK          | —       |
| `tag_slug`  | `TEXT` | PK          | —       |

#### `job_tags` (PK: `job_id`, `tag_slug`)

Indexes: `idx_harbour_job_tags_tag` (tag_slug)

| Column     | Type   | Constraints | Default |
| ---------- | ------ | ----------- | ------- |
| `job_id`   | `TEXT` | PK          | —       |
| `tag_slug` | `TEXT` | PK          | —       |

#### `event_tags` (PK: `event_id`, `tag_slug`)

Indexes: `idx_harbour_event_tags_tag` (tag_slug)

| Column     | Type   | Constraints | Default |
| ---------- | ------ | ----------- | ------- |
| `event_id` | `TEXT` | PK          | —       |
| `tag_slug` | `TEXT` | PK          | —       |

#### `news_tags` (PK: `news_id`, `tag_slug`)

Indexes: `idx_harbour_news_tags_tag` (tag_slug)

| Column     | Type   | Constraints | Default |
| ---------- | ------ | ----------- | ------- |
| `news_id`  | `TEXT` | PK          | —       |
| `tag_slug` | `TEXT` | PK          | —       |

#### `import_sources` (PK: `source_id`)

Indexes: `idx_harbour_import_sources_entity` (entity_id)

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

Indexes: `idx_harbour_audit_log_scope_entity` (scope_entity_id)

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

### InfraOrb (`do:InfraOrbObject`) (11 tables — BCNF verified)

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
    HOST_SAMPLES {
        TEXT host PK
        INTEGER ts PK
        TEXT sample_json
    }
    IP_GEO {
        TEXT ip PK
        TEXT country
        TEXT city
        REAL lat
        REAL lng
        INTEGER looked_up_at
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
    ERROR_ISSUES {
        TEXT fingerprint PK
        TEXT status
        TEXT service
        TEXT event_kind
        TEXT operation
        TEXT error_type
        TEXT normalized_message
        TEXT sample_message
        TEXT sample_traces_json
        INTEGER occurrence_count
        INTEGER regression_count
        INTEGER first_seen_at
        INTEGER last_seen_at
        INTEGER resolved_at
        TEXT resolved_commit
        INTEGER updated_at
    }
    ERROR_ISSUE_NOTES {
        TEXT id PK
        TEXT fingerprint
        TEXT kind
        TEXT body
        TEXT commit_sha
        TEXT author_did
        INTEGER created_at
    }
    SOURCE_POLICIES ||--o{ TELEMETRY_EVENTS : "governed_by_policy"
    ANALYTICS_HOURLY }o--o{ TELEMETRY_EVENTS : "rolls_up_hourly"
    ANALYTICS_DAILY_VISITORS }o--o{ TELEMETRY_EVENTS : "dedupes_daily_visitor"
    ANALYTICS_DAILY_TOTALS }o--o{ ANALYTICS_DAILY_VISITORS : "increments_daily_uniques"
    ERROR_ISSUES ||--o{ ERROR_ISSUE_NOTES : "annotates_issue"
```

#### `telemetry_events` (PK: `id`)

Indexes: `idx_telemetry_ts` (ts, received_at); `idx_telemetry_ts_outcome` (ts, outcome); `idx_telemetry_site_ts` (site_id, ts); `idx_telemetry_outcome_ts` (outcome, ts); `idx_telemetry_kind_ts` (event_kind, ts); `idx_telemetry_bot_ts` (is_bot, ts); `idx_telemetry_status_ts` (http_status, ts); `idx_telemetry_trace` (trace_id, ts); `idx_telemetry_service_outcome` (service, outcome, ts); `idx_telemetry_error_group` (outcome, service, operation, error_type, ts)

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

| Column              | Type             | Constraints | Default |
| ------------------- | ---------------- | ----------- | ------- |
| `service`           | `TEXT`           | PK          | —       |
| `gear`              | `TEXT` (`sneeze` | `cruise`    | `eco`   | `shed`) | NOT NULL | `"sneeze"` |
| `sample_asset_rate` | `REAL`           | NOT NULL    | `0.05`  |
| `slow_ms`           | `INTEGER`        | NOT NULL    | `250`   |
| `auto_brake`        | `INTEGER`        | NOT NULL    | `1`     |
| `version`           | `INTEGER`        | NOT NULL    | `1`     |
| `updated_at`        | `INTEGER`        | NOT NULL    | `0`     |

#### `host_samples` (PK: `host`, `ts`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `host`        | `TEXT`    | PK          | —       |
| `ts`          | `INTEGER` | PK          | —       |
| `sample_json` | `TEXT`    | NOT NULL    | —       |

#### `ip_geo` (PK: `ip`)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `ip`           | `TEXT`    | PK          | —       |
| `country`      | `TEXT`    | NOT NULL    | `""`    |
| `city`         | `TEXT`    | NOT NULL    | `""`    |
| `lat`          | `REAL`    | nullable    | —       |
| `lng`          | `REAL`    | nullable    | —       |
| `looked_up_at` | `INTEGER` | NOT NULL    | —       |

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

#### `error_issues` (PK: `fingerprint`)

Indexes: `idx_error_issues_status_seen` (status, last_seen_at); `idx_error_issues_service_status` (service, status, last_seen_at)

| Column               | Type           | Constraints    | Default    |
| -------------------- | -------------- | -------------- | ---------- |
| `fingerprint`        | `TEXT`         | PK             | —          |
| `status`             | `TEXT` (`open` | `acknowledged` | `resolved` | `ignored`) | NOT NULL | `"open"` |
| `service`            | `TEXT`         | NOT NULL       | `""`       |
| `event_kind`         | `TEXT`         | NOT NULL       | `"event"`  |
| `operation`          | `TEXT`         | NOT NULL       | `""`       |
| `error_type`         | `TEXT`         | NOT NULL       | `""`       |
| `normalized_message` | `TEXT`         | NOT NULL       | `""`       |
| `sample_message`     | `TEXT`         | NOT NULL       | `""`       |
| `sample_traces_json` | `TEXT`         | NOT NULL       | `"[]"`     |
| `occurrence_count`   | `INTEGER`      | NOT NULL       | `1`        |
| `regression_count`   | `INTEGER`      | NOT NULL       | `0`        |
| `first_seen_at`      | `INTEGER`      | NOT NULL       | —          |
| `last_seen_at`       | `INTEGER`      | NOT NULL       | —          |
| `resolved_at`        | `INTEGER`      | nullable       | —          |
| `resolved_commit`    | `TEXT`         | nullable       | —          |
| `updated_at`         | `INTEGER`      | NOT NULL       | —          |

#### `error_issue_notes` (PK: `id`)

Indexes: `idx_error_issue_notes_fp` (fingerprint, created_at)

| Column        | Type      | Constraints | Default  |
| ------------- | --------- | ----------- | -------- |
| `id`          | `TEXT`    | PK          | —        |
| `fingerprint` | `TEXT`    | NOT NULL    | —        |
| `kind`        | `TEXT`    | NOT NULL    | `"note"` |
| `body`        | `TEXT`    | NOT NULL    | —        |
| `commit_sha`  | `TEXT`    | nullable    | —        |
| `author_did`  | `TEXT`    | NOT NULL    | `""`     |
| `created_at`  | `INTEGER` | NOT NULL    | —        |

### PlowOrb (Live Board, Subscribers, Campaigns) (`do:PlowOrbObject`) (3 tables — BCNF verified)

```mermaid
erDiagram
    PLOW_LIVE_VEHICLES {
        TEXT source_id PK
        TEXT vehicle_id PK
        TEXT description
        TEXT vehicle_type
        REAL lng
        REAL lat
        INTEGER bearing
        REAL speed
        INTEGER observed_at
        INTEGER received_at
    }
    PLOW_SUBSCRIBERS {
        TEXT subscriber_id PK
        TEXT email UK
        TEXT display_name
        TEXT subscriber_state
        INTEGER wants_plow_alerts
        INTEGER wants_projects
        INTEGER wants_siliconharbour
        TEXT note
        TEXT signup_source
        TEXT confirm_token_hash
        TEXT unsubscribe_token_hash
        TEXT consent_evidence
        TEXT nightmail_contact_id
        INTEGER created_at
        INTEGER confirmed_at
        INTEGER unsubscribed_at
    }
    PLOW_CAMPAIGNS {
        TEXT campaign_id PK
        TEXT campaign_subject
        TEXT campaign_body
        TEXT campaign_state
        TEXT nightmail_campaign_id
        INTEGER recipient_count
        TEXT last_error
        INTEGER created_at
        INTEGER sent_at
    }
```

#### `plow_live_vehicles` (PK: `source_id`, `vehicle_id`)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `source_id`    | `TEXT`    | PK          | —       |
| `vehicle_id`   | `TEXT`    | PK          | —       |
| `description`  | `TEXT`    | NOT NULL    | —       |
| `vehicle_type` | `TEXT`    | NOT NULL    | —       |
| `lng`          | `REAL`    | NOT NULL    | —       |
| `lat`          | `REAL`    | NOT NULL    | —       |
| `bearing`      | `INTEGER` | nullable    | —       |
| `speed`        | `REAL`    | nullable    | —       |
| `observed_at`  | `INTEGER` | NOT NULL    | —       |
| `received_at`  | `INTEGER` | NOT NULL    | —       |

#### `plow_subscribers` (PK: `subscriber_id`)

Indexes: `idx_plow_subscribers_confirm` (confirm_token_hash); `idx_plow_subscribers_unsubscribe` (unsubscribe_token_hash)

| Column                   | Type              | Constraints      | Default         |
| ------------------------ | ----------------- | ---------------- | --------------- |
| `subscriber_id`          | `TEXT`            | PK               | —               |
| `email`                  | `TEXT`            | UNIQUE, NOT NULL | —               |
| `display_name`           | `TEXT`            | nullable         | —               |
| `subscriber_state`       | `TEXT` (`pending` | `confirmed`      | `unsubscribed`) | NOT NULL | —   |
| `wants_plow_alerts`      | `INTEGER`         | NOT NULL         | `1`             |
| `wants_projects`         | `INTEGER`         | NOT NULL         | `0`             |
| `wants_siliconharbour`   | `INTEGER`         | NOT NULL         | `0`             |
| `note`                   | `TEXT`            | nullable         | —               |
| `signup_source`          | `TEXT`            | NOT NULL         | —               |
| `confirm_token_hash`     | `TEXT`            | nullable         | —               |
| `unsubscribe_token_hash` | `TEXT`            | NOT NULL         | —               |
| `consent_evidence`       | `TEXT`            | nullable         | —               |
| `nightmail_contact_id`   | `TEXT`            | nullable         | —               |
| `created_at`             | `INTEGER`         | NOT NULL         | —               |
| `confirmed_at`           | `INTEGER`         | nullable         | —               |
| `unsubscribed_at`        | `INTEGER`         | nullable         | —               |

#### `plow_campaigns` (PK: `campaign_id`)

| Column                  | Type            | Constraints | Default |
| ----------------------- | --------------- | ----------- | ------- |
| `campaign_id`           | `TEXT`          | PK          | —       |
| `campaign_subject`      | `TEXT`          | NOT NULL    | —       |
| `campaign_body`         | `TEXT`          | NOT NULL    | —       |
| `campaign_state`        | `TEXT` (`draft` | `sending`   | `sent`  | `failed`) | NOT NULL | —   |
| `nightmail_campaign_id` | `TEXT`          | nullable    | —       |
| `recipient_count`       | `INTEGER`       | nullable    | —       |
| `last_error`            | `TEXT`          | nullable    | —       |
| `created_at`            | `INTEGER`       | NOT NULL    | —       |
| `sent_at`               | `INTEGER`       | nullable    | —       |

### PlowSourceOrb (AVL Poller + Positions) (`do:PlowSourceOrbObject`) (4 tables — BCNF verified)

```mermaid
erDiagram
    PLOW_VEHICLES {
        TEXT vehicle_id PK
        TEXT description
        TEXT vehicle_type
        INTEGER first_seen_at
        INTEGER last_seen_at
    }
    PLOW_POSITIONS {
        TEXT vehicle_id PK
        INTEGER observed_at PK
        REAL lng
        REAL lat
        INTEGER bearing
        REAL speed
    }
    PLOW_SOURCE_STATE {
        TEXT source_id PK
        TEXT health_state
        INTEGER consecutive_failures
        INTEGER last_polled_at
        INTEGER last_success_at
        INTEGER last_vehicle_count
        TEXT last_error
    }
    PLOW_ARCHIVES {
        TEXT archive_day PK
        TEXT r2_key UK
        INTEGER position_count
        INTEGER archived_at
    }
    PLOW_VEHICLES ||--o{ PLOW_POSITIONS : "reported"
```

#### `plow_vehicles` (PK: `vehicle_id`)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `vehicle_id`    | `TEXT`    | PK          | —       |
| `description`   | `TEXT`    | NOT NULL    | —       |
| `vehicle_type`  | `TEXT`    | NOT NULL    | —       |
| `first_seen_at` | `INTEGER` | NOT NULL    | —       |
| `last_seen_at`  | `INTEGER` | NOT NULL    | —       |

#### `plow_positions` (PK: `vehicle_id`, `observed_at`)

Indexes: `idx_plow_positions_observed` (observed_at); `idx_plow_positions_lat_lng` (lat, lng)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `vehicle_id`  | `TEXT`    | PK          | —       |
| `observed_at` | `INTEGER` | PK          | —       |
| `lng`         | `REAL`    | NOT NULL    | —       |
| `lat`         | `REAL`    | NOT NULL    | —       |
| `bearing`     | `INTEGER` | nullable    | —       |
| `speed`       | `REAL`    | nullable    | —       |

#### `plow_source_state` (PK: `source_id`)

| Column                 | Type              | Constraints | Default    |
| ---------------------- | ----------------- | ----------- | ---------- |
| `source_id`            | `TEXT`            | PK          | —          |
| `health_state`         | `TEXT` (`pending` | `healthy`   | `degraded` | `down`) | NOT NULL | —   |
| `consecutive_failures` | `INTEGER`         | NOT NULL    | `0`        |
| `last_polled_at`       | `INTEGER`         | nullable    | —          |
| `last_success_at`      | `INTEGER`         | nullable    | —          |
| `last_vehicle_count`   | `INTEGER`         | NOT NULL    | `0`        |
| `last_error`           | `TEXT`            | nullable    | —          |

#### `plow_archives` (PK: `archive_day`)

| Column           | Type      | Constraints      | Default |
| ---------------- | --------- | ---------------- | ------- |
| `archive_day`    | `TEXT`    | PK               | —       |
| `r2_key`         | `TEXT`    | UNIQUE, NOT NULL | —       |
| `position_count` | `INTEGER` | NOT NULL         | —       |
| `archived_at`    | `INTEGER` | NOT NULL         | —       |

### CameraOrb (Cameras & Frame Archive) (`do:CameraOrbObject`) (3 tables — BCNF verified)

```mermaid
erDiagram
    CAMERAS {
        TEXT camera_id PK
        TEXT provider
        TEXT camera_name
        TEXT roadway
        TEXT view_note
        REAL lng
        REAL lat
        TEXT image_url
        TEXT feed_url
        INTEGER archive_enabled
        TEXT camera_state
        INTEGER consecutive_failures
        TEXT last_modified
        INTEGER last_frame_at
        INTEGER updated_at
    }
    CAMERA_FRAMES {
        TEXT camera_id PK
        INTEGER captured_at PK
        TEXT r2_key UK
        INTEGER byte_size
        TEXT content_type
        TEXT storage_tier
    }
    CAMERA_DAILY_COVERAGE {
        TEXT camera_id PK
        TEXT day_local PK
        INTEGER frame_count
        INTEGER first_at
        INTEGER last_at
    }
    CAMERAS ||--o{ CAMERA_FRAMES : "captured"
    CAMERAS ||--o{ CAMERA_DAILY_COVERAGE : "coverage"
```

#### `cameras` (PK: `camera_id`)

| Column                 | Type              | Constraints | Default |
| ---------------------- | ----------------- | ----------- | ------- |
| `camera_id`            | `TEXT`            | PK          | —       |
| `provider`             | `TEXT`            | NOT NULL    | —       |
| `camera_name`          | `TEXT`            | NOT NULL    | —       |
| `roadway`              | `TEXT`            | nullable    | —       |
| `view_note`            | `TEXT`            | nullable    | —       |
| `lng`                  | `REAL`            | NOT NULL    | —       |
| `lat`                  | `REAL`            | NOT NULL    | —       |
| `image_url`            | `TEXT`            | nullable    | —       |
| `feed_url`             | `TEXT`            | nullable    | —       |
| `archive_enabled`      | `INTEGER`         | NOT NULL    | `1`     |
| `camera_state`         | `TEXT` (`pending` | `live`      | `stale` | `offline`) | NOT NULL | —   |
| `consecutive_failures` | `INTEGER`         | NOT NULL    | `0`     |
| `last_modified`        | `TEXT`            | nullable    | —       |
| `last_frame_at`        | `INTEGER`         | nullable    | —       |
| `updated_at`           | `INTEGER`         | NOT NULL    | —       |

#### `camera_frames` (PK: `camera_id`, `captured_at`)

Indexes: `idx_camera_frames_captured` (captured_at); `idx_camera_frames_tier_captured` (storage_tier, captured_at)

| Column         | Type      | Constraints      | Default        |
| -------------- | --------- | ---------------- | -------------- |
| `camera_id`    | `TEXT`    | PK               | —              |
| `captured_at`  | `INTEGER` | PK               | —              |
| `r2_key`       | `TEXT`    | UNIQUE, NOT NULL | —              |
| `byte_size`    | `INTEGER` | NOT NULL         | —              |
| `content_type` | `TEXT`    | NOT NULL         | `"image/jpeg"` |
| `storage_tier` | `TEXT`    | NOT NULL         | `"vps"`        |

#### `camera_daily_coverage` (PK: `camera_id`, `day_local`)

Indexes: `idx_camera_daily_coverage_day` (day_local)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `camera_id`   | `TEXT`    | PK          | —       |
| `day_local`   | `TEXT`    | PK          | —       |
| `frame_count` | `INTEGER` | NOT NULL    | `0`     |
| `first_at`    | `INTEGER` | NOT NULL    | —       |
| `last_at`     | `INTEGER` | NOT NULL    | —       |

### WeatherOrb (Radar Frames, Warnings, Observations) (`do:WeatherOrbObject`) (3 tables — BCNF verified)

```mermaid
erDiagram
    WEATHER_FRAMES {
        TEXT kind PK
        INTEGER frame_at PK
        TEXT r2_key UK
        INTEGER byte_size
    }
    WEATHER_ALERTS {
        TEXT alert_id PK
        TEXT alert_type
        TEXT alert_name
        TEXT area_name
        TEXT alert_text
        TEXT risk_colour
        TEXT geometry
        INTEGER issued_at
        INTEGER expires_at
        INTEGER first_seen_at
        INTEGER last_seen_at
    }
    WEATHER_OBS {
        TEXT station_id PK
        INTEGER observed_at PK
        TEXT station_name
        REAL lng
        REAL lat
        REAL temp_c
        REAL wind_kmh
        INTEGER wind_dir
        REAL gust_kmh
        REAL visibility_km
        REAL snow_depth_cm
        REAL precip_1h_mm
        REAL precip_24h_mm
    }
```

#### `weather_frames` (PK: `kind`, `frame_at`)

Indexes: `idx_weather_frames_at` (frame_at)

| Column      | Type      | Constraints      | Default |
| ----------- | --------- | ---------------- | ------- |
| `kind`      | `TEXT`    | PK               | —       |
| `frame_at`  | `INTEGER` | PK               | —       |
| `r2_key`    | `TEXT`    | UNIQUE, NOT NULL | —       |
| `byte_size` | `INTEGER` | NOT NULL         | —       |

#### `weather_alerts` (PK: `alert_id`)

Indexes: `idx_weather_alerts_seen` (last_seen_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `alert_id`      | `TEXT`    | PK          | —       |
| `alert_type`    | `TEXT`    | NOT NULL    | —       |
| `alert_name`    | `TEXT`    | NOT NULL    | —       |
| `area_name`     | `TEXT`    | NOT NULL    | —       |
| `alert_text`    | `TEXT`    | NOT NULL    | —       |
| `risk_colour`   | `TEXT`    | nullable    | —       |
| `geometry`      | `TEXT`    | NOT NULL    | —       |
| `issued_at`     | `INTEGER` | NOT NULL    | —       |
| `expires_at`    | `INTEGER` | NOT NULL    | —       |
| `first_seen_at` | `INTEGER` | NOT NULL    | —       |
| `last_seen_at`  | `INTEGER` | NOT NULL    | —       |

#### `weather_obs` (PK: `station_id`, `observed_at`)

Indexes: `idx_weather_obs_at` (observed_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `station_id`    | `TEXT`    | PK          | —       |
| `observed_at`   | `INTEGER` | PK          | —       |
| `station_name`  | `TEXT`    | NOT NULL    | —       |
| `lng`           | `REAL`    | NOT NULL    | —       |
| `lat`           | `REAL`    | NOT NULL    | —       |
| `temp_c`        | `REAL`    | nullable    | —       |
| `wind_kmh`      | `REAL`    | nullable    | —       |
| `wind_dir`      | `INTEGER` | nullable    | —       |
| `gust_kmh`      | `REAL`    | nullable    | —       |
| `visibility_km` | `REAL`    | nullable    | —       |
| `snow_depth_cm` | `REAL`    | nullable    | —       |
| `precip_1h_mm`  | `REAL`    | nullable    | —       |
| `precip_24h_mm` | `REAL`    | nullable    | —       |

### StreetsOrb (Street Priority, Plow Passes, Snow Removal) (`do:StreetsOrbObject`) (4 tables — BCNF verified)

```mermaid
erDiagram
    STREET_SEGMENTS {
        INTEGER segment_id PK
        TEXT street_name
        TEXT from_street
        TEXT to_street
        INTEGER priority
        TEXT geometry
        INTEGER synced_at
    }
    STREET_PASSES {
        INTEGER segment_id PK
        INTEGER plowed_at PK
        TEXT vehicle_id
    }
    SNOW_REMOVAL_NOTICES {
        INTEGER notice_id PK
        INTEGER starts_at
        INTEGER ends_at
        INTEGER posted_at
    }
    SNOW_REMOVAL_STREETS {
        INTEGER notice_id PK
        INTEGER seq PK
        TEXT street_name
        TEXT from_street
        TEXT to_street
        TEXT geometry
    }
    STREET_SEGMENTS ||--o{ STREET_PASSES : "plowed"
    SNOW_REMOVAL_NOTICES ||--o{ SNOW_REMOVAL_STREETS : "lists"
```

#### `street_segments` (PK: `segment_id`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `segment_id`  | `INTEGER` | PK          | —       |
| `street_name` | `TEXT`    | NOT NULL    | —       |
| `from_street` | `TEXT`    | nullable    | —       |
| `to_street`   | `TEXT`    | nullable    | —       |
| `priority`    | `INTEGER` | nullable    | —       |
| `geometry`    | `TEXT`    | NOT NULL    | —       |
| `synced_at`   | `INTEGER` | NOT NULL    | —       |

#### `street_passes` (PK: `segment_id`, `plowed_at`)

Indexes: `idx_street_passes_at` (plowed_at)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `segment_id` | `INTEGER` | PK          | —       |
| `plowed_at`  | `INTEGER` | PK          | —       |
| `vehicle_id` | `TEXT`    | NOT NULL    | —       |

#### `snow_removal_notices` (PK: `notice_id`)

Indexes: `idx_snow_removal_notices_ends` (ends_at)

| Column      | Type      | Constraints | Default |
| ----------- | --------- | ----------- | ------- |
| `notice_id` | `INTEGER` | PK          | —       |
| `starts_at` | `INTEGER` | NOT NULL    | —       |
| `ends_at`   | `INTEGER` | NOT NULL    | —       |
| `posted_at` | `INTEGER` | NOT NULL    | —       |

#### `snow_removal_streets` (PK: `notice_id`, `seq`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `notice_id`   | `INTEGER` | PK          | —       |
| `seq`         | `INTEGER` | PK          | —       |
| `street_name` | `TEXT`    | NOT NULL    | —       |
| `from_street` | `TEXT`    | nullable    | —       |
| `to_street`   | `TEXT`    | nullable    | —       |
| `geometry`    | `TEXT`    | NOT NULL    | —       |

### PowerOrb (Power Outages + History) (`do:PowerOrbObject`) (4 tables — BCNF verified)

```mermaid
erDiagram
    POWER_OUTAGES {
        INTEGER outage_id PK
        TEXT outage_kind
        INTEGER started_at
        INTEGER customers
        INTEGER peak_customers
        TEXT cause
        TEXT area_names
        TEXT region
        REAL lng
        REAL lat
        INTEGER restore_at
        TEXT crew_status
        TEXT remarks
        INTEGER first_seen_at
        INTEGER last_seen_at
        INTEGER ended_at
    }
    POWER_AREAS {
        TEXT area_key PK
        INTEGER object_id
        TEXT geometry
        INTEGER synced_at
    }
    POWER_AREA_OUTAGES {
        TEXT area_key PK
        INTEGER started_at PK
        INTEGER last_seen_at
        INTEGER ended_at
    }
    POWER_POLLS {
        INTEGER polled_at PK
        INTEGER outage_count
        INTEGER customers_out
        INTEGER areas_out
    }
    POWER_AREAS ||--o{ POWER_AREA_OUTAGES : "was out"
```

#### `power_outages` (PK: `outage_id`)

Indexes: `idx_power_outages_started` (started_at); `idx_power_outages_ended` (ended_at)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `outage_id`      | `INTEGER` | PK          | —       |
| `outage_kind`    | `TEXT`    | NOT NULL    | —       |
| `started_at`     | `INTEGER` | NOT NULL    | —       |
| `customers`      | `INTEGER` | NOT NULL    | —       |
| `peak_customers` | `INTEGER` | NOT NULL    | —       |
| `cause`          | `TEXT`    | nullable    | —       |
| `area_names`     | `TEXT`    | nullable    | —       |
| `region`         | `TEXT`    | nullable    | —       |
| `lng`            | `REAL`    | NOT NULL    | —       |
| `lat`            | `REAL`    | NOT NULL    | —       |
| `restore_at`     | `INTEGER` | nullable    | —       |
| `crew_status`    | `TEXT`    | nullable    | —       |
| `remarks`        | `TEXT`    | nullable    | —       |
| `first_seen_at`  | `INTEGER` | NOT NULL    | —       |
| `last_seen_at`   | `INTEGER` | NOT NULL    | —       |
| `ended_at`       | `INTEGER` | nullable    | —       |

#### `power_areas` (PK: `area_key`)

Indexes: `idx_power_areas_object` (object_id)

| Column      | Type      | Constraints | Default |
| ----------- | --------- | ----------- | ------- |
| `area_key`  | `TEXT`    | PK          | —       |
| `object_id` | `INTEGER` | nullable    | —       |
| `geometry`  | `TEXT`    | NOT NULL    | —       |
| `synced_at` | `INTEGER` | NOT NULL    | —       |

#### `power_area_outages` (PK: `area_key`, `started_at`)

Indexes: `idx_power_area_outages_started` (started_at); `idx_power_area_outages_ended` (ended_at)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `area_key`     | `TEXT`    | PK          | —       |
| `started_at`   | `INTEGER` | PK          | —       |
| `last_seen_at` | `INTEGER` | NOT NULL    | —       |
| `ended_at`     | `INTEGER` | nullable    | —       |

#### `power_polls` (PK: `polled_at`)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `polled_at`     | `INTEGER` | PK          | —       |
| `outage_count`  | `INTEGER` | NOT NULL    | —       |
| `customers_out` | `INTEGER` | NOT NULL    | —       |
| `areas_out`     | `INTEGER` | NOT NULL    | —       |

### ClosuresOrb (School Closures + Town Notices) (`do:ClosuresOrbObject`) (2 tables — BCNF verified)

```mermaid
erDiagram
    SCHOOL_CLOSURES {
        TEXT school_name PK
        TEXT town PK
        INTEGER started_at PK
        TEXT status
        TEXT notes
        TEXT region
        INTEGER last_seen_at
        INTEGER ended_at
    }
    TOWN_NOTICES {
        TEXT url PK
        TEXT source
        TEXT title
        INTEGER published_at
        INTEGER storm
        INTEGER first_seen_at
    }
```

#### `school_closures` (PK: `school_name`, `town`, `started_at`)

Indexes: `idx_school_closures_started` (started_at); `idx_school_closures_ended` (ended_at)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `school_name`  | `TEXT`    | PK          | —       |
| `town`         | `TEXT`    | PK          | —       |
| `started_at`   | `INTEGER` | PK          | —       |
| `status`       | `TEXT`    | NOT NULL    | —       |
| `notes`        | `TEXT`    | nullable    | —       |
| `region`       | `TEXT`    | nullable    | —       |
| `last_seen_at` | `INTEGER` | NOT NULL    | —       |
| `ended_at`     | `INTEGER` | nullable    | —       |

#### `town_notices` (PK: `url`)

Indexes: `idx_town_notices_published` (published_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `url`           | `TEXT`    | PK          | —       |
| `source`        | `TEXT`    | NOT NULL    | —       |
| `title`         | `TEXT`    | NOT NULL    | —       |
| `published_at`  | `INTEGER` | NOT NULL    | —       |
| `storm`         | `INTEGER` | NOT NULL    | —       |
| `first_seen_at` | `INTEGER` | NOT NULL    | —       |

### TransitOrb (Metrobus Positions + History) (`do:TransitOrbObject`) (5 tables — BCNF verified)

```mermaid
erDiagram
    BUS_ROUTES {
        TEXT route_id PK
        TEXT short_name
        TEXT long_name
        TEXT color
        TEXT url
        TEXT shape
        INTEGER synced_at
    }
    BUS_POSITIONS {
        TEXT vehicle_id PK
        INTEGER observed_at PK
        TEXT route_id
        REAL lng
        REAL lat
        INTEGER heading
        INTEGER speed
        INTEGER mins_off
    }
    BUS_POLLS {
        INTEGER polled_at PK
        INTEGER buses
        INTEGER late
        INTEGER early
        INTEGER mins_late_total
    }
    BUS_ARCHIVES {
        TEXT archive_day PK
        TEXT r2_key UK
        INTEGER position_count
        INTEGER archived_at
    }
    BUS_BULLETINS {
        TEXT bulletin_id PK
        INTEGER first_seen_at PK
        INTEGER last_seen_at
        INTEGER gone_at
        TEXT content_hash
        TEXT title
        TEXT updated_at
        TEXT body
        TEXT url
    }
```

#### `bus_routes` (PK: `route_id`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `route_id`   | `TEXT`    | PK          | —       |
| `short_name` | `TEXT`    | NOT NULL    | —       |
| `long_name`  | `TEXT`    | NOT NULL    | —       |
| `color`      | `TEXT`    | nullable    | —       |
| `url`        | `TEXT`    | nullable    | —       |
| `shape`      | `TEXT`    | NOT NULL    | —       |
| `synced_at`  | `INTEGER` | NOT NULL    | —       |

#### `bus_positions` (PK: `vehicle_id`, `observed_at`)

Indexes: `idx_bus_positions_observed` (observed_at)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `vehicle_id`  | `TEXT`    | PK          | —       |
| `observed_at` | `INTEGER` | PK          | —       |
| `route_id`    | `TEXT`    | nullable    | —       |
| `lng`         | `REAL`    | NOT NULL    | —       |
| `lat`         | `REAL`    | NOT NULL    | —       |
| `heading`     | `INTEGER` | nullable    | —       |
| `speed`       | `INTEGER` | nullable    | —       |
| `mins_off`    | `INTEGER` | nullable    | —       |

#### `bus_polls` (PK: `polled_at`)

| Column            | Type      | Constraints | Default |
| ----------------- | --------- | ----------- | ------- |
| `polled_at`       | `INTEGER` | PK          | —       |
| `buses`           | `INTEGER` | NOT NULL    | —       |
| `late`            | `INTEGER` | NOT NULL    | —       |
| `early`           | `INTEGER` | NOT NULL    | —       |
| `mins_late_total` | `INTEGER` | NOT NULL    | —       |

#### `bus_archives` (PK: `archive_day`)

| Column           | Type      | Constraints      | Default |
| ---------------- | --------- | ---------------- | ------- |
| `archive_day`    | `TEXT`    | PK               | —       |
| `r2_key`         | `TEXT`    | UNIQUE, NOT NULL | —       |
| `position_count` | `INTEGER` | NOT NULL         | —       |
| `archived_at`    | `INTEGER` | NOT NULL         | —       |

#### `bus_bulletins` (PK: `bulletin_id`, `first_seen_at`)

Indexes: `idx_bus_bulletins_gone` (gone_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `bulletin_id`   | `TEXT`    | PK          | —       |
| `first_seen_at` | `INTEGER` | PK          | —       |
| `last_seen_at`  | `INTEGER` | NOT NULL    | —       |
| `gone_at`       | `INTEGER` | nullable    | —       |
| `content_hash`  | `TEXT`    | NOT NULL    | —       |
| `title`         | `TEXT`    | NOT NULL    | —       |
| `updated_at`    | `TEXT`    | nullable    | —       |
| `body`          | `TEXT`    | NOT NULL    | —       |
| `url`           | `TEXT`    | NOT NULL    | —       |

### MarineOrb (CHS Tides + SmartAtlantic Buoys) (`do:MarineOrbObject`) (5 tables — BCNF verified)

```mermaid
erDiagram
    TIDE_STATIONS {
        TEXT station_code PK
        TEXT station_id
        TEXT name
        REAL lat
        REAL lon
        REAL latest_meters
        TEXT latest_at
        TEXT trend
        TEXT extremes_json
        INTEGER updated_at
    }
    TIDE_OBS {
        TEXT station_code PK
        INTEGER observed_at PK
        REAL meters
    }
    BUOYS {
        TEXT buoy_id PK
        TEXT name
        REAL lat
        REAL lon
        TEXT observed_at
        REAL wave_ht_sig_m
        REAL wave_ht_max_m
        REAL wave_dir_deg
        REAL curr_spd_ms
        REAL curr_dir_deg
        REAL wind_spd_ms
        REAL wind_dir_deg
        REAL surface_temp_c
        REAL air_temp_c
        TEXT url
        INTEGER updated_at
    }
    BUOY_OBS {
        TEXT buoy_id PK
        INTEGER observed_at PK
        REAL wave_ht_sig_m
        REAL wave_ht_max_m
        REAL wave_dir_deg
        REAL curr_spd_ms
        REAL curr_dir_deg
        REAL wind_spd_ms
        REAL wind_dir_deg
        REAL surface_temp_c
        REAL air_temp_c
    }
    MARINE_ARCHIVES {
        TEXT stream PK
        TEXT archive_day PK
        TEXT r2_key UK
        INTEGER row_count
        INTEGER archived_at
    }
    TIDE_STATIONS ||--o{ TIDE_OBS : "observed_at_station"
    BUOYS ||--o{ BUOY_OBS : "observed_at_buoy"
```

#### `tide_stations` (PK: `station_code`)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `station_code`  | `TEXT`    | PK          | —       |
| `station_id`    | `TEXT`    | NOT NULL    | —       |
| `name`          | `TEXT`    | NOT NULL    | —       |
| `lat`           | `REAL`    | NOT NULL    | —       |
| `lon`           | `REAL`    | NOT NULL    | —       |
| `latest_meters` | `REAL`    | nullable    | —       |
| `latest_at`     | `TEXT`    | nullable    | —       |
| `trend`         | `TEXT`    | NOT NULL    | —       |
| `extremes_json` | `TEXT`    | NOT NULL    | —       |
| `updated_at`    | `INTEGER` | NOT NULL    | —       |

#### `tide_obs` (PK: `station_code`, `observed_at`)

Indexes: `idx_tide_obs_at` (observed_at)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `station_code` | `TEXT`    | PK          | —       |
| `observed_at`  | `INTEGER` | PK          | —       |
| `meters`       | `REAL`    | NOT NULL    | —       |

#### `buoys` (PK: `buoy_id`)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `buoy_id`        | `TEXT`    | PK          | —       |
| `name`           | `TEXT`    | NOT NULL    | —       |
| `lat`            | `REAL`    | NOT NULL    | —       |
| `lon`            | `REAL`    | NOT NULL    | —       |
| `observed_at`    | `TEXT`    | NOT NULL    | —       |
| `wave_ht_sig_m`  | `REAL`    | nullable    | —       |
| `wave_ht_max_m`  | `REAL`    | nullable    | —       |
| `wave_dir_deg`   | `REAL`    | nullable    | —       |
| `curr_spd_ms`    | `REAL`    | nullable    | —       |
| `curr_dir_deg`   | `REAL`    | nullable    | —       |
| `wind_spd_ms`    | `REAL`    | nullable    | —       |
| `wind_dir_deg`   | `REAL`    | nullable    | —       |
| `surface_temp_c` | `REAL`    | nullable    | —       |
| `air_temp_c`     | `REAL`    | nullable    | —       |
| `url`            | `TEXT`    | NOT NULL    | —       |
| `updated_at`     | `INTEGER` | NOT NULL    | —       |

#### `buoy_obs` (PK: `buoy_id`, `observed_at`)

Indexes: `idx_buoy_obs_at` (observed_at)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `buoy_id`        | `TEXT`    | PK          | —       |
| `observed_at`    | `INTEGER` | PK          | —       |
| `wave_ht_sig_m`  | `REAL`    | nullable    | —       |
| `wave_ht_max_m`  | `REAL`    | nullable    | —       |
| `wave_dir_deg`   | `REAL`    | nullable    | —       |
| `curr_spd_ms`    | `REAL`    | nullable    | —       |
| `curr_dir_deg`   | `REAL`    | nullable    | —       |
| `wind_spd_ms`    | `REAL`    | nullable    | —       |
| `wind_dir_deg`   | `REAL`    | nullable    | —       |
| `surface_temp_c` | `REAL`    | nullable    | —       |
| `air_temp_c`     | `REAL`    | nullable    | —       |

#### `marine_archives` (PK: `stream`, `archive_day`)

| Column        | Type      | Constraints      | Default |
| ------------- | --------- | ---------------- | ------- |
| `stream`      | `TEXT`    | PK               | —       |
| `archive_day` | `TEXT`    | PK               | —       |
| `r2_key`      | `TEXT`    | UNIQUE, NOT NULL | —       |
| `row_count`   | `INTEGER` | NOT NULL         | —       |
| `archived_at` | `INTEGER` | NOT NULL         | —       |

### FuelOrb (NL PUB Regulated Fuel Prices) (`do:FuelOrbObject`) (1 tables — BCNF verified)

```mermaid
erDiagram
    FUEL_PRICES {
        TEXT effective_date PK
        TEXT product_id PK
        TEXT label
        TEXT zone
        REAL cents_per_litre
        INTEGER excludes_taxes
        TEXT pdf_url
        INTEGER observed_at
    }
```

#### `fuel_prices` (PK: `effective_date`, `product_id`)

Indexes: `idx_fuel_prices_observed` (observed_at); `idx_fuel_prices_product_obs` (product_id, observed_at)

| Column            | Type      | Constraints | Default |
| ----------------- | --------- | ----------- | ------- |
| `effective_date`  | `TEXT`    | PK          | —       |
| `product_id`      | `TEXT`    | PK          | —       |
| `label`           | `TEXT`    | NOT NULL    | —       |
| `zone`            | `TEXT`    | NOT NULL    | —       |
| `cents_per_litre` | `REAL`    | NOT NULL    | —       |
| `excludes_taxes`  | `INTEGER` | NOT NULL    | —       |
| `pdf_url`         | `TEXT`    | nullable    | —       |
| `observed_at`     | `INTEGER` | NOT NULL    | —       |

### CouncilOrb (St. John's City Council) (`do:CouncilOrbObject`) (1 tables — BCNF verified)

```mermaid
erDiagram
    COUNCIL_MEETINGS {
        TEXT meeting_id PK
        INTEGER first_seen_at PK
        INTEGER last_seen_at
        INTEGER gone_at
        TEXT content_hash
        TEXT title
        TEXT meeting_type
        TEXT start_at
        TEXT end_at
        TEXT location
        INTEGER has_agenda
        TEXT url
        REAL lat
        REAL lon
    }
```

#### `council_meetings` (PK: `meeting_id`, `first_seen_at`)

Indexes: `idx_council_meetings_start` (start_at); `idx_council_meetings_gone` (gone_at, start_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `meeting_id`    | `TEXT`    | PK          | —       |
| `first_seen_at` | `INTEGER` | PK          | —       |
| `last_seen_at`  | `INTEGER` | NOT NULL    | —       |
| `gone_at`       | `INTEGER` | nullable    | —       |
| `content_hash`  | `TEXT`    | NOT NULL    | —       |
| `title`         | `TEXT`    | NOT NULL    | —       |
| `meeting_type`  | `TEXT`    | NOT NULL    | —       |
| `start_at`      | `TEXT`    | NOT NULL    | —       |
| `end_at`        | `TEXT`    | nullable    | —       |
| `location`      | `TEXT`    | nullable    | —       |
| `has_agenda`    | `INTEGER` | NOT NULL    | —       |
| `url`           | `TEXT`    | NOT NULL    | —       |
| `lat`           | `REAL`    | NOT NULL    | —       |
| `lon`           | `REAL`    | NOT NULL    | —       |

### FoodOrb (Service NL Food Inspections) (`do:FoodOrbObject`) (1 tables — BCNF verified)

```mermaid
erDiagram
    FOOD_INSPECTIONS {
        TEXT report_id PK
        TEXT name
        TEXT location
        TEXT region
        TEXT report_url
        REAL lat
        REAL lon
        INTEGER first_seen_at
    }
```

#### `food_inspections` (PK: `report_id`)

Indexes: `idx_food_inspections_region` (region); `idx_food_inspections_seen` (first_seen_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `report_id`     | `TEXT`    | PK          | —       |
| `name`          | `TEXT`    | NOT NULL    | —       |
| `location`      | `TEXT`    | NOT NULL    | —       |
| `region`        | `TEXT`    | NOT NULL    | —       |
| `report_url`    | `TEXT`    | NOT NULL    | —       |
| `lat`           | `REAL`    | nullable    | —       |
| `lon`           | `REAL`    | nullable    | —       |
| `first_seen_at` | `INTEGER` | NOT NULL    | —       |

### RoadsOrb (511 NL Road Conditions + Events) (`do:RoadsOrbObject`) (2 tables — BCNF verified)

```mermaid
erDiagram
    ROAD_CONDITIONS {
        INTEGER segment_id PK
        INTEGER first_seen_at PK
        INTEGER last_seen_at
        INTEGER gone_at
        TEXT content_hash
        TEXT roadway
        TEXT location
        TEXT area
        TEXT condition
        TEXT level
        TEXT secondary_json
        TEXT visibility
        INTEGER updated_at
        TEXT coordinates_json
    }
    ROAD_EVENTS {
        INTEGER event_id PK
        INTEGER first_seen_at PK
        INTEGER last_seen_at
        INTEGER gone_at
        TEXT content_hash
        TEXT kind
        TEXT subtype
        TEXT roadway
        TEXT description
        TEXT comment
        TEXT severity
        INTEGER closure
        INTEGER starts_at
        INTEGER ends_at
        INTEGER updated_at
        REAL lng
        REAL lat
    }
```

#### `road_conditions` (PK: `segment_id`, `first_seen_at`)

Indexes: `idx_road_conditions_gone` (gone_at); `idx_road_conditions_seen` (last_seen_at)

| Column             | Type      | Constraints | Default |
| ------------------ | --------- | ----------- | ------- |
| `segment_id`       | `INTEGER` | PK          | —       |
| `first_seen_at`    | `INTEGER` | PK          | —       |
| `last_seen_at`     | `INTEGER` | NOT NULL    | —       |
| `gone_at`          | `INTEGER` | nullable    | —       |
| `content_hash`     | `TEXT`    | NOT NULL    | —       |
| `roadway`          | `TEXT`    | NOT NULL    | —       |
| `location`         | `TEXT`    | NOT NULL    | —       |
| `area`             | `TEXT`    | nullable    | —       |
| `condition`        | `TEXT`    | NOT NULL    | —       |
| `level`            | `TEXT`    | NOT NULL    | —       |
| `secondary_json`   | `TEXT`    | NOT NULL    | —       |
| `visibility`       | `TEXT`    | nullable    | —       |
| `updated_at`       | `INTEGER` | nullable    | —       |
| `coordinates_json` | `TEXT`    | NOT NULL    | —       |

#### `road_events` (PK: `event_id`, `first_seen_at`)

Indexes: `idx_road_events_gone` (gone_at); `idx_road_events_seen` (last_seen_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `event_id`      | `INTEGER` | PK          | —       |
| `first_seen_at` | `INTEGER` | PK          | —       |
| `last_seen_at`  | `INTEGER` | NOT NULL    | —       |
| `gone_at`       | `INTEGER` | nullable    | —       |
| `content_hash`  | `TEXT`    | NOT NULL    | —       |
| `kind`          | `TEXT`    | NOT NULL    | —       |
| `subtype`       | `TEXT`    | nullable    | —       |
| `roadway`       | `TEXT`    | NOT NULL    | —       |
| `description`   | `TEXT`    | NOT NULL    | —       |
| `comment`       | `TEXT`    | nullable    | —       |
| `severity`      | `TEXT`    | nullable    | —       |
| `closure`       | `INTEGER` | NOT NULL    | —       |
| `starts_at`     | `INTEGER` | nullable    | —       |
| `ends_at`       | `INTEGER` | nullable    | —       |
| `updated_at`    | `INTEGER` | nullable    | —       |
| `lng`           | `REAL`    | NOT NULL    | —       |
| `lat`           | `REAL`    | NOT NULL    | —       |

### FerriesOrb (511 NL Provincial Ferries) (`do:FerriesOrbObject`) (1 tables — BCNF verified)

```mermaid
erDiagram
    FERRY_STATUSES {
        TEXT terminal_id PK
        INTEGER first_seen_at PK
        INTEGER last_seen_at
        INTEGER gone_at
        TEXT content_hash
        TEXT port
        TEXT service
        TEXT status
        TEXT level
        TEXT details
        INTEGER updated_at
        TEXT schedule_url
        REAL lng
        REAL lat
    }
```

#### `ferry_statuses` (PK: `terminal_id`, `first_seen_at`)

Indexes: `idx_ferry_statuses_gone` (gone_at); `idx_ferry_statuses_seen` (last_seen_at)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `terminal_id`   | `TEXT`    | PK          | —       |
| `first_seen_at` | `INTEGER` | PK          | —       |
| `last_seen_at`  | `INTEGER` | NOT NULL    | —       |
| `gone_at`       | `INTEGER` | nullable    | —       |
| `content_hash`  | `TEXT`    | NOT NULL    | —       |
| `port`          | `TEXT`    | NOT NULL    | —       |
| `service`       | `TEXT`    | NOT NULL    | —       |
| `status`        | `TEXT`    | NOT NULL    | —       |
| `level`         | `TEXT`    | NOT NULL    | —       |
| `details`       | `TEXT`    | nullable    | —       |
| `updated_at`    | `INTEGER` | nullable    | —       |
| `schedule_url`  | `TEXT`    | nullable    | —       |
| `lng`           | `REAL`    | NOT NULL    | —       |
| `lat`           | `REAL`    | NOT NULL    | —       |

### FourmOrb (4orm Community Forum, Profiles, Chat) (`do:FourmOrbObject`) (13 tables — BCNF verified)

```mermaid
erDiagram
    FOURM_SITE_SETTINGS {
        INTEGER id PK
        INTEGER banner_enabled
        TEXT banner_html
        TEXT banner_css
    }
    FOURM_USERS {
        INTEGER id PK
        TEXT did
        TEXT username UK
        TEXT display_name
        TEXT content
        TEXT content_format
        INTEGER avatar_media_id
        TEXT custom_css
        TEXT custom_html
        TEXT layout
        TEXT guestbook_css
        TEXT guestbook_html
        TEXT counter_css
        TEXT counter_html
        INTEGER in_webring
        TEXT status_emoji
        TEXT status_text
        TEXT status_updated_at
        TEXT status_css
        TEXT status_html
        TEXT player_css
        TEXT player_html
        TEXT forum_signature
        INTEGER is_admin
        INTEGER has_accepted_trust
        INTEGER notifications_enabled
        INTEGER watch_all_threads
        INTEGER is_disabled
        INTEGER invited_by_user_id
        INTEGER invite_id
        TEXT created_at
        TEXT updated_at
    }
    FOURM_INVITES {
        INTEGER id PK
        TEXT code UK
        INTEGER created_by_user_id
        INTEGER used_by_user_id
        INTEGER max_uses
        INTEGER uses_count
        TEXT expires_at
        INTEGER disabled
        TEXT created_at
        TEXT used_at
    }
    FOURM_MEDIA {
        INTEGER id PK
        INTEGER user_id
        TEXT storage_path
        TEXT mime_type
        INTEGER width
        INTEGER height
        INTEGER size_bytes
        TEXT alt_text
        TEXT created_at
    }
    FOURM_PAGES {
        INTEGER id PK
        INTEGER user_id
        TEXT slug
        TEXT title
        TEXT content
        TEXT content_format
        TEXT layout
        INTEGER is_public
        TEXT created_at
        TEXT updated_at
    }
    FOURM_PROFILE_CARDS {
        INTEGER user_id PK
        TEXT headline
        TEXT content
        TEXT content_format
        TEXT accent_color
        TEXT border_style
        TEXT card_css
        TEXT updated_at
    }
    FOURM_VISITOR_COUNTERS {
        INTEGER user_id PK
        INTEGER total_views
        TEXT updated_at
    }
    FOURM_GUESTBOOK_ENTRIES {
        INTEGER id PK
        INTEGER user_id
        INTEGER author_id
        TEXT message
        TEXT created_at
    }
    FOURM_PLAYLIST_ITEMS {
        INTEGER id PK
        INTEGER user_id
        INTEGER media_id
        INTEGER position
        TEXT title
    }
    FOURM_FORUM_THREADS {
        INTEGER id PK
        INTEGER author_id
        TEXT title
        TEXT custom_css
        TEXT custom_html
        INTEGER is_pinned
        INTEGER is_locked
        INTEGER reply_count
        TEXT last_reply_at
        INTEGER last_reply_by_id
        TEXT created_at
    }
    FOURM_FORUM_POSTS {
        INTEGER id PK
        INTEGER thread_id
        INTEGER author_id
        TEXT content
        TEXT content_format
        INTEGER quoted_post_id
        TEXT quoted_content
        TEXT quoted_content_format
        TEXT quoted_author
        INTEGER is_edited
        TEXT created_at
        TEXT updated_at
    }
    FOURM_THREAD_WATCHERS {
        INTEGER id PK
        INTEGER user_id
        INTEGER thread_id
        TEXT created_at
    }
    FOURM_CHAT_MESSAGES {
        INTEGER id PK
        INTEGER author_id
        TEXT message
        TEXT created_at
    }
    FOURM_MEDIA ||--o{ FOURM_USERS : "avatar"
    FOURM_USERS ||--o{ FOURM_USERS : "invited_by"
    FOURM_INVITES ||--o{ FOURM_USERS : "invite"
    FOURM_USERS ||--o{ FOURM_INVITES : "created_by"
    FOURM_USERS ||--o{ FOURM_INVITES : "used_by"
    FOURM_USERS ||--o{ FOURM_MEDIA : "owner"
    FOURM_USERS ||--o{ FOURM_PAGES : "owner"
    FOURM_USERS ||--o{ FOURM_PROFILE_CARDS : "card_of"
    FOURM_USERS ||--o{ FOURM_VISITOR_COUNTERS : "counter_of"
    FOURM_USERS ||--o{ FOURM_GUESTBOOK_ENTRIES : "target"
    FOURM_USERS ||--o{ FOURM_GUESTBOOK_ENTRIES : "author"
    FOURM_USERS ||--o{ FOURM_PLAYLIST_ITEMS : "owner"
    FOURM_MEDIA ||--o{ FOURM_PLAYLIST_ITEMS : "track"
    FOURM_USERS ||--o{ FOURM_FORUM_THREADS : "author"
    FOURM_USERS ||--o{ FOURM_FORUM_THREADS : "last_replier"
    FOURM_FORUM_THREADS ||--o{ FOURM_FORUM_POSTS : "in_thread"
    FOURM_USERS ||--o{ FOURM_FORUM_POSTS : "author"
    FOURM_USERS ||--o{ FOURM_THREAD_WATCHERS : "watcher"
    FOURM_FORUM_THREADS ||--o{ FOURM_THREAD_WATCHERS : "watches"
    FOURM_USERS ||--o{ FOURM_CHAT_MESSAGES : "author"
```

#### `fourm_site_settings` (PK: `id`)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `id`             | `INTEGER` | PK          | —       |
| `banner_enabled` | `INTEGER` | NOT NULL    | —       |
| `banner_html`    | `TEXT`    | NOT NULL    | —       |
| `banner_css`     | `TEXT`    | NOT NULL    | —       |

#### `fourm_users` (PK: `id`)

Indexes: `idx_fourm_users_avatar_media` (avatar_media_id); `idx_fourm_users_invited_by` (invited_by_user_id); `idx_fourm_users_invite` (invite_id)

| Column                  | Type      | Constraints      | Default |
| ----------------------- | --------- | ---------------- | ------- |
| `id`                    | `INTEGER` | PK               | —       |
| `did`                   | `TEXT`    | nullable         | —       |
| `username`              | `TEXT`    | UNIQUE, NOT NULL | —       |
| `display_name`          | `TEXT`    | NOT NULL         | —       |
| `content`               | `TEXT`    | NOT NULL         | —       |
| `content_format`        | `TEXT`    | NOT NULL         | —       |
| `avatar_media_id`       | `INTEGER` | nullable         | —       |
| `custom_css`            | `TEXT`    | NOT NULL         | —       |
| `custom_html`           | `TEXT`    | NOT NULL         | —       |
| `layout`                | `TEXT`    | NOT NULL         | —       |
| `guestbook_css`         | `TEXT`    | NOT NULL         | —       |
| `guestbook_html`        | `TEXT`    | NOT NULL         | —       |
| `counter_css`           | `TEXT`    | NOT NULL         | —       |
| `counter_html`          | `TEXT`    | NOT NULL         | —       |
| `in_webring`            | `INTEGER` | NOT NULL         | —       |
| `status_emoji`          | `TEXT`    | NOT NULL         | —       |
| `status_text`           | `TEXT`    | NOT NULL         | —       |
| `status_updated_at`     | `TEXT`    | nullable         | —       |
| `status_css`            | `TEXT`    | NOT NULL         | —       |
| `status_html`           | `TEXT`    | NOT NULL         | —       |
| `player_css`            | `TEXT`    | NOT NULL         | —       |
| `player_html`           | `TEXT`    | NOT NULL         | —       |
| `forum_signature`       | `TEXT`    | NOT NULL         | —       |
| `is_admin`              | `INTEGER` | NOT NULL         | —       |
| `has_accepted_trust`    | `INTEGER` | NOT NULL         | —       |
| `notifications_enabled` | `INTEGER` | NOT NULL         | —       |
| `watch_all_threads`     | `INTEGER` | NOT NULL         | —       |
| `is_disabled`           | `INTEGER` | NOT NULL         | —       |
| `invited_by_user_id`    | `INTEGER` | nullable         | —       |
| `invite_id`             | `INTEGER` | nullable         | —       |
| `created_at`            | `TEXT`    | NOT NULL         | —       |
| `updated_at`            | `TEXT`    | NOT NULL         | —       |

#### `fourm_invites` (PK: `id`)

Indexes: `idx_fourm_invites_created_by` (created_by_user_id); `idx_fourm_invites_used_by` (used_by_user_id)

| Column               | Type      | Constraints      | Default |
| -------------------- | --------- | ---------------- | ------- |
| `id`                 | `INTEGER` | PK               | —       |
| `code`               | `TEXT`    | UNIQUE, NOT NULL | —       |
| `created_by_user_id` | `INTEGER` | NOT NULL         | —       |
| `used_by_user_id`    | `INTEGER` | nullable         | —       |
| `max_uses`           | `INTEGER` | NOT NULL         | —       |
| `uses_count`         | `INTEGER` | NOT NULL         | —       |
| `expires_at`         | `TEXT`    | nullable         | —       |
| `disabled`           | `INTEGER` | NOT NULL         | —       |
| `created_at`         | `TEXT`    | NOT NULL         | —       |
| `used_at`            | `TEXT`    | nullable         | —       |

#### `fourm_media` (PK: `id`)

Indexes: `idx_fourm_media_user` (user_id)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `id`           | `INTEGER` | PK          | —       |
| `user_id`      | `INTEGER` | NOT NULL    | —       |
| `storage_path` | `TEXT`    | NOT NULL    | —       |
| `mime_type`    | `TEXT`    | NOT NULL    | —       |
| `width`        | `INTEGER` | nullable    | —       |
| `height`       | `INTEGER` | nullable    | —       |
| `size_bytes`   | `INTEGER` | NOT NULL    | —       |
| `alt_text`     | `TEXT`    | NOT NULL    | —       |
| `created_at`   | `TEXT`    | NOT NULL    | —       |

#### `fourm_pages` (PK: `id`)

Indexes: `idx_fourm_pages_user` (user_id)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `id`             | `INTEGER` | PK          | —       |
| `user_id`        | `INTEGER` | NOT NULL    | —       |
| `slug`           | `TEXT`    | NOT NULL    | —       |
| `title`          | `TEXT`    | NOT NULL    | —       |
| `content`        | `TEXT`    | NOT NULL    | —       |
| `content_format` | `TEXT`    | NOT NULL    | —       |
| `layout`         | `TEXT`    | NOT NULL    | —       |
| `is_public`      | `INTEGER` | NOT NULL    | —       |
| `created_at`     | `TEXT`    | NOT NULL    | —       |
| `updated_at`     | `TEXT`    | NOT NULL    | —       |

#### `fourm_profile_cards` (PK: `user_id`)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `user_id`        | `INTEGER` | PK          | —       |
| `headline`       | `TEXT`    | NOT NULL    | —       |
| `content`        | `TEXT`    | NOT NULL    | —       |
| `content_format` | `TEXT`    | NOT NULL    | —       |
| `accent_color`   | `TEXT`    | NOT NULL    | —       |
| `border_style`   | `TEXT`    | NOT NULL    | —       |
| `card_css`       | `TEXT`    | NOT NULL    | —       |
| `updated_at`     | `TEXT`    | NOT NULL    | —       |

#### `fourm_visitor_counters` (PK: `user_id`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `user_id`     | `INTEGER` | PK          | —       |
| `total_views` | `INTEGER` | NOT NULL    | —       |
| `updated_at`  | `TEXT`    | NOT NULL    | —       |

#### `fourm_guestbook_entries` (PK: `id`)

Indexes: `idx_fourm_guestbook_user` (user_id); `idx_fourm_guestbook_author` (author_id)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `id`         | `INTEGER` | PK          | —       |
| `user_id`    | `INTEGER` | NOT NULL    | —       |
| `author_id`  | `INTEGER` | NOT NULL    | —       |
| `message`    | `TEXT`    | NOT NULL    | —       |
| `created_at` | `TEXT`    | NOT NULL    | —       |

#### `fourm_playlist_items` (PK: `id`)

Indexes: `idx_fourm_playlist_user` (user_id); `idx_fourm_playlist_media` (media_id)

| Column     | Type      | Constraints | Default |
| ---------- | --------- | ----------- | ------- |
| `id`       | `INTEGER` | PK          | —       |
| `user_id`  | `INTEGER` | NOT NULL    | —       |
| `media_id` | `INTEGER` | NOT NULL    | —       |
| `position` | `INTEGER` | NOT NULL    | —       |
| `title`    | `TEXT`    | nullable    | —       |

#### `fourm_forum_threads` (PK: `id`)

Indexes: `idx_fourm_threads_author` (author_id); `idx_fourm_threads_last_reply_by` (last_reply_by_id)

| Column             | Type      | Constraints | Default |
| ------------------ | --------- | ----------- | ------- |
| `id`               | `INTEGER` | PK          | —       |
| `author_id`        | `INTEGER` | NOT NULL    | —       |
| `title`            | `TEXT`    | NOT NULL    | —       |
| `custom_css`       | `TEXT`    | NOT NULL    | —       |
| `custom_html`      | `TEXT`    | NOT NULL    | —       |
| `is_pinned`        | `INTEGER` | NOT NULL    | —       |
| `is_locked`        | `INTEGER` | NOT NULL    | —       |
| `reply_count`      | `INTEGER` | NOT NULL    | —       |
| `last_reply_at`    | `TEXT`    | nullable    | —       |
| `last_reply_by_id` | `INTEGER` | nullable    | —       |
| `created_at`       | `TEXT`    | NOT NULL    | —       |

#### `fourm_forum_posts` (PK: `id`)

Indexes: `idx_fourm_posts_thread` (thread_id); `idx_fourm_posts_author` (author_id)

| Column                  | Type      | Constraints | Default |
| ----------------------- | --------- | ----------- | ------- |
| `id`                    | `INTEGER` | PK          | —       |
| `thread_id`             | `INTEGER` | NOT NULL    | —       |
| `author_id`             | `INTEGER` | NOT NULL    | —       |
| `content`               | `TEXT`    | NOT NULL    | —       |
| `content_format`        | `TEXT`    | NOT NULL    | —       |
| `quoted_post_id`        | `INTEGER` | nullable    | —       |
| `quoted_content`        | `TEXT`    | nullable    | —       |
| `quoted_content_format` | `TEXT`    | nullable    | —       |
| `quoted_author`         | `TEXT`    | nullable    | —       |
| `is_edited`             | `INTEGER` | NOT NULL    | —       |
| `created_at`            | `TEXT`    | NOT NULL    | —       |
| `updated_at`            | `TEXT`    | NOT NULL    | —       |

#### `fourm_thread_watchers` (PK: `id`)

Indexes: `idx_fourm_watchers_user` (user_id); `idx_fourm_watchers_thread` (thread_id)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `id`         | `INTEGER` | PK          | —       |
| `user_id`    | `INTEGER` | NOT NULL    | —       |
| `thread_id`  | `INTEGER` | NOT NULL    | —       |
| `created_at` | `TEXT`    | NOT NULL    | —       |

#### `fourm_chat_messages` (PK: `id`)

Indexes: `idx_fourm_chat_author` (author_id)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `id`         | `INTEGER` | PK          | —       |
| `author_id`  | `INTEGER` | NOT NULL    | —       |
| `message`    | `TEXT`    | NOT NULL    | —       |
| `created_at` | `TEXT`    | NOT NULL    | —       |

### ListsOrb (Mailing Lists, Subscriptions, Campaigns) (`do:ListsOrbObject`) (5 tables — BCNF verified)

```mermaid
erDiagram
    LISTS {
        TEXT list_id PK
        TEXT name
        TEXT description
        TEXT from_email
        TEXT from_name
        TEXT nightmail_list_id
        TEXT default_consent_source
        INTEGER public_signup
        INTEGER created_at
        INTEGER updated_at
    }
    LIST_SUBSCRIBERS {
        TEXT subscriber_id PK
        TEXT email UK
        TEXT display_name
        TEXT nightmail_contact_id
        INTEGER created_at
        INTEGER updated_at
    }
    LIST_SUBSCRIPTIONS {
        TEXT subscription_id PK
        TEXT list_id
        TEXT subscriber_id
        TEXT state
        TEXT confirm_token
        TEXT unsubscribe_token UK
        TEXT consent_source
        TEXT note
        TEXT metadata_json
        INTEGER confirmed_at
        INTEGER unsubscribed_at
        INTEGER created_at
        INTEGER updated_at
    }
    LIST_CAMPAIGNS {
        TEXT campaign_id PK
        TEXT list_id
        TEXT subject
        TEXT body
        TEXT state
        TEXT consent_source
        TEXT nightmail_campaign_id
        INTEGER recipient_count
        TEXT last_error
        TEXT created_by
        INTEGER sent_at
        INTEGER created_at
        INTEGER updated_at
    }
    LIST_AUDIT_LOG {
        TEXT audit_id PK
        TEXT list_id
        TEXT actor_did
        TEXT action
        TEXT target_id
        TEXT detail_json
        INTEGER created_at
    }
    LISTS ||--o{ LIST_SUBSCRIPTIONS : "subscribes_to_list"
    LIST_SUBSCRIBERS ||--o{ LIST_SUBSCRIPTIONS : "held_by_subscriber"
    LISTS ||--o{ LIST_CAMPAIGNS : "sent_to_list"
    LISTS ||--o{ LIST_AUDIT_LOG : "audits_list"
```

#### `lists` (PK: `list_id`)

| Column                   | Type      | Constraints | Default |
| ------------------------ | --------- | ----------- | ------- |
| `list_id`                | `TEXT`    | PK          | —       |
| `name`                   | `TEXT`    | NOT NULL    | —       |
| `description`            | `TEXT`    | NOT NULL    | —       |
| `from_email`             | `TEXT`    | NOT NULL    | —       |
| `from_name`              | `TEXT`    | NOT NULL    | —       |
| `nightmail_list_id`      | `TEXT`    | nullable    | —       |
| `default_consent_source` | `TEXT`    | NOT NULL    | —       |
| `public_signup`          | `INTEGER` | NOT NULL    | —       |
| `created_at`             | `INTEGER` | NOT NULL    | —       |
| `updated_at`             | `INTEGER` | NOT NULL    | —       |

#### `list_subscribers` (PK: `subscriber_id`)

| Column                 | Type      | Constraints      | Default |
| ---------------------- | --------- | ---------------- | ------- |
| `subscriber_id`        | `TEXT`    | PK               | —       |
| `email`                | `TEXT`    | UNIQUE, NOT NULL | —       |
| `display_name`         | `TEXT`    | nullable         | —       |
| `nightmail_contact_id` | `TEXT`    | nullable         | —       |
| `created_at`           | `INTEGER` | NOT NULL         | —       |
| `updated_at`           | `INTEGER` | NOT NULL         | —       |

#### `list_subscriptions` (PK: `subscription_id`)

Indexes: `idx_list_subscriptions_list` (list_id); `idx_list_subscriptions_subscriber` (subscriber_id)

| Column              | Type      | Constraints      | Default |
| ------------------- | --------- | ---------------- | ------- |
| `subscription_id`   | `TEXT`    | PK               | —       |
| `list_id`           | `TEXT`    | NOT NULL         | —       |
| `subscriber_id`     | `TEXT`    | NOT NULL         | —       |
| `state`             | `TEXT`    | NOT NULL         | —       |
| `confirm_token`     | `TEXT`    | nullable         | —       |
| `unsubscribe_token` | `TEXT`    | UNIQUE, NOT NULL | —       |
| `consent_source`    | `TEXT`    | NOT NULL         | —       |
| `note`              | `TEXT`    | nullable         | —       |
| `metadata_json`     | `TEXT`    | nullable         | —       |
| `confirmed_at`      | `INTEGER` | nullable         | —       |
| `unsubscribed_at`   | `INTEGER` | nullable         | —       |
| `created_at`        | `INTEGER` | NOT NULL         | —       |
| `updated_at`        | `INTEGER` | NOT NULL         | —       |

#### `list_campaigns` (PK: `campaign_id`)

Indexes: `idx_list_campaigns_list` (list_id)

| Column                  | Type      | Constraints | Default |
| ----------------------- | --------- | ----------- | ------- |
| `campaign_id`           | `TEXT`    | PK          | —       |
| `list_id`               | `TEXT`    | NOT NULL    | —       |
| `subject`               | `TEXT`    | NOT NULL    | —       |
| `body`                  | `TEXT`    | NOT NULL    | —       |
| `state`                 | `TEXT`    | NOT NULL    | —       |
| `consent_source`        | `TEXT`    | nullable    | —       |
| `nightmail_campaign_id` | `TEXT`    | nullable    | —       |
| `recipient_count`       | `INTEGER` | nullable    | —       |
| `last_error`            | `TEXT`    | nullable    | —       |
| `created_by`            | `TEXT`    | NOT NULL    | —       |
| `sent_at`               | `INTEGER` | nullable    | —       |
| `created_at`            | `INTEGER` | NOT NULL    | —       |
| `updated_at`            | `INTEGER` | NOT NULL    | —       |

#### `list_audit_log` (PK: `audit_id`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `audit_id`    | `TEXT`    | PK          | —       |
| `list_id`     | `TEXT`    | nullable    | —       |
| `actor_did`   | `TEXT`    | NOT NULL    | —       |
| `action`      | `TEXT`    | NOT NULL    | —       |
| `target_id`   | `TEXT`    | nullable    | —       |
| `detail_json` | `TEXT`    | nullable    | —       |
| `created_at`  | `INTEGER` | NOT NULL    | —       |

### FireOrb (Blocklists, Tripwire Bans, Allow List) (`do:FireOrbObject`) (5 tables — BCNF verified)

```mermaid
erDiagram
    FIRE_SETTINGS {
        TEXT key PK
        TEXT value
        INTEGER updated_at
    }
    FIRE_FEEDS {
        TEXT feed_id PK
        TEXT cidrs
        INTEGER entries
        INTEGER fetched_at
        INTEGER ok_at
        TEXT error
    }
    FIRE_BANS {
        TEXT ip_key PK
        TEXT ip
        TEXT reason
        TEXT path
        TEXT user_agent
        INTEGER hits
        INTEGER created_at
        INTEGER expires_at
    }
    FIRE_ALLOW {
        TEXT cidr PK
        TEXT note
        INTEGER created_at
    }
    FIRE_HITS {
        TEXT day PK
        TEXT rule PK
        TEXT action PK
        INTEGER count
    }
```

#### `fire_settings` (PK: `key`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `key`        | `TEXT`    | PK          | —       |
| `value`      | `TEXT`    | NOT NULL    | —       |
| `updated_at` | `INTEGER` | NOT NULL    | —       |

#### `fire_feeds` (PK: `feed_id`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `feed_id`    | `TEXT`    | PK          | —       |
| `cidrs`      | `TEXT`    | NOT NULL    | —       |
| `entries`    | `INTEGER` | NOT NULL    | —       |
| `fetched_at` | `INTEGER` | nullable    | —       |
| `ok_at`      | `INTEGER` | nullable    | —       |
| `error`      | `TEXT`    | nullable    | —       |

#### `fire_bans` (PK: `ip_key`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `ip_key`     | `TEXT`    | PK          | —       |
| `ip`         | `TEXT`    | NOT NULL    | —       |
| `reason`     | `TEXT`    | NOT NULL    | —       |
| `path`       | `TEXT`    | nullable    | —       |
| `user_agent` | `TEXT`    | nullable    | —       |
| `hits`       | `INTEGER` | NOT NULL    | —       |
| `created_at` | `INTEGER` | NOT NULL    | —       |
| `expires_at` | `INTEGER` | NOT NULL    | —       |

#### `fire_allow` (PK: `cidr`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `cidr`       | `TEXT`    | PK          | —       |
| `note`       | `TEXT`    | nullable    | —       |
| `created_at` | `INTEGER` | NOT NULL    | —       |

#### `fire_hits` (PK: `day`, `rule`, `action`)

| Column   | Type      | Constraints | Default |
| -------- | --------- | ----------- | ------- |
| `day`    | `TEXT`    | PK          | —       |
| `rule`   | `TEXT`    | PK          | —       |
| `action` | `TEXT`    | PK          | —       |
| `count`  | `INTEGER` | NOT NULL    | —       |

### ArtbinOrb (Game Asset & Texture Archive) (`do:ArtbinOrbObject`) (4 tables — BCNF verified)

```mermaid
erDiagram
    ARTBIN_FOLDERS {
        TEXT id PK
        TEXT name
        TEXT slug UK
        TEXT description
        TEXT preview_path
        TEXT parent_id
        TEXT owner_did
        INTEGER file_count
        INTEGER created_at
    }
    ARTBIN_FILES {
        TEXT id PK
        TEXT path UK
        TEXT name
        TEXT ext
        TEXT mime_type
        INTEGER size
        TEXT kind
        INTEGER width
        INTEGER height
        INTEGER has_preview
        TEXT folder_id
        TEXT uploader_did
        TEXT source
        TEXT source_archive
        TEXT sha256
        TEXT status
        INTEGER created_at
    }
    ARTBIN_TAGS {
        TEXT id PK
        TEXT name UK
        TEXT slug UK
    }
    ARTBIN_FILE_TAGS {
        TEXT file_id PK
        TEXT tag_id PK
    }
    ARTBIN_FOLDERS ||--o{ ARTBIN_FOLDERS : "parent"
    ARTBIN_FOLDERS ||--o{ ARTBIN_FILES : "folder"
    ARTBIN_FILES ||--o{ ARTBIN_FILE_TAGS : "file"
    ARTBIN_TAGS ||--o{ ARTBIN_FILE_TAGS : "tag"
```

#### `artbin_folders` (PK: `id`)

Indexes: `idx_artbin_folders_parent_id` (parent_id)

| Column         | Type      | Constraints      | Default |
| -------------- | --------- | ---------------- | ------- |
| `id`           | `TEXT`    | PK               | —       |
| `name`         | `TEXT`    | NOT NULL         | —       |
| `slug`         | `TEXT`    | UNIQUE, NOT NULL | —       |
| `description`  | `TEXT`    | nullable         | —       |
| `preview_path` | `TEXT`    | nullable         | —       |
| `parent_id`    | `TEXT`    | nullable         | —       |
| `owner_did`    | `TEXT`    | nullable         | —       |
| `file_count`   | `INTEGER` | NOT NULL         | —       |
| `created_at`   | `INTEGER` | NOT NULL         | —       |

#### `artbin_files` (PK: `id`)

Indexes: `idx_artbin_files_folder_status_name` (folder_id, status, name, id); `idx_artbin_files_status_kind_created` (status, kind, created_at); `idx_artbin_files_status_created` (status, created_at); `idx_artbin_files_status_dims_kind` (status, width, height, kind); `idx_artbin_files_status_ext_created` (status, ext, created_at); `idx_artbin_files_status_size` (status, size); `idx_artbin_files_status_sha256` (status, sha256); `idx_artbin_files_status_source` (status, source)

| Column           | Type      | Constraints      | Default |
| ---------------- | --------- | ---------------- | ------- |
| `id`             | `TEXT`    | PK               | —       |
| `path`           | `TEXT`    | UNIQUE, NOT NULL | —       |
| `name`           | `TEXT`    | NOT NULL         | —       |
| `ext`            | `TEXT`    | NOT NULL         | `""`    |
| `mime_type`      | `TEXT`    | NOT NULL         | —       |
| `size`           | `INTEGER` | NOT NULL         | —       |
| `kind`           | `TEXT`    | NOT NULL         | —       |
| `width`          | `INTEGER` | nullable         | —       |
| `height`         | `INTEGER` | nullable         | —       |
| `has_preview`    | `INTEGER` | NOT NULL         | —       |
| `folder_id`      | `TEXT`    | NOT NULL         | —       |
| `uploader_did`   | `TEXT`    | nullable         | —       |
| `source`         | `TEXT`    | nullable         | —       |
| `source_archive` | `TEXT`    | nullable         | —       |
| `sha256`         | `TEXT`    | nullable         | —       |
| `status`         | `TEXT`    | NOT NULL         | —       |
| `created_at`     | `INTEGER` | NOT NULL         | —       |

#### `artbin_tags` (PK: `id`)

| Column | Type   | Constraints      | Default |
| ------ | ------ | ---------------- | ------- |
| `id`   | `TEXT` | PK               | —       |
| `name` | `TEXT` | UNIQUE, NOT NULL | —       |
| `slug` | `TEXT` | UNIQUE, NOT NULL | —       |

#### `artbin_file_tags` (PK: `file_id`, `tag_id`)

Indexes: `idx_artbin_file_tags_tag_file` (tag_id, file_id)

| Column    | Type   | Constraints | Default |
| --------- | ------ | ----------- | ------- |
| `file_id` | `TEXT` | PK          | —       |
| `tag_id`  | `TEXT` | PK          | —       |

### AwsOrb (AWS Billing & Lambda Canary) (`do:AwsOrbObject`) (3 tables — BCNF verified)

```mermaid
erDiagram
    AWS_BILLING_READINGS {
        INTEGER id PK
        TEXT month
        TEXT account_id
        TEXT service_name
        TEXT currency
        REAL estimated_usd
        INTEGER first_seen_at
        INTEGER last_seen_at
    }
    AWS_CANARY_CHECKS {
        INTEGER id PK
        INTEGER checked_at
        INTEGER ok
        INTEGER status
        INTEGER latency_ms
        TEXT region
        INTEGER cold_start
        TEXT error
    }
    AWS_SPEND_ALERTS {
        INTEGER id PK
        INTEGER alerted_at
        TEXT month
        REAL total_usd
        REAL delta_24h_usd
        TEXT reason
        INTEGER email_sent
    }
```

#### `aws_billing_readings` (PK: `id`)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `id`            | `INTEGER` | PK          | —       |
| `month`         | `TEXT`    | NOT NULL    | —       |
| `account_id`    | `TEXT`    | NOT NULL    | —       |
| `service_name`  | `TEXT`    | NOT NULL    | —       |
| `currency`      | `TEXT`    | NOT NULL    | —       |
| `estimated_usd` | `REAL`    | NOT NULL    | —       |
| `first_seen_at` | `INTEGER` | NOT NULL    | —       |
| `last_seen_at`  | `INTEGER` | NOT NULL    | —       |

#### `aws_canary_checks` (PK: `id`)

| Column       | Type      | Constraints | Default |
| ------------ | --------- | ----------- | ------- |
| `id`         | `INTEGER` | PK          | —       |
| `checked_at` | `INTEGER` | NOT NULL    | —       |
| `ok`         | `INTEGER` | NOT NULL    | —       |
| `status`     | `INTEGER` | nullable    | —       |
| `latency_ms` | `INTEGER` | NOT NULL    | —       |
| `region`     | `TEXT`    | nullable    | —       |
| `cold_start` | `INTEGER` | nullable    | —       |
| `error`      | `TEXT`    | nullable    | —       |

#### `aws_spend_alerts` (PK: `id`)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `id`            | `INTEGER` | PK          | —       |
| `alerted_at`    | `INTEGER` | NOT NULL    | —       |
| `month`         | `TEXT`    | NOT NULL    | —       |
| `total_usd`     | `REAL`    | NOT NULL    | —       |
| `delta_24h_usd` | `REAL`    | NOT NULL    | —       |
| `reason`        | `TEXT`    | NOT NULL    | —       |
| `email_sent`    | `INTEGER` | NOT NULL    | —       |

### SluggersDirectoryOrb (League Registry, Memberships & Invites) (`do:SluggersDirectoryOrbObject`) (3 tables — BCNF verified)

```mermaid
erDiagram
    SLUGGERS_LEAGUES {
        TEXT slug PK
        TEXT name
        TEXT description
        TEXT visibility
        TEXT emoji
        TEXT theme
        INTEGER latest_season_number
        TEXT latest_season_state
        TEXT latest_season_started_at
        TEXT latest_season_ended_at
        TEXT owner_did
        INTEGER teams_count
        INTEGER matches_count
        INTEGER created_at
        INTEGER updated_at
    }
    SLUGGERS_MEMBERSHIPS {
        TEXT did PK
        TEXT league_slug PK
        TEXT role
        TEXT handle
        INTEGER joined_at
    }
    SLUGGERS_INVITES {
        TEXT code PK
        TEXT league_slug
        TEXT role
        TEXT created_by_did
        INTEGER created_at
        INTEGER expires_at
        TEXT claimed_by_did
        INTEGER claimed_at
    }
    SLUGGERS_LEAGUES ||--o{ SLUGGERS_MEMBERSHIPS : "member_of"
    SLUGGERS_LEAGUES ||--o{ SLUGGERS_INVITES : "invites_to"
```

#### `sluggers_leagues` (PK: `slug`)

| Column                     | Type      | Constraints | Default |
| -------------------------- | --------- | ----------- | ------- |
| `slug`                     | `TEXT`    | PK          | —       |
| `name`                     | `TEXT`    | NOT NULL    | —       |
| `description`              | `TEXT`    | NOT NULL    | —       |
| `visibility`               | `TEXT`    | NOT NULL    | —       |
| `emoji`                    | `TEXT`    | nullable    | —       |
| `theme`                    | `TEXT`    | nullable    | —       |
| `latest_season_number`     | `INTEGER` | nullable    | —       |
| `latest_season_state`      | `TEXT`    | nullable    | —       |
| `latest_season_started_at` | `TEXT`    | nullable    | —       |
| `latest_season_ended_at`   | `TEXT`    | nullable    | —       |
| `owner_did`                | `TEXT`    | NOT NULL    | —       |
| `teams_count`              | `INTEGER` | NOT NULL    | —       |
| `matches_count`            | `INTEGER` | NOT NULL    | —       |
| `created_at`               | `INTEGER` | NOT NULL    | —       |
| `updated_at`               | `INTEGER` | NOT NULL    | —       |

#### `sluggers_memberships` (PK: `did`, `league_slug`)

Indexes: `idx_sluggers_memberships_league` (league_slug)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `did`         | `TEXT`    | PK          | —       |
| `league_slug` | `TEXT`    | PK          | —       |
| `role`        | `TEXT`    | NOT NULL    | —       |
| `handle`      | `TEXT`    | nullable    | —       |
| `joined_at`   | `INTEGER` | NOT NULL    | —       |

#### `sluggers_invites` (PK: `code`)

Indexes: `idx_sluggers_invites_league` (league_slug)

| Column           | Type      | Constraints | Default |
| ---------------- | --------- | ----------- | ------- |
| `code`           | `TEXT`    | PK          | —       |
| `league_slug`    | `TEXT`    | NOT NULL    | —       |
| `role`           | `TEXT`    | NOT NULL    | —       |
| `created_by_did` | `TEXT`    | NOT NULL    | —       |
| `created_at`     | `INTEGER` | NOT NULL    | —       |
| `expires_at`     | `INTEGER` | NOT NULL    | —       |
| `claimed_by_did` | `TEXT`    | nullable    | —       |
| `claimed_at`     | `INTEGER` | nullable    | —       |

### SluggersOrb (Per-League Baseball Scorebook & Archive) (`do:SluggersOrbObject`) (20 tables — BCNF verified)

```mermaid
erDiagram
    SLUGGERS_LEAGUE_META {
        TEXT slug PK
        TEXT name
        TEXT visibility
        TEXT emoji
        TEXT theme
        INTEGER imported_at
        INTEGER updated_at
    }
    SLUGGERS_USERS {
        INTEGER id PK
        TEXT name
        TEXT role
        TEXT did
    }
    SLUGGERS_SEASONS {
        INTEGER id PK
        TEXT state
        TEXT started_at
        TEXT ended_at
        INTEGER current_drafting_user_id
        TEXT draft_timer_started_at
        TEXT draft_timer_paused_at
        INTEGER draft_timer_duration
    }
    SLUGGERS_USERS_SEASONS {
        INTEGER user_id PK
        INTEGER season_id PK
        INTEGER drafting_turn
    }
    SLUGGERS_CONFERENCES {
        INTEGER id PK
        TEXT name
        TEXT color
        INTEGER season_id
    }
    SLUGGERS_TEAMS {
        INTEGER id PK
        INTEGER season_id
        TEXT name
        TEXT color
        INTEGER user_id
        TEXT abbreviation
        INTEGER captain_id
        INTEGER conference_id
        INTEGER final_rank
        TEXT looking_for
        TEXT willing_to_trade
    }
    SLUGGERS_STATS {
        TEXT character PK
        TEXT character_class
        INTEGER captain
        TEXT throwing_arm
        TEXT batting_stance
        TEXT ability
        INTEGER weight
        TEXT hitting_trajectory
        INTEGER slap_hit_contact_size
        INTEGER charge_hit_contact_size
        INTEGER slap_hit_power
        INTEGER charge_hit_power
        INTEGER bunting
        INTEGER speed
        INTEGER throwing_speed
        INTEGER fielding
        INTEGER curveball_speed
        INTEGER fastball_speed
        INTEGER curve
        INTEGER stamina
        INTEGER pitching_css
        INTEGER batting_css
        INTEGER fielding_css
        INTEGER speed_css
    }
    SLUGGERS_CHEMISTRY {
        TEXT character1 PK
        TEXT character2 PK
        TEXT relationship
    }
    SLUGGERS_PLAYERS {
        INTEGER id PK
        INTEGER season_id
        TEXT name
        INTEGER team_id
        TEXT stats_character
        INTEGER sort_position
        TEXT image_url
    }
    SLUGGERS_TEAM_LINEUP {
        INTEGER player_id PK
        TEXT fielding_position
        INTEGER batting_order
        INTEGER is_starred
    }
    SLUGGERS_MATCH_DAYS {
        INTEGER id PK
        TEXT name
        TEXT date
        INTEGER order_in_season
        INTEGER season_id
    }
    SLUGGERS_MATCH_LOCATIONS {
        INTEGER id PK
        TEXT name
    }
    SLUGGERS_MATCHES {
        INTEGER id PK
        INTEGER season_id
        INTEGER match_day_id
        INTEGER order_in_day
        TEXT stage
        TEXT label
        INTEGER team_a_id
        INTEGER team_b_id
        INTEGER location_id
        TEXT state
        TEXT scheduled_date
        INTEGER team_a_score
        INTEGER team_b_score
        TEXT video_url
    }
    SLUGGERS_MATCH_BATTING_ORDERS {
        INTEGER match_id PK
        INTEGER team_id PK
        INTEGER player_id PK
        INTEGER batting_order
        TEXT fielding_position
        INTEGER is_starred
    }
    SLUGGERS_MATCH_PLAYER_STATS {
        INTEGER match_id PK
        INTEGER player_id PK
        INTEGER team_id
        INTEGER plate_appearances
        INTEGER hits
        INTEGER home_runs
        INTEGER outs
        INTEGER rbi
        INTEGER innings_pitched_whole
        INTEGER innings_pitched_partial
        INTEGER strikeouts
        INTEGER earned_runs
        INTEGER putouts
        INTEGER assists
        INTEGER double_plays
        INTEGER triple_plays
        INTEGER errors
    }
    SLUGGERS_SEASON_PLAYER_STATS {
        INTEGER season_id PK
        INTEGER player_id PK
        INTEGER team_id
        INTEGER games_played
        INTEGER plate_appearances
        INTEGER runs
        INTEGER hits
        INTEGER home_runs
        INTEGER outs
        INTEGER rbi
        INTEGER steals
        INTEGER innings_pitched_whole
        INTEGER innings_pitched_partial
        INTEGER games_pitched
        INTEGER strikeouts
        INTEGER walks
        INTEGER earned_runs
        INTEGER putouts
        INTEGER assists
        INTEGER double_plays
        INTEGER triple_plays
        INTEGER buddy_jump_outs
        INTEGER errors
        INTEGER hit_by_obstacles
        INTEGER mvps
    }
    SLUGGERS_EVENTS {
        INTEGER id PK
        INTEGER season_id
        TEXT event_type
        INTEGER actor_user_id
        TEXT payload_json
        TEXT created_at
    }
    SLUGGERS_TRADES {
        INTEGER id PK
        INTEGER season_id
        INTEGER week
        INTEGER from_user_id
        INTEGER to_user_id
        TEXT status
        TEXT note
        TEXT created_at
        TEXT updated_at
    }
    SLUGGERS_TRADE_PLAYERS {
        INTEGER trade_id PK
        INTEGER player_id PK
        INTEGER from_team_id
        INTEGER to_team_id
    }
    SLUGGERS_DRAFT_PRE_MOVES {
        INTEGER season_id PK
        INTEGER user_id PK
        INTEGER player_id PK
        INTEGER position
    }
    SLUGGERS_USERS ||--o{ SLUGGERS_SEASONS : "drafting"
    SLUGGERS_USERS ||--o{ SLUGGERS_USERS_SEASONS : "participates"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_USERS_SEASONS : "in_season"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_CONFERENCES : "in_season"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_TEAMS : "in_season"
    SLUGGERS_USERS ||--o{ SLUGGERS_TEAMS : "managed_by"
    SLUGGERS_PLAYERS ||--o{ SLUGGERS_TEAMS : "captained_by"
    SLUGGERS_CONFERENCES ||--o{ SLUGGERS_TEAMS : "in_conference"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_PLAYERS : "in_season"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_PLAYERS : "rostered_on"
    SLUGGERS_STATS ||--o{ SLUGGERS_PLAYERS : "uses_stats"
    SLUGGERS_PLAYERS ||--o| SLUGGERS_TEAM_LINEUP : "starts"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_MATCH_DAYS : "in_season"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_MATCHES : "in_season"
    SLUGGERS_MATCH_DAYS ||--o{ SLUGGERS_MATCHES : "scheduled_on"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_MATCHES : "home_team"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_MATCHES : "away_team"
    SLUGGERS_MATCH_LOCATIONS ||--o{ SLUGGERS_MATCHES : "played_at"
    SLUGGERS_MATCHES ||--o{ SLUGGERS_MATCH_BATTING_ORDERS : "lineup_for"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_MATCH_BATTING_ORDERS : "for_team"
    SLUGGERS_PLAYERS ||--o{ SLUGGERS_MATCH_BATTING_ORDERS : "bats"
    SLUGGERS_MATCHES ||--o{ SLUGGERS_MATCH_PLAYER_STATS : "box_for"
    SLUGGERS_PLAYERS ||--o{ SLUGGERS_MATCH_PLAYER_STATS : "recorded_for"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_MATCH_PLAYER_STATS : "for_team"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_SEASON_PLAYER_STATS : "rollup_for"
    SLUGGERS_PLAYERS ||--o{ SLUGGERS_SEASON_PLAYER_STATS : "totals_for"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_SEASON_PLAYER_STATS : "for_team"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_EVENTS : "in_season"
    SLUGGERS_USERS ||--o{ SLUGGERS_EVENTS : "triggered_by"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_TRADES : "in_season"
    SLUGGERS_USERS ||--o{ SLUGGERS_TRADES : "proposed_by"
    SLUGGERS_USERS ||--o{ SLUGGERS_TRADES : "proposed_to"
    SLUGGERS_TRADES ||--o{ SLUGGERS_TRADE_PLAYERS : "part_of"
    SLUGGERS_PLAYERS ||--o{ SLUGGERS_TRADE_PLAYERS : "moves"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_TRADE_PLAYERS : "from_team"
    SLUGGERS_TEAMS ||--o{ SLUGGERS_TRADE_PLAYERS : "to_team"
    SLUGGERS_SEASONS ||--o{ SLUGGERS_DRAFT_PRE_MOVES : "pre_moves_in"
    SLUGGERS_USERS ||--o{ SLUGGERS_DRAFT_PRE_MOVES : "queued_by"
    SLUGGERS_PLAYERS ||--o{ SLUGGERS_DRAFT_PRE_MOVES : "targets_player"
```

#### `sluggers_league_meta` (PK: `slug`)

| Column        | Type      | Constraints | Default |
| ------------- | --------- | ----------- | ------- |
| `slug`        | `TEXT`    | PK          | —       |
| `name`        | `TEXT`    | NOT NULL    | —       |
| `visibility`  | `TEXT`    | NOT NULL    | —       |
| `emoji`       | `TEXT`    | nullable    | —       |
| `theme`       | `TEXT`    | nullable    | —       |
| `imported_at` | `INTEGER` | nullable    | —       |
| `updated_at`  | `INTEGER` | NOT NULL    | —       |

#### `sluggers_users` (PK: `id`)

| Column | Type      | Constraints | Default |
| ------ | --------- | ----------- | ------- |
| `id`   | `INTEGER` | PK          | —       |
| `name` | `TEXT`    | NOT NULL    | —       |
| `role` | `TEXT`    | NOT NULL    | —       |
| `did`  | `TEXT`    | nullable    | —       |

#### `sluggers_seasons` (PK: `id`)

Indexes: `idx_sluggers_seasons_drafting_user` (current_drafting_user_id)

| Column                     | Type                 | Constraints | Default   |
| -------------------------- | -------------------- | ----------- | --------- |
| `id`                       | `INTEGER`            | PK          | —         |
| `state`                    | `TEXT` (`pre-season` | `drafting`  | `playing` | `finished`) | NOT NULL | —   |
| `started_at`               | `TEXT`               | nullable    | —         |
| `ended_at`                 | `TEXT`               | nullable    | —         |
| `current_drafting_user_id` | `INTEGER`            | nullable    | —         |
| `draft_timer_started_at`   | `TEXT`               | nullable    | —         |
| `draft_timer_paused_at`    | `TEXT`               | nullable    | —         |
| `draft_timer_duration`     | `INTEGER`            | NOT NULL    | —         |

#### `sluggers_users_seasons` (PK: `user_id`, `season_id`)

Indexes: `idx_sluggers_users_seasons_season` (season_id)

| Column          | Type      | Constraints | Default |
| --------------- | --------- | ----------- | ------- |
| `user_id`       | `INTEGER` | PK          | —       |
| `season_id`     | `INTEGER` | PK          | —       |
| `drafting_turn` | `INTEGER` | NOT NULL    | —       |

#### `sluggers_conferences` (PK: `id`)

Indexes: `idx_sluggers_conferences_season` (season_id)

| Column      | Type      | Constraints | Default |
| ----------- | --------- | ----------- | ------- |
| `id`        | `INTEGER` | PK          | —       |
| `name`      | `TEXT`    | NOT NULL    | —       |
| `color`     | `TEXT`    | nullable    | —       |
| `season_id` | `INTEGER` | NOT NULL    | —       |

#### `sluggers_teams` (PK: `id`)

Indexes: `idx_sluggers_teams_season` (season_id); `idx_sluggers_teams_user` (user_id); `idx_sluggers_teams_captain` (captain_id); `idx_sluggers_teams_conference` (conference_id)

| Column             | Type      | Constraints | Default |
| ------------------ | --------- | ----------- | ------- |
| `id`               | `INTEGER` | PK          | —       |
| `season_id`        | `INTEGER` | NOT NULL    | —       |
| `name`             | `TEXT`    | NOT NULL    | —       |
| `color`            | `TEXT`    | nullable    | —       |
| `user_id`          | `INTEGER` | NOT NULL    | —       |
| `abbreviation`     | `TEXT`    | NOT NULL    | —       |
| `captain_id`       | `INTEGER` | nullable    | —       |
| `conference_id`    | `INTEGER` | nullable    | —       |
| `final_rank`       | `INTEGER` | nullable    | —       |
| `looking_for`      | `TEXT`    | nullable    | —       |
| `willing_to_trade` | `TEXT`    | nullable    | —       |

#### `sluggers_stats` (PK: `character`)

| Column                    | Type      | Constraints | Default |
| ------------------------- | --------- | ----------- | ------- |
| `character`               | `TEXT`    | PK          | —       |
| `character_class`         | `TEXT`    | NOT NULL    | —       |
| `captain`                 | `INTEGER` | NOT NULL    | —       |
| `throwing_arm`            | `TEXT`    | NOT NULL    | —       |
| `batting_stance`          | `TEXT`    | NOT NULL    | —       |
| `ability`                 | `TEXT`    | NOT NULL    | —       |
| `weight`                  | `INTEGER` | NOT NULL    | —       |
| `hitting_trajectory`      | `TEXT`    | NOT NULL    | —       |
| `slap_hit_contact_size`   | `INTEGER` | NOT NULL    | —       |
| `charge_hit_contact_size` | `INTEGER` | NOT NULL    | —       |
| `slap_hit_power`          | `INTEGER` | NOT NULL    | —       |
| `charge_hit_power`        | `INTEGER` | NOT NULL    | —       |
| `bunting`                 | `INTEGER` | NOT NULL    | —       |
| `speed`                   | `INTEGER` | NOT NULL    | —       |
| `throwing_speed`          | `INTEGER` | NOT NULL    | —       |
| `fielding`                | `INTEGER` | NOT NULL    | —       |
| `curveball_speed`         | `INTEGER` | NOT NULL    | —       |
| `fastball_speed`          | `INTEGER` | NOT NULL    | —       |
| `curve`                   | `INTEGER` | NOT NULL    | —       |
| `stamina`                 | `INTEGER` | NOT NULL    | —       |
| `pitching_css`            | `INTEGER` | NOT NULL    | —       |
| `batting_css`             | `INTEGER` | NOT NULL    | —       |
| `fielding_css`            | `INTEGER` | NOT NULL    | —       |
| `speed_css`               | `INTEGER` | NOT NULL    | —       |

#### `sluggers_chemistry` (PK: `character1`, `character2`)

| Column         | Type   | Constraints | Default |
| -------------- | ------ | ----------- | ------- |
| `character1`   | `TEXT` | PK          | —       |
| `character2`   | `TEXT` | PK          | —       |
| `relationship` | `TEXT` | NOT NULL    | —       |

#### `sluggers_players` (PK: `id`)

Indexes: `idx_sluggers_players_season` (season_id); `idx_sluggers_players_team` (team_id)

| Column            | Type      | Constraints | Default |
| ----------------- | --------- | ----------- | ------- |
| `id`              | `INTEGER` | PK          | —       |
| `season_id`       | `INTEGER` | NOT NULL    | —       |
| `name`            | `TEXT`    | NOT NULL    | —       |
| `team_id`         | `INTEGER` | nullable    | —       |
| `stats_character` | `TEXT`    | nullable    | —       |
| `sort_position`   | `INTEGER` | NOT NULL    | —       |
| `image_url`       | `TEXT`    | nullable    | —       |

#### `sluggers_team_lineup` (PK: `player_id`)

| Column              | Type      | Constraints | Default |
| ------------------- | --------- | ----------- | ------- |
| `player_id`         | `INTEGER` | PK          | —       |
| `fielding_position` | `TEXT`    | nullable    | —       |
| `batting_order`     | `INTEGER` | nullable    | —       |
| `is_starred`        | `INTEGER` | NOT NULL    | —       |

#### `sluggers_match_days` (PK: `id`)

Indexes: `idx_sluggers_match_days_season` (season_id)

| Column            | Type      | Constraints | Default |
| ----------------- | --------- | ----------- | ------- |
| `id`              | `INTEGER` | PK          | —       |
| `name`            | `TEXT`    | nullable    | —       |
| `date`            | `TEXT`    | nullable    | —       |
| `order_in_season` | `INTEGER` | nullable    | —       |
| `season_id`       | `INTEGER` | NOT NULL    | —       |

#### `sluggers_match_locations` (PK: `id`)

| Column | Type      | Constraints | Default |
| ------ | --------- | ----------- | ------- |
| `id`   | `INTEGER` | PK          | —       |
| `name` | `TEXT`    | NOT NULL    | —       |

#### `sluggers_matches` (PK: `id`)

Indexes: `idx_sluggers_matches_season` (season_id); `idx_sluggers_matches_match_day` (match_day_id); `idx_sluggers_matches_team_a` (team_a_id); `idx_sluggers_matches_team_b` (team_b_id); `idx_sluggers_matches_location` (location_id)

| Column           | Type               | Constraints | Default     |
| ---------------- | ------------------ | ----------- | ----------- |
| `id`             | `INTEGER`          | PK          | —           |
| `season_id`      | `INTEGER`          | NOT NULL    | —           |
| `match_day_id`   | `INTEGER`          | nullable    | —           |
| `order_in_day`   | `INTEGER`          | nullable    | —           |
| `stage`          | `TEXT`             | nullable    | —           |
| `label`          | `TEXT`             | nullable    | —           |
| `team_a_id`      | `INTEGER`          | NOT NULL    | —           |
| `team_b_id`      | `INTEGER`          | NOT NULL    | —           |
| `location_id`    | `INTEGER`          | nullable    | —           |
| `state`          | `TEXT` (`upcoming` | `live`      | `finished`) | NOT NULL | —   |
| `scheduled_date` | `TEXT`             | nullable    | —           |
| `team_a_score`   | `INTEGER`          | nullable    | —           |
| `team_b_score`   | `INTEGER`          | nullable    | —           |
| `video_url`      | `TEXT`             | nullable    | —           |

#### `sluggers_match_batting_orders` (PK: `match_id`, `team_id`, `player_id`)

Indexes: `idx_sluggers_batting_orders_team` (team_id); `idx_sluggers_batting_orders_player` (player_id)

| Column              | Type      | Constraints | Default |
| ------------------- | --------- | ----------- | ------- |
| `match_id`          | `INTEGER` | PK          | —       |
| `team_id`           | `INTEGER` | PK          | —       |
| `player_id`         | `INTEGER` | PK          | —       |
| `batting_order`     | `INTEGER` | NOT NULL    | —       |
| `fielding_position` | `TEXT`    | nullable    | —       |
| `is_starred`        | `INTEGER` | NOT NULL    | —       |

#### `sluggers_match_player_stats` (PK: `match_id`, `player_id`)

Indexes: `idx_sluggers_match_stats_player` (player_id); `idx_sluggers_match_stats_team` (team_id)

| Column                    | Type      | Constraints | Default |
| ------------------------- | --------- | ----------- | ------- |
| `match_id`                | `INTEGER` | PK          | —       |
| `player_id`               | `INTEGER` | PK          | —       |
| `team_id`                 | `INTEGER` | NOT NULL    | —       |
| `plate_appearances`       | `INTEGER` | nullable    | —       |
| `hits`                    | `INTEGER` | nullable    | —       |
| `home_runs`               | `INTEGER` | nullable    | —       |
| `outs`                    | `INTEGER` | nullable    | —       |
| `rbi`                     | `INTEGER` | nullable    | —       |
| `innings_pitched_whole`   | `INTEGER` | nullable    | —       |
| `innings_pitched_partial` | `INTEGER` | nullable    | —       |
| `strikeouts`              | `INTEGER` | nullable    | —       |
| `earned_runs`             | `INTEGER` | nullable    | —       |
| `putouts`                 | `INTEGER` | nullable    | —       |
| `assists`                 | `INTEGER` | nullable    | —       |
| `double_plays`            | `INTEGER` | nullable    | —       |
| `triple_plays`            | `INTEGER` | nullable    | —       |
| `errors`                  | `INTEGER` | nullable    | —       |

#### `sluggers_season_player_stats` (PK: `season_id`, `player_id`)

Indexes: `idx_sluggers_season_stats_player` (player_id); `idx_sluggers_season_stats_team` (team_id)

| Column                    | Type      | Constraints | Default |
| ------------------------- | --------- | ----------- | ------- |
| `season_id`               | `INTEGER` | PK          | —       |
| `player_id`               | `INTEGER` | PK          | —       |
| `team_id`                 | `INTEGER` | nullable    | —       |
| `games_played`            | `INTEGER` | nullable    | —       |
| `plate_appearances`       | `INTEGER` | nullable    | —       |
| `runs`                    | `INTEGER` | nullable    | —       |
| `hits`                    | `INTEGER` | nullable    | —       |
| `home_runs`               | `INTEGER` | nullable    | —       |
| `outs`                    | `INTEGER` | nullable    | —       |
| `rbi`                     | `INTEGER` | nullable    | —       |
| `steals`                  | `INTEGER` | nullable    | —       |
| `innings_pitched_whole`   | `INTEGER` | nullable    | —       |
| `innings_pitched_partial` | `INTEGER` | nullable    | —       |
| `games_pitched`           | `INTEGER` | nullable    | —       |
| `strikeouts`              | `INTEGER` | nullable    | —       |
| `walks`                   | `INTEGER` | nullable    | —       |
| `earned_runs`             | `INTEGER` | nullable    | —       |
| `putouts`                 | `INTEGER` | nullable    | —       |
| `assists`                 | `INTEGER` | nullable    | —       |
| `double_plays`            | `INTEGER` | nullable    | —       |
| `triple_plays`            | `INTEGER` | nullable    | —       |
| `buddy_jump_outs`         | `INTEGER` | nullable    | —       |
| `errors`                  | `INTEGER` | nullable    | —       |
| `hit_by_obstacles`        | `INTEGER` | nullable    | —       |
| `mvps`                    | `INTEGER` | nullable    | —       |

#### `sluggers_events` (PK: `id`)

Indexes: `idx_sluggers_events_season` (season_id, id); `idx_sluggers_events_actor` (actor_user_id)

| Column          | Type                          | Constraints | Default              |
| --------------- | ----------------------------- | ----------- | -------------------- |
| `id`            | `INTEGER`                     | PK          | —                    |
| `season_id`     | `INTEGER`                     | NOT NULL    | —                    |
| `event_type`    | `TEXT` (`season_state_change` | `draft`     | `match_state_change` | `trade` | `trade_preferences_update` | `lineup_update` | `roster_edit`) | NOT NULL | —   |
| `actor_user_id` | `INTEGER`                     | nullable    | —                    |
| `payload_json`  | `TEXT`                        | NOT NULL    | `"{}"`               |
| `created_at`    | `TEXT`                        | NOT NULL    | —                    |

#### `sluggers_trades` (PK: `id`)

Indexes: `idx_sluggers_trades_season` (season_id); `idx_sluggers_trades_from_user` (from_user_id); `idx_sluggers_trades_to_user` (to_user_id)

| Column         | Type              | Constraints | Default  |
| -------------- | ----------------- | ----------- | -------- |
| `id`           | `INTEGER`         | PK          | —        |
| `season_id`    | `INTEGER`         | NOT NULL    | —        |
| `week`         | `INTEGER`         | nullable    | —        |
| `from_user_id` | `INTEGER`         | NOT NULL    | —        |
| `to_user_id`   | `INTEGER`         | nullable    | —        |
| `status`       | `TEXT` (`pending` | `accepted`  | `denied` | `cancelled`) | NOT NULL | —   |
| `note`         | `TEXT`            | nullable    | —        |
| `created_at`   | `TEXT`            | nullable    | —        |
| `updated_at`   | `TEXT`            | nullable    | —        |

#### `sluggers_trade_players` (PK: `trade_id`, `player_id`)

Indexes: `idx_sluggers_trade_players_player` (player_id); `idx_sluggers_trade_players_from_team` (from_team_id); `idx_sluggers_trade_players_to_team` (to_team_id)

| Column         | Type      | Constraints | Default |
| -------------- | --------- | ----------- | ------- |
| `trade_id`     | `INTEGER` | PK          | —       |
| `player_id`    | `INTEGER` | PK          | —       |
| `from_team_id` | `INTEGER` | nullable    | —       |
| `to_team_id`   | `INTEGER` | nullable    | —       |

#### `sluggers_draft_pre_moves` (PK: `season_id`, `user_id`, `player_id`)

Indexes: `idx_sluggers_pre_moves_order` (season_id, user_id, position); `idx_sluggers_pre_moves_user` (user_id); `idx_sluggers_pre_moves_player` (player_id)

| Column      | Type      | Constraints | Default |
| ----------- | --------- | ----------- | ------- |
| `season_id` | `INTEGER` | PK          | —       |
| `user_id`   | `INTEGER` | PK          | —       |
| `player_id` | `INTEGER` | PK          | —       |
| `position`  | `INTEGER` | NOT NULL    | —       |

## 4. Verified Domain State Machines

Every high-value lifecycle state machine is declared in `Data/Machines.lean`, proved in `Proofs/StateMachines.lean`, and emitted to TypeScript (`*.machine.gen.ts`).

### Harbour Job Moderation & Ingestion

- **Owning Orb:** `do:HarbourOrbObject`
- **Governs:** `jobs.job_status`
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
- **Governs:** _logical lifecycle_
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

- **Owning Orb:** `do:InfraOrbObject`
- **Governs:** `source_policies.gear`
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

### Plow Source Health & Poll Backoff

- **Owning Orb:** `do:PlowSourceOrbObject`
- **Governs:** `plow_source_state.health_state`
- **Initial State:** `pending`

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> healthy: poll_ok
    pending --> degraded: poll_failed
    healthy --> healthy: poll_ok
    healthy --> degraded: poll_failed
    degraded --> healthy: poll_ok
    degraded --> degraded: poll_failed
    degraded --> down: give_up
    down --> healthy: poll_ok
    down --> down: poll_failed
```

### Plow Subscriber Double Opt-In Consent

- **Owning Orb:** `do:PlowOrbObject`
- **Governs:** `plow_subscribers.subscriber_state`
- **Initial State:** `pending`

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> confirmed: confirm
    pending --> confirmed: import_consent
    pending --> unsubscribed: unsubscribe
    pending --> pending: resubscribe
    confirmed --> confirmed: confirm
    confirmed --> unsubscribed: unsubscribe
    unsubscribed --> unsubscribed: unsubscribe
    unsubscribed --> pending: resubscribe
```

### Plow Campaign Delivery

- **Owning Orb:** `do:PlowOrbObject`
- **Governs:** `plow_campaigns.campaign_state`
- **Initial State:** `draft`

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> draft: edit
    draft --> sending: send
    sending --> sent: delivered
    sending --> failed: fail
    failed --> draft: retry
```

### Plow Camera Health

- **Owning Orb:** `do:CameraOrbObject`
- **Governs:** `cameras.camera_state`
- **Initial State:** `pending`

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> live: frame
    pending --> live: unchanged
    pending --> stale: failed
    live --> live: frame
    live --> live: unchanged
    live --> stale: failed
    stale --> live: frame
    stale --> stale: unchanged
    stale --> stale: failed
    stale --> offline: give_up
    offline --> live: frame
    offline --> offline: unchanged
    offline --> offline: failed
```

### Infra Error Issue Triage & Regression

- **Owning Orb:** `do:InfraOrbObject`
- **Governs:** `error_issues.status`
- **Initial State:** `open`

```mermaid
stateDiagram-v2
    [*] --> open
    open --> acknowledged: acknowledge
    open --> resolved: resolve
    open --> ignored: ignore
    open --> open: reopen
    open --> open: error_seen
    open --> open: error_seen_after_grace
    acknowledged --> acknowledged: acknowledge
    acknowledged --> resolved: resolve
    acknowledged --> ignored: ignore
    acknowledged --> open: reopen
    acknowledged --> acknowledged: error_seen
    acknowledged --> acknowledged: error_seen_after_grace
    resolved --> acknowledged: acknowledge
    resolved --> resolved: resolve
    resolved --> ignored: ignore
    resolved --> open: reopen
    resolved --> resolved: error_seen
    resolved --> open: error_seen_after_grace
    ignored --> acknowledged: acknowledge
    ignored --> resolved: resolve
    ignored --> ignored: ignore
    ignored --> open: reopen
    ignored --> ignored: error_seen
    ignored --> ignored: error_seen_after_grace
```

### Sluggers Season Lifecycle

- **Owning Orb:** `do:SluggersOrbObject`
- **Governs:** `sluggers_seasons.state`
- **Initial State:** `pre-season`

```mermaid
stateDiagram-v2
    [*] --> pre-season
    pre-season --> drafting: start_draft
    drafting --> pre-season: pause_to_preseason
    drafting --> playing: start_playing
    pre-season --> playing: start_playing
    playing --> finished: finish_season
    finished --> playing: reopen_playing
```

### Sluggers Match Lifecycle

- **Owning Orb:** `do:SluggersOrbObject`
- **Governs:** `sluggers_matches.state`
- **Initial State:** `upcoming`

```mermaid
stateDiagram-v2
    [*] --> upcoming
    upcoming --> live: start_match
    live --> upcoming: revert_upcoming
    live --> finished: finish_match
    finished --> live: reopen_live
```

### Sluggers Trade Proposal Lifecycle

- **Owning Orb:** `do:SluggersOrbObject`
- **Governs:** `sluggers_trades.status`
- **Initial State:** `pending`

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> accepted: accept
    pending --> denied: deny
    pending --> cancelled: cancel
```

## 5. Verified Orb Mutation Catalogs (40 Operations Across 3 Orbs)

### 5.1. `HarbourOrb` (`do:HarbourOrbObject` — 19 Operations)

Every mutable table in `HarbourOrb` is covered, every Zanzibar guard exists in `harbourModel`, every mutation is audited, and `audit_log` is strictly append-only.

| Operation              | Group              | Zanzibar Guard               | Tables Written                                                                       | Audited |
| ---------------------- | ------------------ | ---------------------------- | ------------------------------------------------------------------------------------ | ------- |
| `upsertEntity`         | Entities           | `entity#manage_entities`     | `entities`, `orbit_tuples`                                                           | true    |
| `deleteEntity`         | Entities           | `system#manage_entities`     | `entities`, `orbit_tuples`                                                           | true    |
| `setEntityRelation`    | Entities           | `entity#manage_entities`     | `entity_relations`, `orbit_tuples`                                                   | true    |
| `removeEntityRelation` | Entities           | `entity#manage_entities`     | `entity_relations`, `orbit_tuples`                                                   | true    |
| `upsertJob`            | Jobs               | `entity#moderator`           | `jobs`, `orbit_tuples`                                                               | true    |
| `moderateJob`          | Jobs               | `job#moderate`               | `jobs`, `imported_records`                                                           | true    |
| `deleteJob`            | Jobs               | `system#manage_jobs`         | `jobs`, `orbit_tuples`                                                               | true    |
| `upsertEvent`          | Events & News      | `entity#manage_events`       | `events`                                                                             | true    |
| `deleteEvent`          | Events & News      | `system#manage_events`       | `events`                                                                             | true    |
| `upsertNewsItem`       | Events & News      | `entity#manage_news`         | `news_items`                                                                         | true    |
| `deleteNewsItem`       | Events & News      | `system#manage_news`         | `news_items`                                                                         | true    |
| `upsertTag`            | Taxonomy           | `system#manage_entities`     | `tags`                                                                               | true    |
| `setEntityTags`        | Taxonomy           | `entity#moderator`           | `tags`, `entity_tags`, `job_tags`, `event_tags`, `news_tags`                         | true    |
| `upsertImportSource`   | Ingestion          | `system#manage_imports`      | `import_sources`                                                                     | true    |
| `recordImportRun`      | Ingestion          | `system#manage_imports`      | `import_sources`, `imported_records`, `jobs`, `events`, `news_items`, `orbit_tuples` | true    |
| `grantRole`            | Governance & ReBAC | `entity#can_grant_moderator` | `orbit_tuples`                                                                       | true    |
| `revokeRole`           | Governance & ReBAC | `entity#can_grant_moderator` | `orbit_tuples`                                                                       | true    |
| `grantCapability`      | Governance & ReBAC | `system#superadmin`          | `orbit_tuples`                                                                       | true    |
| `revokeCapability`     | Governance & ReBAC | `system#superadmin`          | `orbit_tuples`                                                                       | true    |

### 5.2. `SiteOrb (TeaCMS)` (`do:SiteOrbObject` — 11 Operations)

Every mutable table in `SiteOrb` is covered, every Zanzibar guard exists in `teacmsModel`, every mutation is audited, and `orbit_audit_log` is strictly append-only.

| Operation       | Group    | Zanzibar Guard | Tables Written                               | Audited |
| --------------- | -------- | -------------- | -------------------------------------------- | ------- |
| `savePage`      | Pages    | `site#editor`  | `site_pages`                                 | true    |
| `movePage`      | Pages    | `site#editor`  | `site_pages`                                 | true    |
| `deletePage`    | Pages    | `site#editor`  | `site_pages`                                 | true    |
| `clearPages`    | Pages    | `site#owner`   | `site_pages`                                 | true    |
| `registerAsset` | Assets   | `site#editor`  | `site_assets`                                | true    |
| `deleteAsset`   | Assets   | `site#editor`  | `site_assets`                                | true    |
| `renameAsset`   | Assets   | `site#editor`  | `site_assets`, `site_pages`, `site_settings` | true    |
| `clearAssets`   | Assets   | `site#owner`   | `site_assets`                                | true    |
| `setSetting`    | Settings | `site#owner`   | `site_settings`                              | true    |
| `upsertMember`  | Members  | `site#owner`   | `site_members`, `orbit_tuples`               | true    |
| `removeMember`  | Members  | `site#owner`   | `site_members`, `orbit_tuples`               | true    |

### 5.3. `PlowOrb` (`do:PlowOrbObject` — 10 Operations)

Every mutable `PlowOrb` table is covered, every guard exists in `plowModel`, `campaign_state` is locked to the verified machine, and every mutation except high-frequency live ingest is audited.

| Operation             | Group       | Zanzibar Guard              | Tables Written       | Audited |
| --------------------- | ----------- | --------------------------- | -------------------- | ------- |
| `ingestLiveSnapshot`  | Live        | `system#ingest_live`        | `plow_live_vehicles` | false   |
| `subscribe`           | Subscribers | `system#manage_subscribers` | `plow_subscribers`   | true    |
| `confirmSubscription` | Subscribers | `system#manage_subscribers` | `plow_subscribers`   | true    |
| `unsubscribe`         | Subscribers | `system#manage_subscribers` | `plow_subscribers`   | true    |
| `importSubscribers`   | Subscribers | `system#manage_subscribers` | `plow_subscribers`   | true    |
| `deleteSubscriber`    | Subscribers | `system#manage_subscribers` | `plow_subscribers`   | true    |
| `draftCampaign`       | Campaigns   | `system#send_campaigns`     | `plow_campaigns`     | true    |
| `sendCampaign`        | Campaigns   | `system#send_campaigns`     | `plow_campaigns`     | true    |
| `grantPlowRole`       | Access      | `system#superadmin`         | `orbit_tuples`       | true    |
| `revokePlowRole`      | Access      | `system#superadmin`         | `orbit_tuples`       | true    |

## 6. Verified Silicon Harbour Entity-Kind Access Matrix

Granting access to an entity implies a fixed capability profile determined by its kind (proven in `Proofs/Zanzibar.lean`; affiliation edges never escalate edit rights).

| Entity Kind             | Edit Self | Direct Publish | Jobs | Events | News | Affiliations | Manage Companies | Review Member Jobs | Team |
| ----------------------- | --------- | -------------- | ---- | ------ | ---- | ------------ | ---------------- | ------------------ | ---- |
| `person` (Person)       | Yes       | Yes            | No   | Yes    | No   | Yes          | No               | No                 | No   |
| `group` (Group)         | Yes       | Yes            | No   | Yes    | No   | No           | No               | No                 | Yes  |
| `company` (Company)     | Yes       | Yes            | Yes  | Yes    | No   | Yes          | Yes              | Yes                | Yes  |
| `education` (Education) | Yes       | Yes            | Yes  | Yes    | No   | Yes          | No               | No                 | Yes  |
| `umbrella` (Umbrella)   | Yes       | Yes            | Yes  | Yes    | No   | Yes          | Yes              | Yes                | Yes  |
