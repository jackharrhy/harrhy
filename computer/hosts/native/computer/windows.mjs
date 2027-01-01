import { execFileSync } from "node:child_process";
import { join } from "node:path";

// Static OpenSSL builds need no DLLs. The linker may also drop libssl while
// keeping libcrypto. Only ship dependencies imported by this exact player.
export function openSSLDlls(dir) {
  if (process.platform !== "win32") return [];
  const imports = execFileSync(
    "dumpbin",
    ["/nologo", "/dependents", join(dir, "player.exe")],
    { encoding: "utf8" },
  );
  return imports
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((name) => /^lib(?:ssl|crypto)[\w.-]*\.dll$/i.test(name));
}
