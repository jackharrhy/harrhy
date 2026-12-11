/**
 * GUIDE: Testing `@harrhy/orbit` SQLite Durable Objects in-process (no Miniflare).
 *
 * Rules:
 * - Construct `new OrbRuntime(new DatabaseSync(":memory:"), MyOrb, { pollIntervalMs: 0 })`.
 * - Invoke mutations via `runtime.callMethod(actorDid, methodName, args)`.
 * - Inspect persisted state via `runtime.readView(viewName)`.
 */
import { DatabaseSync } from "node:sqlite";
import { OrbRuntime } from "../packages/orbit/src/index.ts";
import { RefOrb, type RefBoardRow } from "../apps/hub/src/plugins/ref/orb.ts";

export async function exampleOrbTest(): Promise<readonly RefBoardRow[]> {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, RefOrb, { pollIntervalMs: 0 });

  await runtime.callMethod("did:plc:jack", "createBoard", {
    title: "Inspo",
  });

  return (await runtime.readView("boards")) as RefBoardRow[];
}
