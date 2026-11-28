import { CreateHostedCheckpointRequestSchema } from "@harrhy/maps-protocol";
import { createWorldviewRpc, type WorldviewApi } from "./worldview-rpc.ts";

export async function listHostedCheckpoints(
  mapId: string,
  rpc: Pick<WorldviewApi, "listCheckpoints"> = createWorldviewRpc(),
) {
  return rpc.listCheckpoints(mapId);
}

export async function readHostedCheckpointSource(
  mapId: string,
  checkpointId: string,
  rpc: Pick<WorldviewApi, "checkpointSource"> = createWorldviewRpc(),
) {
  return rpc.checkpointSource(mapId, checkpointId);
}

export async function createHostedCheckpoint(
  mapId: string,
  name: string,
  rpc: Pick<WorldviewApi, "createCheckpoint"> = createWorldviewRpc(),
) {
  const request = CreateHostedCheckpointRequestSchema.parse({ name });
  return rpc.createCheckpoint(mapId, request.name);
}
