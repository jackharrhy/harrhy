// The native player uses CivetWeb on loopback. Pin the same source for the
// separate TLS transport checks. Never fetch or compile at launch.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const dir = "target/migration/network";
import sources from "../sources.json" with { type: "json" };
import { win } from "../../../tools/build/target.ts";
const { url, sha256: sha } = sources.civetweb;
const rev = url.split("/").at(-1);
const file = join(dir, "civetweb.tar.gz"),
  src = "civetweb-" + rev;
const run = (tool, args) => execFileSync(tool, args, { stdio: "inherit" });
mkdirSync(dir, { recursive: true });
if (!existsSync(file)) run("curl", ["-fsSL", url, "-o", file]);
if (createHash("sha256").update(readFileSync(file)).digest("hex") !== sha)
  throw Error("Unexpected CivetWeb source");
run("tar", [
  "-xf",
  file,
  "-C",
  dir,
  src + "/src",
  src + "/include",
  src + "/LICENSE.md",
]);
const flags = process.argv.includes("--tls")
  ? [
      "-DNO_SSL_DL",
      "-DOPENSSL_API_3_0",
      "-I" + process.env.OPENSSL_ROOT + "/include",
    ]
  : ["-DNO_SSL"];
if (win)
  flags.push(
    "-D_WIN32_WINNT=0x0A00",
    "-D_MT",
    "-D_DLL",
    "-fms-runtime-lib=dll",
  );
run(process.env.CC || "clang", [
  "-c",
  "-O2",
  "-I" + join(dir, src, "include"),
  "-DNO_CGI",
  "-DNO_CACHING",
  ...flags,
  join(dir, src, "src/civetweb.c"),
  "-o",
  join(dir, process.argv.includes("--tls") ? "civetweb.o" : "loopback.o"),
]);
