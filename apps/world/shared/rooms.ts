export type RoomId = "hall" | "systems-garden" | "surf" | "street";
export type RoomKind = "bsp30" | "world-bundle" | "street" | "stub";

interface RoomPortal {
  targetRoom: RoomId;
  label: string;
}

export interface RoomDefinition {
  id: RoomId;
  title: string;
  kind: RoomKind;
  mapPath: string | null;
  route: string;
  ready: boolean;
  message?: string;
  defaultPortals: readonly RoomPortal[];
}

export const DEFAULT_ROOM_ID: RoomId = "hall";

const ROOMS: readonly RoomDefinition[] = [
  {
    id: "hall",
    title: "Pool Hall",
    kind: "bsp30",
    mapPath: "/maps/hall.bsp",
    route: "/rooms/hall",
    ready: true,
    defaultPortals: [{ targetRoom: "street", label: "Street" }],
  },
  {
    id: "systems-garden",
    title: "Systems Garden",
    kind: "bsp30",
    mapPath: "/maps/systems-garden.bsp",
    route: "/rooms/systems-garden",
    ready: true,
    defaultPortals: [{ targetRoom: "street", label: "Street" }],
  },
  {
    id: "surf",
    title: "Surf Arena",
    kind: "bsp30",
    mapPath: "/maps/surf.bsp",
    route: "/rooms/surf",
    ready: true,
    defaultPortals: [{ targetRoom: "street", label: "Street" }],
  },
  {
    id: "street",
    title: "Street",
    kind: "street",
    mapPath: null,
    route: "/rooms/street",
    ready: true,
    message:
      "Burger Street plaza connecting the Pool Hall, Systems Garden, and Surf Arena.",
    defaultPortals: [
      { targetRoom: "hall", label: "Pool Hall" },
      { targetRoom: "systems-garden", label: "Systems Garden" },
      { targetRoom: "surf", label: "Surf Arena" },
    ],
  },
];

const roomsById = new Map<RoomId, RoomDefinition>(
  ROOMS.map((room) => [room.id, room]),
);

export function listRooms(): readonly RoomDefinition[] {
  return ROOMS;
}

export function resolveRoomId(raw: string | null | undefined): RoomId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === "hall" ||
    normalized === "systems-garden" ||
    normalized === "surf" ||
    normalized === "street"
  )
    return normalized;
  return null;
}

export function resolveMapRoomId(
  raw: string | null | undefined,
): RoomId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "hall" || normalized === "hall.bsp") return "hall";
  if (
    normalized === "systems-garden" ||
    normalized === "systems-garden.bsp" ||
    normalized === "systems-garden.bin"
  )
    return "systems-garden";
  if (normalized === "surf" || normalized === "surf.bsp") return "surf";
  if (normalized === "street") return "street";
  return null;
}

export function getRoom(id: RoomId): RoomDefinition {
  const room = roomsById.get(id);
  if (!room) throw new Error(`Unknown world room: ${id}`);
  return room;
}

export function parseRoomRoute(pathname: string): {
  kind: "document" | "ws";
  roomId: RoomId;
} | null {
  if (pathname === "/") return { kind: "document", roomId: DEFAULT_ROOM_ID };
  if (pathname === "/room") return { kind: "ws", roomId: DEFAULT_ROOM_ID };
  if (pathname.startsWith("/rooms/")) {
    const rest = pathname.slice("/rooms/".length);
    if (!rest) return null;
    if (rest.endsWith("/ws")) {
      const roomId = resolveRoomId(rest.slice(0, -"/ws".length));
      return roomId ? { kind: "ws", roomId } : null;
    }
    if (rest.includes("/")) return null;
    const roomId = resolveRoomId(rest);
    return roomId ? { kind: "document", roomId } : null;
  }
  return null;
}

export function roomFromQueryOrHeader(
  url: URL,
  headers?: Headers,
): RoomId | null | undefined {
  const headerRoom = headers?.get("x-world-room");
  if (headerRoom !== null && headerRoom !== undefined)
    return resolveRoomId(headerRoom);
  const queryRoom = url.searchParams.get("room");
  if (queryRoom !== null) return resolveRoomId(queryRoom);
  return undefined;
}

export function resolveDocumentTarget(
  routeRoomId: RoomId,
  queryRoom: string | null,
): { roomId: RoomId; docPath: string } | null {
  const explicitRoom =
    queryRoom !== null ? resolveRoomId(queryRoom) : undefined;
  if (queryRoom !== null && !explicitRoom) return null;
  const roomId = explicitRoom ?? routeRoomId;
  return {
    roomId,
    docPath: roomId === DEFAULT_ROOM_ID ? "/" : `/rooms/${roomId}`,
  };
}

export function resolveClientRoomId(
  pathname: string,
  search: string,
  datasetRoom?: string,
): RoomId {
  const queryRoom = new URLSearchParams(search).get("room");
  const explicit = resolveRoomId(queryRoom);
  if (explicit) return explicit;
  const route = parseRoomRoute(pathname);
  if (route?.kind === "document") return route.roomId;
  return resolveRoomId(datasetRoom) ?? DEFAULT_ROOM_ID;
}
