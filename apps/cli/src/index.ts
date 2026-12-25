import { runFire } from "./commands/fire.ts";
import { runLogin, runLogout, runWhoami } from "./commands/auth.ts";
import { runOrb, type OrbIo } from "./commands/orb.ts";
import { runStatus } from "./commands/status.ts";
import { runInfra } from "./commands/infra.ts";
import { loadConfig, type HarrhyAuthConfig } from "./config.ts";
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

export const CLI_COMMANDS: readonly CliCommandDef[] = [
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
    name: "orb",
    aliases: ["orbs"],
    usage: "orb <subcommand>",
    summary: "Inspect Durable Object Orbs and invoke schema-driven operations",
    visibility: "operator",
    run: (rest) => invokeOrb(rest),
  },
  {
    name: "harbour",
    usage: "harbour <op>",
    summary: "HarbourOrb operations (`harrhy harbour --help`)",
    visibility: "operator",
    run: (rest) => invokeOrb(["harbour", ...rest]),
  },
  {
    name: "lists",
    usage: "lists <op>",
    summary: "ListsOrb operations (`harrhy lists --help`)",
    visibility: "operator",
    run: (rest) => invokeOrb(["lists", ...rest]),
  },
  {
    name: "plow",
    usage: "plow <op>",
    summary: "PlowOrb operations (`harrhy plow --help`)",
    visibility: "operator",
    run: (rest) => invokeOrb(["plow", ...rest]),
  },
  {
    name: "teacms",
    usage: "teacms <op>",
    summary: "SiteOrb / TeaCMS operations (`harrhy teacms --help`)",
    visibility: "operator",
    run: (rest) => invokeOrb(["teacms", ...rest]),
  },
  {
    name: "fourm",
    usage: "fourm <op>",
    summary: "FourmOrb operations (`harrhy fourm --help`)",
    visibility: "operator",
    run: (rest) => invokeOrb(["fourm", ...rest]),
  },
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
