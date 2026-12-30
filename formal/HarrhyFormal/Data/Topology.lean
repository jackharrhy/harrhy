import OrbitFormal.Types
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Telemetry
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Fourm
import HarrhyFormal.Data.Fire
import HarrhyFormal.Data.Orbs

/-!
# Harrhy Distributed Topology, Explicit Orb → Table Ownership & Cross-SQLite References
-/

namespace HarrhyFormal.Data.Topology

open OrbitFormal

/-- Canonical R2 bucket placement for `apps/hub`.
    `vps` is the default for speed; `remote` is for large, non-realtime archives
    backed by VersityGW S3 over Tailscale (currently `newport` terrabud, movable to `stash`). -/
def hubBuckets : List BucketSpec :=
  [ { binding := "MEDIA_BUCKET", bucketName := "harrhy-media", nodeId := "r2:site_media", tier := .vps }
  , { binding := "ANDREW_MEDIA_BUCKET", bucketName := "andrew-media", nodeId := "r2:site_media", tier := .vps }
  , { binding := "LUKE_MEDIA_BUCKET", bucketName := "luke-media", nodeId := "r2:site_media", tier := .vps }
  , { binding := "PLOW_BUCKET", bucketName := "harrhy-plow", nodeId := "r2:plow_archives", tier := .vps }
  , { binding := "FOURM_BUCKET", bucketName := "harrhy-fourm", nodeId := "r2:fourm_media", tier := .vps }
  , { binding := "ARTBIN_BUCKET", bucketName := "harrhy-artbin", nodeId := "r2:artbin_media", tier := .remote }
  , { binding := "SLUGGERS_BUCKET", bucketName := "harrhy-sluggers", nodeId := "r2:sluggers_media", tier := .remote }
  ]

def remoteDefaultS3Endpoint : String := "http://100.123.66.70:3900"

/-- Non-Orb nodes; Orb nodes come from `Orbs.allOrbs`. -/
def baseNodes : List ServiceNode :=
  [ { id := "edge"
      label := "Caddy on bowring (OVH VPS, Quebec)"
      tier := .edge }
  , { id := "host:newport"
      label := "newport (home server, over Tailscale)"
      tier := .external }
  , { id := "host:stash"
      label := "stash (Synology DS920+, over Tailscale)"
      tier := .external }
  , { id := "hub", label := "Hub Worker (TeaCMS + Harbour + Auth)", tier := .app }
  , { id := "infra", label := "Infra (OTLP, traces, Orb inspector)", tier := .app }
  , { id := "hostd", label := "hostd (host stats on bowring)", tier := .app }
  , { id := "r2:site_media", label := "R2 Media Buckets (per-site + Harbour PDFs)", tier := .storage }
  , { id := "r2:telemetry_archives", label := "R2 Telemetry NDJSON.gz Archives", tier := .storage }
  , { id := "r2:plow_archives", label := "R2 Plow Archives (Positions, Camera + Radar Frames)", tier := .storage }
  , { id := "r2:fourm_media", label := "R2 4orm Member Uploads", tier := .storage }
  , { id := "r2:artbin_media", label := "R2 Artbin Game Asset Archive", tier := .storage }
  , { id := "r2:sluggers_media", label := "R2 Sluggers League Assets (Fonts & Portraits)", tier := .storage }
  , { id := "atproto:pds", label := "ATProto PDS & Spaces (DIDs + Public/Private Records)", tier := .external }
  , { id := "ext:blocklists", label := "IP Blocklists (Spamhaus DROP, FireHOL level1)", tier := .external }
  , { id := "ext:nightmail", label := "nightmail.dev (Magic Links & Newsletters)", tier := .external }
  , { id := "ext:plow_avl", label := "Municipal & Provincial Plow AVL Feeds", tier := .external }
  , { id := "ext:nl511", label := "511 NL / gov.nl.ca Highway Cameras", tier := .external }
  , { id := "ext:ntv", label := "NTV Webcams (ntvplus.ca)", tier := .external }
  , { id := "ext:eccc", label := "Environment and Climate Change Canada (GeoMet, MSC API)", tier := .external }
  , { id := "ext:nlpower", label := "Newfoundland Power Outage Map (ArcGIS)", tier := .external }
  , { id := "ext:metrobus", label := "Metrobus FleetView & GTFS", tier := .external }
  , { id := "ext:closures", label := "NL Schools status page, town and MUN news feeds", tier := .external }
  , { id := "ext:stjohns_gis", label := "City of St. John's GIS (Street Priority, Snow Removal)", tier := .external }
  , { id := "ext:marine", label := "CHS IWLS Tides & SmartAtlantic ERDDAP Buoys", tier := .external }
  , { id := "ext:pub_nl", label := "NL Public Utilities Board (Regulated Fuel Prices)", tier := .external }
  , { id := "ext:stjohns_council", label := "City of St. John's eSCRIBE Council Calendar", tier := .external }
  , { id := "ext:gov_nl", label := "Service NL Public Food Inspections", tier := .external }
  , { id := "ext:aws", label := "AWS STS (OIDC), CloudWatch Billing & aws.harrhy.xyz Canary", tier := .external }
  ]

