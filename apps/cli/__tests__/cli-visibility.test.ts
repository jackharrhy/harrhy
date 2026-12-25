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
  const prevSess = process.env.HARRHY_TOKEN;
  delete process.env.HARRHY_TOKEN;

  try {
    const help = await captureDispatch(["--help"], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /\bstatus\b/);
    assert.match(help.stdout, /\blogin\b/);
    assert.match(help.stdout, /\bwhoami\b/);
    assert.doesNotMatch(help.stdout, /\blogout\b/);
    assert.doesNotMatch(help.stdout, /\binfra\b/);

    const hidden = await captureDispatch(["infra", "errors"], {});
    assert.equal(hidden.code, 2);
    assert.match(hidden.stderr, /Unknown command: infra/);

    const hiddenAlias = await captureDispatch(["tel", "errors"], {});
    assert.equal(hiddenAlias.code, 2);
    assert.match(hiddenAlias.stderr, /Unknown command: tel/);
  } finally {
    if (prevSess !== undefined) process.env.HARRHY_TOKEN = prevSess;
  }
});

test("authenticated non-operator user sees logout but never sees operator commands like tel", async () => {
  {
    const memberCfg = {
      token: "member-session-token",
      handle: "andrew.harrhy.xyz",
      did: "did:plc:andrew123",
      capabilities: [],
    };
    const ctx = resolveCliContext(memberCfg);
    assert.equal(ctx.isAuthenticated, true);
    assert.equal(ctx.isOperator, false);

    const visibleNames = getVisibleCommands(CLI_COMMANDS, ctx).map(
      (c) => c.name,
    );
    assert.deepEqual(visibleNames, ["status", "login", "whoami", "logout"]);

    const help = await captureDispatch(["--help"], memberCfg);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /\blogout\b/);
    assert.doesNotMatch(help.stdout, /\binfra\b/);

    const hidden = await captureDispatch(["infra", "events"], memberCfg);
    assert.equal(hidden.code, 2);
    assert.match(hidden.stderr, /Unknown command: infra/);
  }
});

test("operator sees infra in help", async () => {
  const operatorCfg = {
    token: "jack-session-token",
    handle: "jack.harrhy.xyz",
    did: "did:plc:bgdnqrszz5g4qfvtfagwo52u",
    capabilities: ["operator"],
  };
  const help = await captureDispatch(["--help"], operatorCfg);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /\binfra <subcommand>/);
});
