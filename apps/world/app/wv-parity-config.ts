import type { RoomId } from "../shared/rooms";

export type WvSaucePreset = "90s" | "modern" | "footbag";

export interface WvMapEntry {
  readonly id: string;
  readonly title: string;
  readonly kind: "bsp" | "map";
  readonly url: string;
  readonly unitsPerMetre: number;
  readonly defaultSauce: WvSaucePreset;
}

export const WV_PARITY_MAPS: readonly WvMapEntry[] = [
  {
    id: "hall",
    title: "Pool Hall",
    kind: "bsp",
    url: "/maps/hall.bsp",
    unitsPerMetre: 60,
    defaultSauce: "90s",
  },
  {
    id: "surf",
    title: "Surf Arena",
    kind: "bsp",
    url: "/maps/surf.bsp",
    unitsPerMetre: 60,
    defaultSauce: "90s",
  },
  {
    id: "systems-garden",
    title: "Systems Garden",
    kind: "bsp",
    url: "/maps/systems-garden.bsp",
    unitsPerMetre: 60,
    defaultSauce: "90s",
  },
  {
    id: "alley_yard",
    title: "Alley Yard",
    kind: "map",
    url: "/assets/footbag/maps/alley_yard.map",
    unitsPerMetre: 32,
    defaultSauce: "footbag",
  },
  {
    id: "arena_test",
    title: "Arena Test",
    kind: "map",
    url: "/assets/footbag/maps/arena_test.map",
    unitsPerMetre: 32,
    defaultSauce: "footbag",
  },
  {
    id: "dev_map",
    title: "Dev Map",
    kind: "map",
    url: "/assets/footbag/maps/dev_map.map",
    unitsPerMetre: 32,
    defaultSauce: "footbag",
  },
];

const TOOL_TEXTURES = new Set([
  "clip",
  "playerclip",
  "bagclip",
  "skip",
  "origin",
  "trigger",
  "aaatrigger",
  "hint",
  "skybox",
  "null",
  "bevel",
]);

export function isWvParityRenderer(search: string): boolean {
  return new URLSearchParams(search).get("renderer") === "wv";
}

export function resolveWvMapEntry(
  rawMap: string | null | undefined,
  fallbackRoomId: RoomId = "hall",
): WvMapEntry {
  const norm = (rawMap ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.(bsp|map)$/, "")
    .replaceAll("-", "_");
  const aliases: Record<string, string> = {
    hall: "hall",
    pool_hall: "hall",
    surf: "surf",
    surf_arena: "surf",
    systems_garden: "systems-garden",
    garden: "systems-garden",
    alley_yard: "alley_yard",
    alley: "alley_yard",
    arena_test: "arena_test",
    arena: "arena_test",
    dev_map: "dev_map",
    dev: "dev_map",
  };
  const targetId =
    aliases[norm] ??
    (fallbackRoomId === "street" ? "alley_yard" : fallbackRoomId);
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
  if (norm === "footbag" || norm === "3") return "footbag";
  return fallback;
}

export function parseWvParityOptions(
  search: string,
  fallbackRoomId: RoomId = "hall",
): {
  enabled: boolean;
  map: WvMapEntry;
  sauce: WvSaucePreset;
  wsUrl: string | null;
  playerName: string;
} {
  const params = new URLSearchParams(search);
  const map = resolveWvMapEntry(params.get("map"), fallbackRoomId);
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
    enabled: params.get("renderer") === "wv",
    map,
    sauce,
    wsUrl,
    playerName,
  };
}

function normalizeFootbagTextureKey(raw: string): string {
  return raw
    .trim()
    .replaceAll("\\", "/")
    .toLowerCase()
    .replace(/^textures\//, "")
    .replace(/\.png$/, "");
}

export function extractValveMapTextures(mapSource: string): string[] {
  const seen = new Set<string>();
  const faceRe = /\)\s+([^\s[]+)\s+\[/;
  for (const line of mapSource.split(/\r?\n/)) {
    const match = faceRe.exec(line);
    if (!match) continue;
    const key = normalizeFootbagTextureKey(match[1]!);
    if (!key) continue;
    const base = key.split("/").pop() ?? key;
    if (TOOL_TEXTURES.has(base)) continue;
    seen.add(key);
  }
  return Array.from(seen).toSorted();
}
