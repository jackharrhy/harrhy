import type { MapsGameProfile } from "./game-profiles.js";

export type MapCompileQuality = "preview" | "final";
export type MapCompileStatus = "succeeded" | "failed";
export type MapCompileArtifactKind =
  | "bsp"
  | "package"
  | "portal"
  | "leak-path"
  | "log"
  | "other";

export interface MapCompileDiagnostic {
  readonly severity: "info" | "warning" | "error";
  readonly stage: string;
  readonly message: string;
  readonly line?: number | undefined;
}

export interface MapCompileLog {
  readonly stage: string;
  readonly text: string;
  readonly truncated: boolean;
}

export interface MapBuildProfileCapability {
  readonly id: string;
  readonly label: string;
  readonly game: MapsGameProfile;
  readonly qualities: readonly MapCompileQuality[];
  readonly durationHint?: string | undefined;
}

export interface MapBuildCapabilities {
  readonly protocolVersion: 1;
  readonly compileProfiles: readonly MapBuildProfileCapability[];
}

const IBSP_MAGIC = 0x50534249;
const QBSP_MAGIC = 0x50534251;
const BSP2_MAGIC = 0x32505342;

export function compiledBspVersion(data: ArrayBuffer): number | "BSP2" | null {
  if (data.byteLength < 4) return null;
  const view = new DataView(data);
  const first = view.getUint32(0, true);
  if ((first === IBSP_MAGIC || first === QBSP_MAGIC) && data.byteLength >= 8) {
    return view.getUint32(4, true);
  }
  return first === BSP2_MAGIC ? "BSP2" : view.getInt32(0, true);
}
