export type WorldMapId = "sandbox" | "hall" | "surf" | "systems-garden";
export type WvSaucePreset = "90s" | "modern";

export const DEFAULT_MAP_ID: WorldMapId = "sandbox";

export interface WvMapEntry {
  readonly id: WorldMapId;
  readonly title: string;
  readonly kind: "wmap";
  readonly unitsPerMetre: number;
  readonly defaultSauce: WvSaucePreset;
}

export const WV_PARITY_MAPS: readonly WvMapEntry[] = [
  {
    id: "sandbox",
    title: "Sandbox",
    kind: "wmap",
    unitsPerMetre: 32,
    defaultSauce: "90s",
  },
  {
    id: "hall",
    title: "Pool Hall",
    kind: "wmap",
    unitsPerMetre: 32,
    defaultSauce: "90s",
  },
  {
    id: "surf",
    title: "Surf Arena",
    kind: "wmap",
    unitsPerMetre: 32,
    defaultSauce: "90s",
  },
  {
    id: "systems-garden",
    title: "Systems Garden",
    kind: "wmap",
    unitsPerMetre: 32,
    defaultSauce: "90s",
  },
];

const MAP_ALIASES: Record<string, WorldMapId> = {
  sandbox: "sandbox",
  flat: "sandbox",
  canvas: "sandbox",
  hall: "hall",
  pool_hall: "hall",
  surf: "surf",
  surf_arena: "surf",
  systems_garden: "systems-garden",
  garden: "systems-garden",
};

export function resolveWorldMapId(
  raw: string | null | undefined,
): WorldMapId | null {
  const norm = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.wmap$/, "")
    .replaceAll("-", "_");
  return MAP_ALIASES[norm] ?? null;
}

export function resolveWvMapEntry(
  rawMap: string | null | undefined,
  fallbackId: WorldMapId = DEFAULT_MAP_ID,
): WvMapEntry {
  const targetId = resolveWorldMapId(rawMap) ?? fallbackId;
  return (
    WV_PARITY_MAPS.find((entry) => entry.id === targetId) ?? WV_PARITY_MAPS[0]!
  );
}

function resolveWvSaucePreset(
  raw: string | null | undefined,
  fallback: WvSaucePreset,
): WvSaucePreset {
  const norm = (raw ?? "").trim().toLowerCase();
  if (norm === "modern" || norm === "1") return "modern";
  if (norm === "90s" || norm === "sauce" || norm === "world" || norm === "2")
    return "90s";
  return fallback;
}

export function parseWvParityOptions(
  search: string,
  fallbackId: WorldMapId = DEFAULT_MAP_ID,
): {
  map: WvMapEntry;
  sauce: WvSaucePreset;
  wsUrl: string | null;
  playerName: string;
} {
  const params = new URLSearchParams(search);
  const map = resolveWvMapEntry(params.get("map"), fallbackId);
  const sauce = resolveWvSaucePreset(params.get("sauce"), map.defaultSauce);
  const rawWs = params.get("ws")?.trim() ?? "";
  let wsUrl: string | null = null;
  if (rawWs) {
    try {
      const parsed = new URL(rawWs);
      if (parsed.protocol === "ws:" || parsed.protocol === "wss:") {
        wsUrl = parsed.href;
      }
    } catch {
      wsUrl = null;
    }
  }
  const playerName = params.get("name")?.trim() || "web_player";
  return {
    map,
    sauce,
    wsUrl,
    playerName,
  };
}
