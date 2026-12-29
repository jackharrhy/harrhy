import assert from "node:assert/strict";
import test from "node:test";
import {
  evalOrbsScript,
  jsonSchemaToTsType,
  renderOrbsDts,
  type OrbEvalTarget,
} from "../src/eval.ts";

function makeTargets(): OrbEvalTarget[] {
  const items = new Map<string, string>([
    ["a", "alpha"],
    ["b", "beta"],
  ]);
  return [
    {
      key: "demo",
      nodeId: "do:DemoOrbObject",
      label: "Demo Orb",
      instancing: "singleton",
      defaultInstance: "demo",
      instances: ["demo"],
      manifest: {
        id: "demo",
        operations: [
          {
            name: "listItems",
            kind: "query",
            readOnly: true,
            description: "List all items",
            inputSchema: { type: "object", properties: {} },
          },
          {
            name: "getItem",
            kind: "query",
            readOnly: true,
            description: "Get one item by id",
            inputSchema: {
              type: "object",
              required: ["id"],
              properties: {
                id: { type: "string", description: "Item identifier" },
              },
            },
          },
          {
            name: "setItem",
            kind: "method",
            readOnly: false,
            description: "Create or update an item",
            inputSchema: {
              type: "object",
              required: ["id", "value"],
              properties: {
                id: { type: "string" },
                value: { type: "string" },
              },
            },
          },
        ],
      },
      async invoke(_instance, op, rawInput) {
        const input = (rawInput ?? {}) as Record<string, string>;
        if (op === "listItems") {
          return [...items.entries()].map(([id, value]) => ({ id, value }));
        }
        if (op === "getItem") {
          return { id: input.id, value: items.get(input.id) ?? null };
        }
        if (op === "setItem") {
          items.set(input.id, input.value);
          return { ok: true, id: input.id };
        }
        throw new Error(`Unknown op: ${op}`);
      },
    },
    {
      key: "source",
      nodeId: "do:SourceOrbObject",
      label: "Multi-Instance Source Orb",
      instancing: "multi",
      instances: ["source:a", "source:b"],
      manifest: {
        id: "source",
        operations: [
          {
            name: "stats",
            kind: "query",
            readOnly: true,
            description: "Return source stats",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      },
      async invoke(instance, op) {
        if (op === "stats") return { instance, count: 3 };
        throw new Error(`Unknown op: ${op}`);
      },
    },
  ];
}

test("evalOrbsScript runs compositional async JS/TS, captures logs, and binds input", async () => {
  const result = await evalOrbsScript(
    `
      const list = await orbs.demo.listItems();
      const first: string = list[0].id;
      console.log("checking", first);
      const [detail, src] = await Promise.all([
        orbs.demo.getItem({ id: first }),
        orbs.source("source:a").stats(),
      ]);
      return { detail, src, piped: input };
    `,
    makeTargets(),
    { input: { tag: "from-stdin" } },
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    detail: { id: "a", value: "alpha" },
    src: { instance: "source:a", count: 3 },
    piped: { tag: "from-stdin" },
  });
  assert.deepEqual(result.logs, ["checking a"]);
  assert.equal(result.stats.orbCalls, 3);
  assert.equal(result.stats.writeEnabled, false);
});

test("evalOrbsScript blocks mutating ops by default and allows them with allowWrite", async () => {
  const targets = makeTargets();
  const blocked = await evalOrbsScript(
    `return await orbs.demo.setItem({ id: "c", value: "gamma" });`,
    targets,
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error?.kind, "WriteBlocked");
  assert.match(blocked.error?.message ?? "", /mutating/);
  assert.equal(blocked.stats.orbCalls, 0);

  const allowed = await evalOrbsScript(
    `
      await orbs.demo.setItem({ id: "c", value: "gamma" });
      return await orbs.demo.getItem({ id: "c" });
    `,
    targets,
    { allowWrite: true },
  );
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.value, { id: "c", value: "gamma" });
  assert.equal(allowed.stats.orbCalls, 2);
  assert.equal(allowed.stats.writeEnabled, true);
});

test("evalOrbsScript supports orbs.help(), typo suggestions, and blocks ambient globals", async () => {
  const targets = makeTargets();

  const helpRes = await evalOrbsScript(
    `return { all: orbs.help().length, demo: orbs.demo.help().operations.length, instances: orbs.source.instances };`,
    targets,
  );
  assert.equal(helpRes.ok, true);
  assert.deepEqual(helpRes.value, {
    all: 2,
    demo: 3,
    instances: ["source:a", "source:b"],
  });

  const typoRes = await evalOrbsScript(
    `return await orbs.demo.listItem();`,
    targets,
  );
  assert.equal(typoRes.ok, false);
  assert.ok(
    typoRes.error?.suggestions?.some((s) => s.includes("listItems")),
    `Expected suggestion for listItems, got: ${JSON.stringify(typoRes.error)}`,
  );

  const noFetch = await evalOrbsScript(`return typeof fetch;`, targets);
  assert.equal(noFetch.ok, true);
  assert.equal(noFetch.value, "undefined");
});

test("renderOrbsDts and jsonSchemaToTsType emit readable typed declarations", () => {
  assert.equal(
    jsonSchemaToTsType({
      type: "object",
      required: ["mode"],
      properties: {
        mode: { enum: ["fast", "full"] },
        limit: { type: "integer" },
      },
    }),
    '{\n  mode: "fast" | "full";\n  limit?: number;\n}',
  );

  const dts = renderOrbsDts(makeTargets());
  assert.match(dts, /declare const input: any;/);
  assert.match(dts, /declare const orbs: \{/);
  assert.match(dts, /listItems\(\): Promise<any>;/);
  assert.match(dts, /getItem\(input: \{/);
  assert.match(dts, /mutating \(requires --write\)/);
  assert.match(dts, /source: \{/);
  assert.match(dts, /"source:a" \| "source:b"/);
});

test("evalOrbsScript aborts hung target.invoke calls at the wall-clock deadline", async () => {
  const hungTarget: OrbEvalTarget = {
    key: "slow",
    nodeId: "do:SlowOrbObject",
    label: "Slow Orb",
    instancing: "singleton",
    defaultInstance: "default",
    instances: ["default"],
    manifest: {
      id: "slow",
      operations: [
        {
          name: "hang",
          kind: "query",
          readOnly: true,
          description: "Hangs forever",
          inputSchema: { type: "object", properties: {} },
        },
      ],
    },
    invoke() {
      return new Promise(() => {
        // never resolves
      });
    },
  };

  const startedAt = Date.now();
  const res = await evalOrbsScript(
    `return await orbs.slow.hang();`,
    [hungTarget],
    { timeoutMs: 120 },
  );
  const elapsedMs = Date.now() - startedAt;

  assert.equal(res.ok, false);
  assert.equal(res.error?.kind, "Timeout");
  assert.ok(elapsedMs < 1_500, `Expected fast abort, took ${elapsedMs}ms`);
});
