import { tryResolveMediaRange } from "../shared/radio/media-range.ts";
import type {
  RadioRuntimeService,
  RoomRecord,
} from "../shared/radio/radio-types.ts";
import {
  isAllowedMediaType,
  normalizeMediaType,
} from "../shared/radio/track-metadata.ts";
import type { RadioCellStub, RadioRuntimeEnv } from "./radio-sql.ts";

export function createRadioRuntime(env: RadioRuntimeEnv): RadioRuntimeService {
  const directory = env.ROOM_DIRECTORY.getByName("global");
  return {
    async listRooms() {
      const response = await directory.fetch(
        "https://directory.internal/rooms",
      );
      if (!response.ok) throw new Error("Room directory unavailable");
      return (await response.json()) as RoomRecord[];
    },
    async getRoom(roomSlug) {
      const response = await directory.fetch(
        `https://directory.internal/rooms/${encodeURIComponent(roomSlug)}`,
      );
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Room directory unavailable");
      return (await response.json()) as RoomRecord;
    },
    async createRoom(room) {
      const response = await directory.fetch(
        `https://directory.internal/rooms/${encodeURIComponent(room.slug)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: room.name }),
        },
      );
      if (response.status === 409) return "exists";
      if (!response.ok) throw new Error("Could not create room");
      return "created";
    },
    fetchRoom(roomSlug, pathname, init) {
      return roomStub(env, roomSlug).fetch(
        cellRequest(roomSlug, pathname, init),
      );
    },
    uploadTrack(request, roomSlug, trackId) {
      return uploadTrack(request, env, roomSlug, trackId);
    },
    serveTrack(request, roomSlug, trackId) {
      return serveTrack(request, env, roomSlug, trackId);
    },
  };
}

function roomStub(env: RadioRuntimeEnv, roomSlug: string): RadioCellStub {
  return env.RADIO_ROOMS.getByName(roomSlug);
}

function cellRequest(
  roomSlug: string,
  pathname: string,
  source?: Request | RequestInit,
): Request {
  const init = source instanceof Request ? requestInit(source) : source;
  const headers = new Headers(init?.headers);
  headers.set("x-radio-room", roomSlug);
  return new Request("https://cell.internal" + pathname, { ...init, headers });
}

function requestInit(request: Request): RequestInit & { duplex?: "half" } {
  return {
    method: request.method,
    headers: request.headers,
    body: request.body,
    redirect: request.redirect,
    ...(request.body ? { duplex: "half" as const } : {}),
  };
}

async function markUploadFailed(
  stub: RadioCellStub,
  roomSlug: string,
  trackId: string,
): Promise<void> {
  await stub.fetch(
    cellRequest(roomSlug, `/tracks/${encodeURIComponent(trackId)}/failed`, {
      method: "POST",
    }),
  );
}

function isUnsatisfiableByteRange(
  rangeHeader: string | null,
  objectSize: number,
): boolean {
  if (!rangeHeader) return false;
  const trimmed = rangeHeader.trim();
  const byteMatch = /^bytes=(\d+)-(\d*)$/i.exec(trimmed);
  if (byteMatch) {
    const start = Number(byteMatch[1]);
    if (!Number.isFinite(start) || start >= objectSize) return true;
    if (byteMatch[2]) {
      const end = Number(byteMatch[2]);
      if (!Number.isFinite(end) || end < start) return true;
    }
    return false;
  }
  const suffixMatch = /^bytes=-(\d+)$/i.exec(trimmed);
  if (suffixMatch) {
    const suffix = Number(suffixMatch[1]);
    return !Number.isFinite(suffix) || suffix <= 0 || objectSize <= 0;
  }
  return false;
}

async function uploadTrack(
  request: Request,
  env: RadioRuntimeEnv,
  roomSlug: string,
  trackId: string,
): Promise<Response> {
  const stub = roomStub(env, roomSlug);
  const uploadResponse = await stub.fetch(
    cellRequest(roomSlug, `/tracks/${encodeURIComponent(trackId)}/upload`),
  );
  if (!uploadResponse.ok) return uploadResponse;
  const upload = (await uploadResponse.json()) as {
    track: { mediaType?: string; upload: { sizeBytes: number } };
    objectKey: string;
  };
  if (!request.body) {
    await markUploadFailed(stub, roomSlug, trackId);
    return Response.json({ error: "Missing track file" }, { status: 400 });
  }

  const rawLength = request.headers.get("Content-Length");
  if (rawLength !== null) {
    const trimmedLength = rawLength.trim();
    const declaredLength = /^\d+$/.test(trimmedLength)
      ? Number(trimmedLength)
      : Number.NaN;
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
      await markUploadFailed(stub, roomSlug, trackId);
      return Response.json(
        { error: "Invalid Content-Length" },
        { status: 400 },
      );
    }
    if (declaredLength > upload.track.upload.sizeBytes) {
      await markUploadFailed(stub, roomSlug, trackId);
      return Response.json({ error: "File is too large" }, { status: 400 });
    }
  }

  const reservedType = normalizeMediaType(upload.track.mediaType);
  const hasContentType = request.headers.has("Content-Type");
  const requestType = normalizeMediaType(request.headers.get("Content-Type"));
  const isRequestAllowed =
    (!hasContentType && requestType === "") ||
    isAllowedMediaType(requestType) ||
    (requestType === "application/octet-stream" &&
      (!reservedType || isAllowedMediaType(reservedType)));
  if (!isRequestAllowed) {
    await markUploadFailed(stub, roomSlug, trackId);
    return Response.json({ error: "Unsupported media type" }, { status: 415 });
  }
  const storedContentType = isAllowedMediaType(reservedType)
    ? reservedType
    : isAllowedMediaType(requestType)
      ? requestType
      : "application/octet-stream";

  try {
    const object = await env.TRACKS.put(upload.objectKey, request.body, {
      httpMetadata: {
        contentType: storedContentType,
      },
    });
    if (!object || object.size !== upload.track.upload.sizeBytes) {
      await env.TRACKS.delete(upload.objectKey);
      throw new Error("Upload size did not match the selected file");
    }
    const completion = await stub.fetch(
      cellRequest(roomSlug, `/tracks/${encodeURIComponent(trackId)}/complete`, {
        method: "POST",
      }),
    );
    if (!completion.ok) await env.TRACKS.delete(upload.objectKey);
    return completion;
  } catch (error) {
    await markUploadFailed(stub, roomSlug, trackId);
    return Response.json({ error: errorMessage(error) }, { status: 400 });
  }
}

async function serveTrack(
  request: Request,
  env: RadioRuntimeEnv,
  roomSlug: string,
  trackId: string,
): Promise<Response> {
  const rangeHeader = request.headers.get("Range");
  const object = await env.TRACKS.get(
    `rooms/${roomSlug}/tracks/${trackId}`,
    rangeHeader ? { range: request.headers } : undefined,
  );
  if (!object) return new Response("Not Found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  const rawContentType = normalizeMediaType(headers.get("Content-Type"));
  headers.set(
    "Content-Type",
    isAllowedMediaType(rawContentType)
      ? rawContentType
      : "application/octet-stream",
  );
  headers.set("Accept-Ranges", "bytes");
  headers.set("ETag", object.httpEtag);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", "private, no-store");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");

  if (rangeHeader && isUnsatisfiableByteRange(rangeHeader, object.size)) {
    void object.body?.cancel().catch(() => {});
    headers.set("Content-Range", `bytes */${object.size}`);
    headers.delete("Content-Length");
    return new Response(null, { status: 416, headers });
  }

  const isRangeResponse =
    Boolean(rangeHeader) && "range" in object && Boolean(object.range);
  if (isRangeResponse && object.range) {
    const resolved = tryResolveMediaRange(object.range, object.size);
    if (!resolved || (request.method !== "HEAD" && !object.body)) {
      headers.set("Content-Range", `bytes */${object.size}`);
      headers.delete("Content-Length");
      return new Response(null, { status: 416, headers });
    }
    headers.set(
      "Content-Range",
      `bytes ${resolved.offset}-${resolved.offset + resolved.length - 1}/${object.size}`,
    );
    headers.set("Content-Length", String(resolved.length));
    return new Response(
      request.method === "HEAD" ? null : (object.body ?? null),
      {
        status: 206,
        headers,
      },
    );
  }

  if (rangeHeader && request.method !== "HEAD" && !object.body) {
    headers.set("Content-Range", `bytes */${object.size}`);
    headers.delete("Content-Length");
    return new Response(null, { status: 416, headers });
  }

  headers.set("Content-Length", String(object.size));
  return new Response(
    request.method === "HEAD" ? null : (object.body ?? null),
    {
      status: 200,
      headers,
    },
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Request failed";
}
