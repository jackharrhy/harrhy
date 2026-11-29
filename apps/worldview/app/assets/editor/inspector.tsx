import {
  deriveEntityLinks,
  EDITOR_ISSUE_TYPE_INFO,
  EDITOR_SPECIAL_BRUSH_FILTER_INFO,
  entityClassFiltersInDocument,
  findBrush,
  materialUsageInDocument,
  selectedBrushIds,
  selectedEntityIdsForLinks,
  selectedFaceReferences,
  visibleEntityLinks,
  type BrushClipMode,
  type EditorMaterial,
  type FaceTextureAlignmentOperation,
  type FaceTextureProjectionField,
  type SweepPath,
  type TransformAxis,
} from "@harrhy/maps-editor/core";
import { css, on, ref, type Handle } from "remix/component";
import { summarizeEditorDocument } from "../editor-document-summary.ts";
import type { ShapeFields } from "../editor-shapes.ts";
import type { SweepField } from "../editor-sweep.ts";
import type { EditorController } from "./controller.ts";

const INSPECTOR_TABS = ["map", "entity", "face"] as const;
const AXES = ["X", "Y", "Z"] as const;
const CLIP_MODES = [
  ["back", "Keep back"],
  ["split", "Split"],
  ["front", "Keep front"],
] as const satisfies readonly (readonly [BrushClipMode, string])[];
const PROJECTION_FIELDS = [
  { field: "offset-u", id: "texture-offset-u", label: "U offset", step: "1" },
  { field: "offset-v", id: "texture-offset-v", label: "V offset", step: "1" },
  { field: "scale-u", id: "texture-scale-u", label: "U scale", step: "0.25" },
  { field: "scale-v", id: "texture-scale-v", label: "V scale", step: "0.25" },
  {
    field: "rotation",
    id: "texture-rotation",
    label: "Rotation (°)",
    step: "15",
  },
] as const satisfies readonly {
  readonly field: FaceTextureProjectionField;
  readonly id: string;
  readonly label: string;
  readonly step: string;
}[];
const ALIGNMENT_OPERATIONS = [
  ["reset", "Reset face projection"],
  ["world", "Align to world axes"],
  ["flip-u", "Flip horizontally"],
  ["flip-v", "Flip vertically"],
  ["rotate-ccw", "Rotate 90° left"],
  ["rotate-cw", "Rotate 90° right"],
  ["align-edge", "Align to face edge"],
  ["justify-u-min", "Justify left"],
  ["justify-u-max", "Justify right"],
  ["justify-v-min", "Justify top"],
  ["justify-v-max", "Justify bottom"],
  ["fit-u", "Fit horizontally"],
  ["fit-v", "Fit vertically"],
  ["auto-fit", "Fit to face"],
] as const satisfies readonly (readonly [
  FaceTextureAlignmentOperation,
  string,
])[];

const MATERIAL_PAGE_SIZE = 90;
const MATERIAL_THUMBNAIL_SIZE = 72;

function drawThumbnail(canvas: HTMLCanvasElement, material: EditorMaterial) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const image = context.createImageData(
    MATERIAL_THUMBNAIL_SIZE,
    MATERIAL_THUMBNAIL_SIZE,
  );
  for (let y = 0; y < MATERIAL_THUMBNAIL_SIZE; y++) {
    for (let x = 0; x < MATERIAL_THUMBNAIL_SIZE; x++) {
      const sourceX = Math.min(
        material.width - 1,
        Math.floor((x * material.width) / MATERIAL_THUMBNAIL_SIZE),
      );
      const sourceY = Math.min(
        material.height - 1,
        Math.floor((y * material.height) / MATERIAL_THUMBNAIL_SIZE),
      );
      const source = (sourceY * material.width + sourceX) * 4;
      const target = (y * MATERIAL_THUMBNAIL_SIZE + x) * 4;
      image.data[target] = material.rgba[source]!;
      image.data[target + 1] = material.rgba[source + 1]!;
      image.data[target + 2] = material.rgba[source + 2]!;
      image.data[target + 3] = material.rgba[source + 3]!;
    }
  }
  context.putImageData(image, 0, 0);
}

function startInspectorResize(
  el: HTMLDivElement,
  controller: EditorController,
  pointerId: number,
) {
  el.setPointerCapture(pointerId);
  const move = (next: PointerEvent) =>
    controller.workspace.resizeAt("inspector", next.clientX, next.clientY);
  const finish = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", finish);
    el.removeEventListener("pointercancel", finish);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", finish);
  el.addEventListener("pointercancel", finish);
}

