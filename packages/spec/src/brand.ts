export const BASE_DOMAIN = "harrhy.xyz";

export interface Brand {
  readonly label: string;
  readonly emoji: string;
  readonly color: string;
  readonly subdomain?: string;
  readonly customDomain?: string;
  readonly managePath?: string;
  readonly description?: string;
  readonly author?: string;
  readonly healthPath?: string;
}

/** Sites and apps that get favicons and typed cross-app links, keyed `hub:<site.id>`, `app:<id>`, or `infra`. */
export const SITE_BRAND_IDS = [
  "infra",
  "app:cms",
  "hub:lists",
  "hub:plow",
  "hub:siliconharbour",
  "hub:fourm",
  "hub:artbin",
  "app:ui",
  "app:api",
  "app:auth",
  "hub:jack",
  "hub:andrew",
  "hub:luke",
  "hub:steve",
  "hub:rotund",
  "hub:camera",
  "hub:map",
  "hub:ref",
  "hub:sluggers",
] as const;

export type SiteBrandId = (typeof SITE_BRAND_IDS)[number];

export const SITE_BRANDS: Readonly<Record<SiteBrandId, Brand>> = {
  infra: {
    label: "Infra",
    emoji: "📡",
    color: "#5c8a8c",
    subdomain: "infra",
    description: "Telemetry, topology, and Orb observability for harrhy.xyz.",
    healthPath: "/healthz",
  },
  "app:cms": {
    label: "TeaCMS",
    emoji: "🫖",
    color: "#767755",
    subdomain: "teacms",
    description: "Site editor and CMS for harrhy.xyz sites.",
    healthPath: "/",
  },
  "hub:lists": {
    label: "Lists",
    emoji: "🕊️",
    color: "#7986a2",
    subdomain: "lists",
    managePath: "/manage",
    description: "Mailing lists hub for harrhy.xyz projects.",
    healthPath: "/",
  },
  "hub:plow": {
    label: "Where the Plow",
    emoji: "🌨️",
    color: "#627e96",
    subdomain: "plow",
    managePath: "/manage",
    description:
      "Live snowplow tracking, 24-hour street pass coverage, road cameras, Newfoundland Power outages, Metrobus transit, and ECCC weather radar for St. John's & Newfoundland.",
    healthPath: "/",
  },
  "hub:siliconharbour": {
    label: "Silicon Harbour",
    emoji: "⛵",
    color: "#a3c4d1",
    subdomain: "siliconharbour",
    customDomain: "siliconharbour.dev",
    managePath: "/manage",
    description:
      "Newfoundland & Labrador tech directory, jobs, events, and news.",
    healthPath: "/",
  },
  "hub:fourm": {
    label: "4orm",
    emoji: "💬",
    color: "#638e99",
    subdomain: "4orm",
    description:
      "4orm community forum, member pages, and live chat on harrhy.xyz.",
    healthPath: "/",
  },
  "hub:artbin": {
    label: "Artbin",
    emoji: "🎨",
    color: "#5f6368",
    subdomain: "artbin",
    description:
      "Curated public archive of textures, 3D models, Quake/GoldSrc/Source BSP maps, sounds, and early-web graphics with interactive 3D and BSP viewers.",
    healthPath: "/",
  },
  "app:ui": {
    label: "UI showcase",
    emoji: "🧩",
    color: "#dcb9c8",
    subdomain: "ui",
    description: "Component library showcase for @harrhy/ui.",
  },
  "app:api": {
    label: "Harrhy API",
    emoji: "🔌",
    color: "#4a6fa5",
    subdomain: "api",
    description:
      "Public Newfoundland & Labrador civic data APIs: snowplows, road cameras, weather, power outages, Metrobus transit, closures, and ferries.",
    healthPath: "/",
  },
  "app:auth": {
    label: "Auth",
    emoji: "🔑",
    color: "#7f8793",
    subdomain: "auth",
    description: "ATProto authentication gateway for harrhy.xyz.",
    healthPath: "/login",
  },
  "hub:jack": {
    label: "harrhy.xyz (Jack's garden)",
    emoji: "🍵",
    color: "#698977",
    description:
      "Jack Harrhy's personal digital garden, projects, and notes from St. John's, Newfoundland.",
    healthPath: "/healthz",
  },
  "hub:andrew": {
    label: "Andrew Gosse, composer",
    emoji: "🎻",
    color: "#c2b8d7",
    subdomain: "andrew",
    customDomain: "andrewgossecomposer.com",
    description: "Portfolio and compositions of Andrew Gosse.",
    author: "Andrew Gosse",
    healthPath: "/",
  },
  "hub:luke": {
    label: "Luke Blackmore",
    emoji: "🎵",
    color: "#2b45d8",
    subdomain: "luke",
    description: "Portfolio and compositions of Luke Blackmore.",
    author: "Luke Blackmore",
    healthPath: "/",
  },
  "hub:steve": {
    label: "letters to steve",
    emoji: "✉️",
    color: "#7c5e42",
    subdomain: "steve",
    customDomain: "steve-letter-writ.ing",
    description: "Correspondence and published letters for Steve.",
    author: "Steve",
    healthPath: "/",
  },
  "hub:rotund": {
    label: "rotund.org",
    emoji: "🦭",
    color: "#5f6e7d",
    subdomain: "rotund",
    customDomain: "rotund.org",
    description: "rotund.org status and portal.",
    healthPath: "/",
  },
  "hub:camera": {
    label: "jack.camera",
    emoji: "📷",
    color: "#18181b",
    subdomain: "camera",
    customDomain: "jack.camera",
    description: "Photo galleries by Jack Harrhy.",
    author: "Jack Harrhy",
    healthPath: "/",
  },
  "hub:map": {
    label: "map.harrhy.xyz",
    emoji: "🗺️",
    color: "#0f766e",
    subdomain: "map",
    description:
      "Unified multi-layer geospatial civic map for St. John's and Newfoundland & Labrador.",
    healthPath: "/",
  },
  "hub:ref": {
    label: "Ref",
    emoji: "📌",
    color: "#4b5563",
    subdomain: "ref",
    description: "Visual reference boards backed by JSON Canvas 1.0.",
    healthPath: "/",
  },
  "hub:sluggers": {
    label: "Sluggers",
    emoji: "⚾",
    color: "#1d56bf",
    subdomain: "sluggers",
    managePath: "/manage",
    description:
      "Mario Super Sluggers draft leagues, rosters, box scores, and trade history.",
    healthPath: "/",
  },
};

