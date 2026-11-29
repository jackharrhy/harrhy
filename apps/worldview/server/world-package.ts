import { zipSync } from "fflate";
import { gameTreeAssetPath } from "@harrhy/maps-protocol";

interface WorldPackageAsset {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export function safePackageBspName(bspName: string): string {
  if (
    !bspName ||
    bspName.includes("/") ||
    bspName.includes("\\") ||
    bspName.includes("..") ||
    !/\.bsp$/i.test(bspName)
  ) {
    throw new Error("World package needs a safe BSP filename");
  }
  const stem = bspName
    .slice(0, -4)
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!stem) {
    throw new Error("World package needs a safe BSP filename");
  }
  return `${stem}.bsp`;
}

export function createWorldPackage(
  bspName: string,
  bsp: Uint8Array,
  assets: readonly WorldPackageAsset[],
): Uint8Array {
  const safeBsp = safePackageBspName(bspName);
  const files: Record<string, Uint8Array> = { [`maps/${safeBsp}`]: bsp };
  for (const asset of assets) {
    files[gameTreeAssetPath(asset.name)] = asset.bytes;
  }
  return zipSync(files, { level: 0 });
}
