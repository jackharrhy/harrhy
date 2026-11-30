import { DurableObject } from "cloudflare:workers";
import type { PdsSession } from "@harrhy/atproto";
import {
  DurableObjectKVStore,
  type DurableSqlStorage,
  type JsonObject,
  type SpaceRole,
} from "@harrhy/orbit";
import type { HubEnv } from "../env.ts";

/**
 * Lightweight directory Durable Object holding the per-DID Clank workspace
 * index and (in dev mode) local dev PDS accounts/records.
 */
export class OrbitDirectoryCell extends DurableObject<HubEnv> {
  private readonly kv: DurableObjectKVStore;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.kv = new DurableObjectKVStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/spaces/register" && request.method === "POST") {
      const body = (await request.json()) as {
        spaceId: string;
        title: string;
        did: string;
        role: SpaceRole;
        ownerHandle: string;
      };
      this.kv.put(
        `user-space:${body.did}:${body.spaceId}`,
        JSON.stringify({
          id: body.spaceId,
          title: body.title,
          role: body.role,
          ownerHandle: body.ownerHandle,
        }),
      );
      return Response.json({ ok: true });
    }

    if (pathname === "/spaces/list" && request.method === "GET") {
      const did = url.searchParams.get("did") ?? "";
      const spaces = this.kv.list(`user-space:${did}:`).map(
        (row) =>
          JSON.parse(row.value) as {
            id: string;
            title: string;
            role: string;
            ownerHandle: string;
          },
      );
      return Response.json({ spaces });
    }

    if (pathname === "/dev-pds/session" && request.method === "POST") {
      const body = (await request.json()) as {
        handle: string;
        password: string;
      };
      if (!body.handle || !body.password) {
        return Response.json(
          { error: "Username and password are required" },
          { status: 400 },
        );
      }
      const key = `dev-account:${body.handle.toLowerCase()}`;
      const existingRaw = this.kv.get(key);
      let account: { did: string; handle: string; password: string };
      if (existingRaw) {
        account = JSON.parse(existingRaw) as {
          did: string;
          handle: string;
          password: string;
        };
        if (account.password !== body.password) {
          return Response.json({ error: "Invalid password" }, { status: 401 });
        }
      } else {
        const slug = body.handle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "")
          .slice(0, 20);
        account = {
          did: `did:plc:orbitdev${slug}`,
          handle: body.handle.toLowerCase(),
          password: body.password,
        };
        this.kv.put(key, JSON.stringify(account));
      }
      return Response.json({
        did: account.did,
        handle: account.handle,
        accessJwt: `dev-jwt-${account.did}`,
        refreshJwt: `dev-refresh-${account.did}`,
        pdsUrl: "local-dev-pds",
        isLocal: true,
      } satisfies PdsSession);
    }

    if (pathname === "/dev-pds/put-record" && request.method === "POST") {
      const body = (await request.json()) as {
        did: string;
        handle?: string;
        collection: string;
        record: JsonObject;
        rkey?: string;
      };
      const rkey =
        body.rkey ??
        `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
      const uri = `at://${body.did}/${body.collection}/${rkey}`;
      const cid = `bafydev${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      this.kv.put(
        `dev-record:${body.collection}:${rkey}`,
        JSON.stringify({
          uri,
          cid,
          rkey,
          did: body.did,
          authorHandle: body.handle,
          value: body.record,
        }),
      );
      return Response.json({ uri, cid, rkey });
    }

    if (pathname === "/dev-pds/list-records" && request.method === "GET") {
      const collection = url.searchParams.get("collection") ?? "";
      const records = this.kv
        .list(`dev-record:${collection}:`)
        .map(
          (row) =>
            JSON.parse(row.value) as {
              uri: string;
              cid: string;
              rkey: string;
              did: string;
              authorHandle?: string;
              value: JsonObject;
            },
        )
        .toReversed();
      return Response.json({ records });
    }

    return new Response("Not found", { status: 404 });
  }
}
