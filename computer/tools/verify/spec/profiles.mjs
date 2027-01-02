// Evidence is local to these binaries and inputs. Never infer a pass from an
// @require link, a registered test name or another build's successful run.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
const dir = "tools/verify/spec",
  out = "target/probe",
  cases = "target/conformance";
const report = out + "/profiles.json";
mkdirSync(out, { recursive: true });
writeFileSync(report, "null\n");
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit" });
const node = (...args) => run(process.execPath, ...args);
node("tools/spec.ts", "--check");
const { specDigest, profiles } = JSON.parse(
  readFileSync("target/spec/profiles.json"),
);
const ids = Object.values(profiles).flat();
const sha = (data) => createHash("sha256").update(data).digest("hex");
const digest = (path) => sha(readFileSync(path));
const exe = process.platform === "win32" ? ".exe" : "";
const go = resolve(out, "host" + exe);
const odin = resolve(out, "odin" + exe);
for (const args of [["test"], ["vet"], ["build", "-trimpath", "-o", go]]) {
  execFileSync("go", [...args, "-tags", "host", "."], {
    env: { ...process.env, CGO_ENABLED: "0" },
    cwd: dir + "/reference",
    stdio: "inherit",
  });
}
node(dir + "/compare.ts");
node(dir + "/run.ts");
const results = [];
let failed = false;
function implementation(name, binary) {
  const checks = Object.fromEntries(
    ids.map((id) => [id, { status: "unverified" }]),
  );
  const result = { name, binary: digest(binary), inputs: {}, checks };
  results.push(result);
  return result;
}
function check(result, id, action) {
  assert(ids.includes(id));
  try {
    const proof = action();
    result.checks[id] = { status: "pass", ...proof };
  } catch (e) {
    failed = true;
    result.checks[id] = { status: "fail", error: String(e).slice(0, 500) };
    console.error(result.name, id, e.message);
  }
}
function test(result, id, command, ...args) {
  check(result, id, () => {
    const log = execFileSync(process.execPath, [command, ...args], {
      encoding: "utf8",
    });
    const receipt = result.name + "-" + id.replaceAll("/", "-") + ".log";
    writeFileSync(out + "/" + receipt, log);
    return { receipt, output: sha(log), test: digest(command) };
  });
}
const ref = implementation("go", go),
  native = implementation("odin", odin);
for (const [result, binary] of [
  [ref, go],
  [native, odin],
]) {
  test(result, "network/documents", dir + "/stream/client.mjs", binary);
  test(result, "comparison/profiles", dir + "/blackbox.mjs", binary);
  result.inputs.validator = digest("hosts/web/host_validator.wasm");
  result.inputs.delay = digest("carts/delay/dsp.wasm");
}
let composed;
if (process.argv.includes("--limbo")) {
  const bin = dir + "/limbo/serve";
  run(dir + "/limbo/build.sh");
  const service = implementation(
    "limbo",
    dir + "/limbo/runtime/dis/documents.dis",
  );
  assert(
    process.env.INFERNODE_ROOT,
    "set INFERNODE_ROOT to the tested Infernode tree",
  );
  service.inputs.emulator = digest(
    resolve(process.env.INFERNODE_ROOT, "emu/MacOSX/o.emu"),
  );
  test(service, "network/documents", dir + "/stream/client.mjs", bin);
  test(service, "comparison/profiles", dir + "/blackbox.mjs", bin);
  service.inputs.jitRequested = process.env.DIS_JIT === "1";
  service.inputs.launcher = digest(bin);
  composed = implementation(
    "limbo+wazero",
    dir + "/limbo/runtime/dis/documents.dis",
  );
  composed.inputs = { ...service.inputs, ...ref.inputs, wasmHost: digest(go) };
  for (const id of ["network/documents", "comparison/profiles"]) {
    composed.checks[id] = { ...service.checks[id], component: "limbo" };
  }
  node(dir + "/limbo/portable.mjs");
}
for (const source of readdirSync(dir + "/carts").filter((f) =>
  f.endsWith(".h"),
)) {
  const id = source.slice(0, -2);
  const cart = cases + "/target/" + id.replaceAll("-", "_") + ".wasm";
  const expected = readFileSync(cases + "/" + id + ".native.tsv");
  assert(expected.length > 0);
  const input = digest(cart);
  check(native, id, () => {
    assert.deepEqual(
      readFileSync(cases + "/" + id + ".wasmtime.tsv"),
      expected,
    );
    return {
      input,
      runner: digest(cases + "/" + id + "-native" + exe),
      trace: sha(expected),
    };
  });
  for (const [runtime, flag, suffix] of [
    [ref, "--case", "go"],
    [composed, "--dis", "limbo"],
  ]) {
    if (!runtime) continue;
    check(runtime, id, () => {
      const actual = execFileSync(go, ["--cart", cases, flag, id], {
        timeout: 30000,
      });
      writeFileSync(cases + "/" + id + "." + suffix + ".tsv", actual);
      assert.deepEqual(actual, expected);
      return { input, trace: sha(actual) };
    });
  }
}
// This is a joint test of two compositor hosts. The independent Limbo
// document service plays no role in this run.
if (process.argv.includes("--pane")) {
  assert.equal(
    process.platform,
    "darwin",
    "The integrated build script targets macOS",
  );
  const id = "stitch/composition";
  check(native, id, () => {
    run("sh", dir + "/stitch/mac.sh", "pane");
    const receipt = "pane/pane-results.json";
    const proof = JSON.parse(readFileSync(resolve(out, receipt), "utf8"));
    assert.deepEqual(
      new Set(proof.results.map((item) => item.host)),
      new Set(["go", "odin"]),
    );
    for (const { host, artifacts } of proof.results) {
      assert.equal(
        artifacts[host],
        digest(host === "go" ? go : out + "/stitch-odin"),
      );
      assert.equal(
        artifacts["stitch.wasm"],
        digest("target/desktop/play/stitch.wasm"),
      );
      assert.equal(artifacts["orbit.wasm"], proof.moduleHash);
    }
    assert.equal(proof.moduleHash, digest(out + "/pane/orbit.wasm"));
    return {
      receipt,
      output: digest(resolve(out, receipt)),
      input: proof.moduleHash,
      test: digest(dir + "/stitch/pane.ts"),
      supervisor: digest(dir + "/stitch/run-pane.ts"),
    };
  });
  ref.checks[id] = { ...native.checks[id] };
}
for (const result of results) {
  const pass = (id) => result.checks[id].status === "pass";
  result.profiles = Object.fromEntries(
    Object.entries(profiles).map(([name, members]) => [
      name,
      {
        passed: members.filter(pass).length,
        total: members.length,
        complete: members.every(pass),
      },
    ]),
  );
  result.passed = ids.filter(pass).length;
  console.log(
    result.name,
    result.passed + "/" + ids.length,
    Object.keys(result.profiles).filter((p) => result.profiles[p].complete),
  );
}
writeFileSync(
  report,
  JSON.stringify(
    {
      specDigest,
      platform: process.platform,
      arch: process.arch,
      total: ids.length,
      results,
    },
    null,
    2,
  ) + "\n",
);
if (failed) process.exitCode = 1;
