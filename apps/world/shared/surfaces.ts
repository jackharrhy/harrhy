import type { RoomId } from "./rooms.ts";

export type SurfaceStatus = "ok" | "unconfigured" | "offline" | "unauthorized";

export type FourmCard = {
  username: string;
  headline: string;
  excerpt: string;
  accentColor: string;
  borderStyle: string;
  profileUrl: string;
};

export type FourmPage = {
  title: string;
  username: string;
  slug: string;
  url: string;
  publishedAt: string | null;
};

export type FourmThread = {
  id: string;
  title: string;
  authorUsername: string;
  authorDisplayName: string;
  replyCount: number;
  isPinned: boolean;
  url: string;
};

export type FourmRecentPost = {
  id: string;
  threadId: string;
  threadTitle: string;
  authorUsername: string;
  excerpt: string;
  url: string;
};

export type FourmSurfacePayload = {
  ok: boolean;
  configured: boolean;
  status: SurfaceStatus;
  origin: string | null;
  cards: FourmCard[];
  pages: FourmPage[];
  threads: FourmThread[];
  recentPosts: FourmRecentPost[];
  fetchedAt: number;
};

export type RefSurfaceItem = {
  id: string;
  assetId: string;
  filename: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  z: number;
  mediaUrl: string;
  link?: {
    url: string;
    title: string;
    siteName: string;
  };
};

export type RefSurfacePayload = {
  ok: boolean;
  configured: boolean;
  status: SurfaceStatus;
  boardId: string;
  sequence: number;
  items: RefSurfaceItem[];
  fetchedAt: number;
};

export type SlideKind =
  | "poster"
  | "stretch"
  | "image"
  | "video"
  | "windows"
  | "text";

export type SlidePosition = {
  scope: string;
  cursor: number;
  position: number;
  slideId: string | null;
  alternate: boolean;
  revision: number;
};

export type SlideEntry = {
  id: string;
  kind: SlideKind;
  title: string;
  body: string;
  mediaUrl: string | null;
  x: number;
  y: number;
  width: number;
};

export type SlidesSurfacePayload = {
  ok: boolean;
  configured: boolean;
  status: SurfaceStatus;
  position: SlidePosition | null;
  slides: SlideEntry[];
  fetchedAt: number;
};

export type HallSurfaceId =
  | "slides-projector"
  | "ref-wall"
  | "4orm-cards"
  | "4orm-forum"
  | "4orm-pages";

export type SurfaceId = HallSurfaceId | "4orm-kiosk";

export type SurfaceKind =
  | "slides"
  | "ref"
  | "4orm-cards"
  | "4orm-forum"
  | "4orm-pages";

export type AuthoredSurface = {
  id: SurfaceId;
  roomId: RoomId;
  kind: SurfaceKind;
  title: string;
  subtitle: string;
  pos: { x: number; y: number; z: number };
  yaw: number;
  size: { width: number; height: number };
  stand: { x: number; y: number; z: number };
};

export const AUTHORED_SURFACES: readonly AuthoredSurface[] = [
  {
    id: "slides-projector",
    roomId: "hall",
    kind: "slides",
    title: "Slides Projector",
    subtitle: "Live talk deck & media projection",
    pos: { x: 3.55, y: 2.65, z: -7.23 },
    yaw: 0,
    size: { width: 3.2, height: 1.8 },
    stand: { x: 3.55, y: 0, z: -5.4 },
  },
  {
    id: "ref-wall",
    roomId: "hall",
    kind: "ref",
    title: "Reference Wall",
    subtitle: "Projected Ref moodboard",
    pos: { x: 5.83, y: 2.35, z: -1.35 },
    yaw: -Math.PI / 2,
    size: { width: 3.4, height: 1.9 },
    stand: { x: 4.3, y: 0, z: -1.35 },
  },
  {
    id: "4orm-cards",
    roomId: "hall",
    kind: "4orm-cards",
    title: "4orm Member Cards",
    subtitle: "Neighborhood member directory",
    pos: { x: 5.83, y: 2.25, z: 2.65 },
    yaw: -Math.PI / 2,
    size: { width: 1.45, height: 1.9 },
    stand: { x: 4.3, y: 0, z: 2.65 },
  },
  {
    id: "4orm-forum",
    roomId: "hall",
    kind: "4orm-forum",
    title: "4orm Forum",
    subtitle: "Latest forum threads & replies",
    pos: { x: -5.83, y: 2.25, z: 2.85 },
    yaw: Math.PI / 2,
    size: { width: 1.45, height: 1.9 },
    stand: { x: -4.3, y: 0, z: 2.85 },
  },
  {
    id: "4orm-pages",
    roomId: "hall",
    kind: "4orm-pages",
    title: "4orm Places",
    subtitle: "Public member pages & zines",
    pos: { x: -3.45, y: 2.25, z: 7.23 },
    yaw: Math.PI,
    size: { width: 1.45, height: 1.9 },
    stand: { x: -3.45, y: 0, z: 5.6 },
  },
  {
    id: "4orm-kiosk",
    roomId: "street",
    kind: "4orm-pages",
    title: "4orm Noticeboard",
    subtitle: "Community cards, forum & pages",
    pos: { x: 0, y: 0, z: 0 },
    yaw: 0,
    size: { width: 1.1, height: 1.1 },
    stand: { x: 0, y: 0, z: 1.1 },
  },
];

export const HALL_SURFACES = AUTHORED_SURFACES.filter(
  (surface): surface is AuthoredSurface & { id: HallSurfaceId } =>
    surface.roomId === "hall",
);

export const STREET_KIOSK = AUTHORED_SURFACES.find(
  (surface) => surface.id === "4orm-kiosk",
)!;

export function getAuthoredSurface(id: string): AuthoredSurface | null {
  return AUTHORED_SURFACES.find((surface) => surface.id === id) ?? null;
}

export function nearestSurfaceInRange(
  roomId: RoomId,
  pose: { x: number; y: number; z: number },
  maxDistance = 3.2,
): AuthoredSurface | null {
  let best: AuthoredSurface | null = null;
  let bestDist = maxDistance;
  for (const surface of AUTHORED_SURFACES) {
    if (surface.roomId !== roomId) continue;
    const dist = Math.hypot(pose.x - surface.pos.x, pose.z - surface.pos.z);
    if (dist <= bestDist) {
      bestDist = dist;
      best = surface;
    }
  }
  return best;
}
