import { HostedResourceMountedResponseSchema } from "@harrhy/maps-protocol";
import { R2BlobStore } from "./blob-store.ts";
import {
  attachmentContentDisposition,
  RESOURCE_KINDS,
  resourceName,
  resourcePathMatchesKind,
  safeDownloadMediaType,
} from "./resource-input.ts";
import {
  MAX_PROJECT_ASSET_BYTES,
  MAX_RESOURCE_FILE_BYTES,
} from "./resource-limits.ts";
import {
  AUTOMATION_COOKIE,
  cookie,
  rejectCrossOriginMutation,
  resolvePublicOrigin,
  SESSION_COOKIE,
  webError,
  webErrorFromUnknown,
  webJson,
  type AuthContext,
} from "./service-http.ts";

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function cancelUnreadBodyAndRespond(
  request: Request,
  response: Response,
): Promise<Response> {
  if (request.body !== null && !request.bodyUsed && !request.body.locked) {
    await request.body.cancel().catch(() => undefined);
  }
  return response;
}

async function resolveAuthForProject(
  request: Request,
  env: Env,
  projectId: string,
): Promise<AuthContext | Response> {
  const service = env.MAPS_SERVICE.getByName("main");
  const auth = await service.resolveAuth(
    cookie(request, SESSION_COOKIE),
    cookie(request, AUTOMATION_COOKIE),
  );
  if (!auth) return webError(401, "Authentication required");
  if (auth.automationProjectId && auth.automationProjectId !== projectId) {
    return webError(401, "Authentication required");
  }
  return auth;
}

