import {
  applyCollaborationOperation,
  COLLABORATION_SCHEMA_VERSION,
  createBoxBrush,
  createConvexHullBrush,
  createEmptyDocument,
  createSequentialIdFactory,
  createStarterDocument,
  decodeSurfaceFlags,
  deriveBrush,
  deriveEditorGroups,
  deriveEditorLayers,
  EDITOR_ISSUE_TYPE_INFO,
  EditorSession,
  findBrush,
  gameProfileSupportsFaceSyntax,
  isEditorGroupEntity,
  isEditorLayerEntity,
  isMapsGameProfile,
  mapSourceFingerprint,
  mapsGameProfile,
  parseMapSource,
  planMapSave,
  pointEntitiesInDocument,
  pointEntityBounds,
  pointEntityDefinition,
  rebaseMapSource,
  selectedBrushIds,
  selectedEditorGroup,
  selectedFaceReferences,
  selectedPointEntityIds,
  selectionForEditorGroup,
  serializeMap,
  type Bounds,
  type BrushBatchClipCandidate,
  type BrushClipCandidate,
  type BrushClipMode,
  type BrushCreationCandidate,
  type EditorIssue,
  type EditorIssueType,
  type EditorMaterial,
  type EditorObjectViewState,
  type EntityId,
  type EntityLinkMode,
  type FaceTextureAlignmentOperation,
  type FaceTextureAlignmentOptions,
  type FaceTextureProjectionField,
  type MapDocument,
  type MapsGameProfile,
  type MapSourceState,
  type SurfaceFlagDefinition,
  type TransformAxis,
  type Vec3,
} from "@harrhy/maps-editor/core";
import {
  EditorSourceRenderer,
  type EditorBrushDragEvent,
  type EditorClipPlaneEvent,
  type EditorHullCreateEvent,
  type EditorPickIntent,
  type EditorPointerPositionEvent,
  type EditorPointEntityPlaceEvent,
  type EditorRemotePresenceOverlay,
  type EditorViewportContextMenuEvent,
} from "@harrhy/maps-editor/render";
import type {
  CollaborationPresence,
  HostedCheckpoint,
  HostedMapLaunch,
  HostedProject,
} from "@harrhy/maps-protocol";
import { createEditorClipboard } from "../editor-clipboard.ts";
import {
  IndexedDbCollaborationOutbox,
  type DetachedHostedMap,
} from "../editor-collaboration.ts";
import {
  createEditorCheckpoint,
  latestEditorVersion,
  listEditorVersions,
  loadEditorDraft,
  saveEditorDraft,
  setEditorVersionProtected,
  type EditorDraft,
  type EditorVersion,
} from "../editor-draft.ts";
import {
  canProtectEntityProperties,
  entityPropertyRows,
} from "../editor-entity-properties.ts";
import { createFaceDragController } from "../editor-face-drag.ts";
import { handleFaceTransfer } from "../editor-face-transfer.ts";
import {
  downloadMapCopy,
  pickMapFile,
  pickMapSaveFile,
  supportsMapOpenPicker,
  supportsMapSavePicker,
  writeMapFile,
  type MapFileHandle,
} from "../editor-files.ts";
import { createEditorFov } from "../editor-fov.ts";
import {
  listHostedAccess,
  removeHostedAccess,
  setHostedAccessRole,
} from "../editor-hosted-access.ts";
import {
  createHostedCheckpoint,
  listHostedCheckpoints,
  readHostedCheckpointSource,
} from "../editor-hosted-checkpoints.ts";
import {
  connectHostedEditor,
  type HostedEditorConnection,
} from "../editor-hosted-collaboration.ts";
import {
  createHostedMap,
  createHostedProject,
} from "../editor-hosted-create.ts";
import {
  buildHostedPresenceState,
  type HostedPresenceState,
} from "../editor-hosted-presence.ts";
import {
  loadHostedEditorResources,
  type HostedEditorResources,
} from "../editor-hosted-resource-loader.ts";
import {
  listHostedResources,
  removeHostedResource,
  resourceUploads,
  uploadHostedResource,
} from "../editor-hosted-resources.ts";
import {
  clearHostedSourceDraft,
  loadHostedSourceDraft,
  readHostedSource,
  replaceHostedSource,
  saveHostedSourceDraft,
  type HostedSourceBaseline,
} from "../editor-hosted-source.ts";
import { createPerformanceDiagnostics } from "../editor-performance.ts";
import { applyViewportPick } from "../editor-picking.ts";
import { createEditorReferences } from "../editor-references.ts";
import { createEditorShapes } from "../editor-shapes.ts";
import type { SourceComparisonRequest } from "../editor-source-compare.ts";
import {
  addStandaloneWad,
  emptyStandaloneResources,
  loadStandaloneResources,
  saveStandaloneResources,
  setStandalonePalette,
  standaloneMaterials,
  type StandaloneResources,
} from "../editor-standalone-resources.ts";
import { createEditorSweep } from "../editor-sweep.ts";
import { editorRenderTheme, type EditorTheme } from "../editor-theme.ts";
import { createEditorTopology } from "../editor-topology.ts";
import { createEditorTransform } from "../editor-transform.ts";
import { createTextureUvEditor } from "../editor-uv.ts";
import { registerEditorWebMcpTools } from "../editor-webmcp.ts";
import { createEditorWorkspace } from "../editor-workspace.ts";
import {
  createWorldviewRpc,
  watchMap,
  watchProject,
} from "../worldview-rpc.ts";
import type {
  ContextSection,
  CsgOperation,
  EditorMountElements,
  EntityPropertyRowView,
  FaceGeometryOperation,
  HostedPickerState,
  InspectorTab,
  ProjectionInputState,
  SelectionBrushMode,
  SelectionBrushProjection,
  SurfaceFlagChoice,
  SwitchMapChoice,
  ThemePreference,
} from "./types.ts";

const THEME_STORAGE_KEY = "tea.maps.editor.theme";

const COLLABORATOR_RGB: Readonly<
  Record<string, readonly [number, number, number]>
> = {
  red: [0.95, 0.2, 0.18],
  orange: [0.98, 0.45, 0.12],
  yellow: [0.95, 0.78, 0.12],
  green: [0.18, 0.82, 0.35],
  cyan: [0.12, 0.78, 0.88],
  blue: [0.2, 0.42, 1],
  violet: [0.64, 0.3, 1],
  pink: [0.95, 0.32, 0.68],
};

function viewportOverlay(canvas: HTMLCanvasElement) {
  const container = canvas.parentElement!;
  return {
    container,
    handleLasso: container.querySelector<HTMLDivElement>(
      '[data-viewport-overlay="lasso"]',
    )!,
    transformReadout: container.querySelector<HTMLDivElement>(
      '[data-viewport-overlay="transform-readout"]',
    )!,
  };
}

function textEditingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export class EditorController {
  private readonly listeners = new Set<() => void>();
  private mounted: EditorMountElements | null = null;
  private disposed = false;

  public hydrated = false;
  public session: EditorSession = new EditorSession(createEmptyDocument());
  private unsubscribeSession: () => void = () => {};

  private renderer: EditorSourceRenderer | null = null;
  private rendererFailure: string | null = null;
  private rendererViewState: EditorObjectViewState =
    this.session.objectViewState;
  private framePending = false;

  public mapName = "tea-map.map";
  public statusText = "Starting…";
  public selectionText = "No selection";
  public perspectiveLabel = "3D";
  public activeTab: InspectorTab = "entity";
  public themePreference: ThemePreference = "system";
  public resolvedTheme: EditorTheme = "dark";

  public activeTool = "select";
  public gridSize = 16;
  public textureLock = true;
  public latestPointer: EditorPointerPositionEvent | null = null;

  private readonly emptySource = serializeMap(createEmptyDocument());
  public workingSource = this.emptySource;
  private savedSource = this.emptySource;
  public mapSourceState: MapSourceState = rebaseMapSource(
    this.session.document,
    this.emptySource,
  );
  public sourceWarning: string | null = null;

  private documentId: string = crypto.randomUUID();
  private localGame: MapsGameProfile = "quake";
  private openedFile: MapFileHandle | null = null;
  private openedFingerprint: string | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveQueue = Promise.resolve();

  // Hosted state
  public hostedMap: HostedMapLaunch | null = null;
  public hostedPickerOpen = false;
  private hostedConnection: HostedEditorConnection | null = null;
  private hostedConnectionState: HostedPresenceState["connection"] | null =
    null;
  private hostedGeneration = 0;
  private remoteParticipants: readonly CollaborationPresence[] = [];
  private hostedResources: HostedEditorResources | null = null;
  private hostedResourceGeneration = 0;
  private hostedResourceAbort: AbortController | null = null;
  private projectWatcher: { close(): void } | null = null;
  private mapWatcher: { close(): void } | null = null;
  private localCopyRequest: Promise<void> | null = null;

  public hostedPicker: HostedPickerState = {
    signedIn: null,
    loginHref: "/auth/login?returnTo=/editor",
    status: "Connecting to Maps service",
    projects: [],
    projectId: "",
    project: null,
    mapId: "",
    mapFormat: "valve-220",
    loadingProject: false,
    creatingProject: false,
    creatingMap: false,
    openingMap: false,
    comparing: false,
    copying: false,
    copied: false,
    viewingHosted: false,
    builds: [],
    buildCapability: null,
    startingBuild: false,
    resources: {
      mounts: [],
      loaded: false,
      status: "",
      busy: false,
    },
    access: {
      projectId: null,
      users: [],
      query: "",
      status: "",
      pendingUserId: null,
      selectedRoles: new Map(),
    },
    detached: {
      copies: [],
      selectedId: "",
      status: "",
      busy: false,
    },
  };
  private pickerRequestVersion = 0;
  private resourceVersion = 0;
  private accessVersion = 0;
  private detachedVersion = 0;

  // Standalone resources
  private standaloneResources: StandaloneResources = emptyStandaloneResources();
  private standaloneResourceGeneration = 0;
  private standaloneResourcesLoading = false;
  private standaloneMaterialCache: {
    resources: StandaloneResources;
    game: MapsGameProfile;
    materials: readonly EditorMaterial[];
  } | null = null;
  public standaloneMessage = "";
  public resourceInfo = "";
  public resourceDiagnostics: readonly string[] = [];
  public materialBrowserRevision = 0;
  public materialBrowserCurrent = "DEV_FLOOR";

  // Selection / inspector state
  public openGroupId: string | null = null;
  public selectedLayerId: string | null = null;
  private inspectedEntityId: EntityId | null = null;
  private inspectedTextureSelection: string | null = null;

  public entityBrushClassname = "func_detail";
  public entityPointClassname = "info_player_start";
  public entityPointOrigin: readonly [string, string, string] = [
    "0",
    "0",
    "64",
  ];
  public brushClasses: readonly { classname: string; label: string }[] = [];
  public pointClasses: readonly { classname: string; label: string }[] = [];
  public materialChoices: readonly string[] = [];
  public geometryMaterial = "DEV_FLOOR";
  public csgThickness = "16";

  public moveDraft: readonly [string, string, string] = ["16", "0", "0"];
  public rotateAxis: TransformAxis = 2;
  public rotateDegrees = "90";
  public scaleDraft: readonly [string, string, string] = [
    "1.25",
    "1.25",
    "1.25",
  ];
  public shearSourceAxis: TransformAxis = 2;
  public shearTargetAxis: TransformAxis = 0;
  public shearOffset = "16";

  public pointEntityDraftClassname = "";
  public pointEntityDraftOrigin = "";
  public entityPropertyKey = "";
  public entityPropertyValue = "";
  public entityPropertyProtected = false;
  public entityPropertyRows: readonly EntityPropertyRowView[] = [];
  public entityPropertyProtectionAvailable = false;

  public faceDistance = "16";
  public faceMaterialDraft = "";
  public faceAlignmentOperation: FaceTextureAlignmentOperation = "reset";
  public faceAlignWidth = "";
  public faceAlignHeight = "";
  public faceAlignReverse = false;
  public faceAlignSubdivide = false;
  public uvStatus = "Select a brush face";
  public uvGridX = "1";
  public uvGridY = "1";

  public issueEnabledTypes = new Set<EditorIssueType>(
    EDITOR_ISSUE_TYPE_INFO.map(({ type }) => type),
  );
  public issueHiddenIds = new Set<string>();
  public issueShowHidden = false;
  public linkMode: EntityLinkMode = "direct";

  // Clip / hull state
  public clipMode: BrushClipMode = "back";
  private clipPoints: readonly Vec3[] = [];
  private clipPlanePoints: readonly [Vec3, Vec3, Vec3] | null = null;
  private clipCandidate: BrushClipCandidate | BrushBatchClipCandidate | null =
    null;
  private hullCandidate: BrushCreationCandidate | null = null;
  private hullPointCount = 0;
  private hullPrefix: string | null = null;
  private dragDuplicateBase: ReturnType<
    EditorSession["createObjectDuplicationCandidate"]
  > = null;

  // UV editor
  private uvPreviewCandidate: ReturnType<
    EditorSession["createTextureTransformDeltaCandidate"]
  > = null;
  private uvEditor: ReturnType<typeof createTextureUvEditor> | null = null;

  // Context menu & modals
  public contextMenu: {
    visible: boolean;
    x: number;
    y: number;
    sections: readonly ContextSection[];
    returnFocus?: HTMLElement;
  } = { visible: false, x: 0, y: 0, sections: [] };

  private switchResolver: ((choice: SwitchMapChoice) => void) | null = null;
  public switchDialogOpen = false;

  public versionsDialog: {
    open: boolean;
    mapId: string | null;
    localVersions: readonly EditorVersion[];
    hostedVersions: readonly HostedCheckpoint[];
    status: string;
    busy: boolean;
  } = {
    open: false,
    mapId: null,
    localVersions: [],
    hostedVersions: [],
    status: "",
    busy: false,
  };
  private versionsGeneration = 0;

  public compareDialog: (SourceComparisonRequest & { open: boolean }) | null =
    null;

  public hostedSourceDialog: {
    open: boolean;
    baseline: HostedSourceBaseline | null;
    draft: string;
    status: string;
    busy: boolean;
    opening: boolean;
    generation: number;
    saveTimer: ReturnType<typeof setTimeout> | null;
    saveQueue: Promise<void>;
  } = {
    open: false,
    baseline: null,
    draft: "",
    status: "",
    busy: false,
    opening: false,
    generation: 0,
    saveTimer: null,
    saveQueue: Promise.resolve(),
  };

  // Sub-controllers
  public readonly performanceDiagnostics = createPerformanceDiagnostics(() =>
    this.notify(),
  );
  public readonly workspace = createEditorWorkspace({
    renderer: () => this.renderer,
    render: () => this.scheduleRender(),
    onUpdate: () => this.notify(),
  });
  public readonly fov = createEditorFov({
    renderer: () => this.renderer,
    status: (message) => this.setStatus(message),
    onUpdate: () => this.notify(),
  });
  public readonly references = createEditorReferences({
    document: () => this.session.document,
    renderer: () => this.renderer,
    status: (message) => this.setStatus(message),
    onUpdate: () => this.notify(),
  });
  public readonly sweepTool = createEditorSweep({
    session: () => this.session,
    renderer: () => this.renderer,
    viewState: () => this.rendererViewState,
    tool: () => this.activeTool,
    gridSize: () => this.gridSize,
    textureLock: () => this.textureLock,
    canEdit: () => this.viewportCanEdit(),
    status: (message) => this.setStatus(message),
    selectTool: () => this.activateViewportTool("select"),
    onUpdate: () => this.notify(),
  });
  public readonly topologyTool = createEditorTopology({
    session: () => this.session,
    renderer: () => this.renderer,
    viewState: () => this.rendererViewState,
    tool: () => this.activeTool,
    viewport: () => this.latestPointer?.viewport ?? "xy",
    gridSize: () => this.gridSize,
    textureLock: () => this.textureLock,
    canEdit: () => this.viewportCanEdit(),
    status: (message) => this.setStatus(message),
    selectTool: () => this.activateViewportTool("select"),
    onUpdate: () => this.notify(),
  });
  public readonly shapeTool = createEditorShapes({
    session: () => this.session,
    renderer: () => this.renderer,
    viewState: () => this.rendererViewState,
    tool: () => this.activeTool,
    selectTool: (tool) => this.activateViewportTool(tool),
    material: () => this.geometryMaterial.trim() || "DEV_FLOOR",
    openGroupEntityId: () =>
      deriveEditorGroups(this.session.document).find(
        (group) => group.id === this.openGroupId,
      )?.entityId,
    canEdit: () => this.viewportCanEdit(),
    status: (message) => this.setStatus(message),
    onUpdate: () => this.notify(),
  });
  public readonly transformTool = createEditorTransform({
    session: () => this.session,
    renderer: () => this.renderer,
    viewState: () => this.rendererViewState,
    tool: () => this.activeTool,
    bounds: () => this.selectedObjectBounds(),
    topology: () => this.topologyTool.selection(),
    gridSize: () => this.gridSize,
    textureLock: () => this.textureLock,
    canEdit: () => this.viewportCanEdit(),
    applyNumeric: (tool) => {
      if (tool === "rotate") this.rotateSelection();
      else if (tool === "scale") this.scaleSelection();
      else this.shearSelection();
    },
    status: (message) => this.setStatus(message),
    onUpdate: () => this.notify(),
  });
  private readonly clipboard = createEditorClipboard({
    session: () => this.session,
    pointer: () => this.latestPointer,
    gridSize: () => this.gridSize,
    textureLock: () => this.textureLock,
    canPaste: () => !this.hostedMap || !!this.hostedConnection,
    hosted: () => this.hostedMap !== null,
    prepare: () => this.applyWorkingSource(),
    status: (message) => this.setStatus(message),
  });
  private readonly faceDrag = createFaceDragController({
    session: () => this.session,
    renderer: () => this.renderer,
    textureLock: () => this.textureLock,
    canEdit: () => this.viewportCanEdit(),
    status: (message) => this.setStatus(message),
  });

  public constructor() {
    this.unsubscribeSession = this.session.subscribe((change) =>
      this.handleSessionChange(change),
    );
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public notify(): void {
    for (const listener of this.listeners) listener();
  }

  public setStatus(message: string): void {
    if (message === this.statusText) return;
    this.statusText = message;
    this.notify();
  }

  public hasRenderer(): boolean {
    return this.renderer !== null;
  }

  public canEdit(): boolean {
    return !this.hostedMap || this.hostedConnection !== null;
  }

  public activeGame(): MapsGameProfile {
    return this.hostedMap?.game ?? this.localGame;
  }

  public currentMaterials(): readonly EditorMaterial[] {
    if (this.hostedResources) return this.hostedResources.materials;
    const game = this.activeGame();
    if (
      this.standaloneMaterialCache?.resources === this.standaloneResources &&
      this.standaloneMaterialCache.game === game
    ) {
      return this.standaloneMaterialCache.materials;
    }
    const materials = standaloneMaterials(this.standaloneResources, game);
    this.standaloneMaterialCache = {
      resources: this.standaloneResources,
      game,
      materials,
    };
    return materials;
  }

  public currentDefinitions() {
    return this.hostedResources?.definitions;
  }

  public presenceState(): HostedPresenceState | null {
    return buildHostedPresenceState(
      this.hostedMap,
      this.remoteParticipants,
      this.hostedConnectionState,
    );
  }

  public sourcePreview(): string {
    if (this.hostedMap) return this.hostedMap.source;
    const plan = planMapSave(this.session.document, this.mapSourceState);
    return plan.status === "safe" ? plan.text : plan.normalizedText;
  }

  public hasUnsavedChanges(): boolean {
    if (this.hostedMap) return false;
    const committed = serializeMap(this.session.document);
    if (this.workingSource !== this.sourcePreview()) return true;
    return committed !== this.savedSource;
  }

  public savePlan() {
    return planMapSave(this.session.document, this.mapSourceState);
  }

  public exportNormalizedText(): string {
    return serializeMap(this.session.document);
  }

  private refreshStatusText(): void {
    if (this.hostedMap) {
      this.statusText = `${this.hostedMap.projectName} / ${this.hostedMap.name} · hosted v${this.hostedMap.mapVersion} · ${this.hostedConnection ? "live editing" : "read only"}`;
    } else {
      const brushes = this.session.document.entities.reduce(
        (total, entity) => total + entity.primitives.length,
        0,
      );
      this.statusText =
        this.workingSource === this.sourcePreview()
          ? `${brushes} brushes · revision ${this.session.document.revision}`
          : "Source has unapplied edits";
    }
    if (this.rendererFailure) {
      this.statusText += ` · ${this.rendererFailure} · source and numeric editing still work`;
    }
  }

  private refreshSource(): void {
    if (this.hostedMap) {
      this.workingSource = this.hostedMap.source;
      this.sourceWarning = null;
    } else {
      const plan = planMapSave(this.session.document, this.mapSourceState);
      this.workingSource =
        plan.status === "safe" ? plan.text : plan.normalizedText;
      this.sourceWarning =
        plan.status === "blocked"
          ? `${plan.diagnostics.map(({ message }) => message).join(" ")} Use Export normalized for a separate copy; Save and Download cannot overwrite this source.`
          : null;
    }
    this.refreshStatusText();
    this.scheduleDraftSave();
    this.notify();
  }

  private refreshSelectionText(): void {
    const selection = this.session.selection;
    const brushIds = selectedBrushIds(selection);
    const faceRefs = selectedFaceReferences(selection);
    const brushId = brushIds[0];
    const pointIds = selectedPointEntityIds(selection);
    const pointEntity =
      pointIds.length === 1
        ? this.session.document.entities.find(
            (entity) => entity.id === pointIds[0],
          )
        : undefined;
    const owners = brushIds.map((id) =>
      this.session.document.entities.find((entity) =>
        entity.primitives.some((primitive) => primitive.id === id),
      ),
    );
    const owner = owners[0];
    const ownerLabel =
      deriveEditorLayers(this.session.document).find(
        (layer) => layer.entityId === owner?.id,
      )?.name ??
      deriveEditorGroups(this.session.document).find(
        (group) => group.entityId === owner?.id,
      )?.name ??
      owner?.properties.classname ??
      "unknown entity";
    this.selectionText = brushId
      ? brushIds.length === 1
        ? `Selected brush ${brushId} · ${ownerLabel}`
        : `${brushIds.length} brushes selected`
      : faceRefs.length > 0
        ? `${faceRefs.length} ${faceRefs.length === 1 ? "face" : "faces"} selected`
        : pointEntity
          ? `Selected point entity ${pointEntity.properties.classname ?? pointEntity.id}`
          : pointIds.length > 1
            ? `${pointIds.length} point entities selected`
            : "No selection";
  }

  private refreshSelection(): void {
    if (
      this.openGroupId &&
      !deriveEditorGroups(this.session.document).some(
        (group) => group.id === this.openGroupId,
      )
    ) {
      this.openGroupId = null;
      this.session.setEditingGroup(null);
      this.renderer?.setOpenGroupId(null);
    }
    if (
      !deriveEditorLayers(this.session.document).some(
        (layer) => layer.id === this.selectedLayerId,
      )
    ) {
      this.selectedLayerId = null;
    }
    this.refreshSelectionText();

    const selection = this.session.selection;
    const brushIds = selectedBrushIds(selection);
    const faceRefs = selectedFaceReferences(selection);
    const pointIds = selectedPointEntityIds(selection);
    const owners = brushIds.map((id) =>
      this.session.document.entities.find((entity) =>
        entity.primitives.some((primitive) => primitive.id === id),
      ),
    );
    const pointEntity =
      pointIds.length === 1
        ? this.session.document.entities.find(
            (entity) => entity.id === pointIds[0],
          )
        : undefined;
    const editing = this.canEdit();

    const uvReference = faceRefs.length === 1 ? faceRefs[0] : undefined;
    const uvBrush = uvReference
      ? findBrush(this.session.document, uvReference.brushId)
      : undefined;
    const uvFace = uvBrush?.faces.find(
      (candidate) => candidate.id === uvReference?.faceId,
    );
    const uvVertices = uvFace
      ? deriveBrush(uvBrush!).faces.find(
          (candidate) => candidate.faceId === uvFace.id,
        )?.vertices
      : undefined;
    this.uvEditor?.setFace(
      uvReference && uvFace && uvVertices && editing
        ? {
            selection: uvReference,
            face: uvFace,
            vertices: uvVertices,
            selectedFaceCount: 1,
            material: this.currentMaterials().find(
              (material) =>
                material.name.toLowerCase() === uvFace.material.toLowerCase(),
            ),
          }
        : null,
    );

    const faces = faceRefs.flatMap(({ brushId: ownerId, faceId }) => {
      const face = findBrush(this.session.document, ownerId)?.faces.find(
        (candidate) => candidate.id === faceId,
      );
      return face ? [face] : [];
    });
    const materials = faces.length
      ? faces.map((face) => face.material)
      : brushIds.flatMap(
          (id) =>
            findBrush(this.session.document, id)?.faces.map(
              (face) => face.material,
            ) ?? [],
        );
    const sharedMaterial = materials.every((value) => value === materials[0]);
    this.faceMaterialDraft = sharedMaterial ? (materials[0] ?? "") : "";

    const textureSelectionKey = `${brushIds.join("|")}/${faces.map((face) => face.id).join("|")}`;
    if (textureSelectionKey !== this.inspectedTextureSelection) {
      this.inspectedTextureSelection = textureSelectionKey;
      this.faceAlignWidth = "";
      this.faceAlignHeight = "";
    }

    const selectedEntity =
      pointEntity ?? (brushIds.length === 1 ? owners[0] : undefined);
    const selectedEntityId = selectedEntity?.id ?? null;
    const selectionChanged = this.inspectedEntityId !== selectedEntityId;
    this.inspectedEntityId = selectedEntityId;
    this.entityPropertyProtectionAvailable = selectedEntity
      ? canProtectEntityProperties(
          this.session.document,
          selectedEntity,
          this.openGroupId,
        )
      : false;
    this.entityPropertyRows = selectedEntity
      ? entityPropertyRows(selectedEntity, this.currentDefinitions())
      : [];
    if (selectionChanged) {
      this.pointEntityDraftClassname = pointEntity?.properties.classname ?? "";
      this.pointEntityDraftOrigin = pointEntity?.properties.origin ?? "";
      this.entityPropertyKey = "";
      this.entityPropertyValue = "";
      this.entityPropertyProtected = false;
    } else if (!this.entityPropertyProtectionAvailable) {
      this.entityPropertyProtected = false;
    } else if (pointEntity) {
      this.pointEntityDraftClassname = pointEntity.properties.classname ?? "";
      this.pointEntityDraftOrigin = pointEntity.properties.origin ?? "";
    }

    const viewState = this.session.objectViewState;
    const openGroup = deriveEditorGroups(this.session.document).find(
      (group) => group.id === this.openGroupId,
    );
    const visibleBrushes = new Set(openGroup?.brushIds);
    const visibleEntities = new Set(openGroup?.pointEntityIds);
    this.rendererViewState = openGroup
      ? {
          ...viewState,
          lockedBrushIds: [
            ...new Set([
              ...viewState.lockedBrushIds,
              ...this.session.document.entities.flatMap((entity) =>
                entity.primitives
                  .filter((brush) => !visibleBrushes.has(brush.id))
                  .map((brush) => brush.id),
              ),
            ]),
          ],
          lockedEntityIds: [
            ...new Set([
              ...viewState.lockedEntityIds,
              ...pointEntitiesInDocument(this.session.document)
                .filter((entity) => !visibleEntities.has(entity.id))
                .map((entity) => entity.id),
            ]),
          ],
        }
      : viewState;

    this.renderer?.setDocument(
      this.session.document,
      selection,
      this.rendererViewState,
    );
    if (this.remoteParticipants.length > 0) this.renderPresence();
    this.applyVisibilityToRenderer();
    this.refreshClipPreview();
    this.sweepTool.refresh();
    this.topologyTool.refresh();
    this.shapeTool.refresh();
    this.transformTool.refresh();
    this.scheduleRender();
    this.notify();
  }

  private handleSessionChange(change: { kind: string }): void {
    if (change.kind === "document" || change.kind === "history") {
      this.refreshSource();
      this.materialBrowserRevision++;
    }
    if (change.kind === "selection") {
      this.materialBrowserRevision++;
      if (this.workspace.state().inspectorOpen) {
        if (this.session.selection?.faceId) this.activeTab = "face";
        else if (this.session.selection) this.activeTab = "entity";
      }
    }
    this.refreshSelection();
  }

  private applyVisibilityToRenderer(): void {
    if (!this.renderer) return;
    this.renderer.setEntityLinkMode(this.linkMode);
  }

  public setLinkMode(mode: EntityLinkMode): void {
    this.linkMode = mode;
    this.applyVisibilityToRenderer();
    this.scheduleRender();
    this.notify();
  }

  public setWorldBrushesVisible(visible: boolean): void {
    this.session.setWorldBrushesVisible(visible);
    this.notify();
  }

  public setSpecialBrushFilterVisible(type: string, visible: boolean): void {
    this.session.setSpecialBrushFilterVisible(type as never, visible);
    this.notify();
  }

  public setEntityClassVisible(classname: string, visible: boolean): void {
    this.session.setEntityClassVisible(classname, visible);
    this.notify();
  }

  public setAllEntityClassesVisible(visible: boolean): void {
    this.session.setAllEntityClassesVisible(visible);
    this.notify();
  }

  public toggleIssueType(type: EditorIssueType, enabled: boolean): void {
    if (enabled) this.issueEnabledTypes.add(type);
    else this.issueEnabledTypes.delete(type);
    this.notify();
  }

  public toggleIssueHidden(id: string): void {
    if (this.issueHiddenIds.has(id)) this.issueHiddenIds.delete(id);
    else this.issueHiddenIds.add(id);
    this.notify();
  }

  public setIssueShowHidden(show: boolean): void {
    this.issueShowHidden = show;
    this.notify();
  }

  public selectIssue(issue: EditorIssue, reveal: boolean): void {
    try {
      if (reveal) {
        if (!this.canEdit() || !this.viewportCanEdit()) return;
        this.session.showAll();
        const brushIds = new Set(issue.brushIds);
        const entityIds = new Set(issue.entityIds);
        for (const layer of deriveEditorLayers(this.session.document)) {
          const containsIssue =
            (layer.entityId ? entityIds.has(layer.entityId) : false) ||
            layer.brushIds.some((id) => brushIds.has(id)) ||
            layer.pointEntityIds.some((id) => entityIds.has(id));
          if (layer.hidden && containsIssue)
            this.session.setLayerFlag(layer.id, "hidden", false);
        }
      }
      const selection = this.session.selectIssue(issue.id);
      if (!selection) {
        this.setStatus(`${issue.message} · document-wide finding`);
        return;
      }
      if (reveal) this.renderer?.focusSelection();
      this.setStatus(`${reveal ? "Revealed" : "Selected"}: ${issue.message}`);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public fixIssue(issue: EditorIssue): void {
    if (!this.canEdit() || !this.viewportCanEdit()) return;
    try {
      if (!this.session.fixIssue(issue.id))
        this.setStatus("That issue changed before it could be fixed");
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
    this.notify();
  }

  // Mount & lifecycle
  public async mount(elements: EditorMountElements): Promise<void> {
    this.mounted = elements;
    this.hydrated = true;

    this.workspace.mount({
      workspace: elements.workspace,
      viewports: elements.viewports,
      signal: elements.signal,
    });

    this.initTheme(elements.signal);
    const launchParams = new URL(location.href).searchParams;
    if (launchParams.has("hostedMap") || launchParams.has("hostedProject")) {
      this.hostedPickerOpen = true;
    }
    this.hostedPicker = {
      ...this.hostedPicker,
      loginHref: `/auth/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`,
    };

    this.uvEditor = createTextureUvEditor({
      svg: elements.uvSvg,
      signal: elements.signal,
      onStatus: (message) => {
        this.uvStatus = message;
        this.notify();
      },
      onAnnounce: (message) => this.setStatus(message),
      onTransform: (event) => this.handleUvTransform(event),
    });

    this.attachGlobalListeners(elements.signal);

    // Load draft before WebGPU setup
    try {
      const draft = await loadEditorDraft();
      if (this.disposed) return;
      if (draft) {
        this.documentId = draft.documentId;
        this.mapName = draft.fileName;
        this.savedSource = draft.savedSource ?? this.emptySource;
        this.localGame = draft.game ?? "quake";
        const parsed = parseMapSource(draft.committedSource);
        this.setMap(
          draft.document ?? parsed.document,
          draft.sourceState ?? parsed.source,
        );
        this.workingSource = draft.workingSource;
      } else {
        this.workingSource = serializeMap(this.session.document);
      }
    } catch {
      this.workingSource = serializeMap(this.session.document);
      this.setStatus("Local recovery is unavailable; download your map");
    }

    if (this.disposed) return;
    this.workspace.switchDocument(this.documentId);
    this.refreshStatusText();
    this.scheduleDraftSave();
    this.notify();

    await this.initWebGpu(elements);
    if (this.disposed) return;

    this.registerWebMcp();
    void this.loadHostedSession();
    void this.refreshDetachedCopies();
    this.handleUrlLaunches();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.persistDraft();
    this.workspace.flush();
    this.performanceDiagnostics.dispose();
    this.hostedConnection?.close();
    this.hostedConnection = null;
    this.projectWatcher?.close();
    this.projectWatcher = null;
    this.mapWatcher?.close();
    this.mapWatcher = null;
    this.hostedResourceAbort?.abort();
    if (this.hostedSourceDialog.saveTimer !== null)
      clearTimeout(this.hostedSourceDialog.saveTimer);
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    try {
      this.renderer?.dispose();
    } catch {
      // Ignore cleanup errors on lost WebGPU device.
    }
    this.renderer = null;
    this.unsubscribeSession();
  }

  private initTheme(signal: AbortSignal): void {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === "dark" || stored === "light" || stored === "system")
        this.themePreference = stored;
    } catch {
      this.themePreference = "system";
    }
    const systemTheme = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const resolved: EditorTheme =
        this.themePreference === "system"
          ? systemTheme.matches
            ? "light"
            : "dark"
          : this.themePreference;
      this.resolvedTheme = resolved;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", resolved === "light" ? "#f5f5f5" : "#252527");
      this.renderer?.setTheme(editorRenderTheme());
      this.notify();
    };
    apply();
    systemTheme.addEventListener(
      "change",
      () => {
        if (this.themePreference === "system") apply();
      },
      { signal },
    );
  }

  public setThemePreference(preference: ThemePreference): void {
    this.themePreference = preference;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {}
    const systemLight =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: light)").matches;
    const resolved: EditorTheme =
      preference === "system" ? (systemLight ? "light" : "dark") : preference;
    this.resolvedTheme = resolved;
    if (typeof document !== "undefined") {
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", resolved === "light" ? "#f5f5f5" : "#252527");
    }
    this.renderer?.setTheme(editorRenderTheme());
    this.notify();
  }

  private async initWebGpu(elements: EditorMountElements): Promise<void> {
    if (!navigator.gpu) {
      this.setStatus("WebGPU is unavailable · source editing still works");
      return;
    }
    this.setStatus("Initializing WebGPU…");
    try {
      const viewportOverlays = {
        perspective: viewportOverlay(elements.canvases.perspective),
        xy: viewportOverlay(elements.canvases.xy),
        xz: viewportOverlay(elements.canvases.xz),
        yz: viewportOverlay(elements.canvases.yz),
      };
      const created = await EditorSourceRenderer.create({
        canvases: elements.canvases,
        viewportOverlays,
        document: this.session.document,
        materials: this.currentMaterials(),
        referenceScenes: this.references.scenes(),
        theme: editorRenderTheme(),
        onPick: (value, _viewport, intent) =>
          this.handleViewportPick(value, intent),
        onBrushDrag: (event) => this.handleBrushDrag(event),
        onBrushCreate: (event) => this.shapeTool.handleCreate(event),
        onHullCreate: (event) => this.handleHullCreate(event),
        onClipPlaneChange: (event) => this.handleClipPlaneChange(event),
        onSweepDrag: (event) => this.sweepTool.handleDrag(event),
        onTopologyDrag: (event) => this.topologyTool.handleDrag(event),
        onTopologySelectionChange: (kind, count, vertices) => {
          this.topologyTool.selectionChanged(kind, count, vertices);
          this.transformTool.refresh();
        },
        onTransformDrag: (event) => this.transformTool.handleDrag(event),
        onTransformPivotDrag: (event) =>
          this.transformTool.handlePivotDrag(event),
        onPointEntityPlace: (event) => this.handlePointEntityPlace(event),
        onFaceDrag: (event) => this.faceDrag.handle(event),
        onFaceTransfer: (event) =>
          handleFaceTransfer(event, {
            session: this.session,
            renderer: this.renderer,
            canEdit: () => this.viewportCanEdit(),
            status: (message) => this.setStatus(message),
          }),
        onFaceLasso: (faces, _viewport, ensureSelected) =>
          this.session.selectFacesWithLasso(faces, ensureSelected),
        onPointerPosition: (pointer) => {
          this.latestPointer = pointer;
          this.hostedConnection?.publishPointer(pointer);
          this.notify();
        },
        onContextMenu: (event) => this.showViewportContextMenu(event),
        onCameraChange: (event) => {
          if (event.viewport === "perspective")
            this.fov.cameraChanged(event.camera.fieldOfViewDegrees);
          this.workspace.cameraChanged(event);
        },
        onRenderRequest: () => this.scheduleRender(),
        onDeviceLost: (message) => this.stopSourceRenderer(message),
      });
      if (this.disposed) {
        created.dispose();
        return;
      }
      this.renderer = created;
      created.setTheme(editorRenderTheme());
      if (this.rendererFailure) {
        this.stopSourceRenderer(this.rendererFailure);
        return;
      }
      this.fov.applyInitial(created);
      this.applyVisibilityToRenderer();
      created.setTool(this.activeTool as never);
      created.setEntityPlacementBounds(
        pointEntityDefinition(
          this.entityPointClassname.trim(),
          this.currentDefinitions(),
        ).bounds,
      );
      created.focusDocument();
      this.workspace.applyInitial(created);
      this.renderPresence();
      this.refreshStatusText();
      this.scheduleRender();
      this.notify();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  private stopSourceRenderer(message: string): void {
    this.rendererFailure = message;
    const failedRenderer = this.renderer;
    this.renderer = null;
    if (failedRenderer) {
      try {
        failedRenderer.dispose();
      } catch {}
    }
    if (this.hostedMap && !this.hostedConnection) {
      this.activateViewportTool("select");
    }
    this.refreshStatusText();
    this.notify();
  }

  public scheduleRender(): void {
    if (this.framePending || typeof requestAnimationFrame === "undefined")
      return;
    this.framePending = true;
    requestAnimationFrame(() => {
      this.framePending = false;
      try {
        const activeRenderer = this.renderer;
        if (!activeRenderer) return;
        if (!this.performanceDiagnostics.isEnabled()) {
          if (activeRenderer.render()) this.scheduleRender();
          return;
        }
        const started = performance.now();
        const more = activeRenderer.render();
        this.performanceDiagnostics.recordRender(performance.now() - started);
        if (more) this.scheduleRender();
      } catch (error) {
        this.stopSourceRenderer(errorMessage(error));
      }
    });
  }

  private handleUvTransform(
    event: Parameters<
      Parameters<typeof createTextureUvEditor>[0]["onTransform"]
    >[0],
  ): void {
    if (event.phase === "cancel") {
      this.uvPreviewCandidate = null;
      this.renderer?.setDocument(
        this.session.document,
        this.session.selection,
        this.rendererViewState,
      );
      this.setStatus("UV transform cancelled");
      return;
    }
    if (!this.viewportCanEdit()) return;
    try {
      const candidate = this.session.createTextureTransformDeltaCandidate(
        event.transform,
        event.selection,
        event.pivot,
      );
      if (!candidate) return;
      if (event.phase === "preview") {
        this.uvPreviewCandidate = candidate;
        const brushIds =
          "edits" in candidate
            ? candidate.edits.map((edit) => edit.brushId)
            : [candidate.brushId];
        this.renderer?.setPreviewDocument(
          candidate.document,
          this.session.selection,
          brushIds,
        );
        this.setStatus(`${candidate.label} preview · release to commit`);
      } else {
        this.session.commitCandidate(this.uvPreviewCandidate ?? candidate);
        this.uvPreviewCandidate = null;
      }
    } catch (error) {
      this.uvPreviewCandidate = null;
      this.renderer?.setDocument(
        this.session.document,
        this.session.selection,
        this.rendererViewState,
      );
      this.setStatus(errorMessage(error));
    }
  }

  private attachGlobalListeners(signal: AbortSignal): void {
    window.addEventListener("resize", () => this.scheduleRender(), { signal });
    window.addEventListener(
      "pagehide",
      () => {
        this.persistDraft();
        this.workspace.flush();
      },
      { signal },
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          this.persistDraft();
          if (this.hostedSourceDialog.open) void this.flushHostedSourceDraft();
        }
      },
      { signal },
    );

    // Topbar menus click-outside & Escape
    document.addEventListener(
      "pointerdown",
      (event) => {
        const menus = document.querySelectorAll<HTMLDetailsElement>(
          ".editor-header > details[name='editor-topbar']",
        );
        for (const menu of menus) {
          if (
            menu.open &&
            event.target instanceof Node &&
            !(
              menu.id === "hosted-editor-picker" &&
              event.target instanceof Element &&
              event.target.closest("#hosted-presence-toggle")
            ) &&
            !menu.contains(event.target)
          ) {
            menu.open = false;
          }
        }
        if (this.contextMenu.visible) {
          const menuEl = document.querySelector("#viewport-context-menu");
          if (menuEl && !menuEl.contains(event.target as Node)) {
            this.hideContextMenu(false);
          }
        }
      },
      { signal },
    );

    document.addEventListener(
      "contextmenu",
      (event) => {
        if (
          this.contextMenu.visible ||
          (event.target instanceof HTMLCanvasElement &&
            event.target.closest(".viewport-frame"))
        ) {
          event.preventDefault();
        }
      },
      { signal },
    );

    window.addEventListener("blur", () => this.hideContextMenu(false), {
      signal,
    });

    window.addEventListener(
      "copy",
      (event) => {
        if (textEditingTarget(event.target) || !this.session.selection) return;
        const text = this.clipboard.copyText();
        if (!text) return;
        event.preventDefault();
        event.clipboardData?.setData("text/plain", text);
      },
      { signal },
    );

    window.addEventListener(
      "paste",
      (event) => {
        if (
          textEditingTarget(event.target) ||
          (this.hostedMap && !this.hostedConnection)
        )
          return;
        const text = event.clipboardData?.getData("text/plain");
        if (!text?.trim()) return;
        event.preventDefault();
        this.clipboard.pasteText(
          text,
          this.latestPointer ? "pointer" : "original",
        );
      },
      { signal },
    );

    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          const openMenu = [
            ...document.querySelectorAll<HTMLDetailsElement>(
              ".editor-header > details[name='editor-topbar']",
            ),
          ].find((menu) => menu.open);
          if (openMenu) {
            openMenu.open = false;
            openMenu.querySelector<HTMLElement>("summary")?.focus();
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
          }
        }
        this.handleKeydown(event);
      },
      { signal },
    );
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const editingText = textEditingTarget(event.target);
    if (event.key === "Escape" && this.uvEditor?.cancel()) {
      event.preventDefault();
      return;
    }
    if (
      (this.activeTool === "vertex" || this.activeTool === "edge") &&
      !editingText
    ) {
      if (event.key === "Escape") {
        event.preventDefault();
        this.topologyTool.escape();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        this.topologyTool.deleteHandles();
        return;
      }
      if (
        event.key.startsWith("Arrow") &&
        this.topologyTool.nudge(event.key, event.altKey)
      ) {
        event.preventDefault();
        return;
      }
    }
    if (this.activeTool === "sweep" && !editingText) {
      if (event.key === "Escape") {
        event.preventDefault();
        this.sweepTool.escape();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        this.sweepTool.apply();
        return;
      }
    }
    if (this.activeTool === "hull" && !editingText) {
      if (event.key === "Escape" && this.renderer?.clearHullPoints()) {
        event.preventDefault();
        return;
      }
      if (event.key === "Enter" && this.hullCandidate) {
        event.preventDefault();
        this.createHull();
        return;
      }
    }
    if (!editingText && event.key === "Home") {
      event.preventDefault();
      this.focusSelection();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      if (event.key.toLowerCase() === "o") {
        event.preventDefault();
        if (supportsMapOpenPicker()) void this.openPickerFromControls();
        else document.querySelector<HTMLInputElement>("#open-map")?.click();
        return;
      }
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void this.saveCurrentMap();
        return;
      }
    }
    if (editingText) return;
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      const gridSizes = [1, 2, 4, 8, 16, 32, 64, 128, 256];
      const directIndex = /^Digit([1-9])$/.exec(event.code)?.[1];
      const currentIndex = gridSizes.indexOf(this.gridSize);
      const nextIndex = directIndex
        ? Number(directIndex) - 1
        : event.key === "["
          ? Math.max(0, currentIndex - 1)
          : event.key === "]"
            ? Math.min(gridSizes.length - 1, currentIndex + 1)
            : -1;
      if (nextIndex >= 0 && this.activeTool !== "sweep") {
        event.preventDefault();
        this.setGridSize(gridSizes[nextIndex]!);
        return;
      }
      const tool = {
        b: "hull",
        n: "entity",
        g: "hull",
        f: "face",
        w: "sweep",
        v: "vertex",
        e: "edge",
        c: "clip",
        r: "rotate",
        s: "scale",
        h: "shear",
      }[event.key.toLowerCase()];
      if (tool) {
        event.preventDefault();
        this.activateViewportTool(this.activeTool === tool ? "select" : tool);
        return;
      }
    }
    if (event.key === "Escape" && this.openGroupId) {
      event.preventDefault();
      this.closeOpenGroup(true);
      return;
    }
    if (event.key === "Escape" && this.session.selection) {
      event.preventDefault();
      this.session.select(null);
      this.setStatus("Cleared the object selection");
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      this.deleteSelection();
      return;
    }
    if (!(event.ctrlKey || event.metaKey)) return;
    if (event.altKey && event.key.toLowerCase() === "v" && !event.shiftKey) {
      event.preventDefault();
      this.pasteInPlace();
      return;
    }
    if (event.altKey && event.key.toLowerCase() === "d" && !event.shiftKey) {
      event.preventDefault();
      this.linkedDuplicateGroup();
      return;
    }
    if (event.altKey) return;
    if (event.key.toLowerCase() === "g") {
      event.preventDefault();
      if (event.shiftKey) this.ungroupSelection();
      else this.createGroup("Group");
      return;
    }
    if (event.key.toLowerCase() === "d" && !event.shiftKey) {
      event.preventDefault();
      this.duplicateSelection();
      return;
    }
    if (event.shiftKey && event.key.toLowerCase() === "r") {
      event.preventDefault();
      this.repeatRecordedCommands();
      return;
    }
    if (event.key.toLowerCase() === "a") {
      event.preventDefault();
      this.selectObjects(event.shiftKey ? "invert" : "all");
      return;
    }
    const undo = event.key.toLowerCase() === "z" && !event.shiftKey;
    const redo =
      (event.key.toLowerCase() === "z" && event.shiftKey) ||
      event.key.toLowerCase() === "y";
    if (!undo && !redo) return;
    event.preventDefault();
    void this.runHistoryAction(undo ? "undo" : "redo");
  }

  private registerWebMcp(): void {
    void registerEditorWebMcpTools(
      document,
      () => ({
        session: this.session,
        name: this.mapName,
        workingSource: this.workingSource,
        sourceState: this.mapSourceState,
        dirty: this.hasUnsavedChanges(),
        hostedMap: this.hostedMap,
        renderer: this.renderer,
        materials: this.currentMaterials(),
        activeTool: this.activeTool,
        canUndo: this.hostedMap
          ? (this.hostedConnection?.canUndo() ?? false)
          : this.session.canUndo,
        canRedo: this.hostedMap
          ? (this.hostedConnection?.canRedo() ?? false)
          : this.session.canRedo,
      }),
      {
        prepareEdit: () => {
          if (this.hostedMap && !this.hostedConnection)
            throw new Error("Join the hosted room before editing");
          if (this.workingSource !== this.sourcePreview())
            throw new Error("Apply source edits before using site tools");
        },
        history: async (action, signal) => {
          signal.throwIfAborted();
          if (this.hostedMap) await this.hostedConnection![action]();
          else this.session[action]();
        },
        replaceMapSource: async (
          text,
          name,
          expectedDocumentId,
          expectedRevision,
          signal,
        ) => {
          signal.throwIfAborted();
          const parsed = parseMapSource(text);
          await this.checkSiteToolReplacement(
            expectedDocumentId,
            expectedRevision,
            true,
          );
          signal.throwIfAborted();
          const game = this.activeGame();
          this.persistDraft();
          this.leaveHostedMap();
          this.resetResourceContext();
          this.localGame = game;
          this.openedFile = null;
          this.openedFingerprint = null;
          this.mapName = name;
          this.documentId = crypto.randomUUID();
          this.savedSource = "";
          this.setMap(parsed.document, parsed.source);
          this.persistDraft();
          await this.saveQueue;
        },
        setTool: (next) => this.activateViewportTool(next),
        status: (message) => this.setStatus(`Site tool: ${message}`),
      },
    );
  }

  // Tool & workspace settings
  public setActiveTab(tab: InspectorTab): void {
    this.activeTab = tab;
    if (tab === "map" || tab === "source") {
      this.workspace.setInspectorOpen(true);
    }
    this.notify();
  }

  public activateViewportTool(next: string): void {
    if (this.hostedMap && !this.hostedConnection) {
      next = "select";
    }
    const previous = this.activeTool;
    this.activeTool = next;
    this.renderer?.setTool(next as never);
    if (previous === "sweep" && next !== "sweep") this.sweepTool.leave();
    this.refreshClipPreview();
    this.topologyTool.refresh();
    this.shapeTool.refresh();
    this.transformTool.refresh();
    if (next === "sweep" && previous !== "sweep") this.sweepTool.enter();
    this.notify();
  }

  public setGridSize(size: number): void {
    this.gridSize = size;
    this.renderer?.setGridSize?.(size);
    this.notify();
  }

  public setTextureLock(locked: boolean): void {
    this.textureLock = locked;
    this.sweepTool.refresh();
    this.notify();
  }

  public viewportCanEdit(): boolean {
    if (this.hostedMap && !this.hostedConnection) {
      this.setStatus("Join the hosted room before editing");
      return false;
    }
    if (this.workingSource !== this.sourcePreview()) {
      this.setStatus("Apply source edits before using viewport tools");
      return false;
    }
    return true;
  }

  // Document lifecycle & drafts
  private captureDraft(): EditorDraft {
    return {
      documentId: this.documentId,
      fileName: this.mapName,
      committedSource: serializeMap(this.session.document),
      workingSource: this.workingSource,
      savedSource: this.savedSource,
      revision: this.session.document.revision,
      game: this.activeGame(),
      document: this.session.document,
      sourceState: this.mapSourceState,
    };
  }

  private persistDraft(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.hostedMap || !this.mounted) return;
    const draft = this.captureDraft();
    this.saveQueue = this.saveQueue
      .then(() => saveEditorDraft(draft))
      .catch(() => {
        this.setStatus("Local recovery is unavailable; download your map");
      });
  }

  private scheduleDraftSave(): void {
    if (this.hostedMap || !this.mounted) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persistDraft(), 350);
  }

  public setMap(value: MapDocument, sourceState?: MapSourceState): void {
    this.uvEditor?.cancel();
    this.uvEditor?.setFace(null);
    this.uvPreviewCandidate = null;
    this.renderer?.clearClipPlane();
    this.renderer?.clearHullPoints();
    this.sweepTool.clear();
    this.topologyTool.clear();
    this.shapeTool.reset();
    this.transformTool.clear();
    this.clipPoints = [];
    this.clipPlanePoints = null;
    this.clipCandidate = null;
    this.hullCandidate = null;
    this.hullPointCount = 0;
    this.hullPrefix = null;
    this.openGroupId = null;
    this.selectedLayerId = null;
    this.renderer?.setOpenGroupId(null);
    this.dragDuplicateBase = null;
    this.faceDrag.reset();
    this.latestPointer = null;

    this.unsubscribeSession();
    this.session = new EditorSession(value);
    this.mapSourceState =
      sourceState ?? rebaseMapSource(value, serializeMap(value));
    this.unsubscribeSession = this.session.subscribe((change) =>
      this.handleSessionChange(change),
    );
    this.issueHiddenIds.clear();
    this.renderer?.setMaterials(this.currentMaterials());
    this.materialBrowserRevision++;
    this.refreshSelection();
    this.renderer?.focusDocument();
    if (this.mounted) {
      void this.restoreStandaloneResources();
      this.workspace.switchDocument(
        this.hostedMap ? `hosted:${this.hostedMap.id}` : this.documentId,
      );
    }
    this.refreshSource();
    this.scheduleRender();
  }

  public onSourceInput(value: string): void {
    if (this.hostedMap) return;
    this.workingSource = value;
    this.session.select(null);
    this.setStatus("Source has unapplied edits");
    this.scheduleDraftSave();
  }

  public applyWorkingSource(): boolean {
    if (this.hostedMap) return this.workingSource === this.hostedMap.source;
    if (this.workingSource === this.sourcePreview()) return true;
    try {
      const parsed = parseMapSource(this.workingSource);
      this.mapSourceState = parsed.source;
      this.session.restoreDocument(parsed.document, "Apply source");
      return true;
    } catch (error) {
      this.setStatus(errorMessage(error));
      return false;
    }
  }

  private async askBeforeReplacing(): Promise<SwitchMapChoice> {
    this.switchDialogOpen = true;
    this.notify();
    return new Promise((resolve) => {
      this.switchResolver = resolve;
    });
  }

  public resolveSwitchDialog(choice: SwitchMapChoice): void {
    this.switchDialogOpen = false;
    const resolver = this.switchResolver;
    this.switchResolver = null;
    this.notify();
    resolver?.(choice);
  }

  private async mayReplaceMap(): Promise<boolean> {
    if (
      this.hostedMap &&
      (await new IndexedDbCollaborationOutbox().pending(this.hostedMap.id))
        .length > 0
    ) {
      this.setStatus(
        "Hosted edits are waiting to sync; edit a local copy before switching maps",
      );
      return false;
    }
    if (!this.hasUnsavedChanges()) return true;
    const choice = await this.askBeforeReplacing();
    if (choice === "discard") return true;
    if (choice === "save") return this.saveCurrentMap();
    return false;
  }

  private async checkSiteToolReplacement(
    id: string,
    revision: number,
    discardUnsavedChanges: boolean,
  ): Promise<void> {
    if (this.session.document.id !== id)
      throw new Error(
        `Stale document identity: current ID is ${this.session.document.id}`,
      );
    if (this.session.document.revision !== revision)
      throw new Error(
        `Stale document revision: current revision is ${this.session.document.revision}`,
      );
    if (
      this.hostedMap &&
      (await new IndexedDbCollaborationOutbox().pending(this.hostedMap.id))
        .length > 0
    )
      throw new Error("Hosted edits are waiting to sync");
    if (this.hasUnsavedChanges() && !discardUnsavedChanges)
      throw new Error(
        "The current map has unsaved changes; set discardUnsavedChanges to true",
      );
  }

  private clearOpenedFile(): void {
    this.persistDraft();
    this.leaveHostedMap();
    this.openedFile = null;
    this.openedFingerprint = null;
    this.mapName = "tea-map.map";
    this.documentId = crypto.randomUUID();
    this.resetResourceContext();
    this.savedSource = this.emptySource;
  }

  public async newMap(): Promise<void> {
    if (!(await this.mayReplaceMap())) return;
    this.clearOpenedFile();
    this.setMap(createEmptyDocument());
  }

  public async exampleMap(): Promise<void> {
    if (!(await this.mayReplaceMap())) return;
    this.clearOpenedFile();
    this.setMap(createStarterDocument());
  }

  public async openPickerFromControls(): Promise<void> {
    try {
      const handle = await pickMapFile();
      if (handle) await this.openMapFile(await handle.getFile(), handle);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      this.setStatus(errorMessage(error));
    }
  }

  public async openMapFile(
    file: File,
    handle: MapFileHandle | null,
  ): Promise<void> {
    try {
      const text = await file.text();
      const parsed = parseMapSource(text);
      const document = parsed.document;
      if (!(await this.mayReplaceMap())) return;
      this.persistDraft();
      this.leaveHostedMap();
      const identity = `file:${file.name.toLowerCase()}:${mapSourceFingerprint(text)}`;
      const diskSource = serializeMap(document);
      const recovery = await latestEditorVersion(identity).catch(() => null);
      if (
        recovery &&
        recovery.createdAt > file.lastModified &&
        (recovery.committedSource !== diskSource ||
          recovery.workingSource !== diskSource) &&
        window.confirm(
          `A newer recovery version exists for ${file.name}. Open it as a local copy? The disk file will stay unchanged.`,
        )
      ) {
        this.resetResourceContext();
        this.localGame = recovery.game ?? "quake";
        this.openedFile = null;
        this.openedFingerprint = null;
        this.mapName = file.name;
        this.documentId = crypto.randomUUID();
        this.savedSource = this.emptySource;
        const recParsed = parseMapSource(recovery.committedSource);
        this.setMap(
          recovery.document ?? recParsed.document,
          recovery.sourceState ?? recParsed.source,
        );
        this.workingSource = recovery.workingSource;
        this.scheduleDraftSave();
        this.setStatus(
          `Restored a local copy of ${file.name} · save to a file when ready`,
        );
        return;
      }
      this.resetResourceContext();
      this.openedFile = handle;
      this.openedFingerprint = handle ? mapSourceFingerprint(text) : null;
      this.mapName = file.name;
      this.documentId = identity;
      this.savedSource = diskSource;
      this.setMap(document, parsed.source);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public async saveCurrentMap(): Promise<boolean> {
    if (this.hostedMap) {
      this.setStatus("Hosted inspection is read only; edit a local copy");
      return false;
    }
    if (!this.applyWorkingSource()) return false;
    const plan = planMapSave(this.session.document, this.mapSourceState);
    if (plan.status === "blocked") {
      this.setStatus(
        `${plan.diagnostics.map(({ message }) => message).join(" ")} Use Export normalized to download a separate copy.`,
      );
      return false;
    }
    const text = plan.text;
    if (!this.openedFile && !supportsMapSavePicker()) {
      downloadMapCopy(this.mapName, text);
      this.setStatus("Downloaded a copy; browser file saving is unavailable");
      return false;
    }
    try {
      const handle = this.openedFile ?? (await pickMapSaveFile(this.mapName));
      if (!handle) return false;
      const fingerprint = await writeMapFile(
        handle,
        text,
        this.openedFile ? (this.openedFingerprint ?? undefined) : undefined,
      );
      this.openedFile = handle;
      this.openedFingerprint = fingerprint;
      this.mapName = handle.name;
      this.savedSource = serializeMap(this.session.document);
      this.mapSourceState = rebaseMapSource(this.session.document, text);
      this.refreshSource();
      this.setStatus(`Saved ${handle.name}`);
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        return false;
      this.setStatus(errorMessage(error));
      return false;
    }
  }

  public downloadCurrentMap(): void {
    if (this.hostedMap) {
      downloadMapCopy(this.mapName, this.hostedMap.source);
      return;
    }
    if (!this.applyWorkingSource()) return;
    const plan = planMapSave(this.session.document, this.mapSourceState);
    if (plan.status === "blocked") {
      this.setStatus(
        `${plan.diagnostics.map(({ message }) => message).join(" ")} Use Export normalized to download a separate copy.`,
      );
      return;
    }
    downloadMapCopy(this.mapName, plan.text);
  }

  public exportNormalizedMap(): void {
    if (this.hostedMap) {
      this.setStatus("Open a local copy before exporting normalized source");
      return;
    }
    if (!this.applyWorkingSource()) return;
    const normalizedName =
      this.mapName.replace(/\.map$/i, "") + ".normalized.map";
    downloadMapCopy(normalizedName, serializeMap(this.session.document));
    this.setStatus(`Exported ${normalizedName} as a separate copy`);
  }

  public async createCheckpoint(label: string): Promise<boolean> {
    if (this.hostedMap) {
      const map = this.hostedMap;
      if (!this.hostedConnection || map.role === "viewer") return false;
      try {
        if (await this.hostedConnection.pending()) {
          throw new Error("Wait for live brush edits to finish syncing");
        }
        const checkpoint = await createHostedCheckpoint(
          map.id,
          label.trim() || `Checkpoint v${map.mapVersion}`,
        );
        if (this.hostedMap?.id !== map.id) return false;
        this.setStatus(
          `Hosted checkpoint “${checkpoint.name}” saved at v${checkpoint.mapVersion}`,
        );
        if (this.versionsDialog.open) void this.refreshVersions();
        return true;
      } catch (error) {
        this.setStatus(errorMessage(error));
        return false;
      }
    }
    try {
      this.persistDraft();
      await this.saveQueue;
      const version = await createEditorCheckpoint(this.captureDraft(), label);
      this.setStatus(
        `Protected checkpoint “${version.label}” saved on this device`,
      );
      return true;
    } catch (error) {
      this.setStatus(errorMessage(error));
      return false;
    }
  }

  public async showVersions(): Promise<void> {
    try {
      if (!this.hostedMap) this.persistDraft();
      await this.saveQueue;
      this.versionsDialog = { ...this.versionsDialog, open: true };
      this.notify();
      await this.refreshVersions();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public closeVersions(): void {
    this.versionsDialog = { ...this.versionsDialog, open: false };
    this.notify();
  }

  public async refreshVersions(): Promise<void> {
    const request = ++this.versionsGeneration;
    const nextMapId = this.hostedMap?.id ?? null;
    this.versionsDialog = {
      ...this.versionsDialog,
      mapId: nextMapId,
      localVersions: [],
      hostedVersions: [],
      status: "Loading recovery versions…",
    };
    this.notify();
    try {
      const hosted = nextMapId ? await listHostedCheckpoints(nextMapId) : null;
      const local = nextMapId ? null : await listEditorVersions();
      if (request !== this.versionsGeneration || this.disposed) return;
      const hostedVersions = hosted ?? [];
      const localVersions = local ?? [];
      this.versionsDialog = {
        ...this.versionsDialog,
        mapId: nextMapId,
        hostedVersions,
        localVersions,
        status: nextMapId
          ? hostedVersions.length
            ? "Restoring opens a detached local copy; the hosted map stays unchanged."
            : "No hosted checkpoints for this map yet"
          : localVersions.length
            ? ""
            : "No recovery versions on this device yet",
      };
    } catch (cause) {
      if (request !== this.versionsGeneration || this.disposed) return;
      this.versionsDialog = {
        ...this.versionsDialog,
        status: errorMessage(cause),
      };
    }
    this.notify();
  }

  public async restoreVersion(
    choice:
      | { kind: "local"; version: EditorVersion }
      | { kind: "hosted"; mapId: string; checkpointId: string },
  ): Promise<void> {
    if (this.versionsDialog.busy) return;
    this.versionsDialog = {
      ...this.versionsDialog,
      busy: true,
      status: "Opening recovery copy…",
    };
    this.notify();
    try {
      if (choice.kind === "hosted") {
        const current = this.hostedMap;
        if (!current || current.id !== choice.mapId) return;
        const snapshot = await readHostedCheckpointSource(
          choice.mapId,
          choice.checkpointId,
        );
        const parsed = parseMapSource(snapshot.source);
        if (
          this.hostedMap?.id !== choice.mapId ||
          !(await this.mayReplaceMap())
        ) {
          this.versionsDialog = {
            ...this.versionsDialog,
            status: "Restore cancelled",
          };
          return;
        }
        this.clearOpenedFile();
        this.localGame = current.game;
        this.mapName = `${current.slug}.map`;
        this.setMap(parsed.document, parsed.source);
        this.workingSource = snapshot.source;
        this.scheduleDraftSave();
        this.versionsDialog = { ...this.versionsDialog, open: false };
        this.setStatus(
          `Restored hosted checkpoint “${snapshot.checkpoint.name}” as a local copy · save to a file when ready`,
        );
        return;
      }
      const { version } = choice;
      const parsed = parseMapSource(version.committedSource);
      if (!(await this.mayReplaceMap())) {
        this.versionsDialog = {
          ...this.versionsDialog,
          status: "Restore cancelled",
        };
        return;
      }
      this.clearOpenedFile();
      this.localGame = version.game ?? "quake";
      this.mapName = version.fileName;
      this.setMap(
        version.document ?? parsed.document,
        version.sourceState ?? parsed.source,
      );
      this.workingSource = version.workingSource;
      this.scheduleDraftSave();
      this.versionsDialog = { ...this.versionsDialog, open: false };
      this.setStatus(
        `Restored ${version.label} as a local copy · save to a file when ready`,
      );
    } catch (cause) {
      this.versionsDialog = {
        ...this.versionsDialog,
        status: errorMessage(cause),
      };
    } finally {
      this.versionsDialog = { ...this.versionsDialog, busy: false };
      this.notify();
    }
  }

  public async toggleVersionProtected(version: EditorVersion): Promise<void> {
    if (this.versionsDialog.busy) return;
    this.versionsDialog = { ...this.versionsDialog, busy: true };
    this.notify();
    try {
      await setEditorVersionProtected(version.id, !version.protected);
      await this.refreshVersions();
    } catch (cause) {
      this.versionsDialog = {
        ...this.versionsDialog,
        status: errorMessage(cause),
      };
    } finally {
      this.versionsDialog = { ...this.versionsDialog, busy: false };
      this.notify();
    }
  }

  // Authoring actions
  public addBox(): void {
    if (
      (this.hostedMap && !this.hostedConnection) ||
      !this.applyWorkingSource()
    )
      return;
    try {
      const ids = createSequentialIdFactory(`tea-${crypto.randomUUID()}`);
      const brush = createBoxBrush(
        [-32, -32, 0],
        [32, 32, 64],
        this.geometryMaterial.trim() || "DEV_FLOOR",
        ids,
      );
      this.session.commitCreationCandidate(
        this.session.createBrushCandidate(brush),
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public runCsg(operation: CsgOperation): void {
    if (!this.viewportCanEdit()) return;
    const thickness = this.csgThickness.trim()
      ? Number(this.csgThickness)
      : Number.NaN;
    if (
      operation === "hollow" &&
      (!Number.isFinite(thickness) || thickness <= 0)
    ) {
      this.setStatus("Hollow wall thickness must be positive");
      return;
    }
    try {
      const ids = createSequentialIdFactory(
        `tea-csg-${operation}-${crypto.randomUUID()}`,
      );
      const changed =
        operation === "merge"
          ? this.session.csgConvexMergeSelected(
              ids,
              this.geometryMaterial.trim() || undefined,
            )
          : operation === "intersect"
            ? this.session.csgIntersectSelected(ids)
            : operation === "subtract"
              ? this.session.csgSubtractSelected(ids)
              : this.session.csgHollowSelected(thickness, ids);
      this.setStatus(
        changed
          ? `${operation === "merge" ? "Convex merge" : operation[0]!.toUpperCase() + operation.slice(1)} applied · Undo restores the previous brushes`
          : operation === "merge" || operation === "intersect"
            ? "Select at least two brushes"
            : "Select one or more brushes",
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public deleteSelection(): void {
    if (
      !this.canEdit() ||
      !this.session.selection ||
      !this.applyWorkingSource()
    )
      return;
    try {
      this.session.deleteSelected();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public duplicateSelection(): void {
    if (
      !this.canEdit() ||
      !this.session.selection ||
      !this.applyWorkingSource()
    )
      return;
    try {
      this.session.duplicateSelected(
        createSequentialIdFactory(`tea-${crypto.randomUUID()}`),
        [16, 16, 0],
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public selectObjects(mode: "all" | "invert"): void {
    if (!this.applyWorkingSource()) return;
    const selection =
      mode === "all"
        ? this.session.selectAllEditable()
        : this.session.invertObjectSelection();
    const count =
      selectedBrushIds(selection).length +
      selectedPointEntityIds(selection).length;
    this.setStatus(
      mode === "all"
        ? count > 0
          ? `Selected ${count} visible, unlocked objects`
          : "No editable objects to select"
        : count > 0
          ? `Selection inverted · ${count} objects selected`
          : "Selection cleared",
    );
  }

  public runSelectionBrushQuery(
    mode: SelectionBrushMode,
    projection?: SelectionBrushProjection,
  ): void {
    if (!this.viewportCanEdit()) return;
    try {
      const result = this.session.selectWithSelectionBrushes(mode, projection);
      if (!result) {
        this.setStatus("Select one or more structural brushes first");
        return;
      }
      const count = result.selectedBrushCount + result.selectedEntityCount;
      const relationship =
        mode === "touching"
          ? "touching"
          : mode === "inside"
            ? "enclosed"
            : `${projection} enclosed`;
      this.setStatus(
        `Consumed ${result.removedBrushCount} selection ${result.removedBrushCount === 1 ? "brush" : "brushes"} · selected ${count} ${relationship} ${count === 1 ? "object" : "objects"}`,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public focusSelection(): void {
    if (!this.session.selection || !this.renderer) return;
    if (!this.renderer.focusSelection())
      this.setStatus("Select an object to focus");
    else this.scheduleRender();
  }

  public hideSelection(): void {
    if (!this.hostedMap && this.applyWorkingSource())
      this.session.hideSelected();
  }

  public isolateSelection(): void {
    if (!this.hostedMap && this.applyWorkingSource())
      this.session.isolateSelected();
  }

  public showAllSelection(): void {
    if (!this.hostedMap && this.applyWorkingSource()) this.session.showAll();
  }

  public lockSelection(): void {
    if (!this.hostedMap && this.applyWorkingSource())
      this.session.lockSelected();
  }

  public unlockAllSelection(): void {
    if (!this.hostedMap && this.applyWorkingSource()) this.session.unlockAll();
  }

  public repeatRecordedCommands(): void {
    if (!this.viewportCanEdit()) return;
    try {
      if (!this.session.repeatLastCommands())
        this.setStatus("Record object commands before repeating them");
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public clearRecordedCommands(): void {
    this.session.clearRepeatableCommands();
    this.refreshSelection();
  }

  public snapSelectionToGrid(): void {
    if (this.hostedMap || !this.applyWorkingSource()) return;
    try {
      if (
        !this.session.snapSelectionToGrid(
          this.gridSize,
          createSequentialIdFactory(`tea-grid-${crypto.randomUUID()}`),
          this.textureLock,
        )
      ) {
        this.setStatus("Selection is already on the grid");
      }
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public copySelection(): void {
    if (this.session.selection) void this.clipboard.copy();
  }

  public pasteAtPointer(): void {
    if (this.latestPointer && this.canEdit())
      void this.clipboard.paste("pointer");
  }

  public pasteInPlace(): void {
    if (this.canEdit()) void this.clipboard.paste("original");
  }

  public nudgeSelection(axis: TransformAxis, direction: -1 | 1): void {
    if (!this.viewportCanEdit()) return;
    const delta: [number, number, number] = [0, 0, 0];
    delta[axis] = this.gridSize * direction;
    try {
      if (!this.session.translateSelected(delta, this.textureLock)) {
        this.setStatus("Select an object to nudge");
      }
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public moveSelection(): void {
    if (!this.canEdit() || !this.applyWorkingSource()) return;
    const delta = this.moveDraft.map(Number);
    if (delta.some((value) => !Number.isFinite(value))) {
      this.setStatus("Move coordinates must be finite numbers");
      return;
    }
    try {
      this.session.translateSelected(
        [delta[0]!, delta[1]!, delta[2]!],
        this.textureLock,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  private selectedBrushPivot(): readonly [number, number, number] | null {
    const bounds = selectedBrushIds(this.session.selection).flatMap((id) => {
      const brush = findBrush(this.session.document, id);
      const box = brush ? deriveBrush(brush).bounds : null;
      return box ? [box] : [];
    });
    if (bounds.length === 0) return null;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const box of bounds) {
      for (const axis of [0, 1, 2] as const) {
        min[axis] = Math.min(min[axis]!, box.min[axis]);
        max[axis] = Math.max(max[axis]!, box.max[axis]);
      }
    }
    return [
      (min[0]! + max[0]!) / 2,
      (min[1]! + max[1]!) / 2,
      (min[2]! + max[2]!) / 2,
    ];
  }

  public selectedObjectBounds(): Bounds | null {
    const brushBounds = selectedBrushIds(this.session.selection).flatMap(
      (id) => {
        const brush = findBrush(this.session.document, id);
        const bounds = brush ? deriveBrush(brush).bounds : null;
        return bounds ? [bounds] : [];
      },
    );
    const entityIds = new Set(selectedPointEntityIds(this.session.selection));
    const entityBounds = this.session.document.entities.flatMap((entity) => {
      if (!entityIds.has(entity.id)) return [];
      const bounds = pointEntityBounds(entity);
      return bounds ? [bounds] : [];
    });
    const boxes = [...brushBounds, ...entityBounds];
    if (boxes.length === 0) return null;
    return {
      min: [0, 1, 2].map((axis) =>
        Math.min(...boxes.map((box) => box.min[axis]!)),
      ) as [number, number, number],
      max: [0, 1, 2].map((axis) =>
        Math.max(...boxes.map((box) => box.max[axis]!)),
      ) as [number, number, number],
    };
  }

  public rotateSelection(): void {
    if (!this.canEdit() || !this.applyWorkingSource()) return;
    const pivot = this.transformTool.pivot() ?? this.selectedBrushPivot();
    const degrees = this.rotateDegrees.trim()
      ? Number(this.rotateDegrees)
      : Number.NaN;
    if (!pivot || !Number.isFinite(degrees) || !this.session.selection) {
      this.setStatus("Select objects and enter a finite rotation");
      return;
    }
    try {
      const candidate = this.session.createObjectRotationCandidate(
        this.session.selection,
        [...pivot],
        this.rotateAxis,
        degrees,
        this.textureLock,
        this.transformTool.updateAngles(),
      );
      if (candidate) this.session.commitDocumentCandidate(candidate);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public scaleSelection(): void {
    if (!this.canEdit() || !this.applyWorkingSource()) return;
    const pivot = this.transformTool.pivot() ?? this.selectedBrushPivot();
    const factors = this.scaleDraft.map((value) =>
      value.trim() ? Number(value) : Number.NaN,
    );
    if (
      !pivot ||
      !this.session.selection ||
      factors.some((value) => !Number.isFinite(value) || value <= 0)
    ) {
      this.setStatus("Select objects and enter positive scale factors");
      return;
    }
    try {
      const candidate = this.session.createObjectScaleCandidate(
        this.session.selection,
        [...pivot],
        [factors[0]!, factors[1]!, factors[2]!],
        this.textureLock,
        this.transformTool.updateAngles(),
      );
      if (candidate) this.session.commitDocumentCandidate(candidate);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public shearSelection(): void {
    if (!this.viewportCanEdit() || !this.session.selection) return;
    const bounds = this.selectedObjectBounds();
    const offset = this.shearOffset.trim()
      ? Number(this.shearOffset)
      : Number.NaN;
    const span = bounds
      ? bounds.max[this.shearSourceAxis] - bounds.min[this.shearSourceAxis]
      : 0;
    if (
      !bounds ||
      this.shearSourceAxis === this.shearTargetAxis ||
      !Number.isFinite(offset) ||
      span <= 1e-6
    ) {
      this.setStatus(
        "Select objects and enter distinct axes with a finite offset",
      );
      return;
    }
    try {
      const candidate = this.session.createObjectShearCandidate(
        this.session.selection,
        this.transformTool.pivot() ?? bounds.min,
        this.shearSourceAxis,
        this.shearTargetAxis,
        offset / span,
        this.textureLock,
        this.transformTool.updateAngles(),
      );
      if (candidate) this.session.commitDocumentCandidate(candidate);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public flipSelection(axis: TransformAxis): void {
    if (!this.viewportCanEdit()) return;
    const bounds = this.selectedObjectBounds();
    if (!bounds) {
      this.setStatus("Select objects to mirror");
      return;
    }
    const pivot = ([0, 1, 2] as const).map(
      (component) =>
        Math.round(
          (bounds.min[component] + bounds.max[component]) / (2 * this.gridSize),
        ) * this.gridSize,
    ) as [number, number, number];
    try {
      this.session.flipSelected(pivot, axis, this.textureLock);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public async runHistoryAction(action: "undo" | "redo"): Promise<void> {
    if (this.renderer?.hullHistoryActive) {
      if (action === "undo") this.renderer.undoHull();
      else this.renderer.redoHull();
      this.notify();
      return;
    }
    if (this.hostedMap) {
      try {
        await this.hostedConnection?.[action]();
      } catch (error) {
        this.setStatus(errorMessage(error));
      }
      return;
    }
    if (this.applyWorkingSource()) this.session[action]();
  }

  // Entities & Properties
  public refreshPointEntityPlacementBounds(): void {
    this.renderer?.setEntityPlacementBounds(
      pointEntityDefinition(
        this.entityPointClassname.trim(),
        this.currentDefinitions(),
      ).bounds,
    );
  }

  public makeBrushEntity(): void {
    if (!this.canEdit() || !this.applyWorkingSource()) return;
    const classname = this.entityBrushClassname.trim();
    if (!classname) {
      this.setStatus("Enter a brush entity classname");
      return;
    }
    if (classname.toLowerCase() === "worldspawn") {
      this.setStatus("Use Make structural for world geometry");
      return;
    }
    try {
      const defaults = Object.fromEntries(
        this.currentDefinitions()
          ?.find(classname)
          ?.properties.flatMap((property) =>
            property.defaultValue === undefined
              ? []
              : [[property.key, property.defaultValue]],
          ) ?? [],
      );
      this.session.createBrushEntity(
        classname,
        createSequentialIdFactory(`tea-${crypto.randomUUID()}`),
        defaults,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public makeStructural(): void {
    if (!this.canEdit() || !this.applyWorkingSource()) return;
    try {
      this.session.makeSelectedStructural();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public addPointEntity(): void {
    if (!this.canEdit() || !this.applyWorkingSource()) return;
    const classname = this.entityPointClassname.trim();
    const coordinates = this.entityPointOrigin.map((value) =>
      value.trim() ? Number(value) : Number.NaN,
    );
    if (!classname || classname.toLowerCase() === "worldspawn") {
      this.setStatus("Enter a point entity classname");
      return;
    }
    if (coordinates.some((value) => !Number.isFinite(value))) {
      this.setStatus("Point origin needs three finite coordinates");
      return;
    }
    try {
      this.session.createPointEntity(
        classname,
        [coordinates[0]!, coordinates[1]!, coordinates[2]!],
        createSequentialIdFactory(`tea-${crypto.randomUUID()}`),
        pointEntityDefinition(classname, this.currentDefinitions()).defaults,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public updatePointEntity(): void {
    if (!this.canEdit() || !this.applyWorkingSource()) return;
    const entityId = selectedPointEntityIds(this.session.selection)[0];
    if (!entityId) return;
    const classname = this.pointEntityDraftClassname.trim();
    const coordinates = this.pointEntityDraftOrigin
      .trim()
      .split(/\s+/)
      .map(Number);
    if (!classname || classname.toLowerCase() === "worldspawn") {
      this.setStatus("Enter a point entity classname");
      return;
    }
    if (
      coordinates.length !== 3 ||
      coordinates.some((value) => !Number.isFinite(value))
    ) {
      this.setStatus("Origin needs three finite coordinates");
      return;
    }
    try {
      this.session.setEntityProperty(entityId, "classname", classname);
      this.session.setEntityProperty(entityId, "origin", coordinates.join(" "));
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public commitEntityProperty(
    key: string,
    next: string | null,
    protect = false,
  ): void {
    let value = next;
    if (!this.inspectedEntityId || !key || key.startsWith("_tb_")) return;
    if (key === "classname" && value === null) return;
    if (!this.applyWorkingSource()) return;
    const entity = this.session.document.entities.find(
      (candidate) => candidate.id === this.inspectedEntityId,
    );
    if (!entity) return;
    const isPointEntity =
      entity.primitives.length === 0 &&
      entity.properties.classname?.toLowerCase() !== "worldspawn";
    if (key === "classname" && value !== null) {
      value = value.trim();
      if (!value || (isPointEntity && value.toLowerCase() === "worldspawn")) {
        this.setStatus("Enter a valid entity classname");
        return;
      }
    }
    if (key === "origin" && isPointEntity && value !== null) {
      const coordinates = value.trim().split(/\s+/).map(Number);
      if (
        coordinates.length !== 3 ||
        coordinates.some((coordinate) => !Number.isFinite(coordinate))
      ) {
        this.setStatus("Origin needs three finite coordinates");
        return;
      }
      value = coordinates.join(" ");
    }
    try {
      this.session.setEntityProperty(
        this.inspectedEntityId,
        key,
        value,
        protect,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public setEntityPropertyProtection(key: string, protect: boolean): void {
    if (!this.inspectedEntityId || !this.applyWorkingSource()) return;
    try {
      this.session.setEntityPropertyProtected(
        this.inspectedEntityId,
        key,
        protect,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
      this.refreshSelection();
    }
  }

  public saveEntityProperty(): void {
    const key = this.entityPropertyKey.trim();
    if (!key || key.startsWith("_tb_") || !this.inspectedEntityId) return;
    this.commitEntityProperty(
      key,
      this.entityPropertyValue,
      this.entityPropertyProtected,
    );
    this.entityPropertyProtected = false;
    this.notify();
  }

  public removeEntityProperty(): void {
    const key = this.entityPropertyKey.trim();
    if (
      !this.inspectedEntityId ||
      !key ||
      key === "classname" ||
      key.startsWith("_tb_")
    )
      return;
    this.commitEntityProperty(key, null);
    this.entityPropertyKey = "";
    this.entityPropertyValue = "";
    this.notify();
  }

  // Faces, materials, UV, surface
  public selectFace(faceId: string): void {
    const brushId = this.session.selection?.brushId;
    if (!brushId || !faceId) {
      if (brushId) this.session.select({ brushId });
      return;
    }
    const face = findBrush(this.session.document, brushId)?.faces.find(
      (candidate) => candidate.id === faceId,
    );
    if (face) this.session.select({ brushId, faceId: face.id });
  }

  public runFaceGeometry(operation: FaceGeometryOperation): void {
    if (!this.viewportCanEdit()) return;
    const distance = this.faceDistance.trim()
      ? Number(this.faceDistance)
      : Number.NaN;
    if (!Number.isFinite(distance) || Math.abs(distance) <= Number.EPSILON) {
      this.setStatus("Enter a non-zero face distance");
      return;
    }
    try {
      const changed =
        operation === "extrude"
          ? this.session.extrudeSelectedFace(distance)
          : operation === "split"
            ? this.session.splitSelectedFace(
                distance,
                createSequentialIdFactory(
                  `tea-face-split-${crypto.randomUUID()}`,
                ),
              )
            : this.session.stampSelectedFace(
                distance,
                createSequentialIdFactory(
                  `tea-face-stamp-${crypto.randomUUID()}`,
                ),
                this.textureLock,
              );
      if (!changed) this.setStatus("Select a face for this operation");
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public applySelectedMaterial(name = this.faceMaterialDraft): void {
    if (!this.applyWorkingSource() || !this.canEdit()) return;
    const material = name.trim();
    if (!material) return;
    try {
      if (!this.session.applyMaterial(material)) {
        this.setStatus("Select a brush or face with a different material");
      }
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public activateMaterial(name: string): void {
    this.materialBrowserCurrent = name;
    this.geometryMaterial = name;
    this.faceMaterialDraft = name;
    this.notify();
  }

  public commitProjection(
    field: FaceTextureProjectionField,
    raw: string,
  ): void {
    if (!this.applyWorkingSource() || !this.canEdit()) return;
    const value = raw.trim() ? Number(raw) : Number.NaN;
    if (!Number.isFinite(value)) {
      this.setStatus("Enter a finite projection value");
      return;
    }
    try {
      this.session.setSelectedTextureProjectionField(field, value);
    } catch (error) {
      this.setStatus(errorMessage(error));
      this.refreshSelection();
    }
  }

  public applyAlignment(): void {
    if (!this.applyWorkingSource() || !this.canEdit()) return;
    const width = this.faceAlignWidth.trim();
    const height = this.faceAlignHeight.trim();
    if ((width || height) && (!width || !height)) {
      this.setStatus("Enter both texture dimensions");
      return;
    }
    const manualSize =
      width && height ? ([Number(width), Number(height)] as const) : null;
    if (
      manualSize &&
      manualSize.some((value) => !Number.isInteger(value) || value <= 0)
    ) {
      this.setStatus("Texture dimensions must be positive integers");
      return;
    }
    const options: FaceTextureAlignmentOptions = {
      ...(manualSize ? { textureSize: manualSize } : {}),
      textureSizeForMaterial: (token) => {
        const material = this.currentMaterials().find(
          (candidate) => candidate.name.toLowerCase() === token.toLowerCase(),
        );
        return material
          ? [
              material.logicalWidth ?? material.width,
              material.logicalHeight ?? material.height,
            ]
          : null;
      },
      direction: this.faceAlignReverse ? -1 : 1,
      fitMode: this.faceAlignSubdivide ? "subdivide" : "repeat",
    };
    try {
      if (!this.session.alignTexture(this.faceAlignmentOperation, options)) {
        this.setStatus("Select a brush or face to align its texture");
      }
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public setSurfaceFlag(
    field: "contents" | "flags",
    mask: number,
    enabled: boolean,
  ): void {
    if (!this.applyWorkingSource() || !this.canEdit()) return;
    try {
      this.session.setSelectedSurfaceFlag(field, mask, enabled);
    } catch (error) {
      this.setStatus(errorMessage(error));
      this.refreshSelection();
    }
  }

  public commitSurfaceValue(raw: string): void {
    if (!this.applyWorkingSource() || !this.canEdit()) return;
    const value = raw.trim() ? Number(raw) : Number.NaN;
    try {
      this.session.setSelectedSurfaceValue(value);
    } catch (error) {
      this.setStatus(errorMessage(error));
      this.refreshSelection();
    }
  }

  public frameUv(): void {
    this.uvEditor?.frameSelection();
  }

  public resetUvPivot(): void {
    this.uvEditor?.resetPivot();
  }

  public commitUvGrid(axis: 0 | 1, value: number): void {
    if (!this.uvEditor) return;
    this.uvEditor.setGridSubdivisions(axis, value);
    const [gx, gy] = this.uvEditor.getGridSubdivisions();
    this.uvGridX = String(gx);
    this.uvGridY = String(gy);
    this.notify();
  }

  // Groups & Layers
  public closeOpenGroup(selectGroup: boolean): void {
    const group = deriveEditorGroups(this.session.document).find(
      (candidate) => candidate.id === this.openGroupId,
    );
    this.openGroupId = null;
    this.session.setEditingGroup(null);
    this.renderer?.setOpenGroupId(null);
    this.session.select(
      group && selectGroup ? selectionForEditorGroup(group) : null,
    );
    this.setStatus(group ? `Closed ${group.name}` : "Closed group");
  }

  public openSelectedGroup(): void {
    const group = selectedEditorGroup(
      this.session.document,
      this.session.selection,
    );
    if (!group) return;
    this.openGroupId = group.id;
    this.session.setEditingGroup(group.id);
    this.renderer?.setOpenGroupId(group.id);
    this.session.select(null);
    this.setStatus(
      `Opened ${group.name} · objects outside the group are locked`,
    );
  }

  public createGroup(nameInput: string): void {
    if (!this.viewportCanEdit()) return;
    const name = nameInput.trim();
    if (!name) {
      this.setStatus("Enter a group name");
      return;
    }
    try {
      this.session.groupSelected(
        name,
        createSequentialIdFactory(`tea-group-${crypto.randomUUID()}`),
        this.openGroupId,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public renameGroup(nameInput: string): void {
    const group = selectedEditorGroup(
      this.session.document,
      this.session.selection,
    );
    const name = nameInput.trim();
    if (!this.viewportCanEdit() || !group || !name) {
      this.setStatus("Select a group and enter a name");
      return;
    }
    try {
      this.session.renameGroup(group.id, name);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public linkedDuplicateGroup(): void {
    if (!this.viewportCanEdit()) return;
    try {
      const groupId = this.session.linkedDuplicateSelected(
        createSequentialIdFactory(`tea-linked-${crypto.randomUUID()}`),
        [this.gridSize, this.gridSize, 0],
        this.textureLock,
      );
      this.setStatus(
        groupId
          ? "Created linked duplicate · edits to either opened group update both"
          : "Select a closed group to make a linked duplicate",
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public unlinkSelectedGroup(): void {
    const group = selectedEditorGroup(
      this.session.document,
      this.session.selection,
    );
    if (!this.viewportCanEdit() || !group) return;
    try {
      if (this.session.unlinkGroup(group.id)) {
        this.setStatus(`Unlinked ${group.name} · its contents are independent`);
      }
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public ungroupSelection(): void {
    const group = selectedEditorGroup(
      this.session.document,
      this.session.selection,
    );
    if (!this.viewportCanEdit() || !group) return;
    try {
      this.session.ungroupSelected(group.id);
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public selectLayer(id: string | null): void {
    this.selectedLayerId = id;
    this.notify();
  }

  private editLayer(action: () => void): void {
    if (!this.viewportCanEdit()) {
      this.notify();
      return;
    }
    try {
      action();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
    this.notify();
  }

  public createLayer(nameInput: string): void {
    const name = nameInput.trim();
    if (!name) {
      this.setStatus("Enter a layer name");
      return;
    }
    this.editLayer(() => {
      if (this.openGroupId) this.closeOpenGroup(false);
      this.selectedLayerId = this.session.createLayer(
        name,
        createSequentialIdFactory(`tea-layer-${crypto.randomUUID()}`),
      );
    });
  }

  public renameLayer(nameInput: string): void {
    const name = nameInput.trim();
    if (!this.selectedLayerId || !name) {
      this.setStatus("Select a custom layer and enter a name");
      return;
    }
    this.editLayer(() => this.session.renameLayer(this.selectedLayerId!, name));
  }

  public activateSelectedLayer(): void {
    if (this.openGroupId) this.closeOpenGroup(false);
    try {
      this.session.setActiveLayer(this.selectedLayerId);
      this.notify();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public moveSelectionToLayer(): void {
    this.editLayer(() => {
      if (!this.session.moveSelectedToLayer(this.selectedLayerId)) {
        this.setStatus("Selection is already in this layer");
      }
    });
  }

  public selectLayerContents(): void {
    this.session.selectAllInLayer(this.selectedLayerId);
    this.notify();
  }

  public isolateSelectedLayer(): void {
    this.editLayer(() => this.session.isolateLayer(this.selectedLayerId));
  }

  public removeSelectedLayer(): void {
    if (this.selectedLayerId)
      this.editLayer(() => this.session.removeLayer(this.selectedLayerId!));
  }

  public reorderSelectedLayer(direction: -1 | 1): void {
    if (this.selectedLayerId)
      this.editLayer(() =>
        this.session.reorderLayer(this.selectedLayerId!, direction),
      );
  }

  public setSelectedLayerFlag(
    flag: "hidden" | "locked" | "omit-from-export",
    value: boolean,
  ): void {
    this.editLayer(() =>
      this.session.setLayerFlag(this.selectedLayerId, flag, value),
    );
  }

  public setAllLayersFlag(flag: "hidden" | "locked", value: boolean): void {
    this.editLayer(() => this.session.setAllLayersFlag(flag, value));
  }

  // Clip & Hull
  private refreshClipPreview(): void {
    this.clipCandidate = null;
    const active = this.activeTool === "clip";
    const selection = this.session.selection;
    if (active && this.clipPlanePoints && selection) {
      try {
        this.clipCandidate = this.session.createBrushSetClipCandidate(
          selectedBrushIds(selection),
          this.clipPlanePoints,
          this.clipMode,
          createSequentialIdFactory(`tea-clip-${crypto.randomUUID()}`),
          this.geometryMaterial.trim() || undefined,
        );
      } catch (error) {
        this.setStatus(errorMessage(error));
      }
    }
    if (this.clipCandidate) {
      const affected =
        "edits" in this.clipCandidate
          ? [
              ...this.clipCandidate.selectionBefore,
              ...this.clipCandidate.selectionAfter,
            ]
          : [
              this.clipCandidate.before.id,
              ...this.clipCandidate.after.map((brush) => brush.id),
            ];
      this.renderer?.setPreviewDocument(
        this.clipCandidate.document,
        selection,
        affected,
      );
    } else {
      this.renderer?.setDocument(
        this.session.document,
        selection,
        this.rendererViewState,
      );
    }
  }

  private handleClipPlaneChange(event: EditorClipPlaneEvent): void {
    this.clipPoints = event.points;
    this.clipPlanePoints = event.planePoints;
    this.refreshClipPreview();
    this.notify();
  }

  public setClipMode(mode: BrushClipMode): void {
    this.clipMode = mode;
    this.refreshClipPreview();
    this.notify();
  }

  public applyClip(): void {
    if (!this.clipCandidate || !this.viewportCanEdit()) return;
    const candidate = this.clipCandidate;
    this.clipCandidate = null;
    this.clipPlanePoints = null;
    this.clipPoints = [];
    this.renderer?.clearClipPlane();
    try {
      this.session.commitClipCandidate(candidate);
      this.setStatus(candidate.label);
    } catch (error) {
      this.setStatus(errorMessage(error));
      this.refreshClipPreview();
    }
    this.notify();
  }

  public resetClip(): void {
    this.renderer?.clearClipPlane();
  }

  private handleHullCreate(event: EditorHullCreateEvent): void {
    this.hullPointCount = event.points.length;
    this.hullCandidate = null;
    if (event.phase === "cancel") {
      this.hullPrefix = null;
      this.renderer?.setDocument(
        this.session.document,
        this.session.selection,
        this.rendererViewState,
      );
      this.notify();
      return;
    }
    if (!this.viewportCanEdit()) {
      this.renderer?.setDocument(
        this.session.document,
        this.session.selection,
        this.rendererViewState,
      );
      this.notify();
      return;
    }
    try {
      this.hullPrefix ??= `tea-hull-${crypto.randomUUID()}`;
      const brush = createConvexHullBrush(
        event.points,
        this.geometryMaterial.trim() || "DEV_FLOOR",
        createSequentialIdFactory(this.hullPrefix),
      );
      const openGroup = deriveEditorGroups(this.session.document).find(
        (group) => group.id === this.openGroupId,
      );
      const candidate = {
        ...this.session.createBrushCandidate(brush, openGroup?.entityId),
        label: "Create hull brush",
      };
      if (event.phase === "preview") {
        this.hullCandidate = candidate;
        this.renderer?.setPreviewDocument(
          candidate.document,
          { brushId: brush.id },
          [brush.id],
        );
        this.setStatus(
          `${event.points.length} hull points enclose a valid brush`,
        );
      } else {
        this.session.commitCreationCandidate(candidate);
        this.hullPointCount = 0;
        this.hullPrefix = null;
        this.setStatus(candidate.label);
      }
    } catch (error) {
      this.renderer?.setDocument(
        this.session.document,
        this.session.selection,
        this.rendererViewState,
      );
      if (event.phase === "commit") throw error;
      if (event.points.length >= 4) this.setStatus(errorMessage(error));
    }
    this.notify();
  }

  public createHull(): void {
    if (!this.hullCandidate || !this.viewportCanEdit()) return;
    try {
      this.renderer?.commitHullBrush();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  public discardHull(): void {
    this.renderer?.clearHullPoints();
  }

  // Viewport callbacks
  private handleViewportPick(
    selection: Parameters<EditorSession["select"]>[0],
    intent: EditorPickIntent,
  ): void {
    const result = applyViewportPick({
      session: this.session,
      selection,
      intent,
      openGroupId: this.openGroupId,
      activeTool: this.activeTool,
    });
    if (result.kind === "close-group") {
      this.closeOpenGroup(true);
    } else if (result.kind === "open-group") {
      this.openGroupId = result.group.id;
      this.session.setEditingGroup(result.group.id);
      this.renderer?.setOpenGroupId(result.group.id);
      this.session.select(selection);
      this.setStatus(
        `Opened ${result.group.name} · objects outside the group are locked`,
      );
    } else if (result.status) {
      this.setStatus(result.status);
    }
  }

  private handlePointEntityPlace(event: EditorPointEntityPlaceEvent): void {
    if (!this.viewportCanEdit()) return;
    const classname = this.entityPointClassname.trim();
    if (!classname || classname.toLowerCase() === "worldspawn") {
      this.setStatus("Enter a point entity classname");
      return;
    }
    try {
      this.session.createPointEntity(
        classname,
        event.origin,
        createSequentialIdFactory(`tea-place-${crypto.randomUUID()}`),
        pointEntityDefinition(classname, this.currentDefinitions()).defaults,
      );
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  private handleBrushDrag(event: EditorBrushDragEvent): void {
    if (event.phase === "cancel") {
      this.dragDuplicateBase = null;
      this.renderer?.setDocument(this.session.document, this.session.selection);
      return;
    }
    if (!this.viewportCanEdit()) return;
    if (
      event.delta.every((component) => Math.abs(component) <= Number.EPSILON)
    ) {
      if (event.phase === "commit") {
        this.dragDuplicateBase = null;
        this.renderer?.setDocument(
          this.session.document,
          this.session.selection,
        );
      }
      return;
    }
    try {
      if (event.duplicate) {
        this.dragDuplicateBase ??=
          this.session.createObjectDuplicationCandidate(
            event.selection,
            createSequentialIdFactory(`tea-drag-copy-${crypto.randomUUID()}`),
          );
        if (!this.dragDuplicateBase) return;
        const candidate = this.session.translateObjectDuplicationCandidate(
          this.dragDuplicateBase,
          event.delta,
          this.textureLock,
        );
        if (event.phase === "preview") {
          this.renderer?.setPreviewDocument(
            candidate.document,
            candidate.selectionAfter,
            [
              ...selectedBrushIds(candidate.selectionAfter),
              ...selectedPointEntityIds(candidate.selectionAfter),
            ],
          );
        } else {
          this.session.commitDocumentCandidate(candidate);
          this.dragDuplicateBase = null;
        }
        return;
      }
      const candidate = this.session.createObjectTranslationCandidate(
        event.selection,
        event.delta,
        this.textureLock,
      );
      if (!candidate) return;
      if (event.phase === "preview") {
        this.renderer?.setPreviewDocument(candidate.document, event.selection, [
          ...selectedBrushIds(event.selection),
          ...selectedPointEntityIds(event.selection),
        ]);
      } else {
        this.session.commitDocumentCandidate(candidate);
      }
    } catch (error) {
      this.dragDuplicateBase = null;
      this.renderer?.setDocument(this.session.document, this.session.selection);
      this.setStatus(errorMessage(error));
    }
  }

  private showViewportContextMenu(event: EditorViewportContextMenuEvent): void {
    this.latestPointer = event.pointer;
    const hit = event.hit;
    const underCursor = [];
    if (hit?.brushId) {
      underCursor.push({
        label: "Select brush",
        run: () =>
          this.handleViewportPick(
            { brushId: hit.brushId! },
            { additive: false, expansion: "single" },
          ),
      });
      if (hit.faceId) {
        const face = { brushId: hit.brushId, faceId: hit.faceId };
        underCursor.push(
          {
            label: "Select face",
            run: () => this.session.selectFace(face),
          },
          {
            label: "Select all brush faces",
            run: () =>
              this.session.selectBrushFaces(hit.brushId!, false, hit.faceId!),
          },
          {
            label: "Select coplanar faces",
            run: () => this.session.selectConnectedCoplanarFaces(face),
          },
          {
            label: "Copy face attributes",
            run: async () => {
              this.session.selectFace(face);
              await this.clipboard.copy();
            },
          },
          {
            label: "Paste face attributes here",
            disabled: !this.canEdit(),
            run: async () => {
              this.session.selectFace(face);
              await this.clipboard.paste("original");
            },
          },
        );
        const material = findBrush(
          this.session.document,
          hit.brushId,
        )?.faces.find((candidate) => candidate.id === hit.faceId)?.material;
        if (material) {
          underCursor.push({
            label: `Show ${material} in materials`,
            run: () => this.activateMaterial(material),
          });
        }
      }
    } else if (hit?.entityId) {
      underCursor.push({
        label: "Select point entity",
        run: () =>
          this.handleViewportPick(hit, {
            additive: false,
            expansion: "single",
          }),
      });
    }

    const selection = this.session.selection;
    const hasObject =
      selectedBrushIds(selection).length > 0 ||
      selectedPointEntityIds(selection).length > 0;
    const objectDisabled = !hasObject || !this.canEdit();
    const hideDisabled = this.hostedMap !== null || !hasObject;

    this.contextMenu = {
      visible: true,
      x: event.clientX,
      y: event.clientY,
      returnFocus: this.mounted?.canvases[event.viewport],
      sections: [
        { label: "Under cursor", actions: underCursor },
        {
          label: "Selection",
          actions: [
            {
              label: "Focus selection",
              disabled: !selection || !this.renderer,
              run: () => this.focusSelection(),
            },
            {
              label: "Copy selection",
              disabled: !selection,
              run: () => this.copySelection(),
            },
            {
              label: "Duplicate selection",
              disabled: objectDisabled,
              run: () => this.duplicateSelection(),
            },
            {
              label: "Hide selection",
              disabled: hideDisabled,
              run: () => this.hideSelection(),
            },
            {
              label: "Isolate selection",
              disabled: hideDisabled,
              run: () => this.isolateSelection(),
            },
            {
              label: "Delete selection",
              disabled: objectDisabled,
              run: () => this.deleteSelection(),
            },
            {
              label: "Show all hidden",
              disabled: this.hostedMap !== null || !this.session.canShowAll,
              run: () => this.showAllSelection(),
            },
          ],
        },
        {
          label: "Create here",
          actions: [
            {
              label: "Paste here",
              disabled: !this.canEdit(),
              run: () => this.clipboard.paste("pointer"),
            },
            {
              label: `Place ${this.entityPointClassname.trim() || "point entity"} here`,
              disabled:
                !event.pointEntityOrigin || !this.entityPointClassname.trim(),
              run: () =>
                this.handlePointEntityPlace({
                  viewport: event.viewport,
                  origin: event.pointEntityOrigin!,
                }),
            },
          ],
        },
      ],
    };
    this.notify();
  }

  public hideContextMenu(restoreFocus = false): void {
    if (!this.contextMenu.visible) return;
    const target = restoreFocus ? this.contextMenu.returnFocus : undefined;
    this.contextMenu = { visible: false, x: 0, y: 0, sections: [] };
    this.notify();
    target?.focus();
  }

  public async runContextAction(
    run: () => void | Promise<void>,
  ): Promise<void> {
    this.hideContextMenu(true);
    try {
      await run();
    } catch (error) {
      this.setStatus(errorMessage(error));
    }
  }

  private syncMaterialBrowserCatalog(): void {
    const materials = this.currentMaterials();
    this.renderer?.setMaterials(materials);
    this.materialBrowserRevision++;
    if (
      materials.length > 0 &&
      !materials.some(
        (material) =>
          material.name.toLowerCase() ===
          this.materialBrowserCurrent.toLowerCase(),
      )
    ) {
      this.materialBrowserCurrent =
        materials.find((material) => material.name === "DEV_FLOOR")?.name ??
        materials[0]!.name;
    }
    this.geometryMaterial = this.materialBrowserCurrent;
    this.faceMaterialDraft = this.materialBrowserCurrent;
  }

  // Standalone resources
  private applyStandaloneResources(
    resources: StandaloneResources,
    message = "",
  ): void {
    this.standaloneResources = resources;
    this.standaloneResourceGeneration++;
    this.standaloneMessage = message;
    this.syncMaterialBrowserCatalog();
    this.notify();
  }

  private async restoreStandaloneResources(): Promise<void> {
    this.applyStandaloneResources(emptyStandaloneResources());
    if (this.hostedMap) return;
    const generation = this.standaloneResourceGeneration;
    const id = this.documentId;
    const game = this.activeGame();
    this.standaloneResourcesLoading = true;
    this.standaloneMessage = "Loading map resources…";
    this.notify();
    try {
      const resources = await loadStandaloneResources(id, game);
      if (
        generation !== this.standaloneResourceGeneration ||
        id !== this.documentId ||
        game !== this.activeGame() ||
        this.hostedMap
      )
        return;
      this.standaloneResourcesLoading = false;
      this.applyStandaloneResources(resources);
    } catch (error) {
      if (generation === this.standaloneResourceGeneration) {
        this.standaloneResourcesLoading = false;
        this.standaloneMessage = `Could not restore resources: ${errorMessage(error)}`;
        this.notify();
      }
    }
  }

  public async importStandaloneWads(files: readonly File[]): Promise<void> {
    if (this.hostedMap || files.length === 0 || this.standaloneResourcesLoading)
      return;
    const id = this.documentId;
    const game = this.activeGame();
    const generation = this.standaloneResourceGeneration;
    try {
      let next = this.standaloneResources;
      for (const file of files) {
        next = addStandaloneWad(
          next,
          { name: file.name, data: await file.arrayBuffer() },
          game,
        );
      }
      if (
        generation !== this.standaloneResourceGeneration ||
        id !== this.documentId ||
        game !== this.activeGame() ||
        this.hostedMap
      )
        return;
      await saveStandaloneResources(id, game, next);
      if (
        generation !== this.standaloneResourceGeneration ||
        id !== this.documentId ||
        game !== this.activeGame() ||
        this.hostedMap
      )
        return;
      this.applyStandaloneResources(
        next,
        `${files.length} WAD${files.length === 1 ? "" : "s"} imported`,
      );
      this.scheduleDraftSave();
    } catch (error) {
      this.standaloneMessage = errorMessage(error);
      this.notify();
    }
  }

  public async importStandalonePalette(file: File): Promise<void> {
    if (this.hostedMap || this.standaloneResourcesLoading) return;
    const id = this.documentId;
    const game = this.activeGame();
    const generation = this.standaloneResourceGeneration;
    try {
      const next = setStandalonePalette(
        this.standaloneResources,
        new Uint8Array(await file.arrayBuffer()),
        game,
      );
      if (
        generation !== this.standaloneResourceGeneration ||
        id !== this.documentId ||
        game !== this.activeGame() ||
        this.hostedMap
      )
        return;
      await saveStandaloneResources(id, game, next);
      if (
        generation !== this.standaloneResourceGeneration ||
        id !== this.documentId ||
        game !== this.activeGame() ||
        this.hostedMap
      )
        return;
      this.applyStandaloneResources(next, `${file.name} palette loaded`);
      this.scheduleDraftSave();
    } catch (error) {
      this.standaloneMessage = errorMessage(error);
      this.notify();
    }
  }

  public async clearStandaloneResources(): Promise<void> {
    if (this.hostedMap || this.standaloneResourcesLoading) return;
    const id = this.documentId;
    const game = this.activeGame();
    const generation = this.standaloneResourceGeneration;
    const next = emptyStandaloneResources();
    try {
      await saveStandaloneResources(id, game, next);
      if (
        generation === this.standaloneResourceGeneration &&
        id === this.documentId &&
        game === this.activeGame() &&
        !this.hostedMap
      ) {
        this.applyStandaloneResources(next, "Resources cleared");
      }
    } catch (error) {
      this.standaloneMessage = errorMessage(error);
      this.notify();
    }
  }

  private refreshResourceCatalog(): void {
    const resources = this.hostedResources;
    this.renderer?.setEntityDefinitions(resources?.definitions);
    this.syncMaterialBrowserCatalog();
    this.renderer?.setSprites(resources?.sprites ?? []);
    this.renderer?.setEntityPlacementBounds(
      pointEntityDefinition(
        this.entityPointClassname.trim(),
        resources?.definitions,
      ).bounds,
    );
    this.materialChoices = (resources?.materials ?? []).map(
      (material) => material.name,
    );
    const definitions = resources?.definitions.all() ?? [];
    this.pointClasses = definitions
      .filter((definition) => definition.kind === "point")
      .map(({ classname, label }) => ({ classname, label }));
    this.brushClasses = definitions
      .filter((definition) => definition.kind === "brush")
      .map(({ classname, label }) => ({ classname, label }));

    if (resources) {
      const messages =
        resources.definitionDiagnostics.length +
        resources.materialDiagnostics.length +
        resources.spriteDiagnostics.length;
      this.resourceInfo = `${resources.definitions.all().length} entity classes · ${resources.materials.length} textures · ${resources.sprites.length} sprites${messages ? ` · ${messages} resource ${messages === 1 ? "message" : "messages"}` : ""}`;
      this.resourceDiagnostics = [
        ...resources.definitionDiagnostics.map(
          (diagnostic) =>
            `${diagnostic.severity}: ${diagnostic.sourcePath ?? "Definitions"}: ${diagnostic.message}`,
        ),
        ...resources.materialDiagnostics,
        ...resources.spriteDiagnostics,
      ];
    } else {
      this.resourceInfo = "";
      this.resourceDiagnostics = [];
    }
    this.refreshSelection();
  }

  private resetResourceContext(): void {
    this.refreshResourceCatalog();
    this.resourceInfo = "";
    this.resourceDiagnostics = [];
    this.refreshSelection();
  }

  // Hosted Projects, Maps, Collaboration, Resources, Access, Builds, Source Dialog
  private renderPresence(): void {
    const overlays: EditorRemotePresenceOverlay[] = this.remoteParticipants.map(
      (participant) => {
        const preview = participant.preview;
        let document = this.session.document;
        if (preview) {
          const operation = {
            schemaVersion: COLLABORATION_SCHEMA_VERSION,
            operationId: `preview:${participant.actorId}:${preview.interactionId}:${preview.sequence}`,
            transactionId: preview.interactionId,
            actorId: participant.actorId,
            baseMapVersion: preview.baseMapVersion,
            label: "Remote preview",
            edits: preview.edits,
          };
          const result = applyCollaborationOperation(document, operation);
          if (result.status === "applied") document = result.document;
        }
        return {
          actorId: participant.actorId,
          color:
            COLLABORATOR_RGB[participant.color ?? ""] ?? COLLABORATOR_RGB.cyan!,
          document,
          selectedObjectIds: participant.selectedObjectIds ?? [],
          previewObjectIds: (preview?.edits ?? []).map((edit) =>
            edit.kind === "insert-entity"
              ? edit.entity.id
              : edit.kind === "insert-brush"
                ? edit.brush.id
                : edit.kind === "replace-entity-properties" ||
                    edit.kind === "delete-entity"
                  ? edit.entityId
                  : edit.brushId,
          ),
          ...(participant.pointer ? { pointer: participant.pointer } : {}),
        };
      },
    );
    this.renderer?.setRemotePresence(overlays);
    this.scheduleRender();
    this.notify();
  }

  private setHostedUrl(mapId: string | null): void {
    if (typeof location === "undefined") return;
    const url = new URL(location.href);
    if (mapId) url.searchParams.set("hostedMap", mapId);
    else url.searchParams.delete("hostedMap");
    history.replaceState(null, "", url);
  }

  private leaveHostedMap(): void {
    if (!this.hostedMap) return;
    this.closeHostedSourceDialog();
    this.hostedGeneration += 1;
    this.hostedConnection?.close();
    this.hostedConnection = null;
    this.hostedConnectionState = null;
    this.hostedMap = null;
    this.mapWatcher?.close();
    this.mapWatcher = null;
    this.hostedResourceGeneration += 1;
    this.hostedResourceAbort?.abort();
    this.hostedResourceAbort = null;
    this.hostedResources = null;
    this.refreshResourceCatalog();
    this.remoteParticipants = [];
    this.hostedPicker = {
      ...this.hostedPicker,
      viewingHosted: false,
      builds: [],
      buildCapability: null,
    };
    this.setHostedUrl(null);
    this.renderPresence();
  }

  private async refreshHostedResources(map: HostedMapLaunch): Promise<void> {
    this.hostedResourceAbort?.abort();
    const abort = new AbortController();
    this.hostedResourceAbort = abort;
    const generation = ++this.hostedResourceGeneration;
    this.resourceInfo = "Loading hosted project resources";
    this.notify();
    try {
      const resources = await loadHostedEditorResources(
        map.projectId,
        map.game,
        fetch,
        abort.signal,
      );
      if (
        generation !== this.hostedResourceGeneration ||
        this.hostedMap?.id !== map.id
      )
        return;
      this.hostedResources = resources;
      this.refreshResourceCatalog();
    } catch (error) {
      if (generation !== this.hostedResourceGeneration || abort.signal.aborted)
        return;
      this.resourceInfo = `Could not load hosted resources: ${errorMessage(error)}`;
      this.notify();
    }
  }

  private hasOtherOpenTopbarMenu(): boolean {
    if (typeof document === "undefined") return false;
    return [
      ...document.querySelectorAll<HTMLDetailsElement>(
        ".editor-header > details[name='editor-topbar']",
      ),
    ].some((menu) => menu.id !== "hosted-editor-picker" && menu.open);
  }

  public async openHostedMap(
    map: HostedMapLaunch,
    options?: { readonly openPicker?: boolean },
  ): Promise<boolean> {
    if (!(await this.mayReplaceMap())) return false;
    this.leaveHostedMap();
    this.persistDraft();
    this.openedFile = null;
    this.openedFingerprint = null;
    this.resetResourceContext();
    this.localGame = map.game;
    this.mapName = `${map.slug}.map`;
    this.savedSource = map.source;
    this.hostedMap = map;
    if (this.hasOtherOpenTopbarMenu()) {
      this.hostedPickerOpen = false;
    } else if (options?.openPicker !== false) {
      this.hostedPickerOpen = true;
    }
    this.hostedConnectionState =
      map.role === "viewer" ? "viewing" : "connecting";
    this.hostedPicker = {
      ...this.hostedPicker,
      viewingHosted: true,
      copied: false,
    };
    this.setMap(map.document);
    void this.refreshHostedResources(map);
    void this.refreshHostedBuilds(map.id);
    this.startMapWatch(map.id);
    this.setHostedUrl(map.id);
    this.renderPresence();
    if (map.role === "viewer") return true;

    const generation = ++this.hostedGeneration;
    try {
      const connection = await connectHostedEditor(map, this.session, {
        update: (document, text, mapVersion) => {
          if (generation !== this.hostedGeneration || !this.hostedMap) return;
          this.hostedMap = {
            ...this.hostedMap,
            document,
            source: text,
            mapVersion,
          };
          this.workingSource = text;
          this.refreshStatusText();
          this.notify();
        },
        status: (message) => {
          if (generation === this.hostedGeneration) this.setStatus(message);
        },
        connection: (state) => {
          if (generation !== this.hostedGeneration) return;
          this.hostedConnectionState = state;
          if (state !== "connected") this.remoteParticipants = [];
          else if (this.hostedMap && this.hostedConnection) {
            this.refreshStatusText();
          }
          this.renderPresence();
        },
        presence: (participants) => {
          if (generation !== this.hostedGeneration) return;
          this.remoteParticipants = participants;
          this.renderPresence();
        },
        history: () => {
          if (generation === this.hostedGeneration) this.refreshSelection();
        },
        detached: (copy) => {
          if (generation === this.hostedGeneration)
            void this.openDetachedCopy(copy);
        },
        failure: (error) => {
          if (generation !== this.hostedGeneration) return;
          this.setStatus(errorMessage(error));
          void this.makeLocalCopy();
        },
      });
      if (generation !== this.hostedGeneration) {
        connection?.close();
        return false;
      }
      this.hostedConnection = connection;
      if (!connection) {
        this.hostedConnectionState = "disconnected";
        this.activateViewportTool("select");
      }
      this.renderPresence();
      this.refreshStatusText();
      this.notify();
    } catch (error) {
      this.hostedConnectionState = "disconnected";
      this.renderPresence();
      this.setStatus(errorMessage(error));
    }
    return true;
  }

  private async openDetachedCopy(
    copy: {
      documentKey: string;
      document: MapDocument;
      source: MapSourceState;
      fileName: string;
      profile: MapsGameProfile;
    },
    recovery?: EditorVersion | null,
  ): Promise<void> {
    const parsed = recovery ? parseMapSource(recovery.committedSource) : null;
    this.leaveHostedMap();
    this.openedFile = null;
    this.openedFingerprint = null;
    this.resetResourceContext();
    this.localGame = recovery?.game ?? copy.profile;
    this.documentId = copy.documentKey;
    this.mapName = recovery?.fileName ?? copy.fileName;
    this.savedSource = "";
    this.setMap(
      recovery?.document ?? copy.document,
      recovery?.sourceState ?? parsed?.source ?? copy.source,
    );
    this.workingSource = recovery?.workingSource ?? this.sourcePreview();
    this.persistDraft();
    this.setStatus(
      `Local recovery copy ${this.mapName} · save to a file when ready`,
    );
  }

  public async openDetachedCopyAfterConfirmation(
    copy: DetachedHostedMap,
  ): Promise<boolean> {
    const recovery = await latestEditorVersion(copy.documentKey).catch(
      () => null,
    );
    if (!(await this.mayReplaceMap())) return false;
    this.persistDraft();
    await this.openDetachedCopy(copy, recovery);
    await this.saveQueue;
    return true;
  }

  public makeLocalCopy(): Promise<void> {
    if (this.localCopyRequest) return this.localCopyRequest;
    const map = this.hostedMap;
    if (!map) return Promise.resolve();
    const generation = this.hostedGeneration;
    const request = (async () => {
      try {
        const detached = await new IndexedDbCollaborationOutbox().detach(
          map.id,
          "Opened an independent local copy",
          Date.now(),
        );
        if (
          this.hostedGeneration !== generation ||
          this.hostedMap?.id !== map.id
        )
          return;
        if (detached) {
          await this.openDetachedCopy(detached);
          return;
        }
        this.localGame = map.game;
        this.leaveHostedMap();
        this.openedFile = null;
        this.openedFingerprint = null;
        this.resetResourceContext();
        this.documentId = crypto.randomUUID();
        this.savedSource = serializeMap(map.document);
        const sourceState = rebaseMapSource(map.document, map.source);
        this.setMap(map.document, sourceState);
        this.scheduleDraftSave();
        this.setStatus(`Local copy of ${map.name} · save to a file when ready`);
      } finally {
        this.localCopyRequest = null;
      }
    })();
    this.localCopyRequest = request;
    return request;
  }

  private async loadHostedSession(): Promise<void> {
    const initial = new URL(location.href).searchParams;
    const initialMap = initial.get("hostedMap");
    const initialProject = initial.get("hostedProject");
    try {
      const session = await createWorldviewRpc().session();
      if (this.disposed) return;
      const signedIn = Boolean(session.user);
      this.hostedPicker = { ...this.hostedPicker, signedIn };
      if (!session.user) {
        this.hostedPicker = {
          ...this.hostedPicker,
          status: "Sign in to inspect hosted maps",
        };
        this.notify();
        return;
      }
      const projects = await createWorldviewRpc().listProjects();
      if (this.disposed) return;
      this.hostedPicker = { ...this.hostedPicker, projects };
      if (!projects.length) {
        this.hostedPicker = {
          ...this.hostedPicker,
          status: "No hosted projects are available",
        };
        this.notify();
        return;
      }
      if (initialMap) {
        try {
          const map = await createWorldviewRpc().getMap(initialMap);
          if (initialProject && map.projectId !== initialProject) {
            this.hostedPicker = {
              ...this.hostedPicker,
              status: "Hosted map does not belong to this project",
            };
            this.notify();
            return;
          }
          if (projects.some((item) => item.id === map.projectId)) {
            await this.loadHostedProject(map.projectId, map.id);
            if (this.hostedPicker.project?.id === map.projectId) {
              await this.openSelectedHostedMap(map.id, map, {
                openPicker: false,
              });
            }
            return;
          }
          this.hostedPicker = {
            ...this.hostedPicker,
            status: "Hosted map is not in an available project",
          };
          this.notify();
        } catch (cause) {
          this.hostedPicker = {
            ...this.hostedPicker,
            status: errorMessage(cause),
          };
          this.notify();
        }
      }
      await this.loadHostedProject(
        initialProject && projects.some((item) => item.id === initialProject)
          ? initialProject
          : projects[0]!.id,
      );
    } catch (cause) {
      if (!this.disposed) {
        this.hostedPicker = {
          ...this.hostedPicker,
          status: errorMessage(cause),
        };
        this.notify();
      }
    }
  }

  public async loadHostedProject(
    nextId: string,
    selectedMap?: string,
  ): Promise<void> {
    const request = ++this.pickerRequestVersion;
    this.projectWatcher?.close();
    this.projectWatcher = null;
    this.hostedPicker = {
      ...this.hostedPicker,
      projectId: nextId,
      project: null,
      mapId: "",
      loadingProject: true,
      status: "Loading project maps",
    };
    this.notify();
    try {
      const loaded = await createWorldviewRpc().getProject(nextId);
      if (request !== this.pickerRequestVersion || this.disposed) return;
      const mapId =
        selectedMap && loaded.maps.some((map) => map.id === selectedMap)
          ? selectedMap
          : (loaded.maps[0]?.id ?? "");
      this.hostedPicker = {
        ...this.hostedPicker,
        project: loaded,
        mapFormat: "valve-220",
        mapId,
        status: mapId
          ? "Choose a map to inspect"
          : "This project has no maps yet",
      };
      this.notify();
      void this.refreshHostedProjectResources(loaded);
      void this.selectHostedAccessProject(
        loaded.role === "owner" ? loaded.id : null,
      );
      this.startProjectWatch(loaded.id);
    } catch (cause) {
      if (request !== this.pickerRequestVersion || this.disposed) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        status: errorMessage(cause),
      };
    } finally {
      if (request === this.pickerRequestVersion && !this.disposed) {
        this.hostedPicker = { ...this.hostedPicker, loadingProject: false };
        this.notify();
      }
    }
  }

  private startProjectWatch(projectId: string): void {
    this.projectWatcher?.close();
    if (typeof WebSocket === "undefined") return;
    this.projectWatcher = watchProject(projectId, (live) => {
      if (!live || this.disposed || this.hostedPicker.project?.id !== projectId)
        return;
      const maps = live.project.maps;
      const mapId = maps.some((m) => m.id === this.hostedPicker.mapId)
        ? this.hostedPicker.mapId
        : (maps[0]?.id ?? "");
      this.hostedPicker = {
        ...this.hostedPicker,
        project: live.project,
        mapId,
      };
      this.notify();
    });
  }

  private startMapWatch(mapId: string): void {
    this.mapWatcher?.close();
    if (typeof WebSocket === "undefined") return;
    this.mapWatcher = watchMap(mapId, (live) => {
      if (!live || this.disposed || this.hostedMap?.id !== mapId) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        builds: live.builds,
      };
      this.notify();
    });
  }

  private async refreshHostedBuilds(mapId: string): Promise<void> {
    try {
      const result = await createWorldviewRpc().listBuilds(mapId);
      if (this.disposed || this.hostedMap?.id !== mapId) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        builds: result.builds,
        buildCapability: result.capability,
      };
      this.notify();
    } catch {
      // Ignore build list errors when map closes or unauthenticated.
    }
  }

  public async startHostedBuild(
    quality: "preview" | "final" = "preview",
  ): Promise<void> {
    const map = this.hostedMap;
    if (!map || this.hostedPicker.startingBuild) return;
    this.hostedPicker = { ...this.hostedPicker, startingBuild: true };
    this.notify();
    try {
      const build = await createWorldviewRpc().startBuild(map.id, {
        quality,
        expectedMapVersion: map.mapVersion,
      });
      this.hostedPicker = {
        ...this.hostedPicker,
        builds: [
          build,
          ...this.hostedPicker.builds.filter((b) => b.id !== build.id),
        ],
      };
      this.setStatus(`Started ${quality} build for ${map.name}`);
    } catch (cause) {
      this.setStatus(errorMessage(cause));
    } finally {
      this.hostedPicker = { ...this.hostedPicker, startingBuild: false };
      this.notify();
    }
  }

  public setHostedMapId(mapId: string): void {
    this.hostedPicker = { ...this.hostedPicker, mapId };
    this.notify();
  }

  public setHostedMapFormat(mapFormat: "valve-220" | "quake"): void {
    this.hostedPicker = { ...this.hostedPicker, mapFormat };
    this.notify();
  }

  public async openSelectedHostedMap(
    nextId = this.hostedPicker.mapId,
    snapshot?: HostedMapLaunch,
    options?: { readonly openPicker?: boolean },
  ): Promise<void> {
    if (!nextId || this.hostedPicker.openingMap) return;
    this.hostedPicker = {
      ...this.hostedPicker,
      openingMap: true,
      status: "Opening hosted map",
    };
    this.notify();
    try {
      const map = snapshot ?? (await createWorldviewRpc().getMap(nextId));
      const opened = await this.openHostedMap(map, options);
      this.hostedPicker = {
        ...this.hostedPicker,
        status: opened
          ? `${map.projectName} / ${map.name} opened`
          : "Opening hosted map was cancelled",
      };
    } catch (cause) {
      this.hostedPicker = {
        ...this.hostedPicker,
        status: errorMessage(cause),
      };
    } finally {
      this.hostedPicker = { ...this.hostedPicker, openingMap: false };
      this.notify();
    }
  }

  public async createHostedProjectFromForm(
    name: string,
    game: string,
  ): Promise<boolean> {
    if (this.hostedPicker.creatingProject) return false;
    this.hostedPicker = {
      ...this.hostedPicker,
      creatingProject: true,
      status: "Creating hosted project",
    };
    this.notify();
    try {
      const created = await createHostedProject(name, game);
      this.hostedPicker = {
        ...this.hostedPicker,
        projects: [...this.hostedPicker.projects, created],
      };
      await this.loadHostedProject(created.id);
      if (this.hostedPicker.project?.id === created.id) {
        this.hostedPicker = {
          ...this.hostedPicker,
          status: `Created ${created.name}`,
        };
      }
      return true;
    } catch (cause) {
      this.hostedPicker = {
        ...this.hostedPicker,
        status: errorMessage(cause),
      };
      return false;
    } finally {
      this.hostedPicker = { ...this.hostedPicker, creatingProject: false };
      this.notify();
    }
  }

  public async createHostedMapFromForm(
    name: string,
    file: File | null,
  ): Promise<boolean> {
    const selected = this.hostedPicker.project;
    if (
      !selected ||
      selected.id !== this.hostedPicker.projectId ||
      this.hostedPicker.creatingMap
    )
      return false;
    this.hostedPicker = {
      ...this.hostedPicker,
      creatingMap: true,
      status: "Creating hosted map",
    };
    this.notify();
    try {
      const created = await createHostedMap(
        selected.id,
        selected.game,
        name,
        this.hostedPicker.mapFormat,
        file,
      );
      this.hostedPicker = { ...this.hostedPicker, mapFormat: "valve-220" };
      await this.loadHostedProject(selected.id, created.id);
      if (this.hostedPicker.project?.id === selected.id) {
        await this.openSelectedHostedMap(created.id);
      }
      return true;
    } catch (cause) {
      this.hostedPicker = {
        ...this.hostedPicker,
        status: errorMessage(cause),
      };
      return false;
    } finally {
      this.hostedPicker = { ...this.hostedPicker, creatingMap: false };
      this.notify();
    }
  }

  public async compareSelectedHostedMap(): Promise<void> {
    const mapId = this.hostedPicker.mapId;
    if (!mapId || this.hostedMap || this.hostedPicker.comparing) return;
    this.hostedPicker = {
      ...this.hostedPicker,
      comparing: true,
      status: "Loading hosted source for comparison",
    };
    this.notify();
    try {
      const map = await createWorldviewRpc().getMap(mapId);
      this.compareDialog = {
        open: true,
        localName: this.mapName,
        localSource: this.workingSource,
        hostedName: `${map.projectName} / ${map.name}`,
        hostedSource: map.source,
        hostedVersion: map.mapVersion,
      };
      this.hostedPicker = {
        ...this.hostedPicker,
        status: `Comparing with ${map.projectName} / ${map.name}`,
      };
    } catch (cause) {
      this.hostedPicker = {
        ...this.hostedPicker,
        status: errorMessage(cause),
      };
    } finally {
      this.hostedPicker = { ...this.hostedPicker, comparing: false };
      this.notify();
    }
  }

  public closeCompareDialog(): void {
    if (this.compareDialog) {
      this.compareDialog = { ...this.compareDialog, open: false };
      this.notify();
    }
  }

  public async makeLocalCopyFromPicker(): Promise<void> {
    if (!this.hostedMap || this.hostedPicker.copying) return;
    this.hostedPicker = { ...this.hostedPicker, copying: true };
    this.notify();
    try {
      await this.makeLocalCopy();
      this.hostedPicker = {
        ...this.hostedPicker,
        copied: true,
        status: "Independent local copy ready",
      };
    } catch (cause) {
      this.hostedPicker = {
        ...this.hostedPicker,
        status: errorMessage(cause),
      };
    } finally {
      this.hostedPicker = { ...this.hostedPicker, copying: false };
      this.notify();
    }
  }

  // Hosted Project Resources
  private async refreshHostedProjectResources(
    project: HostedProject,
  ): Promise<void> {
    const request = ++this.resourceVersion;
    this.hostedPicker = {
      ...this.hostedPicker,
      resources: {
        ...this.hostedPicker.resources,
        mounts: [],
        loaded: false,
        status: "Loading project resources",
      },
    };
    this.notify();
    try {
      const mounts = await listHostedResources(project.id);
      if (request !== this.resourceVersion || this.disposed) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        resources: {
          ...this.hostedPicker.resources,
          mounts,
          loaded: true,
          status: "",
        },
      };
    } catch (cause) {
      if (request !== this.resourceVersion || this.disposed) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        resources: {
          ...this.hostedPicker.resources,
          status: errorMessage(cause),
        },
      };
    }
    this.notify();
  }

  public async uploadHostedProjectResources(
    files: readonly File[],
    folder: boolean,
  ): Promise<boolean> {
    const selected = this.hostedPicker.project;
    if (
      !selected ||
      selected.role !== "owner" ||
      this.hostedPicker.resources.busy ||
      !files.length
    )
      return false;
    let uploads: ReturnType<typeof resourceUploads>;
    try {
      uploads = resourceUploads(files, folder);
    } catch (cause) {
      this.hostedPicker = {
        ...this.hostedPicker,
        resources: {
          ...this.hostedPicker.resources,
          status: errorMessage(cause),
        },
      };
      this.notify();
      return false;
    }
    const request = this.resourceVersion;
    this.hostedPicker = {
      ...this.hostedPicker,
      resources: { ...this.hostedPicker.resources, busy: true },
    };
    this.notify();
    try {
      for (const [index, item] of uploads.entries()) {
        this.hostedPicker = {
          ...this.hostedPicker,
          resources: {
            ...this.hostedPicker.resources,
            status: `Uploading ${index + 1} of ${uploads.length}: ${item.name}`,
          },
        };
        this.notify();
        await uploadHostedResource(selected.id, item);
      }
      if (this.hostedMap?.projectId === selected.id) {
        void this.refreshHostedResources(this.hostedMap);
      }
      if (request === this.resourceVersion) {
        await this.refreshHostedProjectResources(selected);
        this.hostedPicker = {
          ...this.hostedPicker,
          resources: {
            ...this.hostedPicker.resources,
            status: `${this.hostedPicker.resources.status} · uploaded ${uploads.length}`,
          },
        };
      }
      return true;
    } catch (cause) {
      if (request === this.resourceVersion) {
        this.hostedPicker = {
          ...this.hostedPicker,
          resources: {
            ...this.hostedPicker.resources,
            status: errorMessage(cause),
          },
        };
      }
      return false;
    } finally {
      if (request === this.resourceVersion && !this.disposed) {
        this.hostedPicker = {
          ...this.hostedPicker,
          resources: { ...this.hostedPicker.resources, busy: false },
        };
        this.notify();
      }
    }
  }

  public async removeHostedProjectResource(mountId: string): Promise<void> {
    const selected = this.hostedPicker.project;
    if (
      !selected ||
      selected.role !== "owner" ||
      this.hostedPicker.resources.busy
    )
      return;
    const request = this.resourceVersion;
    this.hostedPicker = {
      ...this.hostedPicker,
      resources: { ...this.hostedPicker.resources, busy: true },
    };
    this.notify();
    try {
      await removeHostedResource(selected.id, mountId);
      if (this.hostedMap?.projectId === selected.id) {
        void this.refreshHostedResources(this.hostedMap);
      }
      if (request === this.resourceVersion) {
        await this.refreshHostedProjectResources(selected);
      }
    } catch (cause) {
      if (request === this.resourceVersion) {
        this.hostedPicker = {
          ...this.hostedPicker,
          resources: {
            ...this.hostedPicker.resources,
            status: errorMessage(cause),
          },
        };
      }
    } finally {
      if (request === this.resourceVersion && !this.disposed) {
        this.hostedPicker = {
          ...this.hostedPicker,
          resources: { ...this.hostedPicker.resources, busy: false },
        };
        this.notify();
      }
    }
  }

  // Hosted Project Access
  private async selectHostedAccessProject(
    projectId: string | null,
  ): Promise<void> {
    const request = ++this.accessVersion;
    this.hostedPicker = {
      ...this.hostedPicker,
      access: {
        projectId,
        users: [],
        query: "",
        status: projectId ? "Loading project access" : "",
        pendingUserId: null,
        selectedRoles: new Map(),
      },
    };
    this.notify();
    if (!projectId) return;
    try {
      const users = await listHostedAccess(projectId);
      if (request !== this.accessVersion || this.disposed) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        access: { ...this.hostedPicker.access, users, status: "" },
      };
    } catch (cause) {
      if (request !== this.accessVersion || this.disposed) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        access: { ...this.hostedPicker.access, status: errorMessage(cause) },
      };
    }
    this.notify();
  }

  public setHostedAccessQuery(query: string): void {
    this.hostedPicker = {
      ...this.hostedPicker,
      access: { ...this.hostedPicker.access, query },
    };
    this.notify();
  }

  public setHostedAccessRoleSelection(
    userId: string,
    role: "editor" | "viewer",
  ): void {
    const next = new Map(this.hostedPicker.access.selectedRoles);
    next.set(userId, role);
    this.hostedPicker = {
      ...this.hostedPicker,
      access: { ...this.hostedPicker.access, selectedRoles: next },
    };
  }

  public async updateHostedMemberRole(
    userId: string,
    currentRole: string | null,
    remove: boolean,
  ): Promise<void> {
    const target = this.hostedPicker.access.projectId;
    if (!target || this.hostedPicker.access.pendingUserId) return;
    const request = this.accessVersion;
    this.hostedPicker = {
      ...this.hostedPicker,
      access: {
        ...this.hostedPicker.access,
        pendingUserId: userId,
        status: "Saving project access",
      },
    };
    this.notify();
    try {
      if (remove) await removeHostedAccess(target, userId);
      else {
        const chosen =
          this.hostedPicker.access.selectedRoles.get(userId) ??
          (currentRole === "viewer" ? "viewer" : "editor");
        await setHostedAccessRole(target, userId, chosen);
      }
      const users = await listHostedAccess(target);
      if (request !== this.accessVersion || this.disposed) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        access: {
          ...this.hostedPicker.access,
          users,
          selectedRoles: new Map(),
          status: "",
        },
      };
    } catch (cause) {
      if (request === this.accessVersion && !this.disposed) {
        this.hostedPicker = {
          ...this.hostedPicker,
          access: { ...this.hostedPicker.access, status: errorMessage(cause) },
        };
      }
    } finally {
      if (request === this.accessVersion && !this.disposed) {
        this.hostedPicker = {
          ...this.hostedPicker,
          access: { ...this.hostedPicker.access, pendingUserId: null },
        };
        this.notify();
      }
    }
  }

  // Detached copies
  private async refreshDetachedCopies(): Promise<void> {
    const request = ++this.detachedVersion;
    try {
      const copies = await new IndexedDbCollaborationOutbox().listDetached();
      if (request !== this.detachedVersion || this.disposed) return;
      const selectedId = copies.some(
        (copy) => copy.id === this.hostedPicker.detached.selectedId,
      )
        ? this.hostedPicker.detached.selectedId
        : (copies[0]?.id ?? "");
      this.hostedPicker = {
        ...this.hostedPicker,
        detached: {
          ...this.hostedPicker.detached,
          copies,
          selectedId,
          status: "",
        },
      };
    } catch {
      if (request !== this.detachedVersion || this.disposed) return;
      this.hostedPicker = {
        ...this.hostedPicker,
        detached: {
          ...this.hostedPicker.detached,
          status: "Local recovery copies are unavailable",
        },
      };
    }
    this.notify();
  }

  public setSelectedDetachedId(selectedId: string): void {
    this.hostedPicker = {
      ...this.hostedPicker,
      detached: { ...this.hostedPicker.detached, selectedId },
    };
    this.notify();
  }

  public async openSelectedDetachedCopy(): Promise<void> {
    const selectedId = this.hostedPicker.detached.selectedId;
    if (!selectedId || this.hostedPicker.detached.busy) return;
    this.hostedPicker = {
      ...this.hostedPicker,
      detached: { ...this.hostedPicker.detached, busy: true },
    };
    this.notify();
    try {
      const copy = await new IndexedDbCollaborationOutbox().loadDetached(
        selectedId,
      );
      if (copy) await this.openDetachedCopyAfterConfirmation(copy);
      else await this.refreshDetachedCopies();
    } catch (cause) {
      this.hostedPicker = {
        ...this.hostedPicker,
        detached: {
          ...this.hostedPicker.detached,
          status: errorMessage(cause),
        },
      };
    } finally {
      if (!this.disposed) {
        this.hostedPicker = {
          ...this.hostedPicker,
          detached: { ...this.hostedPicker.detached, busy: false },
        };
        this.notify();
      }
    }
  }

  // Hosted Source Replace Dialog
  private queueHostedSourceDraftSave(): Promise<void> {
    const current = this.hostedSourceDialog.baseline;
    if (!current) return this.hostedSourceDialog.saveQueue;
    const source = this.hostedSourceDialog.draft;
    this.hostedSourceDialog.saveQueue = this.hostedSourceDialog.saveQueue
      .catch(() => undefined)
      .then(() =>
        source === current.source
          ? clearHostedSourceDraft(current.id)
          : saveHostedSourceDraft({
              mapId: current.id,
              baseline: current,
              source,
              updatedAt: Date.now(),
            }),
      );
    return this.hostedSourceDialog.saveQueue;
  }

  private flushHostedSourceDraft(): Promise<void> {
    if (this.hostedSourceDialog.saveTimer !== null)
      clearTimeout(this.hostedSourceDialog.saveTimer);
    this.hostedSourceDialog.saveTimer = null;
    return this.queueHostedSourceDraftSave();
  }

  public async openHostedSourceDialog(): Promise<void> {
    const map = this.hostedMap;
    if (
      this.hostedSourceDialog.opening ||
      !map ||
      map.role === "viewer" ||
      !this.hostedConnection
    )
      return;
    this.hostedSourceDialog.opening = true;
    const request = ++this.hostedSourceDialog.generation;
    try {
      if (await this.hostedConnection.pending()) {
        throw new Error("Wait for live brush edits to finish syncing");
      }
      const loaded = await readHostedSource(map.id);
      if (
        request !== this.hostedSourceDialog.generation ||
        this.hostedMap?.id !== loaded.id
      )
        return;
      if (loaded.role === "viewer") {
        throw new Error("Editor access is required to replace hosted source");
      }
      await this.hostedSourceDialog.saveQueue.catch(() => undefined);
      const saved = await loadHostedSourceDraft(loaded.id).catch(() => null);
      if (
        request !== this.hostedSourceDialog.generation ||
        this.hostedMap?.id !== loaded.id
      )
        return;
      const baseline: HostedSourceBaseline = {
        id: loaded.id,
        projectId: loaded.projectId,
        format: loaded.format,
        mapVersion: loaded.mapVersion,
        sourceSha256: loaded.sourceSha256,
        source: loaded.source,
      };
      if (saved && saved.source !== loaded.source) {
        this.hostedSourceDialog = {
          ...this.hostedSourceDialog,
          open: true,
          baseline: saved.baseline,
          draft: saved.source,
          status:
            saved.baseline.sourceSha256 === loaded.sourceSha256
              ? "Recovered a source draft from this device"
              : "Hosted source changed since this draft began. Download it or discard it before retrying.",
        };
      } else {
        if (saved) void clearHostedSourceDraft(loaded.id);
        this.hostedSourceDialog = {
          ...this.hostedSourceDialog,
          open: true,
          baseline,
          draft: loaded.source,
          status: `Editing hosted version ${loaded.mapVersion}`,
        };
      }
      this.notify();
    } catch (cause) {
      this.setStatus(errorMessage(cause));
    } finally {
      this.hostedSourceDialog.opening = false;
      this.notify();
    }
  }

  public closeHostedSourceDialog(): void {
    this.hostedSourceDialog.generation++;
    void this.flushHostedSourceDraft().catch(() => {
      this.hostedSourceDialog = {
        ...this.hostedSourceDialog,
        status: "Could not save this draft on the device",
      };
      this.notify();
    });
    this.hostedSourceDialog = {
      ...this.hostedSourceDialog,
      open: false,
      baseline: null,
    };
    this.notify();
  }

  public setHostedSourceDraft(draft: string): void {
    this.hostedSourceDialog = { ...this.hostedSourceDialog, draft };
    this.notify();
    if (this.hostedSourceDialog.saveTimer !== null)
      clearTimeout(this.hostedSourceDialog.saveTimer);
    this.hostedSourceDialog.saveTimer = setTimeout(() => {
      this.hostedSourceDialog.saveTimer = null;
      void this.queueHostedSourceDraftSave().catch(() => {
        this.hostedSourceDialog = {
          ...this.hostedSourceDialog,
          status: "Could not save this draft on the device",
        };
        this.notify();
      });
    }, 250);
  }

  public async saveHostedSourceDialog(): Promise<void> {
    const current = this.hostedSourceDialog.baseline;
    if (
      !current ||
      !this.hostedMap ||
      this.hostedMap.id !== current.id ||
      this.hostedSourceDialog.busy
    )
      return;
    this.hostedSourceDialog = { ...this.hostedSourceDialog, busy: true };
    this.notify();
    try {
      let draftStored = true;
      try {
        await this.flushHostedSourceDraft();
      } catch {
        draftStored = false;
      }
      if (!this.hostedConnection || (await this.hostedConnection.pending())) {
        throw new Error("Wait for live brush edits to finish syncing");
      }
      const result = await replaceHostedSource(
        current,
        this.hostedSourceDialog.draft,
      );
      if (result.status === "conflict") {
        this.hostedSourceDialog = {
          ...this.hostedSourceDialog,
          status: draftStored
            ? `Hosted map changed to version ${result.mapVersion}. Your draft is saved on this device.`
            : `Hosted map changed to version ${result.mapVersion}. Download your draft; device storage is unavailable.`,
        };
        return;
      }
      let cleanupFailed = false;
      try {
        await this.hostedSourceDialog.saveQueue;
        await clearHostedSourceDraft(current.id);
      } catch {
        cleanupFailed = true;
      }
      this.hostedSourceDialog = {
        ...this.hostedSourceDialog,
        open: false,
        baseline: null,
      };
      this.setStatus(
        cleanupFailed
          ? "Hosted source saved; old local draft could not be cleared"
          : `Hosted source saved · v${result.map.mapVersion}. Refreshing live room…`,
      );
    } catch (cause) {
      this.hostedSourceDialog = {
        ...this.hostedSourceDialog,
        status: errorMessage(cause),
      };
    } finally {
      this.hostedSourceDialog = { ...this.hostedSourceDialog, busy: false };
      this.notify();
    }
  }

  public async reloadHostedSourceDialog(): Promise<void> {
    const current = this.hostedSourceDialog.baseline;
    if (!current || this.hostedSourceDialog.busy) return;
    this.hostedSourceDialog = { ...this.hostedSourceDialog, busy: true };
    this.notify();
    try {
      await this.flushHostedSourceDraft();
      const map = await readHostedSource(current.id);
      if (this.hostedMap?.id !== map.id) return;
      await clearHostedSourceDraft(map.id);
      this.hostedSourceDialog = {
        ...this.hostedSourceDialog,
        baseline: {
          id: map.id,
          projectId: map.projectId,
          format: map.format,
          mapVersion: map.mapVersion,
          sourceSha256: map.sourceSha256,
          source: map.source,
        },
        draft: map.source,
        status: `Editing hosted version ${map.mapVersion}`,
      };
    } catch (cause) {
      this.hostedSourceDialog = {
        ...this.hostedSourceDialog,
        status: errorMessage(cause),
      };
    } finally {
      this.hostedSourceDialog = { ...this.hostedSourceDialog, busy: false };
      this.notify();
    }
  }

  private handleUrlLaunches(): void {
    const detachedUrl = new URL(location.href);
    const launchDetachedMap = detachedUrl.searchParams.get("detachedMap");
    if (launchDetachedMap) {
      void (async () => {
        const copy = await new IndexedDbCollaborationOutbox().loadDetached(
          launchDetachedMap,
        );
        if (!copy)
          throw new Error("This recovery copy is unavailable on this device");
        if (!(await this.openDetachedCopyAfterConfirmation(copy))) return;
        detachedUrl.searchParams.delete("detachedMap");
        history.replaceState(null, "", detachedUrl);
      })().catch((error: unknown) => {
        this.setStatus(errorMessage(error));
      });
    }

    const newMapUrl = new URL(location.href);
    if (newMapUrl.searchParams.get("newMap") === "1") {
      const name = (newMapUrl.searchParams.get("name") ?? "").trim();
      const game = newMapUrl.searchParams.get("game");
      const format = newMapUrl.searchParams.get("format");
      if (
        !name ||
        name.length > 120 ||
        /[\\/:*?"<>|]/.test(name) ||
        Array.from(name).some((character) => character.charCodeAt(0) < 32) ||
        !isMapsGameProfile(game) ||
        !gameProfileSupportsFaceSyntax(mapsGameProfile(game), format)
      ) {
        this.setStatus("Choose a valid map name, game, and format");
      } else {
        void (async () => {
          if (!(await this.mayReplaceMap())) return;
          this.clearOpenedFile();
          this.localGame = game;
          this.mapName = name.toLowerCase().endsWith(".map")
            ? name
            : `${name}.map`;
          const document = { ...createEmptyDocument(), faceSyntax: format };
          this.savedSource = serializeMap(document);
          this.setMap(document);
          newMapUrl.search = "";
          history.replaceState(null, "", newMapUrl);
          this.setStatus(`Created ${this.mapName} · save to a file when ready`);
        })().catch((error: unknown) => {
          this.setStatus(errorMessage(error));
        });
      }
    }
  }

  // Computed helpers for UI views
  public viewDerived() {
    const selection = this.session.selection;
    const brushIds = selectedBrushIds(selection);
    const faceRefs = selectedFaceReferences(selection);
    const pointIds = selectedPointEntityIds(selection);
    const brushId = brushIds[0];
    const editing = this.canEdit();
    const hasObject = !!brushId || pointIds.length > 0;
    const owners = brushIds.map((id) =>
      this.session.document.entities.find((entity) =>
        entity.primitives.some((primitive) => primitive.id === id),
      ),
    );
    const faces = faceRefs.flatMap(({ brushId: ownerId, faceId }) => {
      const face = findBrush(this.session.document, ownerId)?.faces.find(
        (candidate) => candidate.id === faceId,
      );
      return face ? [face] : [];
    });
    const hasFaceSelection = brushIds.length > 0 || faces.length > 0;
    const faceBrush =
      brushIds.length === 1
        ? findBrush(this.session.document, brushIds[0]!)
        : selection?.brushId && selection.faceId
          ? findBrush(this.session.document, selection.brushId)
          : null;
    const materials = faces.length
      ? faces.map((face) => face.material)
      : brushIds.flatMap(
          (id) =>
            findBrush(this.session.document, id)?.faces.map(
              (face) => face.material,
            ) ?? [],
        );
    const sharedMaterial = materials.every((value) => value === materials[0]);
    const catalogMaterial = sharedMaterial
      ? this.currentMaterials().find(
          (material) =>
            material.name.toLowerCase() === materials[0]?.toLowerCase(),
        )
      : undefined;

    const projectionInput = (
      field: FaceTextureProjectionField,
    ): ProjectionInputState => {
      const values = faces.map((face) => {
        switch (field) {
          case "offset-u":
            return face.projection.offset[0];
          case "offset-v":
            return face.projection.offset[1];
          case "scale-u":
            return face.projection.scale[0];
          case "scale-v":
            return face.projection.scale[1];
          case "rotation":
            return face.projection.rotationDegrees;
        }
      });
      const common = values.every((value) => value === values[0]);
      return {
        value: common ? String(values[0] ?? "") : "",
        placeholder: common ? "" : "Mixed",
        disabled: faces.length === 0 || !editing,
      };
    };

    const semantics = mapsGameProfile(this.activeGame()).surfaceSemantics;
    const flagChoices = (
      field: "contents" | "flags",
      definitions: readonly SurfaceFlagDefinition[],
    ): {
      choices: SurfaceFlagChoice[];
      unknownLabel: string | null;
    } => {
      const values = faces.map((face) => face.surface[field] ?? 0);
      const choices = definitions.map((definition) => {
        const enabled = values.filter(
          (value) => ((value >>> 0) & definition.value) === definition.value,
        ).length;
        return {
          value: definition.value,
          label: definition.label,
          checked: enabled === values.length,
          indeterminate: enabled > 0 && enabled < values.length,
        };
      });
      const unknown = [
        ...new Set(
          values.map(
            (value) => decodeSurfaceFlags(value, definitions).unknownBits,
          ),
        ),
      ];
      const unknownLabel =
        unknown.length === 1 && unknown[0] === 0
          ? null
          : unknown.length > 1
            ? "Unknown bits: mixed"
            : `Unknown bits: 0x${(unknown[0] ?? 0).toString(16)}`;
      return { choices, unknownLabel };
    };
    const surfaceContents =
      semantics && faces.length > 0
        ? flagChoices("contents", semantics.contents)
        : { choices: [], unknownLabel: null };
    const surfaceFlags =
      semantics && faces.length > 0
        ? flagChoices("flags", semantics.flags)
        : { choices: [], unknownLabel: null };
    const surfaceValues = faces.map((face) => face.surface.value ?? 0);
    const surfaceCommon = surfaceValues.every(
      (value) => value === surfaceValues[0],
    );

    const undoLabel = this.hostedMap
      ? this.hostedConnection?.undoLabel()
      : this.session.undoLabel;
    const redoLabel = this.hostedMap
      ? this.hostedConnection?.redoLabel()
      : this.session.redoLabel;
    const hullHistory = this.renderer?.hullHistoryActive ?? false;
    const canUndo = hullHistory
      ? Boolean(this.renderer?.canUndoHull)
      : this.hostedMap
        ? Boolean(this.hostedConnection?.canUndo())
        : this.session.canUndo;
    const canRedo = hullHistory
      ? Boolean(this.renderer?.canRedoHull)
      : this.hostedMap
        ? Boolean(this.hostedConnection?.canRedo())
        : this.session.canRedo;

    const selectedGroup = selectedEditorGroup(this.session.document, selection);
    const uvReference = faceRefs.length === 1 ? faceRefs[0] : undefined;
    const propKey = this.entityPropertyKey.trim();
    const inspectedEntity = this.session.document.entities.find(
      (candidate) => candidate.id === this.inspectedEntityId,
    );

    return {
      editing,
      brushIds,
      faceRefs,
      pointIds,
      hasObject,
      objectDisabled: !hasObject || !editing,
      canUndo,
      canRedo,
      undoTitle: hullHistory
        ? "Undo hull point"
        : undoLabel
          ? `Undo ${undoLabel}`
          : "Undo",
      redoTitle: hullHistory
        ? "Redo hull point"
        : redoLabel
          ? `Redo ${redoLabel}`
          : "Redo",
      selectionBrushesEnabled:
        editing &&
        brushIds.length > 0 &&
        pointIds.length === 0 &&
        !selection?.faceId &&
        !selection?.groupId &&
        owners.every(
          (entity) =>
            entity &&
            (entity.properties.classname === "worldspawn" ||
              isEditorGroupEntity(entity) ||
              isEditorLayerEntity(entity)),
        ),
      makeStructuralDisabled:
        !brushId ||
        !editing ||
        owners.every(
          (entity) =>
            entity?.properties.classname?.toLowerCase() === "worldspawn",
        ),
      hasFaceSelection,
      faces,
      faceBrush,
      sharedMaterial,
      materialDisabled: !hasFaceSelection || !editing,
      projection: {
        "offset-u": projectionInput("offset-u"),
        "offset-v": projectionInput("offset-v"),
        "scale-u": projectionInput("scale-u"),
        "scale-v": projectionInput("scale-v"),
        rotation: projectionInput("rotation"),
      },
      widthPlaceholder: catalogMaterial
        ? String(catalogMaterial.logicalWidth ?? catalogMaterial.width)
        : "",
      heightPlaceholder: catalogMaterial
        ? String(catalogMaterial.logicalHeight ?? catalogMaterial.height)
        : "",
      surfaceVisible: Boolean(semantics && faces.length > 0),
      surfaceContents,
      surfaceFlags,
      surfaceValueLabel: semantics?.valueLabel ?? "Light value",
      surfaceValue: surfaceCommon ? String(surfaceValues[0] ?? 0) : "",
      surfaceValuePlaceholder: surfaceCommon ? "" : "Mixed",
      uvDisabled: !uvReference || !editing,
      savePropertyDisabled:
        !inspectedEntity || !editing || !propKey || propKey.startsWith("_tb_"),
      removePropertyDisabled:
        !inspectedEntity ||
        !editing ||
        !propKey ||
        propKey === "classname" ||
        propKey.startsWith("_tb_") ||
        !(propKey in inspectedEntity.properties),
      selectedGroup: selectedGroup
        ? {
            id: selectedGroup.id,
            name: selectedGroup.name,
            linked: Boolean(selectedGroup.linkedGroupId),
          }
        : null,
      layers: deriveEditorLayers(this.session.document),
      clipPointsLabel: this.clipPoints.length
        ? `${this.clipPoints.length} point${this.clipPoints.length === 1 ? "" : "s"}: ${this.clipPoints.map((point) => point.join(", ")).join(" · ")}`
        : "Place two or three points",
      clipApplyDisabled: !this.clipCandidate || !editing,
      clipResetDisabled: this.clipPoints.length === 0,
      hullPointsLabel: `${this.hullPointCount} point${this.hullPointCount === 1 ? "" : "s"}`,
      hullCreateDisabled:
        this.activeTool !== "hull" || !this.hullCandidate || !editing,
      hullDiscardDisabled:
        this.activeTool !== "hull" ||
        (this.hullPointCount === 0 &&
          !(this.renderer?.hullHistoryActive ?? false)),
    };
  }
}
