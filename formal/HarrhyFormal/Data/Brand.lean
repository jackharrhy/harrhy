
/-!
# Brand: an Emoji and a Colour for Everything

Every site, app, Orb, worker, bucket and upstream gets an emoji and a colour,
so it is recognisable wherever it shows up: favicons and home-screen icons,
the telemetry graph, admin pages. Ids match telemetry node ids: hub sites are
`hub:<site.id>`, hub apps without a site are `app:<id>`, everything else is its
topology node id.

Edit the `b ...` lines below and run `mise run formal`. Sites' favicon PNGs
under `apps/*/public/brand/` were rendered from these once; without a PNG a
site falls back to the SVG tile.
-/

namespace HarrhyFormal.Data.Brand

structure Brand where
  id : String
  label : String
  emoji : String
  /-- `#rrggbb` -/
  color : String
  /-- Canonical subdomain under the base domain (`harrhy.xyz` / `localhost`), `none` for apex. -/
  subdomain : Option String := none
  /-- Canonical custom production domain when not under `harrhy.xyz` (e.g. `siliconharbour.dev`). -/
  customDomain : Option String := none
  /-- Canonical management workbench path when separate from `/` (e.g. `/manage`). -/
  managePath : Option String := none
  /-- Short human-readable description for meta tags, `llms.txt`, and `humans.txt`. -/
  description : Option String := none
  /-- Primary creator/owner when distinct from Jack Harrhy (e.g. `"Luke Blackmore"`). -/
  author : Option String := none
  /-- Health-check endpoint path probed by `harrhy status` (e.g. `"/healthz"` or `"/"`). -/
  healthPath : Option String := none
  deriving DecidableEq, Repr, BEq

def b
    (id label emoji color : String)
    (subdomain : Option String := none)
    (healthPath : Option String := none) : Brand :=
  { id, label, emoji, color, subdomain, healthPath }

def site
    (id label emoji color : String)
    (subdomain : Option String := none)
    (customDomain : Option String := none)
    (managePath : Option String := none)
    (description : Option String := none)
    (author : Option String := none)
    (healthPath : Option String := none) : Brand :=
  { id, label, emoji, color, subdomain, customDomain, managePath, description, author, healthPath }

/-- Sites and apps served by the hub (and the infra studio): these get favicons, typed URLs, and switcher order. -/
def siteBrands : List Brand :=
  [ site "infra" "Infra" "📡" "#5c8a8c" (subdomain := some "infra")
      (description := some "Telemetry, topology, and Orb observability for harrhy.xyz.")
      (healthPath := some "/healthz")
  , site "app:cms" "TeaCMS" "🫖" "#767755" (subdomain := some "teacms")
      (description := some "Site editor and CMS for harrhy.xyz sites.")
      (healthPath := some "/")
  , site "hub:lists" "Lists" "🕊️" "#7986a2" (subdomain := some "lists") (managePath := some "/manage")
      (description := some "Mailing lists hub for harrhy.xyz projects.")
      (healthPath := some "/")
  , site "hub:plow" "Where the Plow" "🌨️" "#627e96" (subdomain := some "plow") (managePath := some "/manage")
      (description := some "Live snowplow tracking, 24-hour street pass coverage, road cameras, Newfoundland Power outages, Metrobus transit, and ECCC weather radar for St. John's & Newfoundland.")
      (healthPath := some "/")
  , site "hub:siliconharbour" "Silicon Harbour" "⛵" "#a3c4d1" (subdomain := some "siliconharbour") (customDomain := some "siliconharbour.dev") (managePath := some "/manage")
      (description := some "Newfoundland & Labrador tech directory, jobs, events, and news.")
      (healthPath := some "/")
  , site "hub:fourm" "4orm" "💬" "#638e99" (subdomain := some "4orm")
      (description := some "4orm community forum, member pages, and live chat on harrhy.xyz.")
      (healthPath := some "/")
  , site "hub:artbin" "Artbin" "🎨" "#5f6368" (subdomain := some "artbin")
      (description := some "Curated public archive of textures, 3D models, Quake/GoldSrc/Source BSP maps, sounds, and early-web graphics with interactive 3D and BSP viewers.")
      (healthPath := some "/")
  , site "app:ui" "UI showcase" "🧩" "#dcb9c8" (subdomain := some "ui")
      (description := some "Component library showcase for @harrhy/ui.")
  , site "app:auth" "Auth" "🔑" "#7f8793" (subdomain := some "auth")
      (description := some "ATProto authentication gateway for harrhy.xyz.")
      (healthPath := some "/login")
  , site "hub:jack" "harrhy.xyz (Jack's garden)" "🍵" "#698977"
      (description := some "Jack Harrhy's personal digital garden, projects, and notes from St. John's, Newfoundland.")
      (healthPath := some "/healthz")
  , site "hub:andrew" "Andrew Gosse, composer" "🎻" "#c2b8d7" (subdomain := some "andrew") (customDomain := some "andrewgossecomposer.com")
      (description := some "Portfolio and compositions of Andrew Gosse.")
      (author := some "Andrew Gosse")
      (healthPath := some "/")
  , site "hub:luke" "Luke Blackmore" "🎵" "#2b45d8" (subdomain := some "luke")
      (description := some "Portfolio and compositions of Luke Blackmore.")
      (author := some "Luke Blackmore")
      (healthPath := some "/")
  ]

