import { parseMapSource } from "@harrhy/maps-editor/core";
import {
  ReplaceHostedMapSourceRequestSchema,
  type HostedMapLaunch,
  type ReplaceHostedMapSourceResult,
} from "@harrhy/maps-protocol";
import { openDB, type DBSchema } from "idb";
import { createWorldviewRpc, type WorldviewApi } from "./worldview-rpc.ts";

const MAX_SOURCE_BYTES = 2 * 1_024 * 1_024;

export interface HostedSourceBaseline {
  readonly id: string;
  readonly projectId: string;
  readonly format: HostedMapLaunch["format"];
  readonly mapVersion: number;
  readonly sourceSha256: string;
  readonly source: string;
}

export interface HostedSourceDraft {
  readonly mapId: string;
  readonly baseline: HostedSourceBaseline;
  readonly source: string;
  readonly updatedAt: number;
}

interface DraftDatabase extends DBSchema {
  drafts: {
    key: string;
    value: HostedSourceDraft;
  };
}

async function openDraftDatabase() {
  return openDB<DraftDatabase>("tea-maps-hosted-source-drafts", 1, {
    upgrade(connection) {
      connection.createObjectStore("drafts", { keyPath: "mapId" });
    },
  });
}

export async function loadHostedSourceDraft(
  mapId: string,
): Promise<HostedSourceDraft | null> {
  const db = await openDraftDatabase();
  try {
    const value = await db.get("drafts", mapId);
    return value?.mapId === mapId &&
      value.baseline?.id === mapId &&
      typeof value.source === "string"
      ? value
      : null;
  } finally {
    db.close();
  }
}

export async function saveHostedSourceDraft(
  draft: HostedSourceDraft,
): Promise<void> {
  const db = await openDraftDatabase();
  try {
    await db.put("drafts", draft);
  } finally {
    db.close();
  }
}

export async function clearHostedSourceDraft(mapId: string): Promise<void> {
  const db = await openDraftDatabase();
  try {
    await db.delete("drafts", mapId);
  } finally {
    db.close();
  }
}

export async function readHostedSource(
  mapId: string,
  rpc: Pick<WorldviewApi, "getMap"> = createWorldviewRpc(),
): Promise<HostedMapLaunch> {
  return rpc.getMap(mapId);
}

export async function replaceHostedSource(
  baseline: HostedSourceBaseline,
  source: string,
  rpc: Pick<WorldviewApi, "replaceMapSource"> = createWorldviewRpc(),
): Promise<ReplaceHostedMapSourceResult> {
  if (new TextEncoder().encode(source).byteLength > MAX_SOURCE_BYTES) {
    throw new Error("Hosted maps are limited to 2 MiB of source");
  }
  const document = parseMapSource(source).document;
  const hasFaces = document.entities.some((entity) =>
    entity.primitives.some(
      (primitive) => primitive.kind === "brush" && primitive.faces.length > 0,
    ),
  );
  if (hasFaces && document.faceSyntax !== baseline.format) {
    throw new Error("Map face syntax does not match the hosted map");
  }
  const request = ReplaceHostedMapSourceRequestSchema.parse({
    expectedMapVersion: baseline.mapVersion,
    expectedSourceSha256: baseline.sourceSha256,
    source,
  });
  return rpc.replaceMapSource(baseline.projectId, baseline.id, request);
}
