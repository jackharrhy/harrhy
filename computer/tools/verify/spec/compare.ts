// Identical requests drive each service’s in-process timing loop. No pipe traffic or process startup is timed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";

process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
const dir = "tools/verify/spec";
const dest = resolve("target/probe");
mkdirSync(dest, { recursive: true });
const win = process.platform === "win32";
const exe = win ? ".exe" : "";
const go = resolve(dest, "reference" + exe),
  odin = resolve(dest, "odin" + exe);
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { stdio: "inherit" });
for (const args of [
  ["test", "."],
  ["vet", "."],
  ["build", "-trimpath", "-o", go, "."],
])
  execFileSync("go", args, {
    cwd: dir + "/reference",
    env: { ...process.env, CGO_ENABLED: "0" },
    stdio: "inherit",
  });
const objects = ["fe_posix", "fb_bom", "fb_color", "fe_marshal"].map((name) => {
  const file = resolve(dest, name + (win ? ".obj" : ".o"));
  run(
    "clang",
    "-O2",
    "-ffreestanding",
    "-ffunction-sections",
    "-Isdk",
    "-c",
    "sdk/" + name + ".c",
    "-o",
    file,
  );
  return '"' + file + '"';
});
const flags =
  process.platform === "darwin"
    ? ["-fuse-ld=/usr/bin/ld", "-Wl,-dead_strip"]
    : win
      ? ["/OPT:REF"]
      : ["-Wl,--gc-sections"];
run(
  process.env.COMPUTER_ODIN || "odin",
  "build",
  dir + "/probe",
  "-o:speed",
  "-vet",
  "-strict-style",
  "-collection:shared=shared",
  "-collection:computer=sdk/odin",
  "-collection:programs=programs",
  "-collection:engine=engine",
  "-out:" + odin,
  "-extra-linker-flags:" + [...flags, ...objects].join(" "),
);
const services: [string, string][] = [
  ["odin", odin],
  ["go", go],
];
if (process.argv.includes("--limbo"))
  services.push(["limbo", resolve(dir + "/limbo/serve")]);
for (const [, service] of services) {
  console.log(service);
  run(process.execPath, dir + "/blackbox.mjs", service);
  run(process.execPath, dir + "/stream/client.mjs", service);
}
if (!process.argv.includes("--bench")) process.exit(0);

function words(...values: number[]) {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeUInt32LE(v, i * 4));
  return b;
}
function frame(op: number, ...args: Buffer[]) {
  const payload = Buffer.concat([Buffer.from([op]), ...args]);
  return Buffer.concat([words(payload.length), payload]);
}
const open = frame(2, Buffer.from([7, 0]), Buffer.from("notes"));
const fill = (v: number) => frame(5, words(1, 0, 0), Buffer.alloc(4096, v));
const read = frame(4, words(1, 0, 0, 4096));
const tick = frame(16, words(1, 100, 0, 5, 1, 0, 0, 1), Buffer.alloc(40));
const match = frame(
  17,
  words(1, 1, 48000, 2, 400, 33, 2, 1, 48000, 2, 400, 33),
);
const workloads = {
  openClose: Array.from({ length: 8192 }, (_, i) => [
    open,
    frame(7, words(i + 1)),
  ]).flat(),
  read4096: [open, fill(1), ...Array<Buffer>(2048).fill(read)],
  write4096: [open, ...Array.from({ length: 2048 }, (_, i) => fill(i % 2))],
  staleWrite: [open, ...Array<Buffer>(16384).fill(frame(5, words(1, 9, 0)))],
  tick: Array<Buffer>(32768).fill(tick),
  audioMatch: Array<Buffer>(32768).fill(match),
  route: [
    frame(20, words(1)),
    frame(20, words(1)),
    ...Array.from({ length: 8192 }, (_, i) => [
      frame(21, words(1, i + 1, 0, 1 + (i % 2))),
      frame(22, words(2)),
    ]).flat(),
  ],
};
const results = [];
for (const [name, requests] of Object.entries(workloads)) {
  const input = Buffer.concat(requests);
  function send(service: string, mode: string) {
    return execFileSync(service, [mode], {
      input,
      maxBuffer: 16 << 20,
      timeout: 30000,
    });
  }
  const expected = send(odin, "--probe");
  for (const [label, path] of services.slice(1))
    assert(
      expected.equals(send(path, "--probe")),
      name + " " + label + " replies differ",
    );
  let at = 0;
  for (const [i] of requests.entries()) {
    assert.equal(
      expected.readInt32LE(at + 4),
      name === "staleWrite" && i > 0 ? -5 : 0,
      name + " status",
    );
    at += 4 + expected.readUInt32LE(at);
  }
  assert.equal(at, expected.length);
  let referenceSum: string | undefined;
  const first = (results.length / services.length) % services.length;
  for (const [label, service] of services
    .slice(first)
    .concat(services.slice(0, first))) {
    const raw = send(service, "--measure").toString().trim().split("\n");
    assert.equal(raw.length, 36);
    const samples = raw.slice(5).map((row) => {
      const [elapsed, checksum] = row.trim().split(/\s+/);
      assert(checksum && Number(elapsed) > 0);
      referenceSum ??= checksum;
      assert.equal(checksum, referenceSum, name + " timed replies differ");
      return Number(elapsed) / requests.length;
    });
    const sorted = samples.toSorted((a, b) => a - b);
    const p50 = sorted[15]!,
      p95 = sorted[29]!;
    console.log(name, label, p50.toFixed(1), p95.toFixed(1), "ns/request");
    results.push({ name, label, count: requests.length, p50, p95, samples });
  }
}
writeFileSync(
  resolve(dest, "timing.json"),
  JSON.stringify(
    {
      binaries: Object.fromEntries(
        services.map(([name, path]) => [
          name,
          createHash("sha256")
            .update(
              readFileSync(
                name === "limbo"
                  ? dir + "/limbo/runtime/dis/documents.dis"
                  : path,
              ),
            )
            .digest("hex"),
        ]),
      ),
      disMode: process.argv.includes("--limbo")
        ? process.env.DIS_JIT === "1"
          ? "-c1"
          : "-c0"
        : undefined,
      cpu: cpus()[0]?.model,
      arch: process.arch,
      platform: process.platform,
      results,
    },
    null,
    2,
  ) + "\n",
);
