import type { CompilerGameProfile, NativeCompilerRequest } from "./compiler.js";
import {
  RemoteCompileRequestSchema,
  type MapBuildCapabilities,
} from "@harrhy/maps-editor/core";

export function originAllowed(
  origin: string | undefined,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  return origin === undefined || allowedOrigins.has(origin);
}

export interface CompileRequestLimits {
  readonly maxMapBytes: number;
  readonly maxAssets: number;
  readonly maxAssetBase64Bytes: number;
}

export function parseCompileRequest(
  value: unknown,
  limits: CompileRequestLimits = {
    maxMapBytes: 2 * 1024 * 1024,
    maxAssets: 16,
    maxAssetBase64Bytes: 32 * 1024 * 1024,
  },
): NativeCompilerRequest {
  const parsed = RemoteCompileRequestSchema.safeParse(value);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "profileId")) {
      throw new Error("Unknown compile profile");
    }
    throw new Error("Request contains invalid compile fields");
  }
  const request = parsed.data;
  if (request.profileId !== undefined && request.profileId !== "default") {
    throw new Error("Unknown compile profile");
  }
  if (Buffer.byteLength(request.mapText) > limits.maxMapBytes) {
    throw new Error(`Map source exceeds the ${limits.maxMapBytes} byte limit`);
  }
  if (
    request.assets !== undefined &&
    request.assets.length > limits.maxAssets
  ) {
    throw new Error("Request contains invalid compile assets");
  }
  const assetBase64Bytes =
    request.assets?.reduce((sum, asset) => sum + asset.base64.length, 0) ?? 0;
  if (assetBase64Bytes > limits.maxAssetBase64Bytes) {
    throw new Error(
      `Compile assets exceed the ${limits.maxAssetBase64Bytes} base64 byte limit`,
    );
  }
  return request;
}

export function helperCapabilities(
  compilerConfigured: boolean,
  game: CompilerGameProfile,
): MapBuildCapabilities {
  return {
    protocolVersion: 1,
    compileProfiles: compilerConfigured
      ? [
          {
            id: "default",
            label:
              game === "quake2" ? "Local q2tools-220" : "Local ericw-tools",
            game,
            qualities: ["preview", "final"],
          },
        ]
      : [],
  };
}
