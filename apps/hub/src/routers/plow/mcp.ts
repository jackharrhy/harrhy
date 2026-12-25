import { z } from "@harrhy/orbit";
import {
  createNativeHandler,
  defineTool,
  MCP_READ_ONLY_ANNOTATIONS,
  mcpIntentField,
  mcpJsonResult,
  Server,
} from "@harrhy/orbit/mcp";
import { inBbox } from "../../plow/coverage.ts";
import { depotAt, getPlowSource, PLOW_SOURCES } from "../../plow/sources.ts";
import type { PlowClient } from "./client.ts";
import { MAX_HOURS } from "./helpers.ts";

const PLOW_MCP_TOOL_DEFS = [
  defineTool({
    name: "plows_near",
    description:
      "List snowplows and other winter-maintenance vehicles currently reporting near a point in Newfoundland (St. John's, Mount Pearl, Paradise, CBS, Torbay, Corner Brook, and Provincial routes).",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      lat: z.number().min(-90).max(90).describe("Latitude"),
      lng: z.number().min(-180).max(180).describe("Longitude"),
      radius_km: z
        .number()
        .min(0.1)
        .max(50)
        .optional()
        .describe("Search radius in km (default 2)"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "street_plowed_recently",
    description:
      "Answer 'has a plow been down my street?': returns which vehicles passed within ~60 m of a point in the last N hours, and when they were last there.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      lat: z.number().min(-90).max(90).describe("Latitude"),
      lng: z.number().min(-180).max(180).describe("Longitude"),
      hours: z
        .number()
        .min(1)
        .max(MAX_HOURS)
        .optional()
        .describe("Look-back window in hours (default 12)"),
      intent: mcpIntentField,
    }),
  }),
] as const;

function haversineKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

async function plowsNear(
  client: PlowClient,
  lat: number,
  lng: number,
  radiusKm: number,
) {
  const live = await client.readLive();
  return live
    .map((v) => ({ v, km: haversineKm(lat, lng, v.lat, v.lng) }))
    .filter((x) => x.km <= radiusKm)
    .toSorted((a, b) => a.km - b.km)
    .slice(0, 50)
    .map(({ v, km }) => ({
      source: v.source_id,
      vehicle: v.description,
      type: v.vehicle_type,
      at_depot: depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
      distance_km: Math.round(km * 100) / 100,
      last_report: new Date(v.observed_at).toISOString(),
    }));
}

async function streetPlowedRecently(
  client: PlowClient,
  lat: number,
  lng: number,
  hours: number,
  now: number,
) {
  const pad = 0.0006; // ~60 m
  const bbox = {
    west: lng - pad * 1.5,
    south: lat - pad,
    east: lng + pad * 1.5,
    north: lat + pad,
  };
  const since = now - hours * 3_600_000;
  const trails = (
    await Promise.all(
      PLOW_SOURCES.map((s) =>
        client.coverage(s.id, { since, until: now, bbox }),
      ),
    )
  ).flat();
  const passes = trails
    .map((t) => {
      let last = 0;
      t.coordinates.forEach(([x, y], i) => {
        if (inBbox({ lng: x, lat: y }, bbox))
          last = Math.max(last, t.timestamps[i]!);
      });
      return {
        source: t.sourceId,
        vehicle: t.description,
        type: t.vehicleType,
        last,
      };
    })
    .filter((p) => p.last > 0)
    .toSorted((a, b) => b.last - a.last);
  return {
    plowed: passes.length > 0,
    window_hours: hours,
    last_pass: passes[0] ? new Date(passes[0].last).toISOString() : null,
    passes: passes
      .slice(0, 20)
      .map((p) => ({ ...p, last: new Date(p.last).toISOString() })),
  };
}

export function createPlowMcpHandler(client: PlowClient, now: () => number) {
  return createNativeHandler(
    () => {
      const server = new Server(
        { name: "where-the-plow", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: PLOW_MCP_TOOL_DEFS.map((d) => d.descriptor),
      }));
      server.setRequestHandler("tools/call", async (message) => {
        const args = (message.params.arguments ?? {}) as Record<
          string,
          unknown
        >;
        const lat = Number(args.lat);
        const lng = Number(args.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return mcpJsonResult(
            { error: "lat and lng are required numbers" },
            true,
          );
        }
        if (message.params.name === "plows_near") {
          const radius = Math.min(
            Math.max(Number(args.radius_km ?? 2), 0.1),
            50,
          );
          return mcpJsonResult({
            vehicles: await plowsNear(client, lat, lng, radius),
          });
        }
        if (message.params.name === "street_plowed_recently") {
          const hours = Math.min(
            Math.max(Number(args.hours ?? 12), 1),
            MAX_HOURS,
          );
          return mcpJsonResult(
            await streetPlowedRecently(client, lat, lng, hours, now()),
          );
        }
        return mcpJsonResult(
          { error: `Unknown tool ${message.params.name}` },
          true,
        );
      });
      return server;
    },
    { maxRequestBytes: 64 * 1024 },
  );
}
