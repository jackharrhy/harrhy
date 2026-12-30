import { execFileSync } from "node:child_process";
execFileSync(
  process.platform === "win32" ? "cmd.exe" : "pnpm",
  process.platform === "win32"
    ? ["/d", "/c", "pnpm.cmd", "run", "build"]
    : ["run", "build"],
  { cwd: new URL("../", import.meta.url), stdio: "inherit" },
);
