import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import scanner, { observe, projectFiles } from "./index.ts";
import { codeEdges, cycles, dependencies, rank } from "./graph.ts";

function fixtureCall(source: string, target: string, line = 1) {
  return { source, targets: [target], line, position: line, unresolved: false };
}

test("count direct sites, keep test-only traffic and callback inversions out of the dependency ranking", () => {
  const operations = [
    "a/main",
    "a/check_test",
    "b/api",
    "c/use",
    "a/util",
    "sdk/odin/signal/module/main",
    "carts/sweep/dsp/kernel",
  ].map((file, i) => ({
    name: "same",
    id: String(i),
    file: "computer/" + file + ".odin",
    position: 0,
  }));
  const scan = {
    operations,
    invocations: [
      fixtureCall("0", "2"),
      fixtureCall("0", "2", 2),
      fixtureCall("1", "2"),
      fixtureCall("2", "3"),
      fixtureCall("0", "4"),
      fixtureCall("5", "6"),
      {
        ...fixtureCall("3", "0"),
        binding: { file: "computer/a/main.odin", line: 1, position: 0 },
        member: "accept",
      },
      { ...fixtureCall("3", "0"), unresolved: true },
      { ...fixtureCall("3", "0"), targets: ["0", "2"] },
    ],
  };
  const all = dependencies(scan);
  assert.equal(all.length, 3);
  const code = codeEdges(all);
  assert.deepEqual(
    code.map((e) => [e.from, e.to, e.sites.length]),
    [
      ["computer/a", "computer/b", 2],
      ["computer/b", "computer/c", 1],
    ],
  );
  assert.deepEqual(rank(code)[0].exclusive, [
    ["computer/a/main.odin", ["computer/b"]],
  ]);
  assert.deepEqual(cycles(code), []);
  const loop = dependencies({
    ...scan,
    invocations: [...scan.invocations, fixtureCall("3", "0")],
  });
  assert.deepEqual(cycles(codeEdges(loop)), [
    ["computer/a", "computer/b", "computer/c"],
  ]);
});

test("Groma can outline the protocol from source alone", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const [session] = await scanner.readCodeStructure(root, [
    { file: "computer/core/network/session.odin", symbols: ["handle"] },
  ]);
  const entry = session.declarations.filter((d) => d.entry);
  assert.deepEqual(
    entry.map((d) => d.name),
    ["handle"],
  );
  const lines = readFileSync(root + session.file, "utf8").split("\n");
  assert.ok(lines[entry[0].line - 1].startsWith("handle ::"));
  assert.ok(
    session.declarations.some((d) => d.name === "Handler" && d.kind === "type"),
  );
});

test("resolve Odin calls and callback providers in the Harrhy checkout", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const paths = projectFiles(root);
  const scan = observe(root, paths);
  assert.deepEqual(
    scan.diagnostics,
    [],
    "Run the native analysis build described in computer/README.md",
  );
  const edges = codeEdges(dependencies(scan));
  const consumers = new Set([
    "computer/engine/runtime",
    "computer/engine/history",
    "computer/engine/mapdata",
  ]);
  for (const { from, to, sites } of edges) {
    if (!consumers.has(from)) continue;
    assert.ok(
      !/^computer\/(core|sdk\/odin)\/kv3(\/|$)/.test(to),
      `${sites[0].file}:${sites[0].line} reads KV3 directly. Decode at the map boundary.`,
    );
  }
  assert.ok(
    edges.some(
      (edge) =>
        edge.from === "computer/engine/runtime" &&
        edge.to === "computer/engine/mapedit",
    ),
  );
  const procedures = new Set(scan.operations.map((op) => op.file));
  // Each of these used to produce an incomplete syntax tree.
  for (const file of [
    "core/media/xrns/xml",
    "core/wasm/edge/api",
    "engine/compiler/storage",
    "hosts/native/odin/device/geometry",
    "hosts/native/odin/player/desktop",
    "hosts/native/odin/presenter/main",
    "sdk/odin/kv3/buffer",
    "sdk/odin/tests/studio",
    "shared/chip/chip",
    "tools/verify/rack/native/profile",
  ])
    assert.ok(procedures.has("computer/" + file + ".odin"), file);

  const operations = new Map(scan.operations.map((op) => [op.id, op]));
  const atlas = "computer/carts/atlas/main.odin";
  const call = scan.invocations.find(
    (site) =>
      operations.get(site.source)?.file === atlas &&
      operations.get(site.targets[0])?.name === "each_event",
  );
  assert.ok(call);
  assert.equal(
    operations.get(call.targets[0])?.file,
    "computer/sdk/odin/posix/input.odin",
  );
  assert.ok(
    readFileSync(root + atlas, "utf8")
      .slice(call.position)
      .startsWith("fe.each_event"),
  );

  for (const [consumer, field, provider] of [
    ["core/network/session", "authenticate", "server/game/authority"],
    ["core/network/session", "accept", "server/game/authority"],
    ["engine/author/editor", "resize", "server/documents/document"],
  ]) {
    const site = scan.invocations.find(
      (s) =>
        operations.get(s.source)?.file === "computer/" + consumer + ".odin" &&
        s.member === field &&
        s.binding?.file === "computer/" + provider + ".odin",
    );
    assert.ok(site?.binding, field);
    assert.equal(operations.get(site.targets[0])?.file, site.binding.file);
  }
});
