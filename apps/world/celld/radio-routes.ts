import {
  normalizeRoomName,
  normalizeRoomSlug,
  roomSlugFromName,
} from "../shared/radio/room-id.ts";
import { createRadioRuntime } from "./radio-runtime.ts";
import type { RadioRuntimeEnv } from "./radio-sql.ts";

export interface RadioRouteEnv extends RadioRuntimeEnv {
  HARRHY_WORLD_ORIGIN?: string;
}

const noStore = { "Cache-Control": "no-store" };
const TRACK_ID_PATTERN = /^[a-zA-Z0-9-]{1,64}$/;

export function parseConfiguredWorldOrigin(raw?: string): string | null {
  if (!raw) return null;
  const parsed = URL.parse(raw);
  if (
    !parsed ||
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.origin !== raw
  ) {
    return null;
  }
  return parsed.origin;
}

export function checkSameOrigin(
  request: Request,
  rawOrigin?: string,
): Response | null {
  const origin = parseConfiguredWorldOrigin(rawOrigin);
  if (!origin) {
    return new Response("World origin is not configured", { status: 503 });
  }
  const requestOrigin = request.headers.get("Origin");
  if (requestOrigin !== null) {
    return requestOrigin === origin
      ? null
      : new Response(null, { status: 403 });
  }
  if (request.headers.get("Sec-Fetch-Site") === "same-origin") {
    return null;
  }
  return new Response(null, { status: 403 });
}

