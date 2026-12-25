import HarrhyFormal.Data.Types
import HarrhyFormal.Data.Orbit
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Telemetry
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Fourm
import HarrhyFormal.Data.Fire

/-!
# Harrhy Distributed Topology, Explicit Orb → Table Ownership & Cross-SQLite References
-/

namespace HarrhyFormal.Data.Topology

def harrhyNodes : List ServiceNode :=
  [ { id := "edge", label := "Cloudflare / Caddy Edge", tier := .edge }
  , { id := "hub", label := "Hub Worker (TeaCMS + Harbour + Auth)", tier := .app }
  , { id := "telemetry", label := "Telemetry Worker (OTLP + Studio)", tier := .app }
  , { id := "do:SiteOrbObject", label := "SiteOrb (TeaCMS)", tier := .orb, sqliteScope := some "per-site DO SQLite" }
  , { id := "do:ContactFormOrbObject", label := "ContactFormOrb", tier := .orb, sqliteScope := some "per-site plugin DO SQLite" }
  , { id := "do:GuestbookOrbObject", label := "GuestbookOrb", tier := .orb, sqliteScope := some "per-site plugin DO SQLite" }
  , { id := "do:HarbourOrbObject", label := "HarbourOrb (Silicon Harbour)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:AuthStoreOrbObject", label := "AuthStoreOrb (OAuth + Magic Links)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:TelemetryOrbObject", label := "TelemetryOrb", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:PlowOrbObject", label := "PlowOrb (Live Board, Subscribers, Campaigns)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:PlowSourceOrbObject", label := "PlowSourceOrb (AVL Poller + Positions)", tier := .orb, sqliteScope := some "per-source DO SQLite" }
  , { id := "do:PlowCameraOrbObject", label := "PlowCameraOrb (Cameras, Frames, Plow Sightings)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:PlowWeatherOrbObject", label := "PlowWeatherOrb (Radar Frames, Warnings, Observations)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:PlowStreetsOrbObject", label := "PlowStreetsOrb (Street Priority, Plow Passes, Snow Removal)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:FireOrbObject", label := "FireOrb (Blocklists, Tripwire Bans, Allow List)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:PlowPowerOrbObject", label := "PlowPowerOrb (Power Outages + History)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:PlowTransitOrbObject", label := "PlowTransitOrb (Metrobus Positions + History)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:PlowClosuresOrbObject", label := "PlowClosuresOrb (School Closures + Town Notices)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:FourmOrbObject", label := "FourmOrb (4orm Community Forum, Profiles, Chat)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "r2:site_media", label := "R2 Media Buckets (per-site + Harbour PDFs)", tier := .storage }
  , { id := "r2:telemetry_archives", label := "R2 Telemetry NDJSON.gz Archives", tier := .storage }
  , { id := "r2:plow_archives", label := "R2 Plow Archives (Positions, Camera + Radar Frames)", tier := .storage }
  , { id := "r2:fourm_media", label := "R2 4orm Member Uploads", tier := .storage }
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
  ]

/-- Explicit mapping of which Durable Object Orb owns which SQLite tables.
    Used by `Semantics/Topology.lean` so `crossDbRefsValid` actually verifies ownership! -/
def orbTableOwnership : List (String × List TableSpec) :=
  [ ("do:SiteOrbObject", TeaCMS.siteTableSpecs)
  , ("do:ContactFormOrbObject", [TeaCMS.contactSubmissionsSpec])
  , ("do:GuestbookOrbObject", [TeaCMS.guestbookEntriesSpec])
  , ("do:HarbourOrbObject", Harbour.tableSpecs ++ Orbit.tableSpecs)
  , ("do:TelemetryOrbObject", Telemetry.tableSpecs)
  , ("do:PlowOrbObject", Plow.tableSpecs ++ Orbit.tableSpecs)
  , ("do:PlowSourceOrbObject", Plow.sourceTableSpecs)
  , ("do:PlowCameraOrbObject", Plow.cameraTableSpecs)
  , ("do:PlowWeatherOrbObject", Plow.weatherTableSpecs)
  , ("do:PlowStreetsOrbObject", Plow.streetsTableSpecs)
  , ("do:PlowPowerOrbObject", Plow.powerTableSpecs)
  , ("do:PlowClosuresOrbObject", Plow.closuresTableSpecs)
  , ("do:PlowTransitOrbObject", Plow.transitTableSpecs)
  , ("do:FourmOrbObject", Fourm.tableSpecs ++ Orbit.tableSpecs)
  , ("do:FireOrbObject", Fire.tableSpecs)
  ]

def harrhyEdges : List ServiceEdge :=
  [ { fromId := "edge", toId := "hub", protocol := "http", label := "SSR, API, RSS, MCP, Cap'n Web WS" }
  , { fromId := "edge", toId := "telemetry", protocol := "http", label := "Studio UI, OTLP /v1/logs, Cap'n Web WS" }
  , { fromId := "hub", toId := "do:SiteOrbObject", protocol := "do_rpc", label := "TeaCMS pages, assets, members" }
  , { fromId := "hub", toId := "do:ContactFormOrbObject", protocol := "do_rpc", label := "Contact submissions" }
  , { fromId := "hub", toId := "do:GuestbookOrbObject", protocol := "do_rpc", label := "Guestbook entries" }
  , { fromId := "hub", toId := "do:HarbourOrbObject", protocol := "do_rpc", label := "Jobs, entities, events, news, ReBAC, audit" }
  , { fromId := "hub", toId := "do:AuthStoreOrbObject", protocol := "do_rpc", label := "Sessions, invite magic links, DID map" }
  , { fromId := "hub", toId := "r2:site_media", protocol := "r2", label := "Site uploads, logos, job PDFs, covers" }
  , { fromId := "hub", toId := "atproto:pds", protocol := "atproto", label := "OAuth, public blog sync, Spaces mirror" }
  , { fromId := "hub", toId := "ext:nightmail", protocol := "nightmail", label := "Transactional magic-link emails" }
  , { fromId := "hub", toId := "telemetry", protocol := "otlp", label := "Wide-event OTLP logs & spans" }
  , { fromId := "hub", toId := "do:PlowOrbObject", protocol := "do_rpc", label := "Live board WS, subscribers, campaigns" }
  , { fromId := "hub", toId := "do:PlowSourceOrbObject", protocol := "do_rpc", label := "Coverage & source health queries" }
  , { fromId := "do:PlowSourceOrbObject", toId := "ext:plow_avl", protocol := "http", label := "Alarm-driven AVL polling" }
  , { fromId := "do:PlowSourceOrbObject", toId := "do:PlowOrbObject", protocol := "do_rpc", label := "Live snapshot push" }
  , { fromId := "do:PlowSourceOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Daily gzipped NDJSON position archives" }
  , { fromId := "do:PlowOrbObject", toId := "ext:nightmail", protocol := "nightmail", label := "Double opt-in confirmations & campaigns" }
  , { fromId := "hub", toId := "do:PlowCameraOrbObject", protocol := "do_rpc", label := "Camera list, frames, sightings" }
  , { fromId := "do:PlowCameraOrbObject", toId := "ext:nl511", protocol := "http", label := "Camera registry & still polling" }
  , { fromId := "do:PlowCameraOrbObject", toId := "ext:ntv", protocol := "http", label := "Webcam registry" }
  , { fromId := "do:PlowCameraOrbObject", toId := "do:PlowOrbObject", protocol := "do_rpc", label := "Live board for plow sightings" }
  , { fromId := "do:PlowCameraOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Camera frame archive" }
  , { fromId := "hub", toId := "do:PlowWeatherOrbObject", protocol := "do_rpc", label := "Radar frames, warnings, conditions" }
  , { fromId := "do:PlowWeatherOrbObject", toId := "ext:eccc", protocol := "http", label := "Radar WMS, alerts & SWOB polling" }
  , { fromId := "do:PlowWeatherOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Radar frame archive" }
  , { fromId := "do:PlowOrbObject", toId := "do:PlowWeatherOrbObject", protocol := "do_rpc", label := "Watchdog arms the weather poller" }
  , { fromId := "hub", toId := "do:PlowStreetsOrbObject", protocol := "do_rpc", label := "Street priority, time since plowed, snow removal" }
  , { fromId := "do:PlowStreetsOrbObject", toId := "ext:stjohns_gis", protocol := "http", label := "Street layer & snow-removal polling" }
  , { fromId := "do:PlowStreetsOrbObject", toId := "do:PlowSourceOrbObject", protocol := "do_rpc", label := "Reads St. John's plow trails" }
  , { fromId := "do:PlowOrbObject", toId := "do:PlowStreetsOrbObject", protocol := "do_rpc", label := "Watchdog arms the streets matcher" }
  , { fromId := "hub", toId := "do:FireOrbObject", protocol := "do_rpc", label := "Firewall table refresh, hit counts & tripwire bans" }
  , { fromId := "do:FireOrbObject", toId := "ext:blocklists", protocol := "http", label := "Blocklist feed fetch" }
  , { fromId := "hub", toId := "do:PlowPowerOrbObject", protocol := "do_rpc", label := "Current outages & outage history" }
  , { fromId := "do:PlowPowerOrbObject", toId := "ext:nlpower", protocol := "http", label := "Outage & area polling" }
  , { fromId := "do:PlowOrbObject", toId := "do:PlowPowerOrbObject", protocol := "do_rpc", label := "Watchdog arms the power poller" }
  , { fromId := "hub", toId := "do:PlowClosuresOrbObject", protocol := "do_rpc", label := "Closures & notices" }
  , { fromId := "do:PlowClosuresOrbObject", toId := "ext:closures", protocol := "http", label := "School status & news feed polling" }
  , { fromId := "do:PlowOrbObject", toId := "do:PlowClosuresOrbObject", protocol := "do_rpc", label := "Watchdog arms the closures poller" }
  , { fromId := "hub", toId := "do:PlowTransitOrbObject", protocol := "do_rpc", label := "Live buses, routes & lateness" }
  , { fromId := "do:PlowTransitOrbObject", toId := "ext:metrobus", protocol := "http", label := "FleetView & GTFS polling" }
  , { fromId := "do:PlowTransitOrbObject", toId := "r2:plow_archives", protocol := "r2", label := "Daily gzipped NDJSON bus position archives" }
  , { fromId := "do:PlowOrbObject", toId := "do:PlowTransitOrbObject", protocol := "do_rpc", label := "Watchdog arms the transit poller" }
  , { fromId := "hub", toId := "do:FourmOrbObject", protocol := "do_rpc", label := "Members, profiles, pages, forum, chat, invites" }
  , { fromId := "hub", toId := "r2:fourm_media", protocol := "r2", label := "4orm member media uploads" }
  , { fromId := "telemetry", toId := "do:TelemetryOrbObject", protocol := "do_rpc", label := "Hot SQLite ingest, rollups, policies" }
  , { fromId := "do:TelemetryOrbObject", toId := "r2:telemetry_archives", protocol := "r2", label := "Hourly gzipped NDJSON archival" }
  ]

def harrhyCrossDbRefs : List CrossDbRef :=
  [ { fromOrb := "do:TelemetryOrbObject", fromTable := "telemetry_events", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Links wide events to a TeaCMS site" }
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "analytics_hourly", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Hourly pageview/vital rollup per site" }
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "analytics_daily_totals", fromCol := "site_id"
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
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "telemetry_events", fromCol := "actor_did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Request actor correlation in traces" }
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_assets", fromCol := "r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Uploaded TeaCMS site asset" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "entities", fromCol := "entity_logo_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Entity logo or avatar image" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "jobs", fromCol := "pdf_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Manually uploaded job description PDF" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "events", fromCol := "cover_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Event cover image" }
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "telemetry_archives", fromCol := "key"
      toNodeId := "r2:telemetry_archives", toDetail := "R2 NDJSON.gz object key", note := "Archived wide-event batch" }
  , { fromOrb := "do:PlowSourceOrbObject", fromTable := "plow_archives", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 NDJSON.gz object key", note := "Archived day of plow positions" }
  , { fromOrb := "do:PlowCameraOrbObject", fromTable := "plow_camera_frames", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 JPEG object key", note := "Archived camera frame" }
  , { fromOrb := "do:PlowWeatherOrbObject", fromTable := "plow_weather_frames", fromCol := "r2_key"
      toNodeId := "r2:plow_archives", toDetail := "R2 PNG object key", note := "Archived radar frame" }
  , { fromOrb := "do:PlowStreetsOrbObject", fromTable := "plow_street_passes", fromCol := "vehicle_id"
      toNodeId := "do:PlowSourceOrbObject", toDetail := "Vehicle id in source `st_johns`", note := "The plow that passed" }
  , { fromOrb := "do:PlowCameraOrbObject", fromTable := "plow_camera_sightings", fromCol := "source_id"
      toNodeId := "do:PlowSourceOrbObject", toDetail := "DO instance key (sourceId)", note := "Which fleet the sighted plow belongs to" }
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
  ]

end HarrhyFormal.Data.Topology
