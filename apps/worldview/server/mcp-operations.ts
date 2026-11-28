import { HostedGameSchema } from "@harrhy/maps-protocol";
import { z } from "zod";
import { R2BlobStore } from "./blob-store.ts";
import { bytesToBase64 } from "./crypto-helpers.ts";
import type { MapsServiceCell } from "./maps-service-cell.ts";
import {
  canEditProject,
  MAX_HOSTED_MAP_BYTES,
  ServiceHttpError,
  type MapsUser,
} from "./service-http.ts";

export interface McpRuntimeContext {
  readonly env: Env;
  readonly service: DurableObjectStub<MapsServiceCell>;
  readonly publicOrigin: string;
}

interface McpOperation {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
  };
  execute(
    context: McpRuntimeContext,
    user: MapsUser,
    input: unknown,
  ): Promise<unknown>;
}

function operation<T extends z.ZodType>(
  name: string,
  description: string,
  schema: T,
  readOnly: boolean,
  run: (
    context: McpRuntimeContext,
    user: MapsUser,
    input: z.output<T>,
  ) => unknown,
): McpOperation {
  return {
    name,
    description,
    inputSchema: z.toJSONSchema(schema, { target: "draft-7" }) as Record<
      string,
      unknown
    >,
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: false,
      idempotentHint: readOnly,
      openWorldHint: false,
    },
    execute: async (context, user, input) =>
      run(context, user, schema.parse(input)),
  };
}

const ProjectId = z.string().min(1).max(256);
const MapId = z.string().min(1).max(256);
const Name = z.string().trim().min(1).max(120);