export function EditorInspector(
  handle: Handle<{
    readonly controller: EditorController;
    readonly onUvRef: (svg: SVGSVGElement) => void;
  }>,
) {
  let groupNameDraft = "Group";
  let previousGroupId: string | null | undefined;
  let layerNameDraft = "";
  let newLayerNameDraft = "Layer";
  let previousLayerSelection: string | null | undefined;
  let entityClassSearch = "";
  let referenceFileInput: HTMLInputElement | null = null;
  const propertyDrafts = new Map<string, string>();
  let lastInspectedEntityRevision = -1;
  let materialFilter = "";
  let materialSort = "name";
  let materialSource = "all";
  let materialUsedOnly = false;
  let materialReplaceSource = "";
  let materialReplaceTarget = "";
  let materialVisibleLimit = MATERIAL_PAGE_SIZE;
  let lastMaterialRevision = -1;
  const surfaceFlagInputs = new Map<string, HTMLInputElement>();
  const projectionDrafts = new Map<FaceTextureProjectionField, string>();
  let lastProjectionKey = "";

  return () => {
    const controller = handle.props.controller;
    const derived = controller.viewDerived();
    const ws = controller.workspace.state();
    const hydrated = controller.hydrated;
    const session = controller.session;

    if (session.document.revision !== lastInspectedEntityRevision) {
      lastInspectedEntityRevision = session.document.revision;
      propertyDrafts.clear();
    }

    const projectionKey = derived.faceRefs
      .map((r) => `${r.brushId}:${r.faceId}`)
      .join(",");
    if (projectionKey !== lastProjectionKey) {
      lastProjectionKey = projectionKey;
      projectionDrafts.clear();
    }

    if (controller.materialBrowserRevision !== lastMaterialRevision) {
      lastMaterialRevision = controller.materialBrowserRevision;
      materialVisibleLimit = MATERIAL_PAGE_SIZE;
    }

    const selectedGroup = derived.selectedGroup;
    if (
      selectedGroup &&
      (previousGroupId !== selectedGroup.id ||
        (typeof document !== "undefined" &&
          document.activeElement?.id !== "group-name"))
    ) {
      groupNameDraft = selectedGroup.name;
    }
    previousGroupId = selectedGroup?.id ?? null;

    const selectedLayer = derived.layers.find(
      (layer) => layer.id === controller.selectedLayerId,
    );
    if (
      previousLayerSelection !== controller.selectedLayerId ||
      (typeof document !== "undefined" &&
        document.activeElement?.id !== "layer-name")
    ) {
      layerNameDraft = selectedLayer?.name ?? "";
    }
    previousLayerSelection = controller.selectedLayerId;

    const customLayers = derived.layers.filter((layer) => layer.id !== null);
    const customLayerIndex = customLayers.findIndex(
      (layer) => layer.id === controller.selectedLayerId,
    );
    const customLayerSelected = controller.selectedLayerId != null;
    const layerPopulated =
      !!selectedLayer &&
      !selectedLayer.hidden &&
      !selectedLayer.locked &&
      selectedLayer.brushIds.length + selectedLayer.pointEntityIds.length > 0;

    const summary = summarizeEditorDocument(
      session.document,
      session.objectViewState,
    );

    const issues = session.issues;
    const activeIssueIds = new Set(issues.map(({ id }) => id));
    for (const id of controller.issueHiddenIds) {
      if (!activeIssueIds.has(id)) controller.issueHiddenIds.delete(id);
    }
    const issueErrors = issues.filter(
      ({ severity }) => severity === "error",
    ).length;
    const issueWarnings = issues.length - issueErrors;
    const visibleIssues = issues.filter(
      (issue) =>
        controller.issueEnabledTypes.has(issue.type) &&
        (controller.issueShowHidden ||
          !controller.issueHiddenIds.has(issue.id)),
    );

    const filters = session.viewFilters;
    const availableClasses = entityClassFiltersInDocument(session.document);
    const classTerms = entityClassSearch
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const filteredClasses = availableClasses.filter(({ classname }) =>
      classTerms.every((term) => classname.includes(term)),
    );
    const filteredIds = session.filteredObjectIds;
    const filteredHiddenCount =
      filteredIds.brushIds.length + filteredIds.entityIds.length;
    const links = deriveEntityLinks(session.document);
    const selectedLinkEntities = selectedEntityIdsForLinks(
      session.document,
      session.selection,
    );

    const shapeState = controller.shapeTool.state();
    const shapeCircular = ["arch", "cylinder", "cone", "uv-sphere"].includes(
      shapeState.fields.kind,
    );
    const sweepState = controller.sweepTool.state();
    const topologyState = controller.topologyTool.state();
    const transformState = controller.transformTool.state();
    const scenes = controller.references.scenes();

    // Material browser calculations
    const materials = controller.currentMaterials();
    const usages = materialUsageInDocument(session.document);
    const usageByName = new Map(
      usages.map((usage) => [usage.material.toLowerCase(), usage]),
    );
    const loadedNames = new Set(
      materials.map((material) => material.name.toLowerCase()),
    );
    const missingMaterials = usages.filter(
      (usage) => !loadedNames.has(usage.material.toLowerCase()),
    );
    const matSources = [
      ...new Set(
        materials.map((material) => material.sourceName).filter(Boolean),
      ),
    ].toSorted();
    if (!matSources.includes(materialSource)) materialSource = "all";
    const matTokens = materialFilter
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const visibleMaterials = materials
      .filter((material) => {
        const name = material.name.toLowerCase();
        return (
          matTokens.every((token) => name.includes(token)) &&
          (!materialUsedOnly || usageByName.has(name)) &&
          (materialSource === "all" || material.sourceName === materialSource)
        );
      })
      .toSorted((left, right) => {
        if (materialSort === "usage") {
          const diff =
            (usageByName.get(right.name.toLowerCase())?.faceCount ?? 0) -
            (usageByName.get(left.name.toLowerCase())?.faceCount ?? 0);
          if (diff) return diff;
        }
        return left.name.localeCompare(right.name);
      });
    const canReplaceMaterial =
      Boolean(materialReplaceSource.trim() && materialReplaceTarget.trim()) &&
      materialReplaceSource.trim().toLowerCase() !==
        materialReplaceTarget.trim().toLowerCase();
    const matReplaceScope = derived.faceRefs.length
      ? `${derived.faceRefs.length} selected ${derived.faceRefs.length === 1 ? "face" : "faces"}. Replacement selects changed faces.`
      : derived.brushIds.length
        ? `${derived.brushIds.length} selected ${derived.brushIds.length === 1 ? "brush" : "brushes"}. Replacement affects matching faces.`
        : session.selection
          ? "Selection has no brush faces to replace."
          : "No selection. Replacement affects the whole map and selects changed faces.";

    const entityEditable = derived.editing;

    function shapeNumberField(
      field: "sides" | "thickness" | "rings" | "accuracy" | "stepHeight",
      id: string,
      label: string,
      min: string,
      max: string,
      disabled = false,
    ) {
      return (
        <span mix={css({ display: "contents" })}>
          <label for={id}>{label}</label>
          <input
            id={id}
            type="number"
            min={min}
            max={max}
            step="1"
            value={shapeState.fields[field]}
            disabled={!hydrated || disabled}
            mix={on<HTMLInputElement>("input", (event) => {
              controller.shapeTool.setField(field, event.currentTarget.value);
            })}
          />
        </span>
      );
    }

    function sweepNumberField(
      field: SweepField,
      id: string,
      label: string,
      step: string,
      min?: string,
      max?: string,
    ) {
      return (
        <span mix={css({ display: "contents" })}>
          <label for={id}>{label}</label>
          <input
            id={id}
            type="number"
            step={step}
            min={min}
            max={max}
            value={sweepState.fields[field]}
            disabled={!hydrated}
            mix={[
              on<HTMLInputElement>("input", (event) => {
                controller.sweepTool.setField(field, event.currentTarget.value);
              }),
              on<HTMLInputElement>("keydown", (event) => {
                if ("key" in event && event.key === "Enter") {
                  event.preventDefault();
                  controller.sweepTool.apply();
                }
              }),
            ]}
          />
        </span>
      );
    }

    function surfaceFlagGrid(
      field: "contents" | "flags",
      choices: readonly {
        readonly value: number;
        readonly label: string;
        readonly checked: boolean;
        readonly indeterminate: boolean;
      }[],
      unknown: string | null,
    ) {
      for (const choice of choices) {
        const node = surfaceFlagInputs.get(`${field}:${choice.value}`);
        if (node) node.indeterminate = choice.indeterminate;
      }
      return (
        <fieldset>
          <legend>{field === "contents" ? "Contents" : "Surface flags"}</legend>
          <div id={`surface-${field}`} class="surface-flag-grid">
            {choices.map((choice) => (
              <label>
                <input
                  type="checkbox"
                  checked={choice.checked}
                  aria-checked={choice.indeterminate ? "mixed" : choice.checked}
                  disabled={!derived.editing}
                  mix={[
                    ref<HTMLInputElement>((node, signal) => {
                      const key = `${field}:${choice.value}`;
                      surfaceFlagInputs.set(key, node);
                      node.indeterminate = choice.indeterminate;
                      signal.addEventListener("abort", () => {
                        if (surfaceFlagInputs.get(key) === node)
                          surfaceFlagInputs.delete(key);
                      });
                    }),
                    on<HTMLInputElement>("change", (event) => {
                      controller.setSurfaceFlag(
                        field,
                        choice.value,
                        event.currentTarget.checked,
                      );
                    }),
                  ]}
                />
                {choice.label}
              </label>
            ))}
          </div>
          <p id={`surface-unknown-${field}`} hidden={!unknown}>
            {unknown ?? ""}
          </p>
        </fieldset>
      );
    }

    return (
      <div mix={css({ display: "contents" })}>
        <div
          id="inspector-resizer"
          role="separator"
          aria-label="Resize inspector"
          aria-orientation="vertical"
          aria-valuemin={240}
          aria-valuemax={520}
          aria-valuenow={ws.layout.inspector}
          tabIndex={0}
          data-resize="inspector"
          mix={[
            on<HTMLDivElement>("pointerdown", (event) => {
              if (!(event instanceof PointerEvent) || event.button !== 0)
                return;
              event.preventDefault();
              startInspectorResize(
                event.currentTarget,
                controller,
                event.pointerId,
              );
            }),
            on<HTMLDivElement>("keydown", (event) => {
              if (!("key" in event)) return;
              const horizontal =
                event.key === "ArrowLeft"
                  ? -1
                  : event.key === "ArrowRight"
                    ? 1
                    : 0;
              if (!horizontal) return;
              event.preventDefault();
              controller.workspace.resizeByKey("inspector", horizontal, 0);
            }),
          ]}
        />
        <aside id="editor-inspector" class="source-panel">
          <div id="selection-info">
            <strong>Selection</strong>
            <span>{controller.selectionText}</span>
            {controller.selectionText === "No selection" ? (
              <p>Select a brush or face in any view.</p>
            ) : null}
          </div>

          <div
            class="inspector-tabs"
            role="tablist"
            aria-label="Inspector views"
          >
            {INSPECTOR_TABS.map((tab) => (
              <button
                id={`inspector-tab-${tab}`}
                type="button"
                role="tab"
                aria-controls={`inspector-panel-${tab}`}
                aria-selected={controller.activeTab === tab}
                tabIndex={controller.activeTab === tab ? 0 : -1}
                disabled={!hydrated}
                mix={[
                  on("click", () => controller.setActiveTab(tab)),
                  on<HTMLButtonElement>("keydown", (event) => {
                    if (!("key" in event)) return;
                    const index = INSPECTOR_TABS.indexOf(tab);
                    const next =
                      event.key === "ArrowRight"
                        ? INSPECTOR_TABS[(index + 1) % INSPECTOR_TABS.length]
                        : event.key === "ArrowLeft"
                          ? INSPECTOR_TABS[
                              (index - 1 + INSPECTOR_TABS.length) %
                                INSPECTOR_TABS.length
                            ]
                          : event.key === "Home"
                            ? INSPECTOR_TABS[0]
                            : event.key === "End"
                              ? INSPECTOR_TABS[INSPECTOR_TABS.length - 1]
                              : null;
                    if (!next) return;
                    event.preventDefault();
                    controller.setActiveTab(next);
                    document.getElementById(`inspector-tab-${next}`)?.focus();
                  }),
                ]}
              >
                {tab[0]!.toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          <section
            id="inspector-panel-map"
            role="tabpanel"
            aria-labelledby="inspector-tab-map"
            data-inspector-panel="map"
            hidden={controller.activeTab !== "map"}
          >
            <details id="document-summary">
              <summary>
                Document · r{summary.revision} · {summary.brushCount} brushes
              </summary>
              <dl>
                <div>
                  <dt>Revision</dt>
                  <dd id="document-revision">{summary.revision}</dd>
                </div>
                <div>
                  <dt>Entities</dt>
                  <dd id="entity-count">{summary.entityCount}</dd>
                </div>
                <div>
                  <dt>Brushes</dt>
                  <dd id="brush-count">{summary.brushCount}</dd>
                </div>
                <div>
                  <dt>Groups</dt>
                  <dd id="group-count">{summary.groupCount}</dd>
                </div>
                <div>
                  <dt>Hidden</dt>
                  <dd id="hidden-object-count">{summary.hiddenObjectCount}</dd>
                </div>
                <div>
                  <dt>Locked</dt>
                  <dd id="locked-object-count">{summary.lockedObjectCount}</dd>
                </div>
                <div>
                  <dt>Geometry</dt>
                  <dd
                    id="geometry-state"
                    data-state={summary.geometryErrorCount ? "error" : "valid"}
                  >
                    {summary.geometryErrorCount
                      ? `${summary.geometryErrorCount} errors`
                      : "valid"}
                  </dd>
                </div>
              </dl>
            </details>

            <h2>Map resources</h2>
            <span id="project-resource-info" role="status">
              {controller.resourceInfo}
            </span>
            <details
              id="project-resource-diagnostics"
              hidden={controller.resourceDiagnostics.length === 0}
            >
              <summary>Project resource messages</summary>
              <ul id="project-resource-messages">
                {controller.resourceDiagnostics.map((message) => (
                  <li>{message}</li>
                ))}
              </ul>
            </details>
            {!controller.hostedMap && (
              <div
                id="standalone-resource-fields"
                mix={css({
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: "0.4rem",
                })}
              >
                <label for="standalone-wads" mix={css({ cursor: "pointer" })}>
                  Add WAD
                </label>
                <input
                  id="standalone-wads"
                  type="file"
                  accept=".wad"
                  multiple
                  mix={[
                    css({ maxWidth: "8rem" }),
                    on<HTMLInputElement>("change", (event) => {
                      const input = event.currentTarget;
                      void controller.importStandaloneWads([
                        ...(input.files ?? []),
                      ]);
                      input.value = "";
                    }),
                  ]}
                />
                <label
                  for="standalone-palette"
                  mix={css({ cursor: "pointer" })}
                >
                  Quake palette
                </label>
                <input
                  id="standalone-palette"
                  type="file"
                  accept=".lmp,.pal,.dat"
                  disabled={controller.activeGame() !== "quake"}
                  mix={[
                    css({ maxWidth: "8rem" }),
                    on<HTMLInputElement>("change", (event) => {
                      const input = event.currentTarget;
                      const file = input.files?.[0];
                      if (file) void controller.importStandalonePalette(file);
                      input.value = "";
                    }),
                  ]}
                />
                <span role="status">
                  {controller.standaloneMessage
                    ? controller.standaloneMessage
                    : "Standalone local resources"}
                </span>
                <button
                  type="button"
                  mix={on(
                    "click",
                    () => void controller.clearStandaloneResources(),
                  )}
                >
                  Clear resources
                </button>
              </div>
            )}

            <details id="layer-tools">
              <summary>Layers</summary>
              <div class="layer-controls">
                <label for="layer-select">Layer</label>
                <select
                  id="layer-select"
                  aria-label="Map layer"
                  value={controller.selectedLayerId ?? ""}
                  disabled={derived.layers.length === 0}
                  mix={on<HTMLSelectElement>("change", (event) =>
                    controller.selectLayer(event.currentTarget.value || null),
                  )}
                >
                  {derived.layers.map((layer) => (
                    <option value={layer.id ?? ""}>
                      {layer.name}
                      {layer.id === session.activeLayerId ? " · active" : ""}
                    </option>
                  ))}
                </select>
                <span id="layer-count">
                  {selectedLayer
                    ? `${selectedLayer.brushIds.length} brushes · ${selectedLayer.pointEntityIds.length} point entities`
                    : ""}
                </span>
                <label for="layer-name">Name</label>
                <input
                  id="layer-name"
                  type="text"
                  value={layerNameDraft}
                  autoComplete="off"
                  disabled={!derived.editing || !customLayerSelected}
                  mix={on<HTMLInputElement>("input", (event) => {
                    layerNameDraft = event.currentTarget.value;
                  })}
                />
                <button
                  id="rename-layer"
                  type="button"
                  disabled={!derived.editing || !customLayerSelected}
                  mix={on("click", () =>
                    controller.renameLayer(layerNameDraft),
                  )}
                >
                  Rename
                </button>
                <button
                  id="activate-layer"
                  type="button"
                  disabled={
                    !derived.editing ||
                    controller.selectedLayerId === session.activeLayerId
                  }
                  mix={on("click", () => controller.activateSelectedLayer())}
                >
                  Make active
                </button>
                <button
                  id="move-to-layer"
                  type="button"
                  disabled={
                    !derived.editing ||
                    !session.selection ||
                    !!session.selection.faceId
                  }
                  mix={on("click", () => controller.moveSelectionToLayer())}
                >
                  Move selection
                </button>
                <button
                  id="select-layer-contents"
                  type="button"
                  disabled={!layerPopulated}
                  mix={on("click", () => controller.selectLayerContents())}
                >
                  Select contents
                </button>
                <button
                  id="isolate-layer"
                  type="button"
                  disabled={!derived.editing || derived.layers.length < 2}
                  mix={on("click", () => controller.isolateSelectedLayer())}
                >
                  Isolate
                </button>
                <label for="layer-hidden">
                  <input
                    id="layer-hidden"
                    type="checkbox"
                    checked={selectedLayer?.hidden ?? false}
                    disabled={!derived.editing || !selectedLayer}
                    mix={on<HTMLInputElement>("change", (event) =>
                      controller.setSelectedLayerFlag(
                        "hidden",
                        event.currentTarget.checked,
                      ),
                    )}
                  />{" "}
                  Hidden
                </label>
                <label for="layer-locked">
                  <input
                    id="layer-locked"
                    type="checkbox"
                    checked={selectedLayer?.locked ?? false}
                    disabled={!derived.editing || !selectedLayer}
                    mix={on<HTMLInputElement>("change", (event) =>
                      controller.setSelectedLayerFlag(
                        "locked",
                        event.currentTarget.checked,
                      ),
                    )}
                  />{" "}
                  Locked
                </label>
                <label for="layer-omit">
                  <input
                    id="layer-omit"
                    type="checkbox"
                    checked={selectedLayer?.omitFromExport ?? false}
                    disabled={!derived.editing || !selectedLayer}
                    mix={on<HTMLInputElement>("change", (event) =>
                      controller.setSelectedLayerFlag(
                        "omit-from-export",
                        event.currentTarget.checked,
                      ),
                    )}
                  />{" "}
                  Omit from build
                </label>
                <button
                  id="layer-up"
                  type="button"
                  disabled={!derived.editing || customLayerIndex <= 0}
                  mix={on("click", () => controller.reorderSelectedLayer(-1))}
                >
                  Move up
                </button>
                <button
                  id="layer-down"
                  type="button"
                  disabled={
                    !derived.editing ||
                    customLayerIndex < 0 ||
                    customLayerIndex >= customLayers.length - 1
                  }
                  mix={on("click", () => controller.reorderSelectedLayer(1))}
                >
                  Move down
                </button>
                <button
                  id="remove-layer"
                  type="button"
                  disabled={!derived.editing || !customLayerSelected}
                  mix={on("click", () => controller.removeSelectedLayer())}
                >
                  Remove layer
                </button>
                <label for="new-layer-name">New layer</label>
                <input
                  id="new-layer-name"
                  type="text"
                  value={newLayerNameDraft}
                  autoComplete="off"
                  disabled={!derived.editing}
                  mix={on<HTMLInputElement>("input", (event) => {
                    newLayerNameDraft = event.currentTarget.value;
                  })}
                />
                <button
                  id="create-layer"
                  type="button"
                  disabled={!derived.editing}
                  mix={on("click", () =>
                    controller.createLayer(newLayerNameDraft),
                  )}
                >
                  Add layer
                </button>
                <button
                  id="show-all-layers"
                  type="button"
                  disabled={!derived.editing || derived.layers.length === 0}
                  mix={on("click", () =>
                    controller.setAllLayersFlag("hidden", false),
                  )}
                >
                  Show all
                </button>
                <button
                  id="hide-all-layers"
                  type="button"
                  disabled={!derived.editing || derived.layers.length === 0}
                  mix={on("click", () =>
                    controller.setAllLayersFlag("hidden", true),
                  )}
                >
                  Hide all
                </button>
                <button
                  id="unlock-all-layers"
                  type="button"
                  disabled={!derived.editing || derived.layers.length === 0}
                  mix={on("click", () =>
                    controller.setAllLayersFlag("locked", false),
                  )}
                >
                  Unlock all
                </button>
                <button
                  id="lock-all-layers"
                  type="button"
                  disabled={!derived.editing || derived.layers.length === 0}
                  mix={on("click", () =>
                    controller.setAllLayersFlag("locked", true),
                  )}
                >
                  Lock all
                </button>
              </div>
            </details>

            <details id="issue-browser">
              <summary id="issue-summary">
                Issues · {issueErrors} errors · {issueWarnings} warnings
                {controller.issueHiddenIds.size
                  ? ` · ${controller.issueHiddenIds.size} hidden`
                  : ""}
              </summary>
              <div class="issue-controls">
                <details>
                  <summary>Filter types</summary>
                  <div id="issue-filters">
                    {EDITOR_ISSUE_TYPE_INFO.map(({ type, label }) => (
                      <label>
                        <input
                          type="checkbox"
                          checked={controller.issueEnabledTypes.has(type)}
                          mix={on<HTMLInputElement>("change", (event) =>
                            controller.toggleIssueType(
                              type,
                              event.currentTarget.checked,
                            ),
                          )}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </details>
                <label for="show-hidden-issues">
                  <input
                    id="show-hidden-issues"
                    type="checkbox"
                    checked={controller.issueShowHidden}
                    mix={on<HTMLInputElement>("change", (event) =>
                      controller.setIssueShowHidden(
                        event.currentTarget.checked,
                      ),
                    )}
                  />{" "}
                  Show hidden
                </label>
              </div>
              <ul id="issue-list">
                {visibleIssues.length ? (
                  visibleIssues.map((issue) => {
                    const label =
                      EDITOR_ISSUE_TYPE_INFO.find(
                        ({ type }) => type === issue.type,
                      )?.label ?? issue.type;
                    const count =
                      issue.brushIds.length + issue.entityIds.length;
                    return (
                      <li
                        key={issue.id}
                        class="issue-row"
                        data-issue-id={issue.id}
                        data-severity={issue.severity}
                      >
                        <p>{issue.message}</p>
                        <small>
                          {label} ·{" "}
                          {count ? `${count} affected objects` : "document"}
                        </small>
                        <div class="issue-actions">
                          <button
                            type="button"
                            mix={on("click", () =>
                              controller.selectIssue(issue, false),
                            )}
                          >
                            Select
                          </button>
                          <button
                            type="button"
                            disabled={!derived.editing}
                            mix={on("click", () =>
                              controller.selectIssue(issue, true),
                            )}
                          >
                            Reveal
                          </button>
                          {issue.fix && (
                            <button
                              type="button"
                              disabled={!derived.editing}
                              mix={on("click", () =>
                                controller.fixIssue(issue),
                              )}
                            >
                              {issue.fix.label}
                            </button>
                          )}
                          <button
                            type="button"
                            mix={on("click", () =>
                              controller.toggleIssueHidden(issue.id),
                            )}
                          >
                            {controller.issueHiddenIds.has(issue.id)
                              ? "Unhide"
                              : "Hide"}
                          </button>
                        </div>
                      </li>
                    );
                  })
                ) : (
                  <li>
                    {issues.length
                      ? "No issues match these filters."
                      : "No map issues found."}
                  </li>
                )}
              </ul>
            </details>

            <details id="view-filters">
              <summary id="view-filter-summary">
                View filters · {filteredHiddenCount} filtered
              </summary>
              <p>Local view only · map source stays unchanged</p>
              <label for="show-world-brushes">
                <input
                  id="show-world-brushes"
                  type="checkbox"
                  checked={filters.worldBrushesVisible}
                  mix={on<HTMLInputElement>("change", (event) =>
                    controller.setWorldBrushesVisible(
                      event.currentTarget.checked,
                    ),
                  )}
                />{" "}
                World brushes
              </label>
              <h2>Special brushes</h2>
              <div id="special-brush-filters">
                {EDITOR_SPECIAL_BRUSH_FILTER_INFO.map((entry) => (
                  <label title={entry.description}>
                    <input
                      type="checkbox"
                      checked={
                        !filters.hiddenSpecialBrushTypes.includes(entry.type)
                      }
                      mix={on<HTMLInputElement>("change", (event) =>
                        controller.setSpecialBrushFilterVisible(
                          entry.type,
                          event.currentTarget.checked,
                        ),
                      )}
                    />
                    {entry.label}
                  </label>
                ))}
              </div>
              <h2>Entity classes</h2>
              <label for="entity-class-search">Find classname</label>
              <input
                id="entity-class-search"
                type="search"
                value={entityClassSearch}
                mix={on<HTMLInputElement>("input", (event) => {
                  entityClassSearch = event.currentTarget.value;
                  handle.update();
                })}
              />
              <div class="filter-actions">
                <button
                  id="show-all-classes"
                  type="button"
                  mix={on("click", () =>
                    controller.setAllEntityClassesVisible(true),
                  )}
                >
                  All
                </button>
                <button
                  id="hide-all-classes"
                  type="button"
                  mix={on("click", () =>
                    controller.setAllEntityClassesVisible(false),
                  )}
                >
                  None
                </button>
              </div>
              <div id="entity-class-filters">
                {filteredClasses.length ? (
                  filteredClasses.map((entry) => (
                    <label>
                      <input
                        type="checkbox"
                        checked={
                          !filters.hiddenEntityClassnames.includes(
                            entry.classname,
                          )
                        }
                        mix={on<HTMLInputElement>("change", (event) =>
                          controller.setEntityClassVisible(
                            entry.classname,
                            event.currentTarget.checked,
                          ),
                        )}
                      />
                      {entry.classname} · {entry.pointEntityCount} point ·{" "}
                      {entry.brushEntityCount} brush
                    </label>
                  ))
                ) : (
                  <p>
                    {availableClasses.length
                      ? "No matching classnames"
                      : "No entity classes in this map"}
                  </p>
                )}
              </div>
            </details>

            <details id="entity-links">
              <summary>Entity links</summary>
              <label for="entity-link-mode">Visibility</label>
              <select
                id="entity-link-mode"
                value={controller.linkMode}
                mix={on<HTMLSelectElement>("change", (event) => {
                  const next = event.currentTarget.value;
                  if (
                    next === "all" ||
                    next === "transitive" ||
                    next === "direct" ||
                    next === "none"
                  ) {
                    controller.setLinkMode(next);
                  }
                })}
              >
                <option value="all">All</option>
                <option value="transitive">Transitive selected</option>
                <option value="direct">Direct selected</option>
                <option value="none">None</option>
              </select>
              <span id="entity-link-count">
                {
                  visibleEntityLinks(
                    links,
                    selectedLinkEntities,
                    controller.linkMode,
                  ).length
                }{" "}
                / {links.length} shown
              </span>
            </details>

            <details id="reference-tools">
              <summary>References</summary>
              <div class="reference-controls">
                <span id="reference-count">{scenes.length} loaded</span>
                <button
                  id="load-reference"
                  type="button"
                  disabled={!hydrated}
                  mix={on("click", () => referenceFileInput?.click())}
                >
                  Load .map
                </button>
                <input
                  id="reference-file"
                  type="file"
                  accept=".map,text/plain"
                  hidden
                  mix={[
                    ref((node: HTMLInputElement) => {
                      referenceFileInput = node;
                    }),
                    on<HTMLInputElement>("change", (event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void controller.references.loadFile(file);
                    }),
                  ]}
                />
                <button
                  id="snapshot-reference"
                  type="button"
                  disabled={!hydrated}
                  mix={on("click", () => controller.references.snapshot())}
                >
                  Snapshot current map
                </button>
                <button
                  id="clear-references"
                  type="button"
                  disabled={!scenes.length}
                  mix={on("click", () => controller.references.clear())}
                >
                  Clear
                </button>
              </div>
              <div id="reference-list" class="reference-list">
                {scenes.map((scene) => (
                  <div class="reference-row">
                    <label>
                      <input
                        type="checkbox"
                        checked={scene.visible}
                        mix={on<HTMLInputElement>("change", (event) =>
                          controller.references.change(scene.id, {
                            visible: event.currentTarget.checked,
                          }),
                        )}
                      />{" "}
                      {scene.label}
                    </label>
                    {AXES.map((label, axis) => (
                      <label>
                        {label} offset{" "}
                        <input
                          type="number"
                          step="16"
                          defaultValue={scene.offset[axis]}
                          mix={on<HTMLInputElement>("change", (event) => {
                            const value = event.currentTarget.valueAsNumber;
                            if (!Number.isFinite(value)) {
                              event.currentTarget.value = String(
                                scene.offset[axis],
                              );
                              return;
                            }
                            const offset: [number, number, number] = [
                              ...scene.offset,
                            ];
                            offset[axis] = value;
                            controller.references.change(scene.id, { offset });
                          })}
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      mix={on("click", () =>
                        controller.references.remove(scene.id),
                      )}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </details>
          </section>

          <section
            id="inspector-panel-entity"
            role="tabpanel"
            aria-labelledby="inspector-tab-entity"
            data-inspector-panel="entity"
            hidden={controller.activeTab !== "entity"}
          >
            <div
              id="point-entity-inspector"
              hidden={derived.pointIds.length !== 1}
            >
              <h2>Selected point entity</h2>
              <label for="selected-point-classname">Classname</label>
              <input
                id="selected-point-classname"
                type="text"
                value={controller.pointEntityDraftClassname}
                mix={on<HTMLInputElement>("input", (event) => {
                  controller.pointEntityDraftClassname =
                    event.currentTarget.value;
                })}
              />
              <label for="selected-point-origin">Origin (X Y Z)</label>
              <input
                id="selected-point-origin"
                type="text"
                value={controller.pointEntityDraftOrigin}
                mix={on<HTMLInputElement>("input", (event) => {
                  controller.pointEntityDraftOrigin = event.currentTarget.value;
                })}
              />
              <button
                id="update-point-entity"
                type="button"
                disabled={derived.pointIds.length !== 1 || !derived.editing}
                mix={on("click", () => controller.updatePointEntity())}
              >
                Update entity
              </button>
            </div>

            <div
              id="entity-properties"
              hidden={controller.entityPropertyRows.length === 0}
            >
              <h2>Entity properties</h2>
              <div id="entity-property-list" aria-label="Existing properties">
                {controller.entityPropertyRows.map((row) => (
                  <div class="entity-property-row">
                    <label title={row.title}>
                      {row.type === "boolean" ? (
                        <input
                          type="checkbox"
                          checked={
                            row.value !== "0" &&
                            row.value.toLowerCase() !== "false" &&
                            row.value !== ""
                          }
                          disabled={!entityEditable}
                          mix={on<HTMLInputElement>("change", (event) => {
                            controller.commitEntityProperty(
                              row.key,
                              event.currentTarget.checked ? "1" : "0",
                            );
                          })}
                        />
                      ) : null}
                      {row.label}
                      {row.type === "choices" && row.choices.length ? (
                        <select
                          value={row.value}
                          disabled={!entityEditable}
                          mix={on<HTMLSelectElement>("change", (event) => {
                            controller.commitEntityProperty(
                              row.key,
                              event.currentTarget.value,
                            );
                          })}
                        >
                          {row.choices.map((choice) => (
                            <option value={choice.value}>{choice.label}</option>
                          ))}
                        </select>
                      ) : row.type === "integer" ||
                        row.type === "float" ||
                        row.type === "angle" ? (
                        <input
                          type="number"
                          step={row.type === "integer" ? "1" : "any"}
                          value={propertyDrafts.get(row.key) ?? row.value}
                          placeholder={row.defaultValue}
                          disabled={!entityEditable}
                          mix={[
                            on<HTMLInputElement>("input", (event) => {
                              propertyDrafts.set(
                                row.key,
                                event.currentTarget.value,
                              );
                              handle.update();
                            }),
                            on<HTMLInputElement>("change", (event) => {
                              propertyDrafts.delete(row.key);
                              controller.commitEntityProperty(
                                row.key,
                                event.currentTarget.value,
                              );
                            }),
                          ]}
                        />
                      ) : row.type === "boolean" ||
                        (row.type === "flags" &&
                          row.choices.length > 0) ? null : (
                        <input
                          type="text"
                          value={propertyDrafts.get(row.key) ?? row.value}
                          placeholder={row.defaultValue}
                          disabled={!entityEditable}
                          mix={[
                            on<HTMLInputElement>("input", (event) => {
                              propertyDrafts.set(
                                row.key,
                                event.currentTarget.value,
                              );
                              handle.update();
                            }),
                            on<HTMLInputElement>("change", (event) => {
                              propertyDrafts.delete(row.key);
                              controller.commitEntityProperty(
                                row.key,
                                event.currentTarget.value,
                              );
                            }),
                          ]}
                        />
                      )}
                    </label>
                    {row.type === "flags" && row.choices.length ? (
                      <span class="entity-property-flags">
                        {row.choices.flatMap((choice) => {
                          const bit = Number(choice.value);
                          if (!Number.isInteger(bit) || bit <= 0) return [];
                          return [
                            <label>
                              <input
                                type="checkbox"
                                checked={
                                  ((Number(row.value) || 0) & bit) === bit
                                }
                                disabled={!entityEditable}
                                mix={on<HTMLInputElement>("change", (event) => {
                                  const current = Number(row.value) || 0;
                                  controller.commitEntityProperty(
                                    row.key,
                                    String(
                                      event.currentTarget.checked
                                        ? current | bit
                                        : current & ~bit,
                                    ),
                                  );
                                })}
                              />
                              {choice.label}
                            </label>,
                          ];
                        })}
                      </span>
                    ) : null}
                    {controller.entityPropertyProtectionAvailable ? (
                      <label class="entity-property-protection">
                        <input
                          type="checkbox"
                          checked={row.protected}
                          disabled={!entityEditable}
                          aria-label={`Keep ${row.key} independent in this linked copy`}
                          mix={on<HTMLInputElement>("change", (event) => {
                            controller.setEntityPropertyProtection(
                              row.key,
                              event.currentTarget.checked,
                            );
                          })}
                        />
                        Independent
                      </label>
                    ) : null}
                    {row.removable ? (
                      <button
                        type="button"
                        disabled={!entityEditable}
                        aria-label={`Remove ${row.key}`}
                        mix={on("click", () =>
                          controller.commitEntityProperty(row.key, null),
                        )}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
              <label for="entity-property-key">Key</label>
              <input
                id="entity-property-key"
                type="text"
                autoComplete="off"
                value={controller.entityPropertyKey}
                disabled={!entityEditable}
                mix={on<HTMLInputElement>("input", (event) => {
                  controller.entityPropertyKey = event.currentTarget.value;
                  controller.notify();
                })}
              />
              <label for="entity-property-value">Value</label>
              <input
                id="entity-property-value"
                type="text"
                value={controller.entityPropertyValue}
                disabled={!entityEditable}
                mix={on<HTMLInputElement>("input", (event) => {
                  controller.entityPropertyValue = event.currentTarget.value;
                })}
              />
              <label
                id="entity-property-protection-option"
                for="entity-property-protected"
                hidden={!controller.entityPropertyProtectionAvailable}
              >
                <input
                  id="entity-property-protected"
                  type="checkbox"
                  checked={controller.entityPropertyProtected}
                  disabled={
                    !entityEditable ||
                    !controller.entityPropertyProtectionAvailable
                  }
                  mix={on<HTMLInputElement>("change", (event) => {
                    controller.entityPropertyProtected =
                      event.currentTarget.checked;
                    controller.notify();
                  })}
                />
                Keep new property independent in this linked copy
              </label>
              <div class="entity-property-actions">
                <button
                  id="save-entity-property"
                  type="button"
                  disabled={derived.savePropertyDisabled}
                  mix={on("click", () => controller.saveEntityProperty())}
                >
                  Save property
                </button>
                <button
                  id="remove-entity-property"
                  type="button"
                  disabled={derived.removePropertyDisabled}
                  mix={on("click", () => controller.removeEntityProperty())}
                >
                  Remove property
                </button>
              </div>
            </div>

            <div id="shape-tools" class="shape-tools">
              <strong>Simple shape</strong>
              <span id="shape-result">
                {shapeState.result === "Drag to draw"
                  ? "Ready to draw"
                  : shapeState.result}
              </span>
              <label for="shape-kind">Shape</label>
              <select
                id="shape-kind"
                value={shapeState.fields.kind}
                disabled={!hydrated}
                mix={on<HTMLSelectElement>("change", (event) => {
                  controller.shapeTool.setField(
                    "kind",
                    event.currentTarget.value as ShapeFields["kind"],
                  );
                })}
              >
                <option value="cuboid">Cuboid</option>
                <option value="stairs">Stairs</option>
                <option value="arch">Arch</option>
                <option value="cylinder">Cylinder</option>
                <option value="cone">Cone</option>
                <option value="uv-sphere">UV spheroid</option>
                <option value="ico-sphere">Icosphere</option>
              </select>
              <button
                type="button"
                aria-pressed={shapeState.visible}
                disabled={!hydrated}
                mix={on("click", () => controller.shapeTool.activate())}
              >
                Start drawing
              </button>
              <div
                id="shape-circle-fields"
                class="shape-fields"
                hidden={!shapeCircular}
              >
                <label for="shape-axis">Axis</label>
                <select
                  id="shape-axis"
                  value={shapeState.fields.axis}
                  disabled={!hydrated}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    controller.shapeTool.setField(
                      "axis",
                      event.currentTarget.value,
                    );
                  })}
                >
                  <option value="0">X</option>
                  <option value="1">Y</option>
                  <option value="2">Z</option>
                </select>
                {shapeNumberField("sides", "shape-sides", "Sides", "3", "96")}
                <label for="shape-circle-mode">Circle</label>
                <select
                  id="shape-circle-mode"
                  value={shapeState.fields.circleMode}
                  disabled={!hydrated}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    controller.shapeTool.setField(
                      "circleMode",
                      event.currentTarget.value as ShapeFields["circleMode"],
                    );
                  })}
                >
                  <option value="edge-aligned">Edge aligned</option>
                  <option value="vertex-aligned">Vertex aligned</option>
                  <option value="scalable">Scalable grid</option>
                </select>
              </div>
              <div
                id="shape-hollow-fields"
                class="shape-fields"
                hidden={
                  shapeState.fields.kind !== "arch" &&
                  shapeState.fields.kind !== "cylinder"
                }
              >
                <label
                  id="shape-hollow-label"
                  for="shape-hollow"
                  hidden={shapeState.fields.kind === "arch"}
                >
                  <input
                    id="shape-hollow"
                    type="checkbox"
                    checked={shapeState.hollow}
                    disabled={!hydrated}
                    mix={on<HTMLInputElement>("change", (event) => {
                      controller.shapeTool.setHollow(
                        event.currentTarget.checked,
                      );
                    })}
                  />{" "}
                  Hollow
                </label>
                {shapeNumberField(
                  "thickness",
                  "shape-thickness",
                  "Thickness",
                  "1",
                  "1024",
                  shapeState.fields.kind === "cylinder" && !shapeState.hollow,
                )}
              </div>
              <div
                id="shape-uv-fields"
                class="shape-fields"
                hidden={shapeState.fields.kind !== "uv-sphere"}
              >
                {shapeNumberField("rings", "shape-rings", "Rings", "1", "32")}
              </div>
              <div
                id="shape-ico-fields"
                class="shape-fields"
                hidden={shapeState.fields.kind !== "ico-sphere"}
              >
                {shapeNumberField(
                  "accuracy",
                  "shape-accuracy",
                  "Accuracy",
                  "1",
                  "3",
                )}
              </div>
              <div
                id="shape-stair-fields"
                class="shape-fields"
                hidden={shapeState.fields.kind !== "stairs"}
              >
                {shapeNumberField(
                  "stepHeight",
                  "shape-step-height",
                  "Step height",
                  "1",
                  "1024",
                )}
                <label for="shape-stair-direction">Direction</label>
                <select
                  id="shape-stair-direction"
                  value={shapeState.fields.stairDirection}
                  disabled={!hydrated}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    controller.shapeTool.setField(
                      "stairDirection",
                      event.currentTarget
                        .value as ShapeFields["stairDirection"],
                    );
                  })}
                >
                  <option value="positive-x">+X</option>
                  <option value="negative-x">−X</option>
                  <option value="positive-y">+Y</option>
                  <option value="negative-y">−Y</option>
                </select>
              </div>
              <p>
                Drag in an empty part of a viewport to create a shape. Start
                drawing also works while another object is selected. Shift makes
                the visible axes equal; Shift+Alt makes a cube in perspective.
              </p>
            </div>

            <div
              id="clip-tools"
              class="clip-tools"
              hidden={controller.activeTool !== "clip"}
            >
              <span id="clip-points">{derived.clipPointsLabel}</span>
              <div role="group" aria-label="Clip result">
                {CLIP_MODES.map(([mode, label]) => (
                  <button
                    id={`clip-${mode}`}
                    type="button"
                    aria-pressed={controller.clipMode === mode}
                    mix={on("click", () => controller.setClipMode(mode))}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                id="apply-clip"
                type="button"
                disabled={derived.clipApplyDisabled}
                mix={on("click", () => controller.applyClip())}
              >
                Apply clip
              </button>
              <button
                id="reset-clip"
                type="button"
                disabled={derived.clipResetDisabled}
                mix={on("click", () => controller.resetClip())}
              >
                Reset points
              </button>
              <p>
                Click two or three snapped points in a viewport, or double-click
                a face to match its plane. Drag an orange point to adjust it.
              </p>
            </div>

            <div
              id="hull-tools"
              class="hull-tools"
              hidden={controller.activeTool !== "hull"}
            >
              <span id="hull-points">{derived.hullPointsLabel}</span>
              <button
                id="create-hull"
                type="button"
                disabled={derived.hullCreateDisabled}
                mix={on("click", () => controller.createHull())}
              >
                Create hull
              </button>
              <button
                id="discard-hull"
                type="button"
                disabled={derived.hullDiscardDisabled}
                mix={on("click", () => controller.discardHull())}
              >
                Discard points
              </button>
              <p>
                In the perspective viewport, click a reference face for one
                point, double-click for its vertices, or drag a rectangle. Enter
                creates the hull; Escape discards its points.
              </p>
            </div>

            <div
              id="sweep-tools"
              class="sweep-tools"
              hidden={!sweepState.visible}
            >
              <strong>Sweep selected faces</strong>
              <span id="sweep-count">{sweepState.count}</span>
              <div class="sweep-fields">
                <span>Destination</span>
                {sweepNumberField("translateX", "sweep-translate-x", "X", "1")}
                {sweepNumberField("translateY", "sweep-translate-y", "Y", "1")}
                {sweepNumberField("translateZ", "sweep-translate-z", "Z", "1")}
                <span>Rotation</span>
                {sweepNumberField("rotateX", "sweep-rotate-x", "X", "5")}
                {sweepNumberField("rotateY", "sweep-rotate-y", "Y", "5")}
                {sweepNumberField("rotateZ", "sweep-rotate-z", "Z", "5")}
                {sweepNumberField(
                  "scale",
                  "sweep-scale",
                  "Scale",
                  "0.05",
                  "0.05",
                  "20",
                )}
                <label for="sweep-path">Path</label>
                <select
                  id="sweep-path"
                  value={sweepState.path}
                  disabled={!hydrated}
                  mix={[
                    on<HTMLSelectElement>("change", (event) => {
                      controller.sweepTool.setPath(
                        event.currentTarget.value as SweepPath,
                      );
                    }),
                    on<HTMLSelectElement>("keydown", (event) => {
                      if ("key" in event && event.key === "Enter") {
                        event.preventDefault();
                        controller.sweepTool.apply();
                      }
                    }),
                  ]}
                >
                  <option value="straight">Straight</option>
                  <option value="arc">Arc</option>
                  <option value="s-bend">S-bend</option>
                </select>
                {sweepNumberField(
                  "segments",
                  "sweep-segments",
                  "Segments",
                  "1",
                  "1",
                  "128",
                )}
                {sweepNumberField(
                  "iterations",
                  "sweep-iterations",
                  "Iterations",
                  "1",
                  "1",
                  "64",
                )}
                <label for="sweep-snap">
                  <input
                    id="sweep-snap"
                    type="checkbox"
                    checked={sweepState.snap}
                    disabled={!hydrated}
                    mix={on<HTMLInputElement>("change", (event) => {
                      controller.sweepTool.setSnap(event.currentTarget.checked);
                    })}
                  />{" "}
                  Snap vertices
                </label>
                <button
                  id="reset-sweep"
                  type="button"
                  disabled={!hydrated}
                  mix={on("click", () => controller.sweepTool.reset())}
                >
                  Reset
                </button>
                <button
                  id="apply-sweep"
                  type="button"
                  disabled={sweepState.applyDisabled}
                  mix={on("click", () => controller.sweepTool.apply())}
                >
                  Apply sweep
                </button>
              </div>
              <p>
                Drag the destination cap in the perspective viewport to move,
                rotate, or scale it. Enter applies; Escape resets, then leaves
                the tool.
              </p>
            </div>

            <div
              id="topology-tools"
              class="topology-tools"
              hidden={!topologyState.visible}
            >
              <strong id="topology-title">{topologyState.title}</strong>
              <span>
                <b id="topology-count">{topologyState.count}</b> handles
                selected
              </span>
              <button
                id="delete-topology"
                type="button"
                disabled={topologyState.deleteDisabled}
                mix={on("click", () => controller.topologyTool.deleteHandles())}
              >
                Delete handles
              </button>
              <p>
                Click or lasso handles on selected brushes. Ctrl/Command adds
                handles or changes snap mode; Shift+Alt-click a vertex to snap
                to it. Arrow keys nudge by one grid step. Shift-drag a green
                surface handle to add a vertex. Escape clears handles before
                leaving the tool.
              </p>
            </div>

            <div
              id="transform-tool"
              class="transform-tool"
              hidden={!transformState.visible}
            >
              <strong id="transform-title">{transformState.title}</strong>
              <span>Pivot</span>
              {AXES.map((axisLabel, index) => (
                <span mix={css({ display: "contents" })}>
                  <label for={`transform-pivot-${axisLabel.toLowerCase()}`}>
                    {axisLabel}
                  </label>
                  <input
                    id={`transform-pivot-${axisLabel.toLowerCase()}`}
                    type="number"
                    step="1"
                    value={transformState.pivot[index]}
                    disabled={!hydrated}
                    mix={[
                      on<HTMLInputElement>("input", (event) => {
                        controller.transformTool.setPivotDraft(
                          index as 0 | 1 | 2,
                          event.currentTarget.value,
                        );
                      }),
                      on<HTMLInputElement>("change", () => {
                        controller.transformTool.commitPivot();
                      }),
                    ]}
                  />
                </span>
              ))}
              <button
                id="reset-transform-pivot"
                type="button"
                disabled={!hydrated}
                mix={on("click", () => controller.transformTool.resetPivot())}
              >
                Reset pivot
              </button>
              <label for="transform-update-angles">
                <input
                  id="transform-update-angles"
                  type="checkbox"
                  checked={transformState.updateAngles}
                  disabled={transformState.updateAnglesDisabled}
                  mix={on<HTMLInputElement>("change", (event) => {
                    controller.transformTool.setUpdateAngles(
                      event.currentTarget.checked,
                    );
                  })}
                />{" "}
                Update entity angles
              </label>
              <button
                id="apply-transform-tool"
                type="button"
                disabled={transformState.applyDisabled}
                mix={on("click", () => controller.transformTool.applyNumeric())}
              >
                Apply numeric transform
              </button>
              <p>
                Drag the viewport handles to transform the selection. Set exact
                rotation, scale, or shear values in the toolbar above; the pivot
                also applies to those commands while this tool is active.
              </p>
            </div>

            <details class="editor-more-tools">
              <summary>Objects and transforms</summary>
              <details id="group-tools">
                <summary>Groups</summary>
                <div class="group-controls" role="group" aria-label="Groups">
                  <label for="group-name">Name</label>
                  <input
                    id="group-name"
                    type="text"
                    value={groupNameDraft}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={!derived.editing}
                    mix={on<HTMLInputElement>("input", (event) => {
                      groupNameDraft = event.currentTarget.value;
                    })}
                  />
                  <button
                    id="group-selection"
                    type="button"
                    disabled={
                      !derived.editing ||
                      !session.selection ||
                      !!session.selection.faceId
                    }
                    mix={on("click", () =>
                      controller.createGroup(groupNameDraft),
                    )}
                  >
                    Group selection
                  </button>
                  <button
                    id="rename-group"
                    type="button"
                    disabled={!derived.editing || !selectedGroup}
                    mix={on("click", () =>
                      controller.renameGroup(groupNameDraft),
                    )}
                  >
                    Rename
                  </button>
                  <button
                    id="open-group"
                    type="button"
                    disabled={
                      !derived.editing ||
                      !selectedGroup ||
                      selectedGroup.id === controller.openGroupId
                    }
                    mix={on("click", () => controller.openSelectedGroup())}
                  >
                    Open group
                  </button>
                  <button
                    id="close-group"
                    type="button"
                    disabled={!controller.openGroupId}
                    mix={on("click", () => controller.closeOpenGroup(true))}
                  >
                    Close group
                  </button>
                  <button
                    id="linked-duplicate-group"
                    type="button"
                    disabled={
                      !derived.editing ||
                      !selectedGroup ||
                      selectedGroup.id === controller.openGroupId
                    }
                    mix={on("click", () => controller.linkedDuplicateGroup())}
                  >
                    Linked duplicate
                  </button>
                  <button
                    id="unlink-group"
                    type="button"
                    disabled={!derived.editing || !selectedGroup?.linked}
                    mix={on("click", () => controller.unlinkSelectedGroup())}
                  >
                    Unlink
                  </button>
                  <button
                    id="ungroup-selection"
                    type="button"
                    disabled={!derived.editing || !selectedGroup}
                    mix={on("click", () => controller.ungroupSelection())}
                  >
                    Ungroup
                  </button>
                </div>
              </details>

              <div
                class="transform-tools"
                role="group"
                aria-label="Brush entity"
              >
                <label for="brush-entity-classname">Brush entity</label>
                <input
                  id="brush-entity-classname"
                  type="text"
                  list="brush-entity-classes"
                  value={controller.entityBrushClassname}
                  autoComplete="off"
                  spellCheck={false}
                  mix={on<HTMLInputElement>("input", (event) => {
                    controller.entityBrushClassname = event.currentTarget.value;
                  })}
                />
                <datalist id="brush-entity-classes">
                  {controller.brushClasses.map(({ classname, label }) => (
                    <option value={classname} label={label} />
                  ))}
                </datalist>
                <button
                  id="make-brush-entity"
                  type="button"
                  disabled={
                    !hydrated || !derived.brushIds.length || !derived.editing
                  }
                  mix={on("click", () => controller.makeBrushEntity())}
                >
                  Make entity
                </button>
                <button
                  id="make-structural"
                  type="button"
                  disabled={!hydrated || derived.makeStructuralDisabled}
                  mix={on("click", () => controller.makeStructural())}
                >
                  Make structural
                </button>
              </div>

              <div
                class="transform-tools"
                role="group"
                aria-label="Point entity"
              >
                <label for="point-entity-classname">Point entity</label>
                <input
                  id="point-entity-classname"
                  type="text"
                  list="point-entity-classes"
                  value={controller.entityPointClassname}
                  autoComplete="off"
                  spellCheck={false}
                  mix={on<HTMLInputElement>("input", (event) => {
                    controller.entityPointClassname = event.currentTarget.value;
                    controller.refreshPointEntityPlacementBounds();
                  })}
                />
                <datalist id="point-entity-classes">
                  {controller.pointClasses.map(({ classname, label }) => (
                    <option value={classname} label={label} />
                  ))}
                </datalist>
                {AXES.map((axisLabel, index) => (
                  <span mix={css({ display: "contents" })}>
                    <label for={`point-origin-${axisLabel.toLowerCase()}`}>
                      {axisLabel}
                    </label>
                    <input
                      id={`point-origin-${axisLabel.toLowerCase()}`}
                      type="number"
                      value={controller.entityPointOrigin[index]}
                      mix={on<HTMLInputElement>("input", (event) => {
                        const next: [string, string, string] = [
                          ...controller.entityPointOrigin,
                        ];
                        next[index] = event.currentTarget.value;
                        controller.entityPointOrigin = next;
                      })}
                    />
                  </span>
                ))}
                <button
                  id="add-point-entity"
                  type="button"
                  disabled={!hydrated || !derived.editing}
                  mix={on("click", () => controller.addPointEntity())}
                >
                  Add point
                </button>
              </div>

              <button
                id="add-box"
                type="button"
                disabled={!hydrated || !derived.editing}
                mix={on("click", () => controller.addBox())}
              >
                Add box
              </button>
              <label for="box-material">Brush texture</label>
              <input
                id="box-material"
                type="text"
                list="material-choices"
                value={controller.geometryMaterial}
                mix={on<HTMLInputElement>("input", (event) => {
                  controller.geometryMaterial = event.currentTarget.value;
                })}
              />
              <datalist id="material-choices">
                {controller.materialChoices.map((name) => (
                  <option value={name} />
                ))}
              </datalist>

              <div
                class="transform-tools"
                role="group"
                aria-label="Move selection"
              >
                <span>Move</span>
                {AXES.map((axisLabel, index) => (
                  <span mix={css({ display: "contents" })}>
                    <label for={`move-${axisLabel.toLowerCase()}`}>
                      {axisLabel}
                    </label>
                    <input
                      id={`move-${axisLabel.toLowerCase()}`}
                      type="number"
                      value={controller.moveDraft[index]}
                      mix={on<HTMLInputElement>("input", (event) => {
                        const next: [string, string, string] = [
                          ...controller.moveDraft,
                        ];
                        next[index] = event.currentTarget.value;
                        controller.moveDraft = next;
                      })}
                    />
                  </span>
                ))}
                <button
                  id="move-selection"
                  type="button"
                  disabled={!hydrated || derived.objectDisabled}
                  mix={on("click", () => controller.moveSelection())}
                >
                  Apply
                </button>
              </div>

              <div class="transform-tools" role="group" aria-label="Grid nudge">
                <span>Grid nudge</span>
                {AXES.map((axisLabel, index) => (
                  <span>
                    {axisLabel}
                    {([-1, 1] as const).map((direction) => (
                      <button
                        class="transform-nudge"
                        type="button"
                        disabled={!hydrated || derived.objectDisabled}
                        aria-label={`Nudge ${axisLabel} ${direction < 0 ? "negative" : "positive"}`}
                        mix={on("click", () =>
                          controller.nudgeSelection(
                            index as TransformAxis,
                            direction,
                          ),
                        )}
                      >
                        {direction < 0 ? "−" : "+"}
                      </button>
                    ))}
                  </span>
                ))}
              </div>

              <div
                class="transform-tools"
                role="group"
                aria-label="Rotate selection"
              >
                <span>Rotate</span>
                <label for="rotate-axis">Axis</label>
                <select
                  id="rotate-axis"
                  value={String(controller.rotateAxis)}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    controller.rotateAxis = Number(
                      event.currentTarget.value,
                    ) as TransformAxis;
                  })}
                >
                  {AXES.map((axisLabel, index) => (
                    <option value={String(index)}>{axisLabel}</option>
                  ))}
                </select>
                <label for="rotate-degrees">Degrees</label>
                <input
                  id="rotate-degrees"
                  type="number"
                  value={controller.rotateDegrees}
                  step="1"
                  mix={on<HTMLInputElement>("input", (event) => {
                    controller.rotateDegrees = event.currentTarget.value;
                  })}
                />
                <button
                  id="rotate-selection"
                  type="button"
                  disabled={
                    !hydrated || !derived.brushIds.length || !derived.editing
                  }
                  mix={on("click", () => controller.rotateSelection())}
                >
                  Apply
                </button>
              </div>

              <div
                class="transform-tools"
                role="group"
                aria-label="Scale selection"
              >
                <span>Scale</span>
                {AXES.map((axisLabel, index) => (
                  <span mix={css({ display: "contents" })}>
                    <label for={`scale-${axisLabel.toLowerCase()}`}>
                      {axisLabel}
                    </label>
                    <input
                      id={`scale-${axisLabel.toLowerCase()}`}
                      type="number"
                      min="0.05"
                      step="0.05"
                      value={controller.scaleDraft[index]}
                      mix={on<HTMLInputElement>("input", (event) => {
                        const next: [string, string, string] = [
                          ...controller.scaleDraft,
                        ];
                        next[index] = event.currentTarget.value;
                        controller.scaleDraft = next;
                      })}
                    />
                  </span>
                ))}
                <button
                  id="scale-selection"
                  type="button"
                  disabled={
                    !hydrated || !derived.brushIds.length || !derived.editing
                  }
                  mix={on("click", () => controller.scaleSelection())}
                >
                  Apply
                </button>
              </div>

              <details id="advanced-transforms">
                <summary>Shear and mirror</summary>
                <div class="advanced-transform-controls">
                  <label for="shear-source-axis">Plane axis</label>
                  <select
                    id="shear-source-axis"
                    value={String(controller.shearSourceAxis)}
                    mix={on<HTMLSelectElement>("change", (event) => {
                      controller.shearSourceAxis = Number(
                        event.currentTarget.value,
                      ) as TransformAxis;
                    })}
                  >
                    {AXES.map((axisLabel, index) => (
                      <option value={String(index)}>{axisLabel}</option>
                    ))}
                  </select>
                  <label for="shear-target-axis">Move axis</label>
                  <select
                    id="shear-target-axis"
                    value={String(controller.shearTargetAxis)}
                    mix={on<HTMLSelectElement>("change", (event) => {
                      controller.shearTargetAxis = Number(
                        event.currentTarget.value,
                      ) as TransformAxis;
                    })}
                  >
                    {AXES.map((axisLabel, index) => (
                      <option value={String(index)}>{axisLabel}</option>
                    ))}
                  </select>
                  <label for="shear-offset">Offset</label>
                  <input
                    id="shear-offset"
                    type="number"
                    step="1"
                    value={controller.shearOffset}
                    mix={on<HTMLInputElement>("input", (event) => {
                      controller.shearOffset = event.currentTarget.value;
                    })}
                  />
                  <button
                    id="shear-selection"
                    type="button"
                    disabled={!hydrated || derived.objectDisabled}
                    mix={on("click", () => controller.shearSelection())}
                  >
                    Shear
                  </button>
                  <span>Mirror around snapped center</span>
                  {AXES.map((axisLabel, index) => (
                    <button
                      id={`flip-${axisLabel.toLowerCase()}`}
                      type="button"
                      disabled={!hydrated || derived.objectDisabled}
                      mix={on("click", () =>
                        controller.flipSelection(index as TransformAxis),
                      )}
                    >
                      Flip {axisLabel}
                    </button>
                  ))}
                </div>
              </details>

              <details id="csg-tools">
                <summary>Constructive geometry</summary>
                <div
                  class="csg-actions"
                  role="group"
                  aria-label="Constructive geometry commands"
                >
                  <button
                    id="csg-merge"
                    type="button"
                    disabled={
                      !hydrated ||
                      derived.brushIds.length < 2 ||
                      !derived.editing
                    }
                    mix={on("click", () => controller.runCsg("merge"))}
                  >
                    Convex merge
                  </button>
                  <button
                    id="csg-intersect"
                    type="button"
                    disabled={
                      !hydrated ||
                      derived.brushIds.length < 2 ||
                      !derived.editing
                    }
                    mix={on("click", () => controller.runCsg("intersect"))}
                  >
                    Intersect
                  </button>
                  <button
                    id="csg-subtract"
                    type="button"
                    disabled={
                      !hydrated ||
                      derived.brushIds.length === 0 ||
                      !derived.editing
                    }
                    mix={on("click", () => controller.runCsg("subtract"))}
                  >
                    Subtract
                  </button>
                  <label for="csg-thickness">Hollow wall thickness</label>
                  <input
                    id="csg-thickness"
                    type="number"
                    min="1"
                    step="1"
                    value={controller.csgThickness}
                    disabled={!hydrated || !derived.editing}
                    mix={on<HTMLInputElement>("input", (event) => {
                      controller.csgThickness = event.currentTarget.value;
                    })}
                  />
                  <button
                    id="csg-hollow"
                    type="button"
                    disabled={
                      !hydrated ||
                      derived.brushIds.length === 0 ||
                      !derived.editing
                    }
                    mix={on("click", () => controller.runCsg("hollow"))}
                  >
                    Hollow
                  </button>
                </div>
                <p>
                  Merge and Intersect need at least two brushes. Subtract uses
                  selected brushes as cutters and removes them.
                </p>
              </details>
            </details>
          </section>

          <section
            id="inspector-panel-face"
            role="tabpanel"
            aria-labelledby="inspector-tab-face"
            data-inspector-panel="face"
            hidden={controller.activeTab !== "face"}
          >
            <div id="face-inspector" hidden={!derived.hasFaceSelection}>
              <h2>Brush and face</h2>
              <p id="face-inspector-summary">
                {derived.faces.length
                  ? `${derived.faces.length} ${derived.faces.length === 1 ? "face" : "faces"} selected`
                  : `${derived.brushIds.length} ${derived.brushIds.length === 1 ? "brush" : "brushes"} selected · apply to all faces`}
              </p>
              <label for="selected-face">Face</label>
              <select
                id="selected-face"
                aria-label="Select brush face"
                value={session.selection?.faceId ?? ""}
                disabled={!derived.faceBrush}
                mix={on<HTMLSelectElement>("change", (event) =>
                  controller.selectFace(event.currentTarget.value),
                )}
              >
                <option value="">All brush faces</option>
                {(derived.faceBrush?.faces ?? []).map((face, index) => (
                  <option value={face.id}>
                    Face {index + 1} · {face.material}
                  </option>
                ))}
              </select>

              <div id="face-geometry" hidden={derived.faces.length === 0}>
                <h3>Face geometry</h3>
                <label for="face-distance">Distance</label>
                <input
                  id="face-distance"
                  type="number"
                  step="1"
                  value={controller.faceDistance}
                  disabled={derived.faces.length === 0 || !derived.editing}
                  mix={on<HTMLInputElement>("input", (event) => {
                    controller.faceDistance = event.currentTarget.value;
                  })}
                />
                <div class="face-geometry-actions">
                  <button
                    id="extrude-face"
                    type="button"
                    disabled={!session.selection?.faceId || !derived.editing}
                    mix={on("click", () =>
                      controller.runFaceGeometry("extrude"),
                    )}
                  >
                    Extrude
                  </button>
                  <button
                    id="split-face"
                    type="button"
                    disabled={!session.selection?.faceId || !derived.editing}
                    mix={on("click", () => controller.runFaceGeometry("split"))}
                  >
                    Split
                  </button>
                  <button
                    id="stamp-face"
                    type="button"
                    disabled={!session.selection?.faceId || !derived.editing}
                    mix={on("click", () => controller.runFaceGeometry("stamp"))}
                  >
                    Stamp
                  </button>
                </div>
              </div>

              <h3>Texture</h3>
              <label for="selected-material">Material</label>
              <div class="face-material-actions">
                <input
                  id="selected-material"
                  type="text"
                  list="material-choices"
                  autoComplete="off"
                  spellCheck={false}
                  value={controller.faceMaterialDraft}
                  placeholder={
                    derived.sharedMaterial ? "Material" : "Mixed materials"
                  }
                  disabled={derived.materialDisabled}
                  mix={[
                    on<HTMLInputElement>("input", (event) => {
                      controller.faceMaterialDraft = event.currentTarget.value;
                      controller.notify();
                    }),
                    on<HTMLInputElement>("keydown", (event) => {
                      if (!("key" in event) || event.key !== "Enter") return;
                      event.preventDefault();
                      controller.applySelectedMaterial();
                    }),
                  ]}
                />
                <button
                  id="apply-material"
                  type="button"
                  disabled={
                    derived.materialDisabled ||
                    !controller.faceMaterialDraft.trim()
                  }
                  mix={on("click", () => controller.applySelectedMaterial())}
                >
                  Apply
                </button>
              </div>

              <div id="face-projection" hidden={derived.faces.length === 0}>
                <h3>Face projection</h3>
                <div class="face-projection-fields">
                  {PROJECTION_FIELDS.map(({ field, id, label, step }) => {
                    const input = derived.projection[field];
                    return (
                      <span mix={css({ display: "contents" })}>
                        <label for={id}>{label}</label>
                        <input
                          id={id}
                          type="number"
                          step={step}
                          value={projectionDrafts.get(field) ?? input.value}
                          placeholder={input.placeholder}
                          disabled={input.disabled}
                          mix={[
                            on<HTMLInputElement>("input", (event) => {
                              projectionDrafts.set(
                                field,
                                event.currentTarget.value,
                              );
                              handle.update();
                            }),
                            on<HTMLInputElement>("change", (event) => {
                              projectionDrafts.delete(field);
                              controller.commitProjection(
                                field,
                                event.currentTarget.value,
                              );
                            }),
                          ]}
                        />
                      </span>
                    );
                  })}
                </div>
                <div class="uv-editor-frame">
                  <svg
                    id="uv-editor"
                    viewBox="0 0 320 220"
                    role="application"
                    aria-label="Selected face UV editor"
                    tabIndex={0}
                    mix={ref((node: SVGSVGElement) =>
                      handle.props.onUvRef(node),
                    )}
                  />
                  <p id="uv-editor-status" role="status">
                    {controller.uvStatus}
                  </p>
                  <div class="uv-editor-controls">
                    <button
                      id="uv-frame"
                      type="button"
                      disabled={derived.uvDisabled}
                      mix={on("click", () => controller.frameUv())}
                    >
                      Frame face
                    </button>
                    <button
                      id="uv-reset-pivot"
                      type="button"
                      disabled={derived.uvDisabled}
                      mix={on("click", () => controller.resetUvPivot())}
                    >
                      Reset UV origin
                    </button>
                    <label for="uv-grid-x">Grid X</label>
                    <input
                      id="uv-grid-x"
                      type="number"
                      min="1"
                      max="16"
                      step="1"
                      value={controller.uvGridX}
                      disabled={!hydrated}
                      mix={[
                        on<HTMLInputElement>("input", (event) => {
                          controller.uvGridX = event.currentTarget.value;
                          handle.update();
                        }),
                        on<HTMLInputElement>("change", (event) => {
                          controller.commitUvGrid(
                            0,
                            event.currentTarget.valueAsNumber,
                          );
                        }),
                      ]}
                    />
                    <label for="uv-grid-y">Grid Y</label>
                    <input
                      id="uv-grid-y"
                      type="number"
                      min="1"
                      max="16"
                      step="1"
                      value={controller.uvGridY}
                      disabled={!hydrated}
                      mix={[
                        on<HTMLInputElement>("input", (event) => {
                          controller.uvGridY = event.currentTarget.value;
                          handle.update();
                        }),
                        on<HTMLInputElement>("change", (event) => {
                          controller.commitUvGrid(
                            1,
                            event.currentTarget.valueAsNumber,
                          );
                        }),
                      ]}
                    />
                  </div>
                  <p>
                    Drag to offset. Drag the ring to rotate or the handles to
                    scale. Middle or right drag pans; wheel zooms. Ctrl/Command
                    bypasses snapping.
                  </p>
                </div>
              </div>

              <details id="texture-alignment">
                <summary>Align texture</summary>
                <label for="texture-alignment-operation">Operation</label>
                <select
                  id="texture-alignment-operation"
                  value={controller.faceAlignmentOperation}
                  disabled={!derived.hasFaceSelection || !derived.editing}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    controller.faceAlignmentOperation = event.currentTarget
                      .value as FaceTextureAlignmentOperation;
                    handle.update();
                  })}
                >
                  {ALIGNMENT_OPERATIONS.map(([value, label]) => (
                    <option value={value}>{label}</option>
                  ))}
                </select>
                <div class="texture-size-fields">
                  <label for="texture-width">Texture width</label>
                  <input
                    id="texture-width"
                    type="number"
                    min="1"
                    step="1"
                    value={controller.faceAlignWidth}
                    placeholder={derived.widthPlaceholder}
                    disabled={!derived.hasFaceSelection || !derived.editing}
                    mix={on<HTMLInputElement>("input", (event) => {
                      controller.faceAlignWidth = event.currentTarget.value;
                    })}
                  />
                  <label for="texture-height">Texture height</label>
                  <input
                    id="texture-height"
                    type="number"
                    min="1"
                    step="1"
                    value={controller.faceAlignHeight}
                    placeholder={derived.heightPlaceholder}
                    disabled={!derived.hasFaceSelection || !derived.editing}
                    mix={on<HTMLInputElement>("input", (event) => {
                      controller.faceAlignHeight = event.currentTarget.value;
                    })}
                  />
                </div>
                <p>
                  Fit and justify use project texture sizes, or both dimensions
                  entered here.
                </p>
                <label for="texture-align-reverse">
                  <input
                    id="texture-align-reverse"
                    type="checkbox"
                    checked={controller.faceAlignReverse}
                    disabled={!derived.hasFaceSelection || !derived.editing}
                    mix={on<HTMLInputElement>("change", (event) => {
                      controller.faceAlignReverse = event.currentTarget.checked;
                      handle.update();
                    })}
                  />
                  Reverse direction
                </label>
                <label for="texture-align-subdivide">
                  <input
                    id="texture-align-subdivide"
                    type="checkbox"
                    checked={controller.faceAlignSubdivide}
                    disabled={!derived.hasFaceSelection || !derived.editing}
                    mix={on<HTMLInputElement>("change", (event) => {
                      controller.faceAlignSubdivide =
                        event.currentTarget.checked;
                      handle.update();
                    })}
                  />
                  Subdivide when fitting
                </label>
                <button
                  id="apply-texture-alignment"
                  type="button"
                  disabled={!derived.hasFaceSelection || !derived.editing}
                  mix={on("click", () => controller.applyAlignment())}
                >
                  Align selection
                </button>
              </details>

              <details id="surface-attributes" hidden={!derived.surfaceVisible}>
                <summary>Quake II surface</summary>
                {surfaceFlagGrid(
                  "contents",
                  derived.surfaceContents.choices,
                  derived.surfaceContents.unknownLabel,
                )}
                {surfaceFlagGrid(
                  "flags",
                  derived.surfaceFlags.choices,
                  derived.surfaceFlags.unknownLabel,
                )}
                <label for="surface-value" id="surface-value-label">
                  {derived.surfaceValueLabel}
                </label>
                <input
                  id="surface-value"
                  type="number"
                  step="1"
                  value={derived.surfaceValue}
                  placeholder={derived.surfaceValuePlaceholder}
                  disabled={!derived.editing}
                  mix={on<HTMLInputElement>("change", (event) => {
                    controller.commitSurfaceValue(event.currentTarget.value);
                  })}
                />
              </details>
            </div>

            <details id="material-browser" open>
              <summary>
                Material browser ·{" "}
                <span id="material-count">
                  {materials.length} loaded · {usages.length} in use
                </span>
              </summary>
              <p
                id="material-coverage"
                role="status"
                hidden={!missingMaterials.length}
              >
                {missingMaterials.length
                  ? `Missing ${missingMaterials.length} map materials: ${missingMaterials
                      .slice(0, 8)
                      .map((usage) => usage.material)
                      .join(
                        ", ",
                      )}${missingMaterials.length > 8 ? `, +${missingMaterials.length - 8} more` : ""}. Add their source to the project.`
                  : ""}
              </p>
              <div class="material-browser-controls">
                <label for="material-filter">Search</label>
                <input
                  id="material-filter"
                  type="search"
                  placeholder="Material name"
                  value={materialFilter}
                  mix={on<HTMLInputElement>("input", (event) => {
                    materialFilter = event.currentTarget.value;
                    materialVisibleLimit = MATERIAL_PAGE_SIZE;
                    handle.update();
                  })}
                />
                <label for="material-sort">Sort</label>
                <select
                  id="material-sort"
                  value={materialSort}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    materialSort = event.currentTarget.value;
                    materialVisibleLimit = MATERIAL_PAGE_SIZE;
                    handle.update();
                  })}
                >
                  <option value="name">Name</option>
                  <option value="usage">Usage</option>
                </select>
                <label for="material-source">Source</label>
                <select
                  id="material-source"
                  value={materialSource}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    materialSource = event.currentTarget.value;
                    materialVisibleLimit = MATERIAL_PAGE_SIZE;
                    handle.update();
                  })}
                >
                  <option value="all">All sources</option>
                  {matSources.map((name) => (
                    <option value={name}>{name}</option>
                  ))}
                </select>
                <label for="material-used-only">
                  <input
                    id="material-used-only"
                    type="checkbox"
                    checked={materialUsedOnly}
                    mix={on<HTMLInputElement>("change", (event) => {
                      materialUsedOnly = event.currentTarget.checked;
                      materialVisibleLimit = MATERIAL_PAGE_SIZE;
                      handle.update();
                    })}
                  />{" "}
                  Used only
                </label>
              </div>
              <div
                id="material-grid"
                class="material-grid"
                aria-label="Loaded materials"
              >
                {visibleMaterials
                  .slice(0, materialVisibleLimit)
                  .map((material) => {
                    const usage = usageByName.get(material.name.toLowerCase());
                    return (
                      <button
                        key={`${controller.materialBrowserRevision}:${material.name}`}
                        type="button"
                        class="material-tile"
                        aria-pressed={
                          material.name.toLowerCase() ===
                          controller.materialBrowserCurrent.toLowerCase()
                        }
                        aria-label={material.name}
                        title={`${material.logicalWidth ?? material.width}×${material.logicalHeight ?? material.height} · ${usage ? `${usage.faceCount} faces in ${usage.brushCount} brushes` : "Unused"} · ${material.sourceName}`}
                        mix={on("click", () =>
                          controller.activateMaterial(material.name),
                        )}
                      >
                        <canvas
                          width={MATERIAL_THUMBNAIL_SIZE}
                          height={MATERIAL_THUMBNAIL_SIZE}
                          mix={ref((node: HTMLCanvasElement) =>
                            drawThumbnail(node, material),
                          )}
                        />
                        <span>{material.name}</span>
                      </button>
                    );
                  })}
                {!visibleMaterials.length && (
                  <p>
                    {materials.length
                      ? "No materials match this view"
                      : "Open a project to load materials"}
                  </p>
                )}
              </div>
              <button
                id="material-more"
                type="button"
                hidden={visibleMaterials.length <= materialVisibleLimit}
                mix={on("click", () => {
                  materialVisibleLimit += MATERIAL_PAGE_SIZE;
                  handle.update();
                })}
              >
                Show more materials (
                {Math.max(0, visibleMaterials.length - materialVisibleLimit)}{" "}
                remaining)
              </button>
              <div class="material-browser-actions">
                <label for="material-current">Current material</label>
                <input
                  id="material-current"
                  type="text"
                  list="material-choices"
                  value={controller.materialBrowserCurrent}
                  mix={on<HTMLInputElement>("input", (event) =>
                    controller.activateMaterial(event.currentTarget.value),
                  )}
                />
                <button
                  id="material-apply"
                  type="button"
                  mix={on("click", () => {
                    const current = controller.materialBrowserCurrent.trim();
                    if (!controller.viewportCanEdit()) return;
                    if (!current || !session.selection) {
                      controller.setStatus(
                        "Select a brush or face and choose a material first",
                      );
                      return;
                    }
                    try {
                      if (!session.applyMaterial(current)) {
                        controller.setStatus(
                          `Selection already uses ${current}`,
                        );
                      }
                    } catch (cause) {
                      controller.setStatus(
                        cause instanceof Error ? cause.message : String(cause),
                      );
                    }
                  })}
                >
                  Apply
                </button>
                <button
                  id="material-sample"
                  type="button"
                  mix={on("click", () => {
                    const face = selectedFaceReferences(session.selection)[0];
                    const brushId =
                      face?.brushId ?? selectedBrushIds(session.selection)[0];
                    const material = findBrush(
                      session.document,
                      brushId ?? "",
                    )?.faces.find(
                      (candidate) => !face || candidate.id === face.faceId,
                    )?.material;
                    if (material) controller.activateMaterial(material);
                    else
                      controller.setStatus(
                        "Select a brush or face to sample its material",
                      );
                  })}
                >
                  Sample selection
                </button>
                <button
                  id="material-select-faces"
                  type="button"
                  mix={on("click", () => {
                    const current = controller.materialBrowserCurrent.trim();
                    if (!current) return;
                    const sel = session.selectFacesUsingMaterial(current);
                    const count = selectedFaceReferences(sel).length;
                    if (count) controller.activateViewportTool("face");
                    controller.setStatus(
                      count
                        ? `Selected ${count} faces using ${current}`
                        : `No visible, editable faces use ${current}`,
                    );
                  })}
                >
                  Select faces
                </button>
                <button
                  id="material-select-brushes"
                  type="button"
                  mix={on("click", () => {
                    const current = controller.materialBrowserCurrent.trim();
                    if (!current) return;
                    const sel = session.selectBrushesUsingMaterial(current);
                    const count = selectedBrushIds(sel).length;
                    if (count) controller.activateViewportTool("select");
                    controller.setStatus(
                      count
                        ? `Selected ${count} brushes using ${current}`
                        : `No visible, editable brushes use ${current}`,
                    );
                  })}
                >
                  Select brushes
                </button>
                <button
                  id="material-copy-name"
                  type="button"
                  mix={on("click", async () => {
                    const current = controller.materialBrowserCurrent.trim();
                    if (!current) return;
                    try {
                      await navigator.clipboard.writeText(current);
                      controller.setStatus(`Copied material name ${current}`);
                    } catch (cause) {
                      controller.setStatus(
                        cause instanceof Error ? cause.message : String(cause),
                      );
                    }
                  })}
                >
                  Copy name
                </button>
              </div>
              <div class="material-replace-controls">
                <p id="material-replace-scope">{matReplaceScope}</p>
                <label for="material-replace-source">Find</label>
                <input
                  id="material-replace-source"
                  type="text"
                  list="material-choices"
                  value={materialReplaceSource}
                  mix={on<HTMLInputElement>("input", (event) => {
                    materialReplaceSource = event.currentTarget.value;
                    handle.update();
                  })}
                />
                <label for="material-replace-target">Replace with</label>
                <input
                  id="material-replace-target"
                  type="text"
                  list="material-choices"
                  value={materialReplaceTarget}
                  mix={on<HTMLInputElement>("input", (event) => {
                    materialReplaceTarget = event.currentTarget.value;
                    handle.update();
                  })}
                />
                <button
                  id="material-replace"
                  type="button"
                  disabled={!canReplaceMaterial}
                  mix={on("click", () => {
                    if (!controller.viewportCanEdit()) return;
                    const from = materialReplaceSource.trim();
                    const to = materialReplaceTarget.trim();
                    if (!from || !to || from.toLowerCase() === to.toLowerCase())
                      return;
                    try {
                      const changed = session.replaceMaterial(from, to);
                      controller.setStatus(
                        changed
                          ? `Replaced ${changed} faces using ${from} with ${to}`
                          : `No ${from} faces match the replacement scope`,
                      );
                    } catch (cause) {
                      controller.setStatus(
                        cause instanceof Error ? cause.message : String(cause),
                      );
                    }
                  })}
                >
                  Replace material uses
                </button>
              </div>
            </details>
          </section>

          <section
            id="inspector-panel-source"
            role="tabpanel"
            aria-label="Map source"
            data-inspector-panel="source"
            hidden={controller.activeTab !== "source"}
          >
            <label for="map-source">Valve map source</label>
            <p
              id="source-save-warning"
              role="status"
              hidden={!controller.sourceWarning}
            >
              {controller.sourceWarning ?? ""}
            </p>
            <textarea
              id="map-source"
              spellCheck={false}
              aria-label="Valve map source"
              disabled={!hydrated || controller.hostedMap !== null}
              value={controller.workingSource}
              mix={on<HTMLTextAreaElement>("input", (event) => {
                controller.onSourceInput(event.currentTarget.value);
              })}
            />
            <button
              id="apply-source"
              type="button"
              disabled={!hydrated || controller.hostedMap !== null}
              mix={on("click", () => {
                controller.applyWorkingSource();
              })}
            >
              Apply source
            </button>
            <p>Apply source edits before using viewport tools.</p>
          </section>
        </aside>
      </div>
    );
  };
}
