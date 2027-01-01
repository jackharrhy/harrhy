import targets from "./targets.json" with { type: "json" };

const host = process.platform + "-" + process.arch;
export const platform = process.env.COMPUTER_TARGET ?? host;
if (!Object.hasOwn(targets, platform))
  throw Error("Unknown target " + platform);
export const target = targets[platform as keyof typeof targets];
export const win = platform === "win32-x64";
export const mac = platform === "darwin-arm64";
export const cross = platform !== host;
if (cross && !(host === "linux-x64" && win))
  throw Error("Unsupported cross build " + host + " -> " + platform);
export const odinTarget = cross ? ["-target:" + target.odin] : [];
