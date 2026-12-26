import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { newHttpBatchRpcResponse, RpcTarget } from "capnweb";
import { dispatchCli } from "../src/index.ts";
import type { HarrhyAuthConfig } from "../src/config.ts";
import type {
  HubOrbEvalOptions,
  HubOrbEvalResult,
} from "../src/orb-rpc-client.ts";

class MockHubRpcTarget extends RpcTarget {
  readonly calls: Array<{ method: string; args: unknown[] }> = [];

  types(filterOrbs?: readonly string[]): string {
    this.calls.push({ method: "types", args: [filterOrbs] });
    const suffix = filterOrbs?.length ? ` (${filterOrbs.join(", ")})` : "";
    return `declare const orbs: { demo: { ping(): Promise<any> } }; //${suffix}\n`;
  }

  eval(code: string, options?: HubOrbEvalOptions): HubOrbEvalResult {
    this.calls.push({ method: "eval", args: [code, options] });
    if (code.includes("FAIL_WRITE") && !options?.allowWrite) {
      return {
        ok: false,
        error: {
          kind: "WriteBlocked",
          message:
            'Operation "demo.set" is mutating and blocked in read-only mode.',
          suggestions: ["Re-run with --write to allow mutating operations."],
        },
        logs: ["attempted write"],
        stats: { durationMs: 2, orbCalls: 0, writeEnabled: false },
      };
    }
    return {
      ok: true,
      value: {
        ran: code.trim(),
        input: options?.input ?? null,
        write: Boolean(options?.allowWrite),
        timeoutMs: options?.timeoutMs ?? null,
      },
      logs: ["hello from vm"],
      stats: {
        durationMs: 4,
        orbCalls: 1,
        writeEnabled: Boolean(options?.allowWrite),
      },
    };
  }
}

async function startMockRpcServer(target: MockHubRpcTarget) {
  let lastAuthHeader = "";
  const server = createServer(async (req, res) => {
    lastAuthHeader = req.headers.authorization ?? "";
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    const webReq = new Request(`http://127.0.0.1${req.url ?? "/"}`, {
      method: req.method ?? "POST",
      headers: req.headers as Record<string, string>,
      body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
    });
    const webRes = await newHttpBatchRpcResponse(webReq, target);
    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => res.setHeader(key, value));
    const out = Buffer.from(await webRes.arrayBuffer());
    res.end(out);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected numeric port");
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    getLastAuthHeader: () => lastAuthHeader,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

function makeOperatorCfg(authUrl: string): HarrhyAuthConfig {
  return {
    authUrl,
    token: "test-operator-token",
    did: "did:plc:jackoperator",
    handle: "jack.harrhy.xyz",
    capabilities: ["operator"],
  };
}

test("harrhy eval speaks Cap'n Web RPC for --types, read-only default, --write, --input, and --json", async () => {
  const target = new MockHubRpcTarget();
  const srv = await startMockRpcServer(target);
  const cfg = makeOperatorCfg(srv.baseUrl);

  try {
    // 1. --help shows discovery & examples
    let out = "";
    let err = "";
    const helpCode = await dispatchCli(["eval", "--help"], cfg, {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
    });
    assert.equal(helpCode, 0);
    assert.match(out, /--types/);
    assert.match(out, /--write/);

    // 2. --types with filter sends Cap'n Web RPC + Bearer auth
    out = "";
    err = "";
    const typesCode = await dispatchCli(
      ["eval", "--types", "artbin", "fire"],
      cfg,
      {
        stdout: (t) => (out += t),
        stderr: (t) => (err += t),
      },
    );
    assert.equal(typesCode, 0, err);
    assert.equal(srv.getLastAuthHeader(), "Bearer test-operator-token");
    assert.match(out, /declare const orbs:/);
    assert.match(out, /\(artbin, fire\)/);

    // 3. Default read-only blocks writes and prints hint to stderr
    out = "";
    err = "";
    const blockedCode = await dispatchCli(["eval", "FAIL_WRITE"], cfg, {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
    });
    assert.equal(blockedCode, 1);
    assert.match(err, /WriteBlocked/);
    assert.match(err, /--write/);

    // 4. --write + --input + --timeout + --json works end-to-end
    out = "";
    err = "";
    const writeCode = await dispatchCli(
      [
        "run",
        "--write",
        "--timeout",
        "5000",
        "--input",
        '{"ids":[1,2]}',
        "--json",
        "return input",
      ],
      cfg,
      {
        stdout: (t) => (out += t),
        stderr: (t) => (err += t),
      },
    );
    assert.equal(writeCode, 0, err);
    const parsed = JSON.parse(out) as HubOrbEvalResult;
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.value, {
      ran: "return input",
      input: { ids: [1, 2] },
      write: true,
      timeoutMs: 5000,
    });
    assert.deepEqual(parsed.logs, ["hello from vm"]);
  } finally {
    await srv.close();
  }
});