/-- Explicit mapping of which Durable Object Orb owns which SQLite tables.
    Used by `Semantics/Topology.lean` so `crossDbRefsValid` actually verifies ownership! -/
def orbTableOwnership : List (String × List TableSpec) :=
  Orbs.allOrbs.map fun o => (o.nodeId, o.tables)

def baseEdges : List ServiceEdge :=
  [ { fromId := "edge", toId := "hub", protocol := "http", label := "SSR, API, RSS, MCP, Cap'n Web WS" }
  , { fromId := "edge", toId := "infra", protocol := "http", label := "Infra UI, OTLP /v1/logs, Cap'n Web WS" }
  , { fromId := "edge", toId := "host:newport", protocol := "tailscale", label := "Proxied side apps" }
  , { fromId := "hostd", toId := "infra", protocol := "http", label := "Host stats every 30s" }
  , { fromId := "hostd", toId := "host:newport", protocol := "tailscale", label := "Ping & HTTP probe" }
  , { fromId := "hostd", toId := "host:stash", protocol := "tailscale", label := "Ping & HTTP probe" }
  , { fromId := "hub", toId := "do:SiteOrbObject", protocol := "do_rpc", label := "TeaCMS pages, assets, members" }
  , { fromId := "hub", toId := "do:ContactFormOrbObject", protocol := "do_rpc", label := "Contact submissions" }
  , { fromId := "hub", toId := "do:RefBoardOrbObject", protocol := "do_rpc", label := "Reference boards & link previews" }
  , { fromId := "hub", toId := "do:SlidesOrbObject", protocol := "do_rpc", label := "Slide decks & live playback" }
  , { fromId := "hub", toId := "do:LettersOrbObject", protocol := "do_rpc", label := "Letters inbox & published issues" }
  , { fromId := "hub", toId := "do:GuestbookOrbObject", protocol := "do_rpc", label := "Guestbook entries" }
  , { fromId := "hub", toId := "do:HarbourOrbObject", protocol := "do_rpc", label := "Jobs, entities, events, news, ReBAC, audit" }
  , { fromId := "hub", toId := "do:AuthStoreOrbObject", protocol := "do_rpc", label := "Sessions, invite magic links, DID map" }
  , { fromId := "hub", toId := "r2:site_media", protocol := "r2", label := "Site uploads, logos, job PDFs, covers" }
  , { fromId := "hub", toId := "atproto:pds", protocol := "atproto", label := "OAuth, public blog sync, Spaces mirror" }
  , { fromId := "hub", toId := "ext:nightmail", protocol := "nightmail", label := "Transactional magic-link emails" }
  , { fromId := "hub", toId := "infra", protocol := "otlp", label := "Wide-event OTLP logs & spans" }
  , { fromId := "hub", toId := "do:PlowOrbObject", protocol := "do_rpc", label := "Live board WS, subscribers, campaigns" }
  , { fromId := "hub", toId := "do:PlowSourceOrbObject", protocol := "do_rpc", label := "Coverage & source health queries" }
  , { fromId := "do:PlowSourceOrbObject", toId := "ext:plow_avl", protocol := "http", label := "Alarm-driven AVL polling" }
  , { fromId := "do:PlowSourceOrbObject", toId := "do:PlowOrbObject", protocol := "do_rpc", label := "Live snapshot push" }
  , { fromId := "do:PlowSourceOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Daily gzipped NDJSON position archives" }
  , { fromId := "do:PlowOrbObject", toId := "ext:nightmail", protocol := "nightmail", label := "Double opt-in confirmations & campaigns" }
  , { fromId := "hub", toId := "do:CameraOrbObject", protocol := "do_rpc", label := "Camera list, frames, coverage" }
  , { fromId := "do:CameraOrbObject", toId := "ext:nl511", protocol := "http", label := "Camera registry & still polling" }
  , { fromId := "do:CameraOrbObject", toId := "ext:ntv", protocol := "http", label := "Webcam registry & HLS keyframe polling" }
  , { fromId := "do:CameraOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Camera frame archive" }
  , { fromId := "r2:plow_archives", toId := "host:newport", protocol := "s3", label := "Cold camera frames tiered to VersityGW on terrabud" }
  , { fromId := "hub", toId := "do:WeatherOrbObject", protocol := "do_rpc", label := "Radar frames, warnings, conditions" }
  , { fromId := "do:WeatherOrbObject", toId := "ext:eccc", protocol := "http", label := "Radar WMS, alerts & SWOB polling" }
  , { fromId := "do:WeatherOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Radar frame archive" }
  , { fromId := "hub", toId := "do:StreetsOrbObject", protocol := "do_rpc", label := "Street priority, time since plowed, snow removal" }
  , { fromId := "do:StreetsOrbObject", toId := "ext:stjohns_gis", protocol := "http", label := "Street layer & snow-removal polling" }
  , { fromId := "do:StreetsOrbObject", toId := "do:PlowSourceOrbObject", protocol := "do_rpc", label := "Reads St. John's plow trails" }
  , { fromId := "hub", toId := "do:ListsOrbObject", protocol := "do_rpc", label := "Lists, double opt-in subscriptions, campaigns" }
  , { fromId := "do:ListsOrbObject", toId := "ext:nightmail", protocol := "nightmail", label := "Confirmations & campaign sends" }
  , { fromId := "hub", toId := "do:FireOrbObject", protocol := "do_rpc", label := "Firewall table refresh, hit counts & tripwire bans" }
  , { fromId := "do:FireOrbObject", toId := "ext:blocklists", protocol := "http", label := "Blocklist feed fetch" }
  , { fromId := "hub", toId := "do:PowerOrbObject", protocol := "do_rpc", label := "Current outages & outage history" }
  , { fromId := "do:PowerOrbObject", toId := "ext:nlpower", protocol := "http", label := "Outage & area polling" }
  , { fromId := "hub", toId := "do:ClosuresOrbObject", protocol := "do_rpc", label := "Closures & notices" }
  , { fromId := "do:ClosuresOrbObject", toId := "ext:closures", protocol := "http", label := "School status & news feed polling" }
  , { fromId := "hub", toId := "do:TransitOrbObject", protocol := "do_rpc", label := "Live buses, routes & lateness" }
  , { fromId := "do:TransitOrbObject", toId := "ext:metrobus", protocol := "http", label := "FleetView & GTFS polling" }
  , { fromId := "do:TransitOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Daily gzipped NDJSON bus position archives" }
  , { fromId := "hub", toId := "do:MarineOrbObject", protocol := "do_rpc", label := "Harbour tides & SmartAtlantic ocean buoys" }
  , { fromId := "do:MarineOrbObject", toId := "ext:marine", protocol := "http", label := "CHS IWLS & SmartAtlantic ERDDAP polling" }
  , { fromId := "do:MarineOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Daily gzipped NDJSON tide & buoy archives" }
  , { fromId := "hub", toId := "do:FuelOrbObject", protocol := "do_rpc", label := "NL PUB regulated fuel prices & history" }
  , { fromId := "do:FuelOrbObject", toId := "ext:pub_nl", protocol := "http", label := "PUB fuel price polling" }
  , { fromId := "hub", toId := "do:CouncilOrbObject", protocol := "do_rpc", label := "St. John's City Council meetings & agendas" }
  , { fromId := "do:CouncilOrbObject", toId := "ext:stjohns_council", protocol := "http", label := "eSCRIBE meeting calendar polling" }
  , { fromId := "hub", toId := "do:FoodOrbObject", protocol := "do_rpc", label := "Service NL food premises inspections" }
  , { fromId := "do:FoodOrbObject", toId := "ext:gov_nl", protocol := "http", label := "Service NL inspection listing polling" }
  , { fromId := "hub", toId := "do:RoadsOrbObject", protocol := "do_rpc", label := "511 NL road conditions & events with span history" }
  , { fromId := "do:RoadsOrbObject", toId := "ext:nl511", protocol := "http", label := "511 NL winter roads & events polling" }
  , { fromId := "hub", toId := "do:FerriesOrbObject", protocol := "do_rpc", label := "511 NL provincial ferry statuses & history" }
  , { fromId := "do:FerriesOrbObject", toId := "ext:nl511", protocol := "http", label := "511 NL ferry terminals polling" }
  , { fromId := "hub", toId := "do:FourmOrbObject", protocol := "do_rpc", label := "Members, profiles, pages, forum, chat, invites" }
  , { fromId := "hub", toId := "do:ArtbinOrbObject", protocol := "do_rpc", label := "Artbin folders, assets, tags & search" }
  , { fromId := "hub", toId := "do:AwsOrbObject", protocol := "do_rpc", label := "AWS spend snapshots, alerts & Lambda canary" }
  , { fromId := "hub", toId := "do:SluggersDirectoryOrbObject", protocol := "do_rpc", label := "League directory, memberships & invite codes" }
  , { fromId := "hub", toId := "do:SluggersOrbObject", protocol := "do_rpc", label := "Per-league Sluggers archive, rosters, box scores & chemistry" }
  , { fromId := "do:AwsOrbObject", toId := "ext:aws", protocol := "http", label := "Keyless OIDC STS, CloudWatch Billing & canary polling" }
  , { fromId := "do:AwsOrbObject", toId := "ext:nightmail", protocol := "nightmail", label := "AWS spend-spike email alerts" }
  , { fromId := "do:AwsOrbObject", toId := "infra", protocol := "http", label := "Push live AWS spend samples to /v1/cloud/spend" }
  , { fromId := "hub", toId := "r2:artbin_media", protocol := "r2", label := "Artbin asset uploads & previews" }
  , { fromId := "r2:artbin_media", toId := "host:newport", protocol := "s3", label := "VersityGW on terrabud over Tailscale (cached on VPS)" }
  , { fromId := "hub", toId := "r2:sluggers_media", protocol := "r2", label := "Sluggers fonts, Mii portraits & team logos" }
  , { fromId := "r2:sluggers_media", toId := "host:newport", protocol := "s3", label := "VersityGW on terrabud over Tailscale (cached on VPS)" }
  , { fromId := "hub", toId := "r2:fourm_media", protocol := "r2", label := "4orm member media uploads" }
  , { fromId := "infra", toId := "do:InfraOrbObject", protocol := "do_rpc", label := "Hot SQLite ingest, rollups, policies" }
  , { fromId := "infra", toId := "hub", protocol := "inspect", label := "Read-only Orb inspection (untraced, operator only)" }
  , { fromId := "do:InfraOrbObject", toId := "r2:telemetry_archives", protocol := "r2", label := "Hourly gzipped NDJSON archival" }
  ]

