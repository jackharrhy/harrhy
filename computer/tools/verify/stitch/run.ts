import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
const out = "target/stitch";
const run = (tool: string, ...args: string[]) =>
  execFileSync(tool, args, { stdio: "inherit" });
const odin = process.env.COMPUTER_ODIN || "odin";
mkdirSync(out, { recursive: true });

run("clang", "-O2", "-c", "core/lua/author.c", "-o", out + "/lua.o");
run("ar", "rcs", out + "/libcomputer_lua_c.a", out + "/lua.o");
run("clang", "-Os", "-c", "sdk/fb_kv3.c", "-o", out + "/kv.o");
run("ar", "rcs", out + "/libcomputer_core_c89.a", out + "/kv.o");
const ld = process.platform === "darwin" ? "-fuse-ld=/usr/bin/ld " : "";
const options = [
  "-vet",
  "-strict-style",
  "-extra-linker-flags:" + ld + "-L" + resolve(out),
];
run(odin, "test", "shared/project/tests", ...options, "-out:" + out + "/tests");
run(odin, "run", "tools/verify/stitch", ...options, "-out:" + out + "/inspect");