export async function handleResourceBinaryRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const service = env.MAPS_SERVICE.getByName("main");
  const blobs = new R2BlobStore(env.BLOBS);

  const uploadMatch = /^\/api\/projects\/([^/]+)\/resources\/upload$/.exec(
    pathname,
  );
  if (method === "PUT" && uploadMatch) {
    const publicOrigin = resolvePublicOrigin(request, env);
    const denied = rejectCrossOriginMutation(request, publicOrigin);
    if (denied) return cancelUnreadBodyAndRespond(request, denied);
    const projectId = decodeParam(uploadMatch[1]!);
    const authOrError = await resolveAuthForProject(request, env, projectId);
    if (authOrError instanceof Response) {
      return cancelUnreadBodyAndRespond(request, authOrError);
    }
    try {
      if ((await service.role(projectId, authOrError.user.id)) !== "owner") {
        return cancelUnreadBodyAndRespond(
          request,
          webError(403, "Owner access required"),
        );
      }
      const name = resourceName(url.searchParams.get("name"));
      const kind = url.searchParams.get("kind");
      if (!name || !kind || !RESOURCE_KINDS.has(kind)) {
        return cancelUnreadBodyAndRespond(
          request,
          webError(400, "Choose a supported resource name and kind"),
        );
      }
      if (!resourcePathMatchesKind(name, kind)) {
        return cancelUnreadBodyAndRespond(
          request,
          webError(400, "Choose a safe textures/ or env/ asset path"),
        );
      }
      const contentLengthHeader = request.headers.get("content-length");
      let declaredSize: number | null = null;
      if (contentLengthHeader !== null) {
        const trimmedContentLength = contentLengthHeader.trim();
        if (!/^\d+$/.test(trimmedContentLength)) {
          return cancelUnreadBodyAndRespond(
            request,
            webError(400, "Invalid Content-Length header"),
          );
        }
        declaredSize = Number(trimmedContentLength);
        if (
          !Number.isSafeInteger(declaredSize) ||
          declaredSize > MAX_RESOURCE_FILE_BYTES
        ) {
          return cancelUnreadBodyAndRespond(
            request,
            webError(413, "Project assets must be at most 512 MiB per file"),
          );
        }
      }
      const usedBytes = await service.projectAssetBytes(projectId);
      const remainingQuotaBytes = Math.max(
        0,
        MAX_PROJECT_ASSET_BYTES - usedBytes,
      );
      if (declaredSize !== null && declaredSize > remainingQuotaBytes) {
        return cancelUnreadBodyAndRespond(
          request,
          webError(413, "Project assets exceed the 1 GiB quota"),
        );
      }
      if (!request.body) {
        return cancelUnreadBodyAndRespond(
          request,
          webError(400, "Request body is required"),
        );
      }
      const maxUploadBytes = Math.min(
        MAX_RESOURCE_FILE_BYTES,
        remainingQuotaBytes,
      );
      let stored;
      try {
        stored = await blobs.putStream(
          request.body,
          maxUploadBytes,
          declaredSize,
        );
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "status" in error &&
          error.status === 413 &&
          maxUploadBytes < MAX_RESOURCE_FILE_BYTES
        ) {
          return cancelUnreadBodyAndRespond(
            request,
            webError(413, "Project assets exceed the 1 GiB quota"),
          );
        }
        throw error;
      }
      const mount = await service.createResourceMount({
        projectId,
        userId: authOrError.user.id,
        provider: "upload",
        providerAssetId: stored.sha256,
        expectedSha256: stored.sha256,
        kind,
        displayName: name,
        size: stored.size,
        metadata: {
          mimeType: safeDownloadMediaType(request.headers.get("content-type")),
        },
      });
      if (!mount) {
        return cancelUnreadBodyAndRespond(
          request,
          webError(403, "Owner access required"),
        );
      }
      return webJson(201, HostedResourceMountedResponseSchema, { mount });
    } catch (error) {
      return cancelUnreadBodyAndRespond(request, webErrorFromUnknown(error));
    }
  }

  const contentMatch =
    /^\/api\/projects\/([^/]+)\/resources\/([^/]+)\/content$/.exec(pathname);
  if (method === "GET" && contentMatch) {
    const projectId = decodeParam(contentMatch[1]!);
    const mountId = decodeParam(contentMatch[2]!);
    const authOrError = await resolveAuthForProject(request, env, projectId);
    if (authOrError instanceof Response) return authOrError;
    const mount = await service.resourceMount(
      projectId,
      mountId,
      authOrError.user.id,
    );
    if (!mount) return webError(404, "Resource not found");
    const opened = await blobs.openStream(mount.expectedSha256);
    if (!opened) {
      return webError(503, "Pinned resource cache is unavailable");
    }
    return new Response(opened.body, {
      status: 200,
      headers: {
        "Content-Type": safeDownloadMediaType(mount.mimeType),
        "Content-Length": String(opened.size),
        "Content-Disposition": attachmentContentDisposition(mount.displayName),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, max-age=31536000, immutable",
        ETag: `"${mount.expectedSha256}"`,
      },
    });
  }

  const artifactMatch =
    /^\/api\/maps\/([^/]+)\/builds\/([^/]+)\/artifacts\/([a-f0-9]{64})$/.exec(
      pathname,
    );
  if (method === "GET" && artifactMatch) {
    const mapId = decodeParam(artifactMatch[1]!);
    const buildId = decodeParam(artifactMatch[2]!);
    const sha256 = artifactMatch[3]!;
    const auth = await service.resolveAuth(
      cookie(request, SESSION_COOKIE),
      cookie(request, AUTOMATION_COOKIE),
    );
    if (!auth) return webError(401, "Authentication required");
    const map = await service.map(mapId, auth.user.id);
    if (!map) return webError(404, "Build artifact not found");
    if (
      auth.automationProjectId &&
      auth.automationProjectId !== map.projectId
    ) {
      return webError(401, "Authentication required");
    }
    const build = await service.build(mapId, buildId, auth.user.id);
    const artifact = build?.result?.artifacts?.find(
      (candidate) => candidate.sha256 === sha256,
    );
    if (!artifact) return webError(404, "Build artifact not found");
    const opened = await blobs.openStream(artifact.sha256);
    if (!opened) return webError(404, "Build artifact data not found");
    return new Response(opened.body, {
      status: 200,
      headers: {
        "Content-Type": safeDownloadMediaType(artifact.mediaType),
        "Content-Length": String(opened.size),
        "Content-Disposition": attachmentContentDisposition(artifact.name),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  }

  return null;
}
