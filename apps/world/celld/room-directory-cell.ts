import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.ts";
import { RoomDirectoryHost } from "./room-directory-host.ts";

export class RoomDirectoryCell extends DurableObject<Env> {
  private host: RoomDirectoryHost;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.host = new RoomDirectoryHost({
      storage: ctx.storage,
      blockConcurrencyWhile: (fn) => ctx.blockConcurrencyWhile(fn),
    });
  }

  fetch(request: Request): Promise<Response> {
    return this.host.fetch(request);
  }
}
