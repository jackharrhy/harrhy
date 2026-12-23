import { runLogin, runLogout, runWhoami } from "./commands/auth.ts";
import { runStatus } from "./commands/status.ts";
import { runTel } from "./commands/tel.ts";

const HELP = `harrhy — CLI for harrhy.xyz services, Orbs, and Telemetry

Usage: harrhy <command> [options]

Commands:
  status                 Live health & latency across harrhy.xyz services
  login                  Sign in via auth.harrhy.xyz (or --telemetry-token)
  whoami                 Show current signed-in identity
  logout                 Clear local CLI session
  tel <subcommand>       Query Telemetry events, errors, traces, analytics & budget

Global options:
  --json                 Machine-readable JSON output (auto-enabled when piped)
  -h, --help             Show help
`;

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    process.stdout.write(HELP);
    process.exit(0);
  }

  let code = 0;
  if (cmd === "status") {
    code = await runStatus({ json: rest.includes("--json") });
  } else if (cmd === "login") {
    code = await runLogin(rest);
  } else if (cmd === "whoami") {
    code = await runWhoami(rest);
  } else if (cmd === "logout") {
    code = await runLogout(rest);
  } else if (cmd === "tel" || cmd === "telemetry") {
    code = await runTel(rest);
  } else {
    process.stderr.write(`Unknown command: ${cmd}\nRun \`harrhy --help\`.\n`);
    code = 2;
  }
  process.exit(code);
}

main().catch((err) => {
  process.stderr.write(
    `Error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