export function sanitizeListenerName(raw: string | null): string {
  if (!raw) return "Listener";
  const cleaned = Array.from(
    raw
      .normalize("NFKC")
      .replace(/\p{Cc}/gu, "")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, 40)
    .join("");
  return cleaned || "Listener";
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export async function handleRadioRequest(
  request: Request,
  env: RadioRouteEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const head = method === "HEAD";
  const runtime = createRadioRuntime(env);

  if (pathname === "/radio/rooms") {
    if (method === "GET" || head) {
      const rooms = await runtime.listRooms();
      return new Response(head ? null : JSON.stringify(rooms), {
        status: 200,
        headers: { ...noStore, "Content-Type": "application/json" },
      });
    }
    if (method === "POST") {
      const denied = checkSameOrigin(request, env.HARRHY_WORLD_ORIGIN);
      if (denied) return denied;
      const body = (await request.json().catch(() => null)) as {
        name?: unknown;
        slug?: unknown;
      } | null;
      const rawName = typeof body?.name === "string" ? body.name : "";
      const name = normalizeRoomName(rawName);
      const slug =
        typeof body?.slug === "string"
          ? normalizeRoomSlug(body.slug)
          : roomSlugFromName(name);
      if (!slug || !name || name.length > 48) {
        return Response.json(
          { error: "Use a room name (1-48 chars) and lowercase slug." },
          { status: 400, headers: noStore },
        );
      }
      const result = await runtime.createRoom({ slug, name });
      if (result === "exists") {
        return Response.json(
          { error: "Room already exists" },
          { status: 409, headers: noStore },
        );
      }
      return Response.json({ slug, name }, { status: 201, headers: noStore });
    }
    return new Response(null, { status: 405 });
  }

  const wsMatch = /^\/radio\/ws\/([^/]+)$/.exec(pathname);
  if (wsMatch) {
    if (method !== "GET") return new Response(null, { status: 405 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, {
        status: 426,
        headers: { Upgrade: "websocket" },
      });
    }
    const origin = parseConfiguredWorldOrigin(env.HARRHY_WORLD_ORIGIN);
    if (!origin) {
      return new Response("World origin is not configured", { status: 503 });
    }
    if (request.headers.get("Origin") !== origin) {
      return new Response(null, { status: 403 });
    }
    if (request.headers.has("Sec-WebSocket-Protocol")) {
      return new Response(null, { status: 400 });
    }
    const decodedSlug = decodeSegment(wsMatch[1]!);
    const roomSlug = decodedSlug ? normalizeRoomSlug(decodedSlug) : null;
    if (!roomSlug) return new Response("Room not found", { status: 404 });
    const room = await runtime.getRoom(roomSlug);
    if (!room) return new Response("Room not found", { status: 404 });

    const headers = new Headers(request.headers);
    headers.set(
      "x-radio-listener-name",
      sanitizeListenerName(url.searchParams.get("name")),
    );
    headers.delete("x-radio-session-expires-at");
    return runtime.fetchRoom(room.slug, "/websocket", { headers });
  }

  const roomMatch = /^\/radio\/rooms\/([^/]+)$/.exec(pathname);
  if (roomMatch) {
    if (method !== "GET" && !head) return new Response(null, { status: 405 });
    const decodedSlug = decodeSegment(roomMatch[1]!);
    const roomSlug = decodedSlug ? normalizeRoomSlug(decodedSlug) : null;
    if (!roomSlug) return new Response("Room not found", { status: 404 });
    const room = await runtime.getRoom(roomSlug);
    if (!room) return new Response("Room not found", { status: 404 });
    const response = await runtime.fetchRoom(room.slug, "/snapshot");
    if (!head) return response;
    return new Response(null, {
      status: response.status,
      headers: response.headers,
    });
  }

  const tracksMatch = /^\/radio\/rooms\/([^/]+)\/tracks$/.exec(pathname);
  if (tracksMatch) {
    if (method !== "POST") return new Response(null, { status: 405 });
    const denied = checkSameOrigin(request, env.HARRHY_WORLD_ORIGIN);
    if (denied) return denied;
    const decodedSlug = decodeSegment(tracksMatch[1]!);
    const roomSlug = decodedSlug ? normalizeRoomSlug(decodedSlug) : null;
    if (!roomSlug) return new Response("Room not found", { status: 404 });
    const room = await runtime.getRoom(roomSlug);
    if (!room) return new Response("Room not found", { status: 404 });
    return runtime.fetchRoom(room.slug, "/tracks", request);
  }

  const contentMatch =
    /^\/radio\/rooms\/([^/]+)\/tracks\/([^/]+)\/content$/.exec(pathname);
  if (contentMatch) {
    if (method !== "PUT") return new Response(null, { status: 405 });
    const denied = checkSameOrigin(request, env.HARRHY_WORLD_ORIGIN);
    if (denied) return denied;
    const decodedSlug = decodeSegment(contentMatch[1]!);
    const decodedTrackId = decodeSegment(contentMatch[2]!);
    const roomSlug = decodedSlug ? normalizeRoomSlug(decodedSlug) : null;
    if (
      !roomSlug ||
      !decodedTrackId ||
      !TRACK_ID_PATTERN.test(decodedTrackId)
    ) {
      return new Response("Not Found", { status: 404 });
    }
    const room = await runtime.getRoom(roomSlug);
    if (!room) return new Response("Room not found", { status: 404 });
    return runtime.uploadTrack(request, room.slug, decodedTrackId);
  }

  const mediaMatch = /^\/radio\/media\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (mediaMatch) {
    if (method !== "GET" && !head) return new Response(null, { status: 405 });
    const decodedSlug = decodeSegment(mediaMatch[1]!);
    const decodedTrackId = decodeSegment(mediaMatch[2]!);
    const roomSlug = decodedSlug ? normalizeRoomSlug(decodedSlug) : null;
    if (
      !roomSlug ||
      !decodedTrackId ||
      !TRACK_ID_PATTERN.test(decodedTrackId)
    ) {
      return new Response("Not Found", { status: 404 });
    }
    const room = await runtime.getRoom(roomSlug);
    if (!room) return new Response("Room not found", { status: 404 });
    return runtime.serveTrack(request, room.slug, decodedTrackId);
  }

  return new Response("Not Found", { status: 404 });
}
