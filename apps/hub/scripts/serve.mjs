// `workerd serve` only reads `vars` from the wrangler config, never `.dev.vars`.
// This writes a copy of wrangler.jsonc with `.dev.vars` merged in as `vars`, next
// to the original (so relative paths still resolve) and named so the repo's
// `.dev.vars*` ignore rule covers it, then runs workerd on that copy.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const config = `${root}wrangler.jsonc`;
const varsFile = `${root}.dev.vars`;
const generated = `${root}.dev.vars.wrangler.jsonc`;

let target = config;
if (existsSync(varsFile)) {
  const vars = parseEnv(readFileSync(varsFile, "utf8"));
  const source = readFileSync(config, "utf8");
  if (/"vars"\s*:/.test(source))
    throw new Error("wrangler.jsonc has its own vars; merge them by hand");
  // JSON allows keys in any order, so `vars` can go first without parsing JSONC.
  const at = source.indexOf("{") + 1;
  writeFileSync(
    generated,
    `${source.slice(0, at)}\n  "vars": ${JSON.stringify(vars)},${source.slice(at)}`,
    { mode: 0o600 },
  );
  target = generated;
  console.log(
    `serve: loaded ${Object.keys(vars).length} var(s) from .dev.vars: ${Object.keys(vars).join(", ")}`,
  );
}

const child = spawn(
  "workerd",
  ["serve", "--experimental", target, ...process.argv.slice(2)],
  { stdio: "inherit" },
);
const cleanup = () => {
  if (target === generated) rmSync(generated, { force: true });
};
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
// e.g. workerd isn't on PATH; don't leave the secrets-bearing copy behind.
child.on("error", (err) => {
  cleanup();
  console.error(`serve: ${err.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  cleanup();
  process.exit(code ?? (signal ? 1 : 0));
});