def orbNode (o : OrbSpec) : ServiceNode :=
  { id := o.nodeId, label := o.label, tier := .orb, sqliteScope := some o.sqliteScope }

def harrhyNodes : List ServiceNode := baseNodes ++ Orbs.allOrbs.map orbNode

/-- `PlowOrb`'s watchdog alarm calls `start()` on each of these. -/
def watchdogEdges : List ServiceEdge :=
  Orbs.watchdogOrbs.map fun o =>
    { fromId := "do:PlowOrbObject", toId := o.nodeId, protocol := "do_rpc", label := "Watchdog arms its alarm" }

def harrhyEdges : List ServiceEdge := baseEdges ++ watchdogEdges

def harrhyCrossDbRefs : List CrossDbRef :=
  [ { fromOrb := "do:InfraOrbObject", fromTable := "telemetry_events", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Links wide events to a TeaCMS site" }
  , { fromOrb := "do:InfraOrbObject", fromTable := "analytics_hourly", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Hourly pageview/vital rollup per site" }
  , { fromOrb := "do:InfraOrbObject", fromTable := "analytics_daily_totals", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Daily unique visitor totals per site" }
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_members", fromCol := "did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID (did:plc:...)", note := "Site RBAC member identity" }
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_pages", fromCol := "published_uri"
      toNodeId := "atproto:pds", toDetail := "at:// public record URI", note := "Mirrored public blog entry" }
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_pages", fromCol := "space_uri"
      toNodeId := "atproto:pds", toDetail := "ATProto Space private record URI", note := "Mirrored private draft" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "orbit_tuples", fromCol := "subject_id"
      toNodeId := "atproto:pds", toDetail := "ATProto DID (when subject_type='did')", note := "Mini-Zanzibar principal identity" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "audit_log", fromCol := "actor_did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Moderation & mutation actor trail" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "entity_relations", fromCol := "verified_by"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Who verified an entity relation" }
  , { fromOrb := "do:InfraOrbObject", fromTable := "telemetry_events", fromCol := "actor_did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Request actor correlation in traces" }
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_assets", fromCol := "r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Uploaded TeaCMS site asset" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "entities", fromCol := "entity_logo_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Entity logo or avatar image" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "jobs", fromCol := "pdf_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Manually uploaded job description PDF" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "events", fromCol := "cover_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Event cover image" }
  , { fromOrb := "do:InfraOrbObject", fromTable := "telemetry_archives", fromCol := "key"
      toNodeId := "r2:telemetry_archives", toDetail := "R2 NDJSON.gz object key", note := "Archived wide-event batch" }
  , { fromOrb := "do:PlowSourceOrbObject", fromTable := "plow_archives", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 NDJSON.gz object key", note := "Archived day of plow positions" }
  , { fromOrb := "do:CameraOrbObject", fromTable := "camera_frames", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 JPEG or H.264 object key", note := "Archived camera frame" }
  , { fromOrb := "do:WeatherOrbObject", fromTable := "weather_frames", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 PNG object key", note := "Archived radar frame" }
  , { fromOrb := "do:MarineOrbObject", fromTable := "marine_archives", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 NDJSON.gz object key", note := "Archived day of tide or buoy observations" }
  , { fromOrb := "do:TransitOrbObject", fromTable := "bus_archives", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 NDJSON.gz object key", note := "Archived day of bus positions" }
  , { fromOrb := "do:StreetsOrbObject", fromTable := "street_passes", fromCol := "vehicle_id"
      toNodeId := "do:PlowSourceOrbObject", toDetail := "Vehicle id in source `st_johns`", note := "The plow that passed" }
  , { fromOrb := "do:PlowOrbObject", fromTable := "plow_live_vehicles", fromCol := "source_id"
      toNodeId := "do:PlowSourceOrbObject", toDetail := "DO instance key (sourceId)", note := "Live vehicle pushed by its source poller" }
  , { fromOrb := "do:PlowOrbObject", fromTable := "plow_subscribers", fromCol := "nightmail_contact_id"
      toNodeId := "ext:nightmail", toDetail := "Nightmail contact id", note := "Confirmed subscriber mirrored to the Nightmail list" }
  , { fromOrb := "do:PlowOrbObject", fromTable := "plow_campaigns", fromCol := "nightmail_campaign_id"
      toNodeId := "ext:nightmail", toDetail := "Nightmail campaign id", note := "Campaign delivered by Nightmail" }
  , { fromOrb := "do:PlowOrbObject", fromTable := "orbit_tuples", fromCol := "subject_id"
      toNodeId := "atproto:pds", toDetail := "ATProto DID (when subject_type='did')", note := "Plow owner & delegate identity" }
  , { fromOrb := "do:FourmOrbObject", fromTable := "fourm_users", fromCol := "did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID (did:plc:...)", note := "4orm member identity via auth.harrhy.xyz" }
  , { fromOrb := "do:FourmOrbObject", fromTable := "fourm_media", fromCol := "storage_path"
      toNodeId := "r2:fourm_media", toDetail := "R2 object key", note := "Uploaded 4orm member media asset" }
  , { fromOrb := "do:ArtbinOrbObject", fromTable := "artbin_files", fromCol := "path"
      toNodeId := "r2:artbin_media", toDetail := "R2 / Remote VersityGW object key", note := "Uploaded Artbin game asset blob" }
  ]

end HarrhyFormal.Data.Topology
