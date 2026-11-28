import { parseMapSource } from "@harrhy/maps-editor/core";
import type { HostedMapSnapshot } from "@harrhy/maps-protocol";
import type { MapsServiceCell } from "./maps-service-cell.ts";
import type { HostedCreatedMap } from "./rpc-api.ts";
import { MAX_HOSTED_MAP_BYTES, ServiceHttpError } from "./service-http.ts";

const EMPTY_MAP = '{\n"classname" "worldspawn"\n}\n';

export async function createHostedMap(input: {
  readonly env: Env;
  readonly service: DurableObjectStub<MapsServiceCell>;
  readonly projectId: string;
  readonly userId: string;
  readonly name: string;
  readonly format: "valve-220" | "quake";
  readonly source?: string;
}): Promise<HostedCreatedMap> {
  const source = input.source ?? EMPTY_MAP;
  if (new TextEncoder().encode(source).byteLength > MAX_HOSTED_MAP_BYTES) {
    throw new ServiceHttpError(
      413,
      "Hosted maps are limited to 2 MiB of source",
    );
  }
  if (input.source !== undefined) {
    let document;
    try {
      document = parseMapSource(input.source).document;
    } catch (error) {
      throw new ServiceHttpError(
        400,
        `Invalid map source: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const hasFaces = document.entities.some((entity) =>
      entity.primitives.some(
        (primitive) => primitive.kind === "brush" && primitive.faces.length > 0,
      ),
    );
    if (hasFaces && document.faceSyntax !== input.format) {
      throw new ServiceHttpError(
        400,
        "Map face syntax does not match the hosted map",
      );
    }
  }
  if (await input.service.hasMapNamed(input.projectId, input.name)) {
    throw new ServiceHttpError(409, "A map with this name already exists");
  }

  const mapId = await input.service.createMapId();
  const map = await input.service.tryCreateMap({
    id: mapId,
    projectId: input.projectId,
    userId: input.userId,
    name: input.name,
    format: input.format,
  });
  if (!map) {
    throw new ServiceHttpError(409, "A map with this name already exists");
  }

  let snapshot: HostedMapSnapshot;
  try {
    snapshot = (await input.env.MAP_CELLS.getByName(mapId).initialize(
      mapId,
      source,
    )) as unknown as HostedMapSnapshot;
  } catch (error) {
    await input.service.rollbackMap(mapId);
    throw error;
  }
  await input.service.notifyProjectChanged(input.projectId);
  return { ...map, ...snapshot };
}
