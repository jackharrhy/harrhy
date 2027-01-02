import OrbitFormal.Types
import OrbitFormal.Orbit
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Telemetry
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Fourm
import HarrhyFormal.Data.Lists
import HarrhyFormal.Data.World
import HarrhyFormal.Data.Fire
import HarrhyFormal.Data.Artbin
import HarrhyFormal.Data.Aws
import HarrhyFormal.Data.Sluggers
import HarrhyFormal.Data.Cameras
import HarrhyFormal.Data.Weather
import HarrhyFormal.Data.Streets
import HarrhyFormal.Data.Power
import HarrhyFormal.Data.Closures
import HarrhyFormal.Data.Transit
import HarrhyFormal.Data.Marine
import HarrhyFormal.Data.Fuel
import HarrhyFormal.Data.Council
import HarrhyFormal.Data.Food
import HarrhyFormal.Data.Roads
import HarrhyFormal.Data.Ferries

/-!
# Every Orb, Declared Once

Adding an Orb means one entry here, its tables in its data module, its store,
and its routes. Topology, ownership, BCNF coverage, the hub's DO bindings and
stub getters (`orb-bindings.gen.ts`), the watchdog list, and scheduled Orb
job cadences (`orb-specs.gen.ts`) all follow from `allOrbs`.
-/

namespace HarrhyFormal.Data.Orbs

open OrbitFormal

private def minute : Nat := 60000
private def hour : Nat := 60 * minute
private def day : Nat := 24 * hour

