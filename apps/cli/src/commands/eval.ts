import { existsSync, readFileSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadConfig, type HarrhyAuthConfig } from "../config.ts";
import { withHubOrbsRpc, type HubOrbEvalResult } from "../orb-rpc-client.ts";
import type { OrbIo } from "./orb.ts";

const DEFAULT_IO: OrbIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

const EVAL_USAGE = `Usage: harrhy eval [options] <code | file.js | ->
       harrhy eval --types [orb ...]

Run a sandboxed JavaScript / TypeScript script against live Hub Orbs in a
single round-trip (powered by Cap'n Web + Psychoscript).

Read-only by default: mutating Orb operations are blocked unless --write is
passed. The sandbox has zero ambient I/O (no fetch, fs, env, or eval).

Options:
  --types [orb ...]    Print generated TypeScript definitions for \`orbs\` (filter by orb name)
  --write              Allow mutating Orb operations (default: read-only)
  -f, --file <path>    Load script source from a local file
  --input <json | ->   Bind a JSON value as top-level \`input\` (use \`-\` to read stdin)
  --timeout <ms>       Execution timeout in ms (default: 10000, max: 30000)
  --json               Print full { ok, value, logs, error, stats } JSON envelope
  -h, --help           Show this help message

Discovery:
  harrhy eval --types                      Full .d.ts for all Hub Orbs
  harrhy eval --types artbin cameras       Filtered .d.ts for specific Orbs
  harrhy eval 'return orbs.help()'         Runtime orb catalog inside the VM

Examples:
  # Single-orb query
  harrhy eval 'return (await orbs.cameras.listCameras()).length'

  # Cross-orb join in 1 round-trip
  harrhy eval '
    const [weather, power, plows] = await Promise.all([
      orbs.weather.snapshot(),
      orbs.power.snapshot(),
      orbs.plow.listLiveVehicles(),
    ]);
    return { alerts: weather.alerts.length, outages: power.outages.length, plows: plows.length };
  '

  # Multi-instance orb (e.g. plowSource)
  harrhy eval 'return await orbs.plowSource("source:st_johns").coverage({ since: Date.now() - 86400_000 })'

  # Pipe local JSON as \`input\`
  echo '["1.1.1.1","8.8.8.8"]' | harrhy eval --input - 'return await Promise.all(input.map(ip => orbs.fire.check({ ip })))'
`;

export interface EvalRunContext {
  cfg: HarrhyAuthConfig;
  io: OrbIo;
  stdinText?: () => Promise<string | null>;
}

async function readPipedStdin(): Promise<string | null> {
  if (process.stdin.isTTY) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text.length > 0 ? text : null;
}

function parseMaybeJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
}

function isReadableFilePath(candidate: string): boolean {
  if (candidate.includes("\n") || candidate.length > 512) return false;
  try {
    return existsSync(candidate) && statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function formatEvalOutput(
  result: HubOrbEvalResult,
  asJson: boolean,
  io: OrbIo,
): number {
  if (asJson) {
    io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return result.ok ? 0 : 1;
  }

  for (const line of result.logs) {
    io.stderr(`[log] ${line}\n`);
  }

  if (!result.ok) {
    const err = result.error;
    const kind = err?.kind ?? "EvalError";
    const msg = err?.message ?? "Execution failed";
    io.stderr(`Error (${kind}): ${msg}\n`);
    if (err?.suggestions && err.suggestions.length > 0) {
      for (const s of err.suggestions) {
        io.stderr(`  hint: ${s}\n`);
      }
    }
    return 1;
  }

  if (result.value !== undefined) {
    if (typeof result.value === "string") {
      io.stdout(`${result.value}\n`);
    } else {
      io.stdout(`${JSON.stringify(result.value, null, 2)}\n`);
    }
  }
  if (result.truncated) {
    io.stderr("(output truncated by maxOutputBytes limit)\n");
  }
  return 0;
}

export async function runEval(
  argv: string[],
  ctx?: Partial<EvalRunContext>,
): Promise<number> {
  const cfg = ctx?.cfg ?? loadConfig();
  const io = ctx?.io ?? DEFAULT_IO;
  const getStdin = ctx?.stdinText ?? readPipedStdin;

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        help: { type: "boolean", short: "h", default: false },
        types: { type: "boolean", default: false },
        write: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        file: { type: "string", short: "f" },
        input: { type: "string" },
        timeout: { type: "string" },
      },
    });
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    io.stderr("Run `harrhy eval --help` for usage.\n");
    return 2;
  }

  const values = parsed.values;
  const positionals = parsed.positionals;

  if (values.help) {
    io.stdout(EVAL_USAGE);
    return 0;
  }

  if (values.types) {
    try {
      const dts = await withHubOrbsRpc(cfg, (rpc) =>
        rpc.types(positionals.length > 0 ? positionals : undefined),
      );
      io.stdout(dts);
      return 0;
    } catch (error) {
      io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }

  let code: string | null = null;
  let scriptFromStdin = false;

  if (typeof values.file === "string") {
    try {
      code = readFileSync(values.file, "utf8");
    } catch (error) {
      io.stderr(
        `Failed to read script file "${values.file}": ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 1;
    }
  } else if (positionals.length > 0) {
    const first = positionals[0]!;
    if (first === "-") {
      scriptFromStdin = true;
      code = await getStdin();
    } else if (positionals.length === 1 && isReadableFilePath(first)) {
      code = readFileSync(first, "utf8");
    } else {
      code = positionals.join(" ");
    }
  } else {
    scriptFromStdin = true;
    code = await getStdin();
  }

  if (!code || code.trim().length === 0) {
    io.stdout(EVAL_USAGE);
    return 2;
  }

  let input: unknown = undefined;
  if (typeof values.input === "string") {
    if (values.input === "-") {
      if (scriptFromStdin) {
        io.stderr("Cannot read both script and --input from stdin.\n");
        return 2;
      }
      const piped = await getStdin();
      input = piped !== null ? parseMaybeJson(piped) : null;
    } else {
      try {
        input = JSON.parse(values.input);
      } catch (error) {
        io.stderr(
          `Invalid --input JSON: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        return 2;
      }
    }
  }

  let timeoutMs: number | undefined;
  if (typeof values.timeout === "string") {
    const parsedTimeout = Number(values.timeout);
    if (!Number.isFinite(parsedTimeout) || parsedTimeout <= 0) {
      io.stderr(`Invalid --timeout value: ${values.timeout}\n`);
      return 2;
    }
    timeoutMs = parsedTimeout;
  }

  try {
    const result = await withHubOrbsRpc(cfg, (rpc) =>
      rpc.eval(code, {
        allowWrite: Boolean(values.write),
        ...(input !== undefined ? { input } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      }),
    );
    return formatEvalOutput(result, Boolean(values.json), io);
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
