import assert from "node:assert/strict";
import test from "node:test";
import { evalOrbsScript, type OrbEvalTarget } from "@harrhy/orbit/eval";
import {
  createCodeModeMcpHandler,
  type CodeModeEndpointEntry,
} from "../src/shared/codemode-mcp.ts";

const TEST_ENDPOINTS: readonly CodeModeEndpointEntry[] = [
  {
    domain: "demo",
    domainTitle: "Demo",
    domainDescription: "Demo endpoints",
    sourcePath: "/ping",
    id: "ping",
    method: "GET",
    path: "/ping",
    title: "Ping",
    summary: "Return pong",
    binary: false,
    params: [],
    responseType: "type PingResponse = { pong: boolean; n: number };",
  },
  {
    domain: "demo",
    domainTitle: "Demo",
    domainDescription: "Demo endpoints",
    sourcePath: "/slow",
    id: "slow",
    method: "GET",
    path: "/slow",
    title: "Slow",
    summary: "Slow upstream endpoint",
    binary: false,
    params: [],
    responseType: "type SlowResponse = { ok: boolean };",
  },
];

function makeDemoOrbTarget(): OrbEvalTarget {
  let calls = 0;
  return {
    key: "demo",
    nodeId: "do:DemoOrbObject",
    label: "Demo Orb",
    instancing: "singleton",
    defaultInstance: "default",
    instances: ["default"],
    manifest: {
      id: "demo",
      operations: [
        {
          name: "ping",
          kind: "query",
          readOnly: true,
          public: true,
          description: "Return an incrementing counter",
          inputSchema: { type: "object", properties: {} },
        },
      ],
    },
    async invoke(_instance, op) {
      if (op === "ping") {
        calls += 1;
        return { orbCall: calls };
      }
      throw new Error(`Unknown op: ${op}`);
    },
  };
}

async function callExecute(
  handler: ReturnType<typeof createCodeModeMcpHandler>,
  args: Record<string, unknown>,
) {
  const res = await handler.fetch(
    new Request("https://api.harrhy.xyz/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "execute",
          arguments: args,
        },
      }),
    }),
  );
  assert.equal(res.status, 200);
  const raw = await res.text();
  const contentType = res.headers.get("Content-Type") ?? "";
  const jsonText = contentType.includes("text/event-stream")
    ? (raw
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .filter(Boolean)
        .at(-1) ?? "{}")
    : raw;
  return JSON.parse(jsonText) as {
    result?: {
      isError?: boolean;
      structuredContent?: {
        ok: boolean;
        value?: unknown;
        error?: {
          kind: string;
          message: string;
          location?: string;
          suggestions?: string[];
        };
        stats?: {
          orbCalls: number;
          apiCalls: number;
          totalCalls: number;
          maxTotalCalls: number;
          authMode: string;
        };
      };
    };
  };
}

test("evalOrbsScript handles single-line code with trailing // comment (no trailing newline)", async () => {
  const jsRes = await evalOrbsScript(
    "return 21 + 21 // trailing single-line comment",
    [],
  );
  assert.equal(jsRes.ok, true);
  assert.equal(jsRes.value, 42);

  const tsRes = await evalOrbsScript(
    "const x: number = 10; const y: number = 5; return x * y // erasable TS trailing comment",
    [],
  );
  assert.equal(tsRes.ok, true);
  assert.equal(tsRes.value, 50);

  const exprRes = await evalOrbsScript("1 + 2 // expression comment", []);
  assert.equal(exprRes.ok, true);
  assert.equal(exprRes.value, 3);
});

test("evalOrbsScript handles multi-line code ending with a // comment (LF and CRLF)", async () => {
  const lfRes = await evalOrbsScript(
    [
      "const items: number[] = [1, 2, 3];",
      "const sum = items.reduce((a, b) => a + b, 0);",
      "return { sum };",
      "// trailing comment with no newline at EOF",
    ].join("\n"),
    [],
  );
  assert.equal(lfRes.ok, true);
  assert.deepEqual(lfRes.value, { sum: 6 });

  const crlfRes = await evalOrbsScript(
    "const label: string = 'ok';\r\nreturn label;\r\n// crlf trailing comment",
    [],
  );
  assert.equal(crlfRes.ok, true);
  assert.equal(crlfRes.value, "ok");
});

