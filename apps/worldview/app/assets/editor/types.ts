import type {
  HostedBuild,
  HostedProject,
  HostedProjectAccessUser,
  HostedProjectSummary,
  HostedResourceMount,
} from "@harrhy/maps-protocol";
import type { HostedBuildCapability } from "../../../server/rpc-api.ts";
import type { DetachedHostedMap } from "../editor-collaboration.ts";
import type { EditorTheme } from "../editor-theme.ts";

export type InspectorTab = "map" | "entity" | "face" | "source";
export type ThemePreference = EditorTheme | "system";
export type CsgOperation = "merge" | "intersect" | "subtract" | "hollow";
export type FaceGeometryOperation = "extrude" | "split" | "stamp";
export type SelectionBrushMode = "touching" | "inside" | "inside-projected";
export type SelectionBrushProjection = "xy" | "xz" | "yz";
export type SwitchMapChoice = "save" | "discard" | "cancel";

export interface EntityPropertyRowView {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly title?: string;
  readonly type?: string;
  readonly defaultValue?: string;
  readonly choices: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly removable: boolean;
  readonly protected: boolean;
}

export interface SurfaceFlagChoice {
  readonly value: number;
  readonly label: string;
  readonly checked: boolean;
  readonly indeterminate: boolean;
}

export interface ProjectionInputState {
  readonly value: string;
  readonly placeholder: string;
  readonly disabled: boolean;
}

interface ContextAction {
  readonly label: string;
  readonly disabled?: boolean;
  readonly run: () => void | Promise<void>;
}

export interface ContextSection {
  readonly label: string;
  readonly actions: readonly ContextAction[];
}

export interface HostedPickerState {
  readonly signedIn: boolean | null;
  readonly loginHref: string;
  readonly status: string;
  readonly projects: readonly HostedProjectSummary[];
  readonly projectId: string;
  readonly project: HostedProject | null;
  readonly mapId: string;
  readonly mapFormat: "valve-220" | "quake";
  readonly loadingProject: boolean;
  readonly creatingProject: boolean;
  readonly creatingMap: boolean;
  readonly openingMap: boolean;
  readonly comparing: boolean;
  readonly copying: boolean;
  readonly copied: boolean;
  readonly viewingHosted: boolean;
  readonly builds: readonly HostedBuild[];
  readonly buildCapability: HostedBuildCapability | null;
  readonly startingBuild: boolean;
  readonly resources: {
    readonly mounts: readonly HostedResourceMount[];
    readonly loaded: boolean;
    readonly status: string;
    readonly busy: boolean;
  };
  readonly access: {
    readonly projectId: string | null;
    readonly users: readonly HostedProjectAccessUser[];
    readonly query: string;
    readonly status: string;
    readonly pendingUserId: string | null;
    readonly selectedRoles: ReadonlyMap<string, "editor" | "viewer">;
  };
  readonly detached: {
    readonly copies: readonly DetachedHostedMap[];
    readonly selectedId: string;
    readonly status: string;
    readonly busy: boolean;
  };
}

export interface EditorMountElements {
  readonly root: HTMLElement;
  readonly workspace: HTMLElement;
  readonly viewports: HTMLElement;
  readonly canvases: {
    readonly perspective: HTMLCanvasElement;
    readonly xy: HTMLCanvasElement;
    readonly xz: HTMLCanvasElement;
    readonly yz: HTMLCanvasElement;
  };
  readonly uvSvg: SVGSVGElement;
  readonly signal: AbortSignal;
}
