import { runArtbin } from "./artbin/index.ts";
import { runLogin, runLogout, runWhoami } from "./commands/auth.ts";
import { runBucket } from "./commands/bucket.ts";
import { runEval } from "./commands/eval.ts";
import { runFire } from "./commands/fire.ts";
import { runInfra } from "./commands/infra.ts";
import { runOrb, type OrbIo } from "./commands/orb.ts";
import { runStatus } from "./commands/status.ts";
import { loadConfig, type HarrhyAuthConfig } from "./config.ts";
import { ORB_CATALOG } from "@harrhy/spec/catalog";
import {
  findVisibleCommand,
  renderHelp,
  resolveCliContext,
  type CliCommandDef,
} from "./registry.ts";

let activeDispatchCtx: { cfg: HarrhyAuthConfig; io: OrbIo } | undefined;

function invokeOrb(argv: string[]): Promise<number> {
  return runOrb(argv, activeDispatchCtx);
}

const STATIC_CLI_COMMANDS: readonly CliCommandDef[] = [
  {
    name: "status",
    usage: "status",
    summary: "Live health & latency across harrhy.xyz services",
    visibility: "public",
    run: (rest) => runStatus({ json: rest.includes("--json") }),
  },
  {
    name: "login",
    usage: "login",
    summary: "Sign in via auth.harrhy.xyz",
    visibility: "public",
    run: runLogin,
  },
  {
    name: "whoami",
    usage: "whoami",
    summary: "Show current signed-in identity",
    visibility: "public",
    run: runWhoami,
  },
  {
    name: "logout",
    usage: "logout",
    summary: "Clear local CLI session",
    visibility: "authenticated",
    run: runLogout,
  },
  {
    name: "artbin",
    usage: "artbin <subcommand>",
    summary: "Artbin archive: bulk upload, archive extract & site scrapers",
    visibility: "operator",
    run: (rest) => runArtbin(rest, activeDispatchCtx),
  },
  {
    name: "fire",
    aliases: ["firewall"],
    usage: "fire <subcommand>",
    summary: "Hub firewall: blocklist feeds, tripwire bans, allow list",
    visibility: "operator",
    run: runFire,
  },
  {
    name: "infra",
    aliases: ["tel"],
    usage: "infra <subcommand>",
    summary: "Query infra: events, errors, traces, analytics & budget",
    visibility: "operator",
    run: runInfra,
  },
  {
    name: "eval",
    aliases: ["run", "js"],
    usage: "eval <code | file.js | --types>",
    summary:
      "Run sandboxed JS/TS against live Orbs in 1 round-trip (read-only by default)",
    visibility: "operator",
    run: (rest) => runEval(rest, activeDispatchCtx),
  },
  {
    name: "orb",
    aliases: ["orbs"],
    usage: "orb <subcommand>",
    summary: "Inspect Durable Object Orbs and invoke schema-driven operations",
    visibility: "operator",
    run: (rest) => invokeOrb(rest),
  },
  {
    name: "bucket",
    aliases: ["buckets", "r2"],
    usage: "bucket <subcommand>",
    summary: "List, scan, inspect, copy, move, and manage R2 buckets",
    visibility: "operator",
    run: (rest) => runBucket(rest, activeDispatchCtx),
  },
];

const RESERVED_COMMAND_NAMES = new Set(
  STATIC_CLI_COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]),
);

const CATALOG_ORB_COMMANDS: readonly CliCommandDef[] = ORB_CATALOG.flatMap(
  (orb): CliCommandDef[] => {
    if (orb.worker !== "hub" || !orb.callable) return [];
    const cmdName =
      orb.cliCommand ??
      (orb.instancing.kind === "singleton" ? orb.telemetryId : null);
    if (!cmdName || RESERVED_COMMAND_NAMES.has(cmdName)) return [];
    const aliases = orb.cliAliases.filter(
      (a) => a !== cmdName && !RESERVED_COMMAND_NAMES.has(a),
    );
    return [
      {
        name: cmdName,
        ...(aliases.length > 0 ? { aliases } : {}),
        usage: `${cmdName} <op>`,
        summary: `${orb.label} operations (\`harrhy ${cmdName} --help\`)`,
        visibility: "operator",
        run: (rest) => invokeOrb([orb.telemetryId, ...rest]),
      },
    ];
  },
);

export const CLI_COMMANDS: readonly CliCommandDef[] = [
  ...STATIC_CLI_COMMANDS,
  ...CATALOG_ORB_COMMANDS,
];

export async function dispatchCli(
  argv: string[],
  cfg: HarrhyAuthConfig = loadConfig(),
  io: {
    stdout: (text: string) => void;
    stderr: (text: string) => void;
  } = {
    stdout: (t) => process.stdout.write(t),
    stderr: (t) => process.stderr.write(t),
  },
): Promise<number> {
  const ctx = resolveCliContext(cfg);
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    io.stdout(renderHelp(CLI_COMMANDS, ctx));
    return 0;
  }

  const matched = findVisibleCommand(CLI_COMMANDS, ctx, cmd);
  if (!matched) {
    io.stderr(`Unknown command: ${cmd}\nRun \`harrhy --help\`.\n`);
    return 2;
  }

  const prevCtx = activeDispatchCtx;
  activeDispatchCtx = { cfg, io };
  try {
    return await matched.run(rest);
  } finally {
    activeDispatchCtx = prevCtx;
  }
}

const isEntrypoint =
  typeof process !== "undefined" &&
  process.argv[1] &&
  (process.argv[1].endsWith("harrhy.js") ||
    process.argv[1].endsWith("/harrhy") ||
    process.argv[1].endsWith("index.ts"));

/**
 * Exit once stdout has flushed. process.exit() right after a large write to a
 * pipe drops whatever the pipe hadn't taken yet (e.g. `harrhy infra events --json
 * | jq` cut off at 64 KB); an empty write's callback runs after earlier writes.
 */
function exitAfterFlush(code: number): void {
  process.stdout.write("", () => process.exit(code));
}

if (isEntrypoint) {
  dispatchCli(process.argv.slice(2))
    .then(exitAfterFlush)
    .catch((err) => {
      process.stderr.write(
        `Error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      process.exit(1);
    });
}