test("Code Mode MCP enforces one unified call budget across orbs.* + api.get()", async () => {
  let apiCounter = 0;
  const handler = createCodeModeMcpHandler({
    serverName: "test-codemode",
    origin: "https://api.harrhy.xyz",
    catalogSeed: "test-v1",
    endpoints: TEST_ENDPOINTS,
    dispatchGet: async () => {
      apiCounter += 1;
      return Response.json({ pong: true, n: apiCounter });
    },
    loadOrbTargets: async () => [makeDemoOrbTarget()],
  });

  // 10 orb calls + 10 api.get() calls = 20 total (exactly at public limit) -> succeeds
  const exactRes = await callExecute(handler, {
    code: `
      for (let i = 0; i < 10; i++) await orbs.demo.ping();
      for (let i = 0; i < 10; i++) await api.get("/ping");
      return { ok: true }; // trailing comment
    `,
  });
  assert.equal(exactRes.result?.isError, undefined);
  assert.equal(exactRes.result?.structuredContent?.ok, true);
  assert.equal(exactRes.result?.structuredContent?.stats?.orbCalls, 10);
  assert.equal(exactRes.result?.structuredContent?.stats?.apiCalls, 10);
  assert.equal(exactRes.result?.structuredContent?.stats?.totalCalls, 20);
  assert.equal(exactRes.result?.structuredContent?.stats?.maxTotalCalls, 20);

  // 12 orb calls + 9 api.get() calls = 21 total -> trips shared limit on api.get()
  const apiTripRes = await callExecute(handler, {
    code: `
      for (let i = 0; i < 12; i++) await orbs.demo.ping();
      for (let i = 0; i < 9; i++) await api.get("/ping");
      return { ok: true };
    `,
  });
  assert.equal(apiTripRes.result?.isError, true);
  const apiTripData = apiTripRes.result?.structuredContent;
  assert.equal(apiTripData?.ok, false);
  assert.equal(apiTripData?.error?.kind, "CallLimitExceeded");
  assert.match(
    apiTripData?.error?.message ?? "",
    /CallLimitExceeded: exceeded shared budget of 20 calls \(orbs \+ api\.get\)/,
  );
  assert.ok((apiTripData?.error?.suggestions?.length ?? 0) > 0);
  assert.equal(apiTripData?.stats?.orbCalls, 12);
  assert.equal(apiTripData?.stats?.apiCalls, 8);
  assert.equal(apiTripData?.stats?.totalCalls, 20);

  // 12 api.get() calls + 9 orb calls = 21 total -> trips shared limit on orbs.*
  const orbTripRes = await callExecute(handler, {
    code: `
      for (let i = 0; i < 12; i++) await api.get("/ping");
      for (let i = 0; i < 9; i++) await orbs.demo.ping();
      return { ok: true };
    `,
  });
  assert.equal(orbTripRes.result?.isError, true);
  const orbTripData = orbTripRes.result?.structuredContent;
  assert.equal(orbTripData?.ok, false);
  assert.equal(orbTripData?.error?.kind, "CallLimitExceeded");
  assert.match(
    orbTripData?.error?.message ?? "",
    /CallLimitExceeded: exceeded shared budget of 20 calls \(orbs \+ api\.get\)/,
  );
  assert.equal(orbTripData?.stats?.apiCalls, 12);
  assert.equal(orbTripData?.stats?.orbCalls, 8);
  assert.equal(orbTripData?.stats?.totalCalls, 20);
});

test("Code Mode MCP propagates remaining wall-clock deadline AbortSignal into api.get()", async () => {
  let sawAbort = false;
  const handler = createCodeModeMcpHandler({
    serverName: "test-codemode-timeout",
    origin: "https://api.harrhy.xyz",
    catalogSeed: "test-timeout-v1",
    endpoints: TEST_ENDPOINTS,
    dispatchGet: async (request) => {
      assert.ok(request.signal, "Expected AbortSignal on api.get() Request");
      return await new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => {
          resolve(Response.json({ ok: true }));
        }, 5_000);
        request.signal.addEventListener(
          "abort",
          () => {
            sawAbort = true;
            clearTimeout(timer);
            reject(
              request.signal.reason ??
                new DOMException("Aborted", "AbortError"),
            );
          },
          { once: true },
        );
      });
    },
  });

  const startedAt = Date.now();
  const res = await callExecute(handler, {
    timeoutMs: 150,
    code: `return await api.get("/slow");`,
  });
  const elapsedMs = Date.now() - startedAt;

  assert.equal(res.result?.isError, true);
  assert.equal(res.result?.structuredContent?.ok, false);
  assert.equal(sawAbort, true, "Expected upstream AbortSignal to fire");
  assert.ok(elapsedMs < 2_000, `Expected fast timeout, took ${elapsedMs}ms`);
  assert.match(res.result?.structuredContent?.error?.kind ?? "", /Timeout/);
});

test("Code Mode MCP returns concise, structured errors when a script throws", async () => {
  const handler = createCodeModeMcpHandler({
    serverName: "test-codemode-errors",
    origin: "https://api.harrhy.xyz",
    catalogSeed: "test-errors-v1",
  });

  const res = await callExecute(handler, {
    code: `throw new Error("missing entity slug") // boom`,
  });

  assert.equal(res.result?.isError, true);
  const data = res.result?.structuredContent;
  assert.equal(data?.ok, false);
  assert.equal(data?.error?.kind, "ExecutionFailure");
  assert.match(data?.error?.message ?? "", /missing entity slug/);
  assert.ok(
    data?.error?.location && !data.error.location.startsWith("\n"),
    `Expected trimmed location, got: ${JSON.stringify(data?.error?.location)}`,
  );
});