const NODE_BRANDS: Readonly<Record<string, Brand>> = {
  edge: { label: "Caddy on bowring", emoji: "🛡️", color: "#bbc5d1" },
  "host:newport": {
    label: "newport (home server)",
    emoji: "🏠",
    color: "#a89f8c",
  },
  "host:stash": {
    label: "stash (Synology NAS)",
    emoji: "🗄️",
    color: "#9aa89b",
  },
  hostd: { label: "hostd (host stats)", emoji: "🩺", color: "#8fa3a0" },
  hub: { label: "Hub Worker", emoji: "🪐", color: "#6b6f8f" },
  "r2:site_media": { label: "R2 media buckets", emoji: "🍯", color: "#b2c4ae" },
  "r2:telemetry_archives": {
    label: "R2 telemetry archives",
    emoji: "🐿️",
    color: "#d4c2a4",
  },
  "r2:plow_archives": {
    label: "R2 plow archives",
    emoji: "⛄",
    color: "#627e93",
  },
  "r2:fourm_media": { label: "R2 4orm uploads", emoji: "🧺", color: "#9cc7c9" },
  "r2:artbin_media": {
    label: "R2 Artbin assets",
    emoji: "🎨",
    color: "#5f6368",
  },
  "atproto:pds": {
    label: "ATProto PDS & Spaces",
    emoji: "🦋",
    color: "#b1d0e0",
    subdomain: "pds",
    healthPath: "/xrpc/_health",
  },
  "ext:blocklists": { label: "IP blocklists", emoji: "🚫", color: "#c1ccd7" },
  "ext:nightmail": { label: "nightmail.dev", emoji: "🌙", color: "#4d5371" },
  "ext:plow_avl": { label: "Plow AVL feeds", emoji: "🚜", color: "#cdc4a4" },
  "ext:nl511": { label: "511 NL cameras", emoji: "🚗", color: "#a7ccce" },
  "ext:ntv": { label: "NTV webcams", emoji: "🍿", color: "#dcb2b0" },
  "ext:eccc": { label: "Environment Canada", emoji: "🌦️", color: "#6c8b9e" },
  "ext:nlpower": { label: "Newfoundland Power", emoji: "⚡", color: "#505d7a" },
  "ext:metrobus": { label: "Metrobus", emoji: "🚌", color: "#a4c3d3" },
  "ext:closures": {
    label: "School & town notices",
    emoji: "🎒",
    color: "#d8c0a5",
  },
  "ext:stjohns_gis": {
    label: "City of St. John's GIS",
    emoji: "🧭",
    color: "#a2c8b9",
  },
  "ext:marine": {
    label: "CHS tides & SmartAtlantic buoys",
    emoji: "🌊",
    color: "#4a89a8",
  },
  "ext:pub_nl": {
    label: "NL Public Utilities Board",
    emoji: "⛽",
    color: "#b45309",
  },
  "ext:stjohns_council": {
    label: "City of St. John's Council",
    emoji: "🏛️",
    color: "#475569",
  },
  "ext:gov_nl": {
    label: "Service NL Food Inspections",
    emoji: "🍽️",
    color: "#15803d",
  },
  "do:MarineOrbObject": { label: "MarineOrb", emoji: "🌊", color: "#4a89a8" },
  "do:FuelOrbObject": { label: "FuelOrb", emoji: "⛽", color: "#b45309" },
  "do:CouncilOrbObject": { label: "CouncilOrb", emoji: "🏛️", color: "#475569" },
  "do:FoodOrbObject": { label: "FoodOrb", emoji: "🍽️", color: "#15803d" },
  "do:RoadsOrbObject": { label: "RoadsOrb", emoji: "🛣️", color: "#64748b" },
  "do:FerriesOrbObject": { label: "FerriesOrb", emoji: "⛴️", color: "#0369a1" },
  "do:SiteOrbObject": { label: "SiteOrb", emoji: "🫖", color: "#767755" },
  "do:PluginOrbObject": {
    label: "Plugin Orbs (runtime class)",
    emoji: "🧩",
    color: "#bfb9d8",
  },
  "do:ContactFormOrbObject": {
    label: "ContactFormOrb",
    emoji: "💌",
    color: "#ad7d84",
  },
  "do:GuestbookOrbObject": {
    label: "GuestbookOrb",
    emoji: "🪶",
    color: "#d7c9ae",
  },
  "do:RefBoardOrbObject": {
    label: "RefBoardOrb",
    emoji: "📌",
    color: "#dcc7ab",
  },
  "do:SlidesOrbObject": {
    label: "SlidesOrb",
    emoji: "📽️",
    color: "#8e7b6b",
  },
  "do:LettersOrbObject": {
    label: "LettersOrb",
    emoji: "✉️",
    color: "#7c5e42",
  },
  "do:AuthStoreOrbObject": {
    label: "AuthStoreOrb",
    emoji: "🔐",
    color: "#7f8793",
  },
  "do:HarbourOrbObject": { label: "HarbourOrb", emoji: "⛵", color: "#a3c4d1" },
  "do:InfraOrbObject": { label: "InfraOrb", emoji: "🔭", color: "#527e78" },
  "do:PlowOrbObject": { label: "PlowOrb", emoji: "❄️", color: "#5b748e" },
  "do:PlowSourceOrbObject": {
    label: "PlowSourceOrb",
    emoji: "🚜",
    color: "#cdc4a4",
  },
  "do:CameraOrbObject": { label: "CameraOrb", emoji: "🦉", color: "#acc5b0" },
  "do:WeatherOrbObject": { label: "WeatherOrb", emoji: "🌦️", color: "#6c8b9e" },
  "do:StreetsOrbObject": { label: "StreetsOrb", emoji: "🧹", color: "#a6c7b4" },
  "do:PowerOrbObject": { label: "PowerOrb", emoji: "⚡", color: "#505d7a" },
  "do:ClosuresOrbObject": {
    label: "ClosuresOrb",
    emoji: "🎒",
    color: "#d8c0a5",
  },
  "r2:sluggers_media": {
    label: "Sluggers Media",
    emoji: "⚾",
    color: "#1d56bf",
  },
  "do:SluggersOrbObject": {
    label: "SluggersOrb",
    emoji: "⚾",
    color: "#1d56bf",
  },
  "do:SluggersDirectoryOrbObject": {
    label: "SluggersDirectoryOrb",
    emoji: "🏆",
    color: "#2d6ce0",
  },
  "ext:aws": {
    label: "AWS",
    emoji: "☁️",
    color: "#ff9900",
  },
  "do:AwsOrbObject": {
    label: "AwsOrb",
    emoji: "☁️",
    color: "#ff9900",
  },
  "do:StorageOrbObject": {
    label: "StorageOrb",
    emoji: "🗄️",
    color: "#6b7280",
  },
  "do:TransitOrbObject": { label: "TransitOrb", emoji: "🚌", color: "#a4c3d3" },
  "do:FourmOrbObject": { label: "FourmOrb", emoji: "💬", color: "#638e99" },
  "do:ListsOrbObject": { label: "ListsOrb", emoji: "🕊️", color: "#7986a2" },
  "do:FireOrbObject": { label: "FireOrb", emoji: "🔥", color: "#6a4d48" },
  "do:ArtbinOrbObject": { label: "ArtbinOrb", emoji: "🎨", color: "#5f6368" },
};

export const BRANDS: Readonly<Record<string, Brand>> = {
  ...SITE_BRANDS,
  ...NODE_BRANDS,
};