/-- Everything else on the system graph. -/
def nodeBrands : List Brand :=
  [ b "edge" "Caddy on bowring" "🛡️" "#bbc5d1"
  , b "host:newport" "newport (home server)" "🏠" "#a89f8c"
  , b "host:stash" "stash (Synology NAS)" "🗄️" "#9aa89b"
  , b "hostd" "hostd (host stats)" "🩺" "#8fa3a0"
  , b "hub" "Hub Worker" "🪐" "#6b6f8f"
  , b "r2:site_media" "R2 media buckets" "🍯" "#b2c4ae"
  , b "r2:telemetry_archives" "R2 telemetry archives" "🐿️" "#d4c2a4"
  , b "r2:plow_archives" "R2 plow archives" "⛄" "#627e93"
  , b "r2:fourm_media" "R2 4orm uploads" "🧺" "#9cc7c9"
  , b "r2:artbin_media" "R2 Artbin assets" "🎨" "#5f6368"
  , b "atproto:pds" "ATProto PDS & Spaces" "🦋" "#b1d0e0" (subdomain := some "pds") (healthPath := some "/xrpc/_health")
  , b "ext:blocklists" "IP blocklists" "🚫" "#c1ccd7"
  , b "ext:nightmail" "nightmail.dev" "🌙" "#4d5371"
  , b "ext:plow_avl" "Plow AVL feeds" "🚜" "#cdc4a4"
  , b "ext:nl511" "511 NL cameras" "🚗" "#a7ccce"
  , b "ext:ntv" "NTV webcams" "🍿" "#dcb2b0"
  , b "ext:eccc" "Environment Canada" "🌦️" "#6c8b9e"
  , b "ext:nlpower" "Newfoundland Power" "⚡" "#505d7a"
  , b "ext:metrobus" "Metrobus" "🚌" "#a4c3d3"
  , b "ext:closures" "School & town notices" "🎒" "#d8c0a5"
  , b "ext:stjohns_gis" "City of St. John's GIS" "🧭" "#a2c8b9"
  , b "do:SiteOrbObject" "SiteOrb" "🫖" "#767755"
  , b "do:PluginOrbObject" "Plugin Orbs (runtime class)" "🧩" "#bfb9d8"
  , b "do:ContactFormOrbObject" "ContactFormOrb" "💌" "#ad7d84"
  , b "do:GuestbookOrbObject" "GuestbookOrb" "🪶" "#d7c9ae"
  , b "do:RefBoardOrbObject" "RefBoardOrb" "📌" "#dcc7ab"
  , b "do:AuthStoreOrbObject" "AuthStoreOrb" "🔐" "#7f8793"
  , b "do:HarbourOrbObject" "HarbourOrb" "⛵" "#a3c4d1"
  , b "do:InfraOrbObject" "InfraOrb" "🔭" "#527e78"
  , b "do:PlowOrbObject" "PlowOrb" "❄️" "#5b748e"
  , b "do:PlowSourceOrbObject" "PlowSourceOrb" "🚜" "#cdc4a4"
  , b "do:CameraOrbObject" "CameraOrb" "🦉" "#acc5b0"
  , b "do:WeatherOrbObject" "WeatherOrb" "🌦️" "#6c8b9e"
  , b "do:StreetsOrbObject" "StreetsOrb" "🧹" "#a6c7b4"
  , b "do:PowerOrbObject" "PowerOrb" "⚡" "#505d7a"
  , b "do:ClosuresOrbObject" "ClosuresOrb" "🎒" "#d8c0a5"
  , b "do:TransitOrbObject" "TransitOrb" "🚌" "#a4c3d3"
  , b "do:FourmOrbObject" "FourmOrb" "💬" "#638e99"
  , b "do:ListsOrbObject" "ListsOrb" "🕊️" "#7986a2"
  , b "do:FireOrbObject" "FireOrb" "🔥" "#6a4d48"
  , b "do:ArtbinOrbObject" "ArtbinOrb" "🎨" "#5f6368"
  ]

def allBrands : List Brand := siteBrands ++ nodeBrands

def brandFor (id : String) : Option Brand := allBrands.find? (·.id == id)

end HarrhyFormal.Data.Brand
