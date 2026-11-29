import { createStarterDocument, serializeMap } from "@harrhy/maps-editor/core";
import { expect, it, vi } from "vitest";
import {
  createHostedMap,
  createHostedProject,
} from "../editor-hosted-create.ts";

it("creates a project and uploads a matching map through Cap'n Web RPC", async () => {
  const document = createStarterDocument();
  const source = serializeMap(document);
  const rpc = {
    createProject: vi.fn(
      async (input: { name: string; game: "quake" | "goldsrc" | "gower" }) => {
        expect(input).toEqual({ name: "Tea maps", game: "quake" });
        return {
          id: "project-1",
          slug: "tea-maps",
          name: "Tea maps",
          game: "quake" as const,
          role: "owner" as const,
          updatedAt: 1,
        };
      },
    ),
    createMap: vi.fn(
      async (
        projectId: string,
        input: { name: string; format: "valve-220" | "quake"; source?: string },
      ) => {
        expect(projectId).toBe("project-1");
        expect(input).toEqual({
          name: "first.map",
          format: "valve-220",
          source,
        });
        return {
          id: "map-1",
          slug: "first",
          name: "first.map",
          format: "valve-220" as const,
          updatedAt: 1,
          mapId: "map-1",
          mapVersion: 0,
          document,
          source,
          sourceSha256: "a".repeat(64),
        };
      },
    ),
  };

  const project = await createHostedProject("Tea maps", "quake", rpc);
  const map = await createHostedMap(
    project.id,
    project.game,
    "first.map",
    "valve-220",
    new File([source], "first.map", { type: "text/plain" }),
    rpc,
  );
  expect(map.id).toBe("map-1");
  expect(rpc.createProject).toHaveBeenCalledTimes(1);
  expect(rpc.createMap).toHaveBeenCalledTimes(1);
});

it("rejects incompatible source before creating a hosted map", async () => {
  const createMap = vi.fn();
  const classicSource =
    '{\n"classname" "worldspawn"\n{\n( 0 0 0 ) ( 0 64 0 ) ( 0 0 64 ) STONE 0 0 0 1 1\n}\n}\n';
  await expect(
    createHostedMap(
      "project-1",
      "goldsrc",
      "classic.map",
      "valve-220",
      new File([classicSource], "classic.map"),
      { createMap },
    ),
  ).rejects.toThrow(/face syntax/);
  expect(createMap).not.toHaveBeenCalled();
});
