import {
  gameProfileSupportsFaceSyntax,
  parseMapSource,
  mapsGameProfile,
} from "@harrhy/maps-editor/core";
import {
  CreateHostedMapRequestSchema,
  CreateHostedProjectRequestSchema,
  HostedMapFormatSchema,
  type HostedGame,
} from "@harrhy/maps-protocol";
import { createWorldviewRpc, type WorldviewApi } from "./worldview-rpc.ts";

const MAX_MAP_BYTES = 2 * 1_024 * 1_024;

export async function createHostedProject(
  name: string,
  game: string,
  rpc: Pick<WorldviewApi, "createProject"> = createWorldviewRpc(),
) {
  const request = CreateHostedProjectRequestSchema.parse({ name, game });
  return rpc.createProject(request);
}

export async function createHostedMap(
  projectId: string,
  game: HostedGame,
  name: string,
  format: string,
  sourceFile: File | null,
  rpc: Pick<WorldviewApi, "createMap"> = createWorldviewRpc(),
) {
  const selectedFormat = HostedMapFormatSchema.parse(format);
  if (!gameProfileSupportsFaceSyntax(mapsGameProfile(game), selectedFormat)) {
    throw new Error(
      `${mapsGameProfile(game).label} does not support that map format`,
    );
  }
  if (sourceFile && sourceFile.size > MAX_MAP_BYTES)
    throw new Error("Map files must be at most 2 MiB");
  const source = sourceFile?.size ? await sourceFile.text() : undefined;
  if (source) {
    if (new TextEncoder().encode(source).byteLength > MAX_MAP_BYTES)
      throw new Error("Map files must be at most 2 MiB");
    const document = parseMapSource(source).document;
    const hasFaces = document.entities.some((entity) =>
      entity.primitives.some(
        (primitive) => primitive.kind === "brush" && primitive.faces.length > 0,
      ),
    );
    if (hasFaces && document.faceSyntax !== selectedFormat)
      throw new Error("Map face syntax does not match the selected format");
  }
  const request = CreateHostedMapRequestSchema.parse({
    name,
    format: selectedFormat,
    ...(source ? { source } : {}),
  });
  return rpc.createMap(projectId, request);
}
