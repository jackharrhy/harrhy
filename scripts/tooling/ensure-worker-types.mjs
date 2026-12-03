import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const workers = [];

for (const [workspace, tool, typesFile] of workers) {
  if (existsSync(join(workspace, typesFile))) continue;
  const args =
    tool === "cf"
      ? ["workers", "types"]
      : [
          "types",
          typesFile,
          ...(existsSync(join(workspace, ".dev.vars.example"))
            ? ["--env-file", ".dev.vars.example"]
            : []),
        ];
  const result = spawnSync("pnpm", ["exec", tool, ...args], {
    cwd: workspace,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
