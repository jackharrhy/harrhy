// Relay bytes unchanged. The Dis program itself checks the edit conflict and retry.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

process.chdir(fileURLToPath(new URL("../../../../", import.meta.url)));
const dir = "tools/verify/spec/limbo";
const launch = dir + "/serve";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = (path) => hash(readFileSync(path));
const client = dir + "/runtime/dis/client.dis";
const report = {
  client: digest(client),
  emulator: digest(resolve(process.env.INFERNODE_ROOT, "emu/MacOSX/o.emu")),
  jitRequested: process.env.DIS_JIT === "1",
  runs: {},
};
function completed(child) {
  return new Promise((ok, fail) => {
    let err = "";
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.on("close", (code, signal) =>
      code === 0 ? ok(err) : fail(new Error(`exit ${signal ?? code} ${err}`)),
    );
  });
}
async function edit(service) {
  const app = spawn(launch, ["--client"]),
    server = spawn(service);
  const timer = setTimeout(() => {
    app.kill("SIGKILL");
    server.kill("SIGKILL");
  }, 5000);
  const requests = [],
    replies = [];
  let first, last;
  app.stdout.on("data", (b) => requests.push(b));
  server.stdout.on("data", (b) => {
    last = performance.now();
    first ??= last;
    replies.push(b);
  });
  app.stdout.pipe(server.stdin);
  server.stdout.pipe(app.stdin);
  try {
    const [message, diagnostic] = await Promise.all([
      completed(app),
      completed(server),
    ]);
    assert.equal(diagnostic, "");
    assert.equal(message.trim(), "committed 16 bytes at revision 3");
    const bytes = Buffer.concat(replies);
    const status = [];
    for (let p = 0; p < bytes.length;) {
      const size = bytes.readUInt32LE(p);
      assert(size >= 4 && size <= bytes.length - p - 4);
      status.push(bytes.readInt32LE(p + 4));
      p += 4 + size;
    }
    assert.deepEqual(status, [0, 0, 0, 0, 0, -5, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return {
      requests: hash(Buffer.concat(requests)),
      replies: hash(bytes),
      followupUs: (last - first) * 1000,
    };
  } finally {
    clearTimeout(timer);
    app.kill();
    server.kill();
  }
}
const paths = {
  odin: "target/probe/odin",
  go: "target/probe/host",
  limbo: launch,
};
for (let lap = 0; lap < 11; lap++) {
  for (const name of Object.keys(paths)) {
    const { requests, replies, followupUs } = await edit(paths[name]);
    const row = (report.runs[name] ??= {
      binary: digest(
        name === "limbo" ? dir + "/runtime/dis/documents.dis" : paths[name],
      ),
      requests,
      replies,
      samples: [],
    });
    assert.equal(row.requests, requests);
    assert.equal(row.replies, replies);
    row.samples.push(followupUs);
  }
}
assert.equal(digest(client), report.client);
for (const [name, row] of Object.entries(report.runs)) {
  assert.equal(row.requests, report.runs.odin.requests);
  assert.equal(row.replies, report.runs.odin.replies);
  row.median14Us = row.samples.toSorted((a, b) => a - b)[5];
  console.log(
    name,
    "14 follow-up exchanges including client and pipes",
    row.median14Us.toFixed(1),
    "µs",
  );
}
writeFileSync(
  "target/probe/portable.json",
  JSON.stringify(report, null, 2) + "\n",
);
