import "fake-indexeddb/auto";
import { serializeMap, createStarterDocument } from "@harrhy/maps-editor/core";
import { deleteDB } from "idb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearHostedSourceDraft,
  loadHostedSourceDraft,
  replaceHostedSource,
  saveHostedSourceDraft,
  type HostedSourceBaseline,
} from "../editor-hosted-source.ts";

const databaseName = "tea-maps-hosted-source-drafts";
const baseline: HostedSourceBaseline = {
  id: "map-1",
  projectId: "project-1",
  format: "valve-220",
  mapVersion: 7,
  sourceSha256: "a".repeat(64),
  source: serializeMap(createStarterDocument()),
};

beforeEach(() => deleteDB(databaseName));
afterEach(() => deleteDB(databaseName));

it("preserves a hosted source draft separately by map", async () => {
  await saveHostedSourceDraft({
    mapId: baseline.id,
    baseline,
    source: `${baseline.source}\n// draft`,
    updatedAt: 123,
  });

  expect((await loadHostedSourceDraft("map-1"))?.source).toContain("draft");
  expect(await loadHostedSourceDraft("map-2")).toBeNull();
  await clearHostedSourceDraft("map-1");
  expect(await loadHostedSourceDraft("map-1")).toBeNull();
});

it("sends the reviewed version and hash and keeps conflicts explicit", async () => {
  const replaceMapSource = vi.fn(
    async (
      projectId: string,
      mapId: string,
      input: {
        expectedMapVersion: number;
        expectedSourceSha256: string;
        source: string;
      },
    ) => {
      expect(projectId).toBe("project-1");
      expect(mapId).toBe("map-1");
      expect(input).toMatchObject({
        expectedMapVersion: 7,
        expectedSourceSha256: "a".repeat(64),
      });
      return {
        status: "conflict" as const,
        mapVersion: 8,
        sourceSha256: "b".repeat(64),
      };
    },
  );

  const result = await replaceHostedSource(baseline, baseline.source, {
    replaceMapSource,
  });
  expect(result).toMatchObject({ status: "conflict", mapVersion: 8 });
  expect(replaceMapSource).toHaveBeenCalledTimes(1);
});

it("rejects incompatible map syntax before sending a replacement", async () => {
  const replaceMapSource = vi.fn();
  await expect(
    replaceHostedSource({ ...baseline, format: "quake" }, baseline.source, {
      replaceMapSource,
    }),
  ).rejects.toThrow(/face syntax/);
  expect(replaceMapSource).not.toHaveBeenCalled();
});

it("allows brush-less valve-220 source replacement without failing syntax check", async () => {
  const source = '{\n"classname" "worldspawn"\n}\n';
  const replaceMapSource = vi.fn(async () => ({
    status: "replaced" as const,
    map: {
      mapId: baseline.id,
      mapVersion: 8,
      document: createStarterDocument(),
      source,
      sourceSha256: "c".repeat(64),
    },
  }));
  const result = await replaceHostedSource(baseline, source, {
    replaceMapSource,
  });
  expect(result.status).toBe("replaced");
  expect(replaceMapSource).toHaveBeenCalledTimes(1);
});
