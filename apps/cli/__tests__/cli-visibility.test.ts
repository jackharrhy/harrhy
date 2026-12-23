import assert from "node:assert/strict";
import test from "node:test";
import { CLI_COMMANDS, dispatchCli } from "../src/index.ts";
import { getVisibleCommands, resolveCliContext } from "../src/registry.ts";

function captureDispatch(
  argv: string[],
  cfg: Parameters<typeof dispatchCli>[1],
) {
  let stdout = "";
  let stderr = "";
  return dispatchCli(argv, cfg, {
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
  }).then((code) => ({ code, stdout, stderr }));
}

test("anonymous user only sees public commands and cannot see or invoke operator commands", async () => {
  const prevTok = process.env.HARRHY_TELEMETRY_TOKEN;
  const prevTel = process.env.TELEMETRY_TOKEN;
  const prevSess = process.env.HARRHY_TOKEN;
  delete process.env.HARRHY_TELEMETRY_TOKEN;
  delete process.env.TELEMETRY_TOKEN;
  delete process.env.HARRHY_TOKEN;

  try {
    const help = await captureDispatch(["--help"], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /\bstatus\b/);
    assert.match(help.stdout, /\blogin\b/);
    assert.match(help.stdout, /\bwhoami\b/);
    assert.doesNotMatch(help.stdout, /\blogout\b/);
    assert.doesNotMatch(help.stdout, /\btel\b/);
    assert.doesNotMatch(help.stdout, /Telemetry/i);

    const hidden = await captureDispatch(["tel", "errors"], {});
    assert.equal(hidden.code, 2);
    assert.match(hidden.stderr, /Unknown command: tel/);

    const hiddenAlias = await captureDispatch(["telemetry", "errors"], {});
    assert.equal(hiddenAlias.code, 2);
    assert.match(hiddenAlias.stderr, /Unknown command: telemetry/);
  } finally {
    if (prevTok !== undefined) process.env.HARRHY_TELEMETRY_TOKEN = prevTok;
    if (prevTel !== undefined) process.env.TELEMETRY_TOKEN = prevTel;
    if (prevSess !== undefined) process.env.HARRHY_TOKEN = prevSess;
  }
});

test("authenticated non-operator user sees logout but never sees operator commands like tel", async () => {
  const prevTok = process.env.HARRHY_TELEMETRY_TOKEN;
  const prevTel = process.env.TELEMETRY_TOKEN;
  delete process.env.HARRHY_TELEMETRY_TOKEN;
  delete process.env.TELEMETRY_TOKEN;

  try {
    const memberCfg = {
      token: "member-session-token",
      handle: "andrew.harrhy.xyz",
      did: "did:plc:andrew123",
      capabilities: [],
    };
    const ctx = resolveCliContext(memberCfg);
    assert.equal(ctx.isAuthenticated, true);
    assert.equal(ctx.isOperator, false);
    assert.equal(ctx.hasTelemetryAccess, false);

    const visibleNames = getVisibleCommands(CLI_COMMANDS, ctx).map(
      (c) => c.name,
    );
    assert.deepEqual(visibleNames, ["status", "login", "whoami", "logout"]);

    const help = await captureDispatch(["--help"], memberCfg);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /\blogout\b/);
    assert.doesNotMatch(help.stdout, /\btel\b/);
    assert.doesNotMatch(help.stdout, /Telemetry/i);

    const hidden = await captureDispatch(["tel", "events"], memberCfg);
    assert.equal(hidden.code, 2);
    assert.match(hidden.stderr, /Unknown command: tel/);
  } finally {
    if (prevTok !== undefined) process.env.HARRHY_TELEMETRY_TOKEN = prevTok;
    if (prevTel !== undefined) process.env.TELEMETRY_TOKEN = prevTel;
  }
});

test("operator user (or explicit telemetryToken) sees tel in help and can access it", async () => {
  const operatorCfg = {
    token: "jack-session-token",
    handle: "jack.harrhy.xyz",
    did: "did:plc:bgdnqrszz5g4qfvtfagwo52u",
    capabilities: ["operator", "telemetry"],
  };
  const help = await captureDispatch(["--help"], operatorCfg);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /\btel <subcommand>/);

  const telOnlyCfg = {
    telemetryToken: "tel-tok",
  };
  const ctx = resolveCliContext(telOnlyCfg);
  assert.equal(ctx.hasTelemetryAccess, true);
  assert.ok(
    getVisibleCommands(CLI_COMMANDS, ctx).some((c) => c.name === "tel"),
  );
});