const mcpOperations = [
  operation(
    "tea_maps_list_projects",
    "List projects accessible to this Maps administrator.",
    z.strictObject({}),
    true,
    async (context, user) => ({
      projects: await context.service.listProjects(user.id),
    }),
  ),
  operation(
    "tea_maps_create_project",
    "Create a hosted Worldview project owned by this account.",
    z.strictObject({ name: Name, game: HostedGameSchema }),
    false,
    async (context, user, input) => ({
      project: await context.service.createProject(
        user.id,
        input.name,
        input.game,
      ),
    }),
  ),
  operation(
    "tea_maps_get_project",
    "Inspect one accessible project, its maps, and pinned assets.",
    z.strictObject({ projectId: ProjectId }),
    true,
    async (context, user, input) => {
      const project = await context.service.project(input.projectId, user.id);
      if (!project) throw new ServiceHttpError(404, "Project not found");
      const [resources, assetBytes] = await Promise.all([
        context.service.listResourceMounts(input.projectId, user.id),
        context.service.projectAssetBytes(input.projectId),
      ]);
      return {
        project,
        resources,
        assetBytes,
      };
    },
  ),
  operation(
    "tea_maps_create_map",
    "Create a map, optionally from caller-supplied .map source.",
    z.strictObject({
      projectId: ProjectId,
      name: Name,
      format: z.enum(["quake", "valve-220"]),
      source: z.string().max(MAX_HOSTED_MAP_BYTES).optional(),
    }),
    false,
    async (context, user, input) => {
      const role = await context.service.role(input.projectId, user.id);
      if (!canEditProject(role)) {
        throw new ServiceHttpError(403, "Editor access required");
      }
      if (await context.service.hasMapNamed(input.projectId, input.name)) {
        throw new ServiceHttpError(409, "A map with this name already exists");
      }
      const source = input.source ?? '{\n"classname" "worldspawn"\n}\n';
      if (new TextEncoder().encode(source).byteLength > MAX_HOSTED_MAP_BYTES) {
        throw new ServiceHttpError(
          413,
          "Hosted maps are limited to 2 MiB of source",
        );
      }
      const id = await context.service.createMapId();
      const snapshot = await context.env.MAP_CELLS.getByName(id).initialize(
        id,
        source,
      );
      const map = await context.service.createMap({
        id,
        projectId: input.projectId,
        userId: user.id,
        name: input.name,
        format: input.format,
      });
      return { map: { ...map, ...snapshot } };
    },
  ),
  operation(
    "tea_maps_get_map",
    "Inspect map metadata and a bounded slice of canonical source.",
    z.strictObject({
      mapId: MapId,
      offset: z.number().int().nonnegative().default(0),
      maxChars: z.number().int().min(1).max(100_000).default(20_000),
    }),
    true,
    async (context, user, input) => {
      const map = await context.service.map(input.mapId, user.id);
      if (!map) throw new ServiceHttpError(404, "Map not found");
      const snapshot = await context.env.MAP_CELLS.getByName(map.id).snapshot(
        map.id,
      );
      return {
        map,
        mapVersion: snapshot.mapVersion,
        sourceSha256: snapshot.sourceSha256,
        source: snapshot.source.slice(
          input.offset,
          input.offset + input.maxChars,
        ),
        nextOffset: Math.min(
          snapshot.source.length,
          input.offset + input.maxChars,
        ),
        truncated: input.offset + input.maxChars < snapshot.source.length,
      };
    },
  ),
  operation(
    "tea_maps_list_builds",
    "List recent builds and diagnostic results for a map.",
    z.strictObject({ mapId: MapId }),
    true,
    async (context, user, input) => {
      if (!(await context.service.map(input.mapId, user.id))) {
        throw new ServiceHttpError(404, "Map not found");
      }
      return {
        builds: (await context.service.listBuilds(input.mapId, user.id)) ?? [],
      };
    },
  ),
  operation(
    "tea_maps_start_build",
    "Queue a preview or final build of a saved map version.",
    z.strictObject({
      mapId: MapId,
      quality: z.enum(["preview", "final"]),
      expectedMapVersion: z.number().int().nonnegative().optional(),
    }),
    false,
    async (context, user, input) => ({
      build: await context.service.enqueueBuild({
        mapId: input.mapId,
        userId: user.id,
        quality: input.quality,
        ...(input.expectedMapVersion !== undefined
          ? { expectedMapVersion: input.expectedMapVersion }
          : {}),
      }),
    }),
  ),
  operation(
    "tea_maps_get_build",
    "Inspect one build, its logs, diagnostics, and artifact hashes.",
    z.strictObject({ mapId: MapId, buildId: z.string().min(1).max(256) }),
    true,
    async (context, user, input) => {
      const build = await context.service.build(
        input.mapId,
        input.buildId,
        user.id,
      );
      if (!build) throw new ServiceHttpError(404, "Build not found");
      return { build };
    },
  ),
  operation(
    "tea_maps_get_build_artifact",
    "Read a chunk of a completed build artifact as base64 for inspection or download.",
    z.strictObject({
      mapId: MapId,
      buildId: z.string().min(1).max(256),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      offset: z.number().int().nonnegative().default(0),
      maxBytes: z
        .number()
        .int()
        .min(1)
        .max(1024 * 1024)
        .default(256 * 1024),
    }),
    true,
    async (context, user, input) => {
      const build = await context.service.build(
        input.mapId,
        input.buildId,
        user.id,
      );
      const artifact = build?.result?.artifacts?.find(
        (item) => item.sha256 === input.sha256,
      );
      if (!artifact) {
        throw new ServiceHttpError(404, "Build artifact not found");
      }
      const blobs = new R2BlobStore(context.env.BLOBS);
      const bytes = await blobs.get(input.sha256);
      if (!bytes) {
        throw new ServiceHttpError(404, "Build artifact data not found");
      }
      const end = Math.min(bytes.byteLength, input.offset + input.maxBytes);
      return {
        artifact,
        offset: input.offset,
        nextOffset: end,
        complete: end >= bytes.byteLength,
        base64: bytesToBase64(bytes.subarray(input.offset, end)),
      };
    },
  ),
  operation(
    "tea_maps_create_browser_grant",
    "Create a one-time browser login code for one editable project. Redeem within 10 minutes; browser access lasts one hour.",
    z.strictObject({ projectId: ProjectId }),
    false,
    async (context, user, input) => {
      const grant = await context.service.createAutomationGrant(
        user.id,
        input.projectId,
      );
      if (!grant) {
        throw new ServiceHttpError(403, "Project editor access required");
      }
      return {
        code: grant.code,
        expiresAt: grant.expiresAt,
        redeemUrl: `${context.publicOrigin}/api/automation/redeem`,
        projectUrl: `${context.publicOrigin}/projects/${input.projectId}`,
      };
    },
  ),
] satisfies readonly McpOperation[];

export const mcpOperationsByName = new Map(
  mcpOperations.map((tool) => [tool.name, tool] as const),
);

export const mcpToolDescriptions = mcpOperations.map(
  ({ name, description, inputSchema, annotations }) => ({
    name,
    description,
    inputSchema,
    annotations,
  }),
);
