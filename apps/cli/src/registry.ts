import {
  getSessionToken,
  getTelemetryToken,
  type HarrhyAuthConfig,
} from "./config.ts";

export type CommandVisibility = "public" | "authenticated" | "operator";

export interface CliCommandDef {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly usage: string;
  readonly summary: string;
  readonly visibility: CommandVisibility;
  run(argv: string[]): Promise<number>;
}

export interface CliContext {
  readonly isAuthenticated: boolean;
  readonly isOperator: boolean;
  readonly hasTelemetryAccess: boolean;
}

export function resolveCliContext(cfg: HarrhyAuthConfig): CliContext {
  const isAuthenticated = Boolean(getSessionToken(cfg));
  const caps = new Set(cfg.capabilities ?? []);
  const isOperator = caps.has("operator");
  const hasTelemetryAccess =
    isOperator || caps.has("telemetry") || Boolean(getTelemetryToken(cfg));
  return { isAuthenticated, isOperator, hasTelemetryAccess };
}

export function isCommandVisible(
  cmd: CliCommandDef,
  ctx: CliContext,
): boolean {
  if (cmd.visibility === "public") return true;
  if (cmd.visibility === "authenticated") return ctx.isAuthenticated;
  if (cmd.name === "tel") return ctx.hasTelemetryAccess;
  return ctx.isOperator;
}

export function getVisibleCommands(
  commands: readonly CliCommandDef[],
  ctx: CliContext,
): CliCommandDef[] {
  return commands.filter((c) => isCommandVisible(c, ctx));
}

export function findVisibleCommand(
  commands: readonly CliCommandDef[],
  ctx: CliContext,
  input: string,
): CliCommandDef | undefined {
  return getVisibleCommands(commands, ctx).find(
    (c) => c.name === input || c.aliases?.includes(input),
  );
}

export function renderHelp(
  commands: readonly CliCommandDef[],
  ctx: CliContext,
): string {
  const visible = getVisibleCommands(commands, ctx);
  const pad = Math.max(20, ...visible.map((c) => c.usage.length + 2));
  const lines = visible.map(
    (c) => `  ${c.usage.padEnd(pad)} ${c.summary}`,
  );
  return `harrhy — CLI for harrhy.xyz

Usage: harrhy <command> [options]

Commands:
${lines.join("\n")}

Global options:
  --json                 Machine-readable JSON output (auto-enabled when piped)
  -h, --help             Show help
`;
}
