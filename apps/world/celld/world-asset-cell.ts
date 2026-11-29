import { DurableObject } from "cloudflare:workers";
import { zipSync, strToU8 } from "fflate";
import { parseTexturePack, type TexturePack } from "@harrhy/binblock";
import defaultTexturesJson from "../content/textures.json";
import { PORTALS } from "../shared/portals.ts";
import { listRooms } from "../shared/rooms.ts";
import { HALL_SURFACES } from "../shared/surfaces.ts";
import type { Env } from "./env.ts";

const TEXTURES_KEY = "world:textures:v1";
const UPDATED_KEY = "world:updatedAt:v1";

const DEFAULT_PACK: TexturePack = parseTexturePack(defaultTexturesJson) ?? {
  version: 1,
  textures: [],
};

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
} as const;

export function buildWorldManifest() {
  return {
    version: 1,
    rooms: listRooms(),
    portals: PORTALS,
    surfaces: HALL_SURFACES,
  };
}

export class WorldAssetCell extends DurableObject<Env> {
  private async readTextures(): Promise<{
    pack: TexturePack;
    updatedAt: number;
  }> {
    const stored = await this.ctx.storage.get<TexturePack>(TEXTURES_KEY);
    const updatedAt = (await this.ctx.storage.get<number>(UPDATED_KEY)) ?? 0;
    if (stored) {
      const valid = parseTexturePack(stored);
      if (valid) return { pack: valid, updatedAt };
    }
    return { pack: DEFAULT_PACK, updatedAt };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (
      pathname === "/author/state" &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      const { pack, updatedAt } = await this.readTextures();
      const body = {
        version: 1,
        updatedAt,
        textures: pack,
        manifest: buildWorldManifest(),
      };
      return new Response(
        request.method === "HEAD" ? null : JSON.stringify(body),
        {
          status: 200,
          headers: JSON_HEADERS,
        },
      );
    }

    if (pathname === "/author/textures" && request.method === "PUT") {
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        return new Response(
          JSON.stringify({ ok: false, error: "Invalid JSON" }),
          {
            status: 400,
            headers: JSON_HEADERS,
          },
        );
      }
      const parsed = parseTexturePack(raw);
      if (!parsed) {
        return new Response(
          JSON.stringify({ ok: false, error: "Invalid TexturePack v1 schema" }),
          { status: 400, headers: JSON_HEADERS },
        );
      }
      const updatedAt = Date.now();
      await this.ctx.storage.put(TEXTURES_KEY, parsed);
      await this.ctx.storage.put(UPDATED_KEY, updatedAt);
      return new Response(
        JSON.stringify({ ok: true, updatedAt, textures: parsed }),
        { status: 200, headers: JSON_HEADERS },
      );
    }

    if (pathname === "/author/reset" && request.method === "POST") {
      await this.ctx.storage.delete(TEXTURES_KEY);
      const updatedAt = Date.now();
      await this.ctx.storage.put(UPDATED_KEY, updatedAt);
      return new Response(
        JSON.stringify({ ok: true, updatedAt, textures: DEFAULT_PACK }),
        { status: 200, headers: JSON_HEADERS },
      );
    }

    if (pathname === "/author/bundle.zip" && request.method === "GET") {
      const { pack, updatedAt } = await this.readTextures();
      const manifest = {
        ...buildWorldManifest(),
        exportedAt: new Date(updatedAt || Date.now()).toISOString(),
      };
      const archive = zipSync({
        "textures.json": strToU8(JSON.stringify(pack, null, 2) + "\n"),
        "world-manifest.json": strToU8(
          JSON.stringify(manifest, null, 2) + "\n",
        ),
      });
      const bytes = new Uint8Array(archive.byteLength);
      bytes.set(archive);
      return new Response(bytes, {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="world-bundle.zip"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return new Response(null, { status: 404 });
  }
}