def allOrbs : List OrbSpec :=
  [ { nodeId := "do:SiteOrbObject", telemetryId := "site", label := "SiteOrb (TeaCMS)"
      className := "SiteOrbObject", binding := "SITE_ORBS", worker := "hub", tsModule := "./orbs/site-orb.ts"
      instancing := .custom, sqliteScope := "per-site DO SQLite"
      cliCommand := some "teacms", cliAliases := ["site"]
      doc := "Stores a TeaCMS site's Markdown pages, visibility state, chrome settings, and R2 asset metadata with multiplayer Yjs sync."
      tables := TeaCMS.siteTableSpecs
      relations := TeaCMS.siteRelations }
  , { nodeId := "do:ContactFormOrbObject", telemetryId := "plugin.contact-form", pluginId := some "contact-form", label := "ContactFormOrb"
      className := "PluginOrbObject", binding := "PLUGIN_ORBS", worker := "hub", tsModule := "./orbs/plugin-orb.ts"
      instancing := .custom, sqliteScope := "per-site plugin DO SQLite"
      doc := "Collects and moderates per-site contact form submissions behind TeaCMS plugin access rules."
      tables := [TeaCMS.contactSubmissionsSpec] }
  , { nodeId := "do:GuestbookOrbObject", telemetryId := "plugin.guestbook", pluginId := some "guestbook", label := "GuestbookOrb"
      className := "PluginOrbObject", binding := "PLUGIN_ORBS", worker := "hub", tsModule := "./orbs/plugin-orb.ts"
      instancing := .custom, sqliteScope := "per-site plugin DO SQLite"
      doc := "Stores and moderates per-site guestbook entries signed by visitors."
      tables := [TeaCMS.guestbookEntriesSpec] }
  , { nodeId := "do:RefBoardOrbObject", telemetryId := "plugin.ref", pluginId := some "ref", label := "RefBoardOrb (Reference Boards, Link Previews)"
      className := "PluginOrbObject", binding := "PLUGIN_ORBS", worker := "hub", tsModule := "./orbs/plugin-orb.ts"
      instancing := .custom, sqliteScope := "per-site plugin DO SQLite"
      doc := "Persists JSON Canvas 1.0 reference boards, nodes, edges, and fetched OpenGraph link previews."
      tables := TeaCMS.refTableSpecs
      relations := TeaCMS.refRelations }
  , { nodeId := "do:SlidesOrbObject", telemetryId := "plugin.slides", pluginId := some "slides", label := "SlidesOrb (Live Presentation Decks)"
      className := "PluginOrbObject", binding := "PLUGIN_ORBS", worker := "hub", tsModule := "./orbs/plugin-orb.ts"
      instancing := .custom, sqliteScope := "per-site plugin DO SQLite"
      doc := "Stores per-site presentation decks (draft, published snapshot, and live presenter playback cursor)."
      tables := TeaCMS.slidesTableSpecs }
  , { nodeId := "do:LettersOrbObject", telemetryId := "plugin.letters", pluginId := some "letters", label := "LettersOrb (Letters Inbox & Published Issues)"
      className := "PluginOrbObject", binding := "PLUGIN_ORBS", worker := "hub", tsModule := "./orbs/plugin-orb.ts"
      instancing := .custom, sqliteScope := "per-site plugin DO SQLite"
      doc := "Stores reader correspondence submissions, private editorial inbox, and published grouped replies."
      tables := TeaCMS.lettersTableSpecs
      relations := TeaCMS.lettersRelations }
  , { nodeId := "do:AuthStoreOrbObject", telemetryId := "auth", label := "AuthStoreOrb (OAuth + Magic Links)"
      className := "AuthStoreOrbObject", binding := "AUTH_STORE", worker := "hub", tsModule := "./orbs/auth-store-orb.ts"
      instancing := .singleton "default", stubFn := some "getAuthStoreStub"
      sqliteScope := "singleton DO KV", callable := false
      doc := "Holds ATProto OAuth transactions, PKCE state, and magic-link tokens in Durable Object KV (intentionally non-callable over RPC)." }
  , { nodeId := "do:HarbourOrbObject", telemetryId := "harbour", label := "HarbourOrb (Silicon Harbour)"
      className := "HarbourOrbObject", binding := "HARBOUR_ORBS", worker := "hub", tsModule := "./orbs/harbour/index.ts"
      instancing := .singleton "singleton", stubFn := some "getHarbourOrbStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Canonical Silicon Harbour directory, job board, events, news, ATS scrapers, Zanzibar ReBAC portals, and append-only audit log."
      tables := Harbour.tableSpecs ++ Orbit.tableSpecs
      relations := Harbour.relations ++ Orbit.relations
      schedule := .custom }
  , { nodeId := "do:InfraOrbObject", telemetryId := "infra", label := "InfraOrb"
      className := "InfraOrbObject", binding := "INFRA_ORBS", worker := "infra"
      tsModule := "./orb.ts", instancing := .singleton "default", sqliteScope := "singleton DO SQLite"
      doc := "Ingests OTLP wide events, traces, privacy-first analytics, hostd metrics, and budget gears, archiving NDJSON batches to R2."
      tables := Telemetry.tableSpecs, relations := Telemetry.relations
      schedule := .custom }
  , { nodeId := "do:PlowOrbObject", telemetryId := "plow", label := "PlowOrb (Live Board, Subscribers, Campaigns)"
      className := "PlowOrbObject", binding := "PLOW_ORBS", worker := "hub", tsModule := "./orbs/plow/index.ts"
      instancing := .singleton "plow", stubFn := some "getPlowOrbStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Aggregates live Newfoundland snowplow positions across PlowSourceOrbs, coordinates watchdog alarms, and manages access/audit state."
      tables := Plow.tableSpecs ++ Orbit.tableSpecs
      relations := Plow.relations ++ Orbit.relations
      schedule := .custom }
  , { nodeId := "do:PlowSourceOrbObject", telemetryId := "plow_source", label := "PlowSourceOrb (AVL Poller + Positions)"
      className := "PlowSourceOrbObject", binding := "PLOW_SOURCE_ORBS", worker := "hub", tsModule := "./orbs/plow/index.ts"
      instancing := .keyed "source:" "sourceId", stubFn := some "getPlowSourceStub"
      sqliteScope := "per-source DO SQLite"
      doc := "Polls one municipal or provincial AVL snowplow feed on a jittered alarm schedule and archives historical vehicle trails to R2."
      tables := Plow.sourceTableSpecs, relations := Plow.sourceRelations
      schedule := .custom }
  , { nodeId := "do:CameraOrbObject", telemetryId := "cameras", label := "CameraOrb (Cameras & Frame Archive)"
      className := "CameraOrbObject", binding := "CAMERA_ORBS", worker := "hub", tsModule := "./orbs/cameras/index.ts"
      instancing := .singleton "cameras", stubFn := some "getCameraStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls 511 NL, City of St. John's, and NTV webcams and archives frames in R2."
      tables := Cameras.cameraTableSpecs, relations := Cameras.cameraRelations
      watchdog := true
      schedule := .jobs
        [ { name := "poll", everyMs := 5 * minute, calls := some "ext:nl511" }
        , { name := "registry", everyMs := 6 * hour, calls := some "ext:nl511" }
        , { name := "prune", everyMs := hour } ] }
  , { nodeId := "do:WeatherOrbObject", telemetryId := "weather", label := "WeatherOrb (Radar Frames, Warnings, Observations)"
      className := "WeatherOrbObject", binding := "WEATHER_ORBS", worker := "hub", tsModule := "./orbs/weather/index.ts"
      instancing := .singleton "weather", stubFn := some "getWeatherStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Fetches ECCC radar frames, weather alerts, observations, and HRDPS wind/snowfall forecasts for Where the Plow."
      tables := Weather.weatherTableSpecs, relations := Weather.weatherRelations
      watchdog := true
      -- ECCC radar scans every 6 minutes; polling a little faster keeps lag down.
      schedule := .jobs
        [ { name := "radar", everyMs := 4 * minute, calls := some "ext:eccc" }
        , { name := "alerts", everyMs := 4 * minute, calls := some "ext:eccc" }
        , { name := "observations", everyMs := 4 * minute, calls := some "ext:eccc" }
        , { name := "prune", everyMs := hour }
          -- HRDPS gives hourly forecasts from runs four times a day.
        , { name := "forecast", everyMs := 30 * minute, calls := some "ext:eccc" } ] }
  , { nodeId := "do:StreetsOrbObject", telemetryId := "streets", label := "StreetsOrb (Street Priority, Plow Passes, Snow Removal)"
      className := "StreetsOrbObject", binding := "STREETS_ORBS", worker := "hub", tsModule := "./orbs/streets/index.ts"
      instancing := .singleton "streets", stubFn := some "getStreetsStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Syncs St. John's street clearing priorities and snow-removal notices, and matches plow trails to plowed street segments."
      tables := Streets.streetsTableSpecs, relations := Streets.streetsRelations
      watchdog := true
      schedule := .jobs
        [ { name := "sync", everyMs := day, calls := some "ext:stjohns_gis" }
        , { name := "match", everyMs := 2 * minute }
        , { name := "snow_removal", everyMs := 15 * minute, calls := some "ext:stjohns_gis" }
        , { name := "prune", everyMs := day } ] }
  , { nodeId := "do:PowerOrbObject", telemetryId := "power", label := "PowerOrb (Power Outages + History)"
      className := "PowerOrbObject", binding := "POWER_ORBS", worker := "hub", tsModule := "./orbs/power/index.ts"
      instancing := .singleton "power", stubFn := some "getPowerStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls Newfoundland Power outage polygons and retains restored outage history with peak customer counts."
      tables := Power.powerTableSpecs, relations := Power.powerRelations
      watchdog := true
      -- Newfoundland Power's map updates every few minutes.
      schedule := .jobs [ { name := "poll", everyMs := 2 * minute, calls := some "ext:nlpower" } ] }
  , { nodeId := "do:ClosuresOrbObject", telemetryId := "closures", label := "ClosuresOrb (School Closures + Town Notices)"
      className := "ClosuresOrbObject", binding := "CLOSURES_ORBS", worker := "hub", tsModule := "./orbs/closures/index.ts"
      instancing := .singleton "closures", stubFn := some "getClosuresStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Tracks Newfoundland school closures and municipal storm notices for the Where the Plow storm summary."
      tables := Closures.closuresTableSpecs, relations := Closures.closuresRelations
      watchdog := true
      schedule := .jobs
        [ { name := "schools", everyMs := 5 * minute, calls := some "ext:closures" }
        , { name := "notices", everyMs := 15 * minute, calls := some "ext:closures" } ] }
  , { nodeId := "do:TransitOrbObject", telemetryId := "transit", label := "TransitOrb (Metrobus Positions + History)"
      className := "TransitOrbObject", binding := "TRANSIT_ORBS", worker := "hub", tsModule := "./orbs/transit/index.ts"
      instancing := .singleton "metrobus", stubFn := some "getTransitStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls Metrobus FleetView bus positions and GTFS route shapes, tracks schedule lateness, and archives old positions to R2."
      tables := Transit.transitTableSpecs, relations := Transit.transitRelations
      watchdog := true
      -- FleetView updates every 15 seconds or so.
      schedule := .jobs
        [ { name := "poll", everyMs := 20000, calls := some "ext:metrobus" }
        , { name := "routes", everyMs := day, calls := some "ext:metrobus" }
        , { name := "bulletins", everyMs := 15 * minute, calls := some "ext:metrobus" }
        , { name := "archive", everyMs := 6 * hour } ] }
  , { nodeId := "do:MarineOrbObject", telemetryId := "marine", label := "MarineOrb (CHS Tides + SmartAtlantic Buoys)"
      className := "MarineOrbObject", binding := "MARINE_ORBS", worker := "hub", tsModule := "./orbs/marine/index.ts"
      instancing := .singleton "marine", stubFn := some "getMarineStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls CHS IWLS harbour tides and SmartAtlantic ERDDAP ocean buoys, keeping 14-day hot SQLite observations and daily gzipped NDJSON archives in R2."
      tables := Marine.marineTableSpecs, relations := Marine.marineRelations
      watchdog := true
      schedule := .jobs
        [ { name := "tides", everyMs := 15 * minute, calls := some "ext:marine" }
        , { name := "buoys", everyMs := 30 * minute, calls := some "ext:marine" }
        , { name := "archive", everyMs := 6 * hour } ] }
  , { nodeId := "do:FuelOrbObject", telemetryId := "fuel", label := "FuelOrb (NL PUB Regulated Fuel Prices)"
      className := "FuelOrbObject", binding := "FUEL_ORBS", worker := "hub", tsModule := "./orbs/fuel/index.ts"
      instancing := .singleton "fuel", stubFn := some "getFuelStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls NL Public Utilities Board weekly maximum petroleum prices and retains the complete historical price series in SQLite."
      tables := Fuel.fuelTableSpecs, relations := Fuel.fuelRelations
      watchdog := true
      schedule := .jobs
        [ { name := "poll", everyMs := 6 * hour, calls := some "ext:pub_nl" } ] }
  , { nodeId := "do:CouncilOrbObject", telemetryId := "council", label := "CouncilOrb (St. John's City Council)"
      className := "CouncilOrbObject", binding := "COUNCIL_ORBS", worker := "hub", tsModule := "./orbs/council/index.ts"
      instancing := .singleton "council", stubFn := some "getCouncilStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls St. John's City Council meetings and agenda metadata from eSCRIBE and retains historical meeting records in SQLite."
      tables := Council.councilTableSpecs, relations := Council.councilRelations
      watchdog := true
      schedule := .jobs
        [ { name := "poll", everyMs := 6 * hour, calls := some "ext:stjohns_council" } ] }
  , { nodeId := "do:FoodOrbObject", telemetryId := "food", label := "FoodOrb (Service NL Food Inspections)"
      className := "FoodOrbObject", binding := "FOOD_ORBS", worker := "hub", tsModule := "./orbs/food/index.ts"
      instancing := .singleton "food", stubFn := some "getFoodStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls Service NL public food premises inspection report metadata and retains an indexed archive in SQLite."
      tables := Food.foodTableSpecs, relations := Food.foodRelations
      watchdog := true
      schedule := .jobs
        [ { name := "poll", everyMs := day, calls := some "ext:gov_nl" } ] }
  , { nodeId := "do:RoadsOrbObject", telemetryId := "roads", label := "RoadsOrb (511 NL Road Conditions + Events)"
      className := "RoadsOrbObject", binding := "ROADS_ORBS", worker := "hub", tsModule := "./orbs/roads/index.ts"
      instancing := .singleton "roads", stubFn := some "getRoadsStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls 511 NL winter highway conditions and road events with state-change / appearance-span history in SQLite."
      tables := Roads.roadsTableSpecs, relations := Roads.roadsRelations
      watchdog := true
      schedule := .jobs
        [ { name := "conditions", everyMs := 5 * minute, calls := some "ext:nl511" }
        , { name := "events", everyMs := 5 * minute, calls := some "ext:nl511" } ] }
  , { nodeId := "do:FerriesOrbObject", telemetryId := "ferries", label := "FerriesOrb (511 NL Provincial Ferries)"
      className := "FerriesOrbObject", binding := "FERRIES_ORBS", worker := "hub", tsModule := "./orbs/ferries/index.ts"
      instancing := .singleton "ferries", stubFn := some "getFerriesStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls 511 NL provincial ferry terminal statuses with status-change span history in SQLite."
      tables := Ferries.ferriesTableSpecs, relations := Ferries.ferriesRelations
      watchdog := true
      schedule := .jobs
        [ { name := "poll", everyMs := 5 * minute, calls := some "ext:nl511" } ] }
  , { nodeId := "do:FourmOrbObject", telemetryId := "fourm", label := "FourmOrb (4orm Community Forum, Profiles, Chat)"
      className := "FourmOrbObject", binding := "FOURM_ORBS", worker := "hub", tsModule := "./orbs/fourm/index.ts"
      instancing := .singleton "fourm", stubFn := some "getFourmOrbStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Hosts 4orm community forum threads, posts, realtime chat, personal pages, invites, and moderation."
      tables := Fourm.tableSpecs ++ Orbit.tableSpecs
      relations := Fourm.relations ++ Orbit.relations }
  , { nodeId := "do:ListsOrbObject", telemetryId := "lists", label := "ListsOrb (Mailing Lists, Subscriptions, Campaigns)"
      className := "ListsOrbObject", binding := "LISTS_ORBS", worker := "hub", tsModule := "./orbs/lists/index.ts"
      instancing := .singleton "lists", stubFn := some "getListsOrbStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Unified mailing list hub for double opt-in subscriptions, deduplicated subscribers, campaigns, and Nightmail audience sync."
      tables := Lists.tableSpecs ++ Orbit.tableSpecs
      relations := Lists.relations ++ Orbit.relations }
  , { nodeId := "do:FireOrbObject", telemetryId := "fire", label := "FireOrb (Blocklists, Tripwire Bans, Allow List)"
      className := "FireOrbObject", binding := "FIRE_ORBS", worker := "hub", tsModule := "./orbs/fire/index.ts"
      instancing := .singleton "fire", stubFn := some "getFireOrbStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Edge firewall managing Spamhaus/blocklist feeds, tripwire IP bans, and operator allow lists."
      tables := Fire.tableSpecs, relations := Fire.relations
      schedule := .jobs
        [ { name := "prune", everyMs := 5 * minute }
          -- Spamhaus asks for at most hourly fetches of DROP.
        , { name := "feeds", everyMs := hour, calls := some "ext:blocklists", minIntervalMs := hour } ] }
  , { nodeId := "do:ArtbinOrbObject", telemetryId := "artbin", label := "ArtbinOrb (Game Asset & Texture Archive)"
      className := "ArtbinOrbObject", binding := "ARTBIN_ORBS", worker := "hub", tsModule := "./orbs/artbin/index.ts"
      instancing := .singleton "artbin", stubFn := some "getArtbinOrbStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Game asset archive, folder organizer, tagging, and R2 media store for artbin.harrhy.xyz."
      tables := Artbin.tableSpecs, relations := Artbin.relations }
  , { nodeId := "do:AwsOrbObject", telemetryId := "aws", label := "AwsOrb (AWS Billing & Lambda Canary)"
      className := "AwsOrbObject", binding := "AWS_ORBS", worker := "hub", tsModule := "./orbs/aws/index.ts"
      instancing := .singleton "aws", stubFn := some "getAwsOrbStub"
      sqliteScope := "singleton DO SQLite"
      doc := "Polls free-tier AWS CloudWatch EstimatedCharges via keyless OIDC STS and monitors the aws.harrhy.xyz Lambda canary."
      tables := Aws.tableSpecs, relations := Aws.relations
      watchdog := true
      schedule := .jobs
        [ { name := "poll", everyMs := 6 * hour, calls := some "ext:aws" } ] }
  , { nodeId := "do:SluggersDirectoryOrbObject", telemetryId := "sluggers_directory", label := "SluggersDirectoryOrb (League Registry, Memberships & Invites)"
      className := "SluggersDirectoryOrbObject", binding := "SLUGGERS_DIRECTORY_ORBS", worker := "hub", tsModule := "./orbs/sluggers/directory-index.ts"
      instancing := .singleton "directory", stubFn := some "getSluggersDirectoryOrbStub"
      sqliteScope := "singleton DO SQLite"
      cliCommand := some "sluggers-dir"
      doc := "Registry of Sluggers leagues, per-user league memberships, and league-scoped invite codes."
      tables := Sluggers.directoryTableSpecs ++ Orbit.tableSpecs
      relations := Sluggers.directoryRelations ++ Orbit.relations }
  , { nodeId := "do:SluggersOrbObject", telemetryId := "sluggers", label := "SluggersOrb (Per-League Baseball Scorebook & Archive)"
      className := "SluggersOrbObject", binding := "SLUGGERS_ORBS", worker := "hub", tsModule := "./orbs/sluggers/index.ts"
      instancing := .keyed "league:" "leagueSlug", stubFn := some "getSluggersOrbStub"
      sqliteScope := "per-league DO SQLite"
      cliCommand := some "sluggers"
      doc := "Multi-tenant per-league Mario Super Sluggers archive, custom Mii/character stat catalog, frozen match lineups & box scores, chemistry, trades, and draft history."
      tables := Sluggers.tableSpecs ++ Orbit.tableSpecs
      relations := Sluggers.relations ++ Orbit.relations }
  , { nodeId := "do:StorageOrbObject", telemetryId := "storage", label := "StorageOrb (Daily Bucket Ownership & Drift Auditor)"
      className := "StorageOrbObject", binding := "STORAGE_ORBS", worker := "hub", tsModule := "./orbs/storage/index.ts"
      instancing := .singleton "storage", stubFn := some "getStorageOrbStub"
      sqliteScope := "zero-table singleton DO (alarm state only)"
      callable := false
      watchdog := true
      doc := "Runs the daily storage integrity audit across Hub VPS R2 buckets and logs StorageDriftError wide events to Infra when DB/R2 drift occurs."
      schedule := .jobs
        [ { name := "audit", everyMs := day } ] }
  ]

