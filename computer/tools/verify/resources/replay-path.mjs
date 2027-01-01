import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
export const replay = resolve(
  "target/tools",
  process.platform === "win32" ? "replay.exe" : "replay",
);
// Only the local operator supplies a publisher command. Keep invitations
// out of the argument list by passing a private path, never the contents.
export function externalPublisher(ticket, pin, viewer) {
  const command = process.env.REPLAY_PUBLISHER;
  if (!command) return;
  const args = JSON.parse(command);
  assert.ok(
    Array.isArray(args) &&
      args.length &&
      args.every((x) => typeof x === "string") &&
      args[0],
  );
  return [...args, replay, ticket, pin, String(viewer)];
}
export function indexRecording(file, dir) {
  const manifest = resolve(dir, "trusted.sha256");
  execFileSync(replay, ["index", file, manifest]);
  return manifest;
}
// Keep the first path blackholed, including the client's close packet.
// Only a fresh client socket can reach the same private room again.
export async function interruptible(ticket) {
  const ip = "127.0.0.1";
  const url = new URL(readFileSync(ticket, "utf8").trim());
  assert.equal(url.hostname, ip);
  const port = Number(url.port);
  const listener = createSocket("udp4");
  listener.bind(0, ip);
  await once(listener, "listening");
  const paths = new Map();
  const outage = Number(process.env.REPLAY_OUTAGE_MS || 0);
  assert.ok(Number.isInteger(outage) && outage >= 0 && outage <= 20000);
  let broken, restored;
  let until = 0;
  listener.on("message", (bytes, src) => {
    if (src.address !== ip || src.port === broken) return;
    if (performance.now() < until) return;
    if (!paths.has(src.port)) {
      if (broken) restored = performance.now();
      const upstream = createSocket("udp4");
      paths.set(src.port, upstream);
      upstream.on("message", (data, from) => {
        if (from.address === ip && from.port === port && src.port !== broken)
          listener.send(data, src.port, ip);
      });
    }
    paths.get(src.port).send(bytes, port, ip);
  });
  const route = resolve(dirname(ticket), "interrupted.invite");
  url.port = String(listener.address().port);
  writeFileSync(route, url.href.replace("/#join=", "#join="), {
    mode: 0o600,
    flag: "wx",
  });
  return {
    route,
    drop() {
      if (broken) return;
      assert.equal(paths.size, 1);
      broken = paths.keys().next().value;
      until = performance.now() + outage;
      console.log("Replay offline", outage, "ms");
    },
    verify() {
      assert.ok(
        broken && paths.size === 2 && restored >= until,
        "viewer never reopened the connection",
      );
      console.log(
        "First replacement packet",
        Math.round(restored - until),
        "ms after network returned",
      );
    },
    close() {
      for (const path of paths.values()) path.close();
      listener.close();
      rmSync(route, { force: true });
    },
  };
}
