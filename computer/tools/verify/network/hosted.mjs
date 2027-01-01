import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { resolve, dirname } from "node:path";
import { readFileSync, mkdtempSync, cpSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { channel } from "./channel.mjs";
import {
  JOIN,
  INPUT,
  READ,
  DENIED,
  request,
  sessionCore,
} from "../../../hosts/web/src/session.ts";
assert(process.argv[2], "pass the native player executable");
const tmp = mkdtempSync(resolve("target/rights-"));
cpSync("../games/world", tmp + "/game", { recursive: true });
const key = randomBytes(32).toString("hex"),
  host = "https://world.harrhy.localhost",
  room = "workshop";
const p = spawn(
  resolve(process.argv[2]),
  ["serve", "--players", "2", "--map", room, "--quit-after", "1600"],
  {
    env: {
      ...process.env,
      COMPUTER_QUIC_BIND: "127.0.0.1",
      COMPUTER_PROJECT_DIR: tmp + "/game",
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_DATA_DIR: tmp,
      COMPUTER_ROOM_ID: room,
      COMPUTER_PUBLIC_ORIGIN: host,
      COMPUTER_ROOM_SECRET: key,
      COMPUTER_GUEST_SEATS: "1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
const sockets = [];
try {
  let file;
  for await (const line of createInterface({ input: p.stdout })) {
    file = line.match(/--join "([^"]+)"/)?.[1];
    if (file) break;
  }
  assert(file);
  const url = new URL(readFileSync(file, "utf8")),
    build = (await (await fetch(url.origin + "/boot.json")).json())
      .release_sha256;
  async function grant(code, status = 200, auth = key) {
    const resp = await fetch(url.origin + "/internal/seat", {
      method: "POST",
      headers: {
        Authorization: auth,
        "X-Room-Origin": host,
        "X-Room": room,
        "X-Build": build,
        "X-Protocol": "0." + sessionCore().minor(),
        "X-Seat": code,
      },
    });
    assert.equal(resp.status, status);
    if (status === 200) return await resp.json();
  }
  await grant("guest", 403, "invalid");
  await grant("1.invalid", 403);
  const editor = readFileSync(dirname(file) + "/seat-1.room", "utf8");
  const ticket = await grant("guest");
  assert.equal(ticket.player, 2);
  await grant("guest", 503);
  const superseded = await grant(editor);
  const invited = await grant(editor);
  assert.equal(invited.player, 1);
  console.log("Private admission and separate guest capacity passed");
  async function join({ player, ticket: guestTicket }, expected) {
    const c = await channel(file, url, "/room");
    sockets.push(c);
    await request(
      c,
      JOIN,
      { player, ticket: Buffer.from(guestTicket, "hex") },
      expected,
    );
    return c;
  }
  const visitor = await join(ticket);
  for (const action of [14, 15, 16])
    await request(
      visitor,
      INPUT,
      { player: 2, seq: 1, action, argument: 263, revision: 0, subject: 9 },
      DENIED,
    );
  for (const action of [0x464e4f54, 0x46475550])
    await request(visitor, READ, { player: 2, action }, DENIED);
  console.log("Guest document, finish, studio and attachment denial passed");
  await join(superseded, DENIED);
  await sockets.pop().close();
  const edited = await join(invited);
  await request(edited, INPUT, {
    player: 1,
    seq: 1,
    action: 14,
    argument: 263,
    revision: 0,
    subject: 9,
  });
  console.log("Invited editor accepted");
  await visitor.close();
  sockets.shift();
  await join(ticket, DENIED);
  console.log("Used grant refused");
  await sockets.pop().close();
  const account = randomBytes(32).toString("hex");
  await grant("edit.bad", 403);
  const pending = await grant("edit." + account);
  await grant("revoke." + account);
  await join(pending, DENIED);
  await sockets.pop().close();
  // Pause after transport admission, before the editor asks for its first
  // publication. Losing access in that gap must withhold the initial state.
  const publication = { player: 2, action: 0x50414e4c, seq: 0 };
  const paused = await join(await grant("edit." + account));
  await grant("revoke." + account);
  await request(paused, READ, publication, DENIED);
  await sockets.pop().close();
  const signed = await grant("edit." + account);
  const client = await join(signed);
  assert.equal(signed.player, 2);
  const snapshot = await request(client, READ, publication);
  assert.equal(snapshot.action, publication.action);
  assert.equal(snapshot.argument, 0, "fresh room has no score yet");
  await grant("renew.2." + randomBytes(32).toString("hex"), 403);
  await grant("renew.2." + account);
  const edit = {
    player: 2,
    seq: 1,
    action: 14,
    argument: 263,
    revision: 1,
    subject: 9,
  };
  await request(client, INPUT, edit);
  await grant("revoke." + account);
  await grant("renew.2." + account, 403);
  await request(client, READ, publication, DENIED);
  await request(client, INPUT, { ...edit, seq: 2, revision: 2 }, DENIED);
  await request(client, INPUT, { player: 2, seq: 2, action: 11 });
  console.log(
    "Revoked ticket and paused attachment refused, fresh editor accepted, live revocation blocked delivery and edits while retaining movement",
  );
} finally {
  for (const c of sockets) await c.close();
  if (p.exitCode === null) {
    const done = once(p, "exit");
    p.kill();
    await done;
  }
  rmSync(tmp, { recursive: true, force: true });
}