def hubOrbs : List OrbSpec := allOrbs.filter (·.worker == "hub")

/-- One entry per hub DO class (plugin nodes share `PluginOrbObject`). -/
def hubOrbClasses : List OrbSpec :=
  hubOrbs.foldl (fun acc o => if acc.any (·.className == o.className) then acc else acc ++ [o]) []

def scheduledOrbs : List OrbSpec := allOrbs.filter (·.isScheduled)

def watchdogOrbs : List OrbSpec := allOrbs.filter (·.watchdog)

/-- Unified registry of all 19 Drizzle schema bundles across all 15 domains + `Orbit`. -/
def allSchemas : List DomainSchema :=
  [ Orbit.domainSchema
  , { id := "teacms_site", sourceModule := "TeaCMS", tables := TeaCMS.siteTableSpecs, relations := TeaCMS.siteRelations }
  , { id := "teacms_contact_form", sourceModule := "TeaCMS", tables := [TeaCMS.contactSubmissionsSpec], relations := [] }
  , { id := "teacms_guestbook", sourceModule := "TeaCMS", tables := [TeaCMS.guestbookEntriesSpec], relations := [] }
  , { id := "teacms_ref", sourceModule := "TeaCMS", tables := TeaCMS.refTableSpecs, relations := TeaCMS.refRelations }
  , { id := "teacms_slides", sourceModule := "TeaCMS", tables := TeaCMS.slidesTableSpecs, relations := [] }
  , { id := "teacms_letters", sourceModule := "TeaCMS", tables := TeaCMS.lettersTableSpecs, relations := TeaCMS.lettersRelations }
  , { id := "telemetry", sourceModule := "Telemetry", tables := Telemetry.tableSpecs, relations := Telemetry.relations }
  , { id := "harbour", sourceModule := "Harbour", tables := Harbour.tableSpecs, relations := Harbour.relations }
  , { id := "plow", sourceModule := "Plow", tables := Plow.tableSpecs, relations := Plow.relations }
  , { id := "plow_source", sourceModule := "Plow", tables := Plow.sourceTableSpecs, relations := Plow.sourceRelations }
  , { id := "cameras", sourceModule := "Cameras", tables := Cameras.cameraTableSpecs, relations := Cameras.cameraRelations }
  , { id := "weather", sourceModule := "Weather", tables := Weather.weatherTableSpecs, relations := Weather.weatherRelations }
  , { id := "streets", sourceModule := "Streets", tables := Streets.streetsTableSpecs, relations := Streets.streetsRelations }
  , { id := "power", sourceModule := "Power", tables := Power.powerTableSpecs, relations := Power.powerRelations }
  , { id := "closures", sourceModule := "Closures", tables := Closures.closuresTableSpecs, relations := Closures.closuresRelations }
  , { id := "transit", sourceModule := "Transit", tables := Transit.transitTableSpecs, relations := Transit.transitRelations }
  , { id := "marine", sourceModule := "Marine", tables := Marine.marineTableSpecs, relations := Marine.marineRelations }
  , { id := "fuel", sourceModule := "Fuel", tables := Fuel.fuelTableSpecs, relations := Fuel.fuelRelations }
  , { id := "council", sourceModule := "Council", tables := Council.councilTableSpecs, relations := Council.councilRelations }
  , { id := "food", sourceModule := "Food", tables := Food.foodTableSpecs, relations := Food.foodRelations }
  , { id := "roads", sourceModule := "Roads", tables := Roads.roadsTableSpecs, relations := Roads.roadsRelations }
  , { id := "ferries", sourceModule := "Ferries", tables := Ferries.ferriesTableSpecs, relations := Ferries.ferriesRelations }
  , { id := "fire", sourceModule := "Fire", tables := Fire.tableSpecs, relations := Fire.relations }
  , { id := "fourm", sourceModule := "Fourm", tables := Fourm.tableSpecs, relations := Fourm.relations }
  , { id := "lists", sourceModule := "Lists", tables := Lists.tableSpecs, relations := Lists.relations }
  , { id := "artbin", sourceModule := "Artbin", tables := Artbin.tableSpecs, relations := Artbin.relations }
  , { id := "aws", sourceModule := "Aws", tables := Aws.tableSpecs, relations := Aws.relations }
  , { id := "sluggers_directory", sourceModule := "Sluggers", tables := Sluggers.directoryTableSpecs, relations := Sluggers.directoryRelations }
  , { id := "sluggers", sourceModule := "Sluggers", tables := Sluggers.tableSpecs, relations := Sluggers.relations }
  ]

def allTables : List TableSpec :=
  allSchemas.flatMap (·.tables)

def allRelations : List TableRelSpec :=
  allSchemas.flatMap (·.relations)

/-- Unified registry of all mini-Zanzibar ReBAC models. -/
def allRebacModels : List (String × ModelSpec) :=
  [ ("harbour", Harbour.harbourModel)
  , ("teacms", TeaCMS.teacmsModel)
  , ("plow", Plow.plowModel)
  , ("lists", Lists.listsModel)
  , ("sluggers", Sluggers.sluggersModel)
  , ("world", World.worldModel)
  ]

end HarrhyFormal.Data.Orbs
