import { css, on, ref, type Handle } from "remix/component";
import { supportsMapOpenPicker } from "../editor-files.ts";
import { editorGeometryIcon } from "../editor-geometry-icon.tsx";
import { hostedShareUrl } from "../editor-hosted-presence.ts";
import { resourceUploads } from "../editor-hosted-resources.ts";
import type { EditorController } from "./controller.ts";
import type { SelectionBrushProjection, ThemePreference } from "./types.ts";

const TOOLS = [
  { value: "select", label: "Select and move", key: "Esc" },
  { value: "entity", label: "Place point entity", key: "N" },
  { value: "hull", label: "Convex hull brush", key: "B" },
  { value: "face", label: "Face", key: "F" },
  { value: "sweep", label: "Sweep faces", key: "W" },
  { value: "clip", label: "Clip brush", key: "C" },
  { value: "vertex", label: "Vertex edit", key: "V" },
  { value: "edge", label: "Edge edit", key: "E" },
  { value: "rotate", label: "Rotate", key: "R" },
  { value: "scale", label: "Scale", key: "S" },
  { value: "shear", label: "Shear", key: "H" },
  { value: "create", label: "Draw shape", key: "G" },
] as const;

export function EditorTopbar(
  handle: Handle<{ readonly controller: EditorController }>,
) {
  let checkpointLabel = "";
  let checkpointBusy = false;
  let selectionBrushProjection: SelectionBrushProjection = "xy";
  let pickerDetails: HTMLDetailsElement | null = null;
  let projectCreateDetails: HTMLDetailsElement | null = null;
  let mapCreateDetails: HTMLDetailsElement | null = null;
  let resourceFilesInput: HTMLInputElement | null = null;
  let resourceFolderInput: HTMLInputElement | null = null;

  return () => {
    const controller = handle.props.controller;
    const derived = controller.viewDerived();
    const ws = controller.workspace.state();
    const hp = controller.hostedPicker;
    const presence = controller.presenceState();
    const connected = presence?.connection === "connected";
    const collaborators = connected
      ? [
          { displayName: presence.displayName, color: null },
          ...presence.participants.map(({ displayName, color }) => ({
            displayName,
            color,
          })),
        ]
      : [];
    const presenceLabel = connected
      ? `Live · ${collaborators.length}`
      : presence?.connection === "connecting"
        ? "Connecting"
        : presence?.connection === "disconnected"
          ? "Reconnecting"
          : presence
            ? "Viewing hosted map"
            : "Hosted maps";

    const uniqueBytes = new Map(
      hp.resources.mounts.map((mount) => [mount.expectedSha256, mount.size]),
    );
    const totalResourceBytes = [...uniqueBytes.values()].reduce(
      (sum, size) => sum + size,
      0,
    );
    const accessMatching = hp.access.users.filter((user) =>
      `${user.displayName} ${user.username}`
        .toLowerCase()
        .includes(hp.access.query.trim().toLowerCase()),
    );
    const accessVisible = accessMatching.slice(0, 100);
    const accessMembers = hp.access.users.filter(
      (user) => user.role !== null,
    ).length;

    const toolDisabled = !controller.hasRenderer() || !derived.editing;
    const hydrated = controller.hydrated;

    return (
      <header class="editor-header">
        <details
          class="editor-menu editor-document-menu"
          data-menu="file"
          name="editor-topbar"
        >
          <summary aria-label="Map document menu" title="Map document menu">
            <i class="ph ph-cube" aria-hidden="true" />
          </summary>
          <div class="editor-menu-content">
            <div class="editor-menu-heading">File and recovery</div>
            <strong id="document-name" title={controller.mapName}>
              {controller.mapName}
            </strong>
            <a href="/">Maps home</a>
            <a href="/projects">Projects</a>
            <button
              id="new-map"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => void controller.newMap())}
            >
              <i class="ph ph-file-plus" aria-hidden="true" /> New map
            </button>
            <button
              id="example-map"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => void controller.exampleMap())}
            >
              Example scene
            </button>
            <button
              id="open-map-button"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => {
                if (supportsMapOpenPicker())
                  void controller.openPickerFromControls();
                else
                  document
                    .querySelector<HTMLInputElement>("#open-map")
                    ?.click();
              })}
            >
              <i class="ph ph-folder-open" aria-hidden="true" /> Open .map
            </button>
            <input
              id="open-map"
              type="file"
              accept=".map,text/plain"
              mix={on<HTMLInputElement>("change", (event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                input.value = "";
                if (file) void controller.openMapFile(file, null);
              })}
            />
            <button
              id="save-map"
              type="button"
              disabled={!hydrated || controller.hostedMap !== null}
              mix={on("click", () => void controller.saveCurrentMap())}
            >
              <i class="ph ph-floppy-disk" aria-hidden="true" /> Save .map
            </button>
            <button
              id="export-normalized"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => controller.exportNormalizedMap())}
            >
              Export normalized
            </button>
            <label for="checkpoint-label">Checkpoint label</label>
            <input
              id="checkpoint-label"
              type="text"
              placeholder="Optional"
              value={checkpointLabel}
              mix={on<HTMLInputElement>("input", (event) => {
                checkpointLabel = event.currentTarget.value;
              })}
            />
            <button
              id="create-checkpoint"
              type="button"
              disabled={
                !hydrated ||
                (controller.hostedMap !== null &&
                  (controller.hostedMap.role === "viewer" ||
                    !derived.editing)) ||
                checkpointBusy
              }
              mix={on("click", async () => {
                if (checkpointBusy) return;
                checkpointBusy = true;
                handle.update();
                try {
                  if (await controller.createCheckpoint(checkpointLabel)) {
                    checkpointLabel = "";
                  }
                } finally {
                  checkpointBusy = false;
                  handle.update();
                }
              })}
            >
              Save checkpoint
            </button>
            <button
              id="show-versions"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => void controller.showVersions())}
            >
              Recovery versions
            </button>
            <button
              id="download-map"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => controller.downloadCurrentMap())}
            >
              {controller.hostedMap ? "Download copy" : "Download .map"}
            </button>
            <div class="editor-menu-heading">Appearance</div>
            <label class="editor-theme-choice" for="editor-theme">
              Theme
              <select
                id="editor-theme"
                value={controller.themePreference}
                mix={on<HTMLSelectElement>("change", (event) => {
                  controller.setThemePreference(
                    event.currentTarget.value as ThemePreference,
                  );
                })}
              >
                <option value="system">System</option>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            </label>
          </div>
        </details>

        <nav class="editor-toolbar" aria-label="Map editing toolbar">
          <div
            class="editor-tool-group"
            role="group"
            aria-label="Viewport tools"
          >
            {TOOLS.map((tool) => (
              <button
                class="editor-tool-button"
                data-tool={tool.value}
                type="button"
                title={`${tool.label} [${tool.key}]`}
                aria-label={tool.label}
                aria-pressed={controller.activeTool === tool.value}
                disabled={!hydrated || toolDisabled}
                mix={on("click", () =>
                  controller.activateViewportTool(tool.value),
                )}
              >
                {editorGeometryIcon(tool.value)}
              </button>
            ))}
          </div>
          <select
            id="viewport-tool"
            aria-label="Viewport tool"
            class="editor-tool-select-fallback"
            disabled={!hydrated || toolDisabled}
            value={controller.activeTool}
            mix={on<HTMLSelectElement>("change", (event) => {
              controller.activateViewportTool(event.currentTarget.value);
            })}
          >
            <option value="select">Select and move</option>
            <option value="face">Face</option>
            <option value="clip">Clip brush</option>
            <option value="hull">Convex hull brush</option>
            <option value="sweep">Sweep faces</option>
            <option value="vertex">Vertex edit</option>
            <option value="edge">Edge edit</option>
            <option value="rotate">Rotate</option>
            <option value="scale">Scale</option>
            <option value="shear">Shear</option>
            <option value="create">Draw shape</option>
            <option value="entity">Place point entity</option>
          </select>
          <label class="editor-grid-label" for="grid-size">
            Grid
          </label>
          <select
            id="grid-size"
            value={String(controller.gridSize)}
            mix={on<HTMLSelectElement>("change", (event) => {
              controller.setGridSize(Number(event.currentTarget.value));
            })}
          >
            {[1, 2, 4, 8, 16, 32, 64, 128, 256].map((size) => (
              <option value={String(size)}>{size}</option>
            ))}
          </select>
          <label
            class="editor-texture-lock"
            for="texture-lock"
            title="Texture lock"
          >
            <input
              id="texture-lock"
              type="checkbox"
              checked={controller.textureLock}
              mix={on<HTMLInputElement>("change", (event) => {
                controller.setTextureLock(event.currentTarget.checked);
              })}
            />{" "}
            <i class="ph ph-lock-key" aria-hidden="true" />
            <span class="editor-visually-hidden">Texture lock</span>
          </label>
          <button
            id="undo"
            type="button"
            aria-label="Undo"
            disabled={!hydrated || !derived.canUndo}
            title={derived.undoTitle}
            mix={on("click", () => void controller.runHistoryAction("undo"))}
          >
            <i class="ph ph-arrow-counter-clockwise" aria-hidden="true" />
          </button>
          <button
            id="redo"
            type="button"
            aria-label="Redo"
            disabled={!hydrated || !derived.canRedo}
            title={derived.redoTitle}
            mix={on("click", () => void controller.runHistoryAction("redo"))}
          >
            <i class="ph ph-arrow-clockwise" aria-hidden="true" />
          </button>
          <button
            id="show-source"
            type="button"
            aria-label="Edit map source"
            title="Edit map source"
            disabled={!hydrated}
            mix={on("click", () => controller.setActiveTab("source"))}
          >
            <i class="ph ph-code" aria-hidden="true" />
          </button>
        </nav>

        <details
          class="editor-menu editor-selection-menu"
          data-menu="selection"
          name="editor-topbar"
        >
          <summary aria-label="More edit actions" title="More edit actions">
            <i class="ph ph-dots-three" aria-hidden="true" />
          </summary>
          <div class="editor-menu-content">
            <div class="editor-menu-heading">Selection and visibility</div>
            <button
              id="delete-selection"
              type="button"
              disabled={!hydrated || derived.objectDisabled}
              mix={on("click", () => controller.deleteSelection())}
            >
              Delete selection
            </button>
            <button
              id="duplicate-selection"
              type="button"
              disabled={!hydrated || derived.objectDisabled}
              mix={on("click", () => controller.duplicateSelection())}
            >
              Duplicate
            </button>
            <button
              id="select-all"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => controller.selectObjects("all"))}
            >
              Select all
            </button>
            <button
              id="invert-selection"
              type="button"
              disabled={!hydrated}
              mix={on("click", () => controller.selectObjects("invert"))}
            >
              Invert selection
            </button>
            <details id="selection-brush-tools">
              <summary>Selection brushes</summary>
              <div
                class="selection-brush-actions"
                role="group"
                aria-label="Selection brush commands"
              >
                <button
                  id="selection-brush-touching"
                  type="button"
                  disabled={!derived.selectionBrushesEnabled}
                  mix={on("click", () =>
                    controller.runSelectionBrushQuery("touching"),
                  )}
                >
                  Select touching
                </button>
                <button
                  id="selection-brush-inside"
                  type="button"
                  disabled={!derived.selectionBrushesEnabled}
                  mix={on("click", () =>
                    controller.runSelectionBrushQuery("inside"),
                  )}
                >
                  Select enclosed
                </button>
                <label for="selection-brush-projection">2D plane</label>
                <select
                  id="selection-brush-projection"
                  disabled={!derived.selectionBrushesEnabled}
                  value={selectionBrushProjection}
                  mix={on<HTMLSelectElement>("change", (event) => {
                    selectionBrushProjection = event.currentTarget
                      .value as SelectionBrushProjection;
                  })}
                >
                  <option value="xy">XY</option>
                  <option value="xz">XZ</option>
                  <option value="yz">YZ</option>
                </select>
                <button
                  id="selection-brush-projected"
                  type="button"
                  disabled={!derived.selectionBrushesEnabled}
                  mix={on("click", () =>
                    controller.runSelectionBrushQuery(
                      "inside-projected",
                      selectionBrushProjection,
                    ),
                  )}
                >
                  Select enclosed in 2D
                </button>
              </div>
              <p>
                Selected structural brushes define the volume and are removed.
                Undo restores them.
              </p>
            </details>
            <button
              id="focus-selection"
              type="button"
              disabled={
                !hydrated ||
                !controller.session.selection ||
                !controller.hasRenderer()
              }
              mix={on("click", () => controller.focusSelection())}
            >
              Focus selection
            </button>
            <button
              id="hide-selection"
              type="button"
              disabled={
                !hydrated || controller.hostedMap !== null || !derived.hasObject
              }
              mix={on("click", () => controller.hideSelection())}
            >
              Hide selection
            </button>
            <button
              id="isolate-selection"
              type="button"
              disabled={
                !hydrated || controller.hostedMap !== null || !derived.hasObject
              }
              mix={on("click", () => controller.isolateSelection())}
            >
              Isolate selection
            </button>
            <button
              id="show-all"
              type="button"
              disabled={
                !hydrated ||
                controller.hostedMap !== null ||
                !controller.session.canShowAll
              }
              mix={on("click", () => controller.showAllSelection())}
            >
              Show all
            </button>
            <button
              id="lock-selection"
              type="button"
              disabled={
                !hydrated || controller.hostedMap !== null || !derived.hasObject
              }
              mix={on("click", () => controller.lockSelection())}
            >
              Lock selection
            </button>
            <button
              id="unlock-all"
              type="button"
              disabled={
                !hydrated ||
                controller.hostedMap !== null ||
                !controller.session.canUnlockAll
              }
              mix={on("click", () => controller.unlockAllSelection())}
            >
              Unlock all
            </button>
            <button
              id="snap-to-grid"
              type="button"
              disabled={
                !hydrated ||
                controller.hostedMap !== null ||
                (derived.brushIds.length === 0 && derived.faceRefs.length === 0)
              }
              mix={on("click", () => controller.snapSelectionToGrid())}
            >
              Snap selection
            </button>
            <button
              id="repeat-commands"
              type="button"
              disabled={
                !hydrated ||
                !controller.session.canRepeatCommands ||
                !derived.editing
              }
              title={
                controller.session.repeatCommandLabels.length
                  ? `Repeat ${controller.session.repeatCommandLabels.join(" → ")} (Ctrl/Command+Shift+R)`
                  : "Record duplicate, move, rotate, flip, scale, or shear commands first"
              }
              mix={on("click", () => controller.repeatRecordedCommands())}
            >
              {controller.session.repeatCommandCount
                ? `Repeat ${controller.session.repeatCommandCount}`
                : "Repeat"}
            </button>
            <button
              id="clear-repeat-commands"
              type="button"
              disabled={
                !hydrated || controller.session.repeatCommandCount === 0
              }
              title={
                controller.session.repeatCommandCount
                  ? `Clear ${controller.session.repeatCommandLabels.join(" → ")}`
                  : "No recorded command sequence"
              }
              mix={on("click", () => controller.clearRecordedCommands())}
            >
              Clear repeat
            </button>
            <button
              id="copy-selection"
              type="button"
              disabled={!hydrated || !controller.session.selection}
              mix={on("click", () => controller.copySelection())}
            >
              Copy
            </button>
            <button
              id="paste-cursor"
              type="button"
              disabled={
                !hydrated ||
                !derived.editing ||
                controller.latestPointer === null
              }
              mix={on("click", () => controller.pasteAtPointer())}
            >
              Paste at pointer
            </button>
            <button
              id="paste-original"
              type="button"
              disabled={!hydrated || !derived.editing}
              mix={on("click", () => controller.pasteInPlace())}
            >
              Paste in place
            </button>
          </div>
        </details>

        <details
          id="hosted-editor-picker"
          class="hosted-editor-picker"
          name="editor-topbar"
          open={controller.hostedPickerOpen}
          mix={[
            ref((node: HTMLDetailsElement) => {
              pickerDetails = node;
            }),
            on("toggle", () => {
              const next = Boolean(pickerDetails?.open);
              if (controller.hostedPickerOpen !== next) {
                controller.hostedPickerOpen = next;
                handle.update();
              }
            }),
          ]}
        >
          <summary
            aria-label="Hosted maps and collaboration"
            title="Hosted maps and collaboration"
          >
            <i class="ph ph-users-three" aria-hidden="true" />
          </summary>
          <div class="hosted-editor-fields">
            <div class="hosted-picker-controls">
              <p id="hosted-editor-status" role="status">
                {hp.status}
              </p>
              <a
                id="hosted-editor-login"
                href={hp.loginHref}
                hidden={hp.signedIn !== false}
              >
                Sign in to Maps
              </a>
              <label for="hosted-editor-project">Project</label>
              <select
                id="hosted-editor-project"
                disabled={!hp.projects.length || hp.loadingProject}
                mix={on<HTMLSelectElement>("change", (event) => {
                  void controller.loadHostedProject(event.currentTarget.value);
                })}
              >
                {hp.projects.map((item) => (
                  <option value={item.id} selected={item.id === hp.projectId}>
                    {item.name}
                  </option>
                ))}
              </select>
              <details
                id="hosted-project-create"
                hidden={hp.signedIn !== true}
                mix={ref((node: HTMLDetailsElement) => {
                  projectCreateDetails = node;
                })}
              >
                <summary>Create hosted project</summary>
                <form
                  id="hosted-project-create-form"
                  mix={on<HTMLFormElement>("submit", async (event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const fields = new FormData(form);
                    const ok = await controller.createHostedProjectFromForm(
                      String(fields.get("name") ?? ""),
                      String(fields.get("game") ?? ""),
                    );
                    if (ok) {
                      form.reset();
                      if (projectCreateDetails)
                        projectCreateDetails.open = false;
                    }
                  })}
                >
                  <label for="hosted-project-name">Project name</label>
                  <input
                    id="hosted-project-name"
                    name="name"
                    maxLength={120}
                    required
                  />
                  <label for="hosted-project-game">Game</label>
                  <select id="hosted-project-game" name="game">
                    <option value="quake">Quake</option>
                    <option value="goldsrc">GoldSrc</option>
                    <option value="gower">Gower Complex</option>
                  </select>
                  <button
                    id="hosted-project-create-button"
                    type="submit"
                    disabled={hp.creatingProject}
                  >
                    Create project
                  </button>
                </form>
              </details>
              <label for="hosted-editor-map">Map</label>
              <select
                id="hosted-editor-map"
                disabled={!hp.project?.maps.length || hp.loadingProject}
                mix={on<HTMLSelectElement>("change", (event) => {
                  controller.setHostedMapId(event.currentTarget.value);
                })}
              >
                {hp.project?.maps.map((map) => (
                  <option value={map.id} selected={map.id === hp.mapId}>
                    {map.name}
                  </option>
                ))}
              </select>
              <details
                id="hosted-map-create"
                hidden={
                  hp.project?.role !== "owner" && hp.project?.role !== "editor"
                }
                mix={ref((node: HTMLDetailsElement) => {
                  mapCreateDetails = node;
                })}
              >
                <summary>Create hosted map</summary>
                <form
                  id="hosted-map-create-form"
                  mix={on<HTMLFormElement>("submit", async (event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const fields = new FormData(form);
                    const file = fields.get("file");
                    const ok = await controller.createHostedMapFromForm(
                      String(fields.get("name") ?? ""),
                      file instanceof File && file.size ? file : null,
                    );
                    if (ok) {
                      form.reset();
                      if (mapCreateDetails) mapCreateDetails.open = false;
                    }
                  })}
                >
                  <label for="hosted-map-name">Map name</label>
                  <input
                    id="hosted-map-name"
                    name="name"
                    defaultValue="untitled.map"
                    maxLength={120}
                    required
                  />
                  <label for="hosted-map-format">Format</label>
                  <select
                    id="hosted-map-format"
                    name="format"
                    mix={on<HTMLSelectElement>("change", (event) => {
                      controller.setHostedMapFormat(
                        event.currentTarget.value as "valve-220" | "quake",
                      );
                    })}
                  >
                    <option
                      value="valve-220"
                      selected={hp.mapFormat === "valve-220"}
                    >
                      Valve 220
                    </option>
                    <option
                      value="quake"
                      selected={hp.mapFormat === "quake"}
                      hidden={hp.project?.game !== "quake"}
                    >
                      Classic Quake
                    </option>
                  </select>
                  <label for="hosted-map-file">
                    Existing .map file (optional)
                  </label>
                  <input
                    id="hosted-map-file"
                    name="file"
                    type="file"
                    accept=".map,text/plain"
                  />
                  <button
                    id="hosted-map-create-button"
                    type="submit"
                    disabled={hp.creatingMap}
                  >
                    Create map
                  </button>
                </form>
              </details>
              <button
                id="hosted-editor-open"
                type="button"
                disabled={!hp.mapId || hp.openingMap || hp.loadingProject}
                mix={on("click", () => void controller.openSelectedHostedMap())}
              >
                Open hosted map
              </button>
              <button
                id="hosted-editor-compare"
                type="button"
                disabled={
                  !hp.mapId ||
                  hp.viewingHosted ||
                  hp.comparing ||
                  hp.loadingProject
                }
                mix={on(
                  "click",
                  () => void controller.compareSelectedHostedMap(),
                )}
              >
                Compare with current source
              </button>
              <button
                id="hosted-editor-copy"
                type="button"
                disabled={!hp.viewingHosted || hp.copying || hp.copied}
                mix={on(
                  "click",
                  () => void controller.makeLocalCopyFromPicker(),
                )}
              >
                Edit a local copy
              </button>
            </div>

            {hp.viewingHosted && (
              <div
                class="hosted-build-controls"
                mix={css({ display: "contents" })}
              >
                <button
                  id="hosted-start-build"
                  type="button"
                  disabled={!hp.buildCapability || hp.startingBuild}
                  title={
                    hp.buildCapability
                      ? hp.buildCapability.durationHint
                      : "External map compiler is not configured"
                  }
                  mix={on("click", () => void controller.startHostedBuild())}
                >
                  {hp.startingBuild ? "Building…" : "Compile BSP"}
                </button>
                {hp.builds[0] && (
                  <span id="hosted-build-status" role="status">
                    Latest build: {hp.builds[0].status} ({hp.builds[0].quality})
                  </span>
                )}
              </div>
            )}

            <details id="hosted-project-resources" hidden={!hp.project}>
              <summary>Project resources</summary>
              <p id="hosted-resource-status" role="status">
                {hp.resources.status ||
                  `${hp.resources.mounts.length} resources · ${Math.ceil(totalResourceBytes / (1024 * 1024))} / 1024 MiB`}
              </p>
              <ul id="hosted-resource-list">
                {hp.resources.loaded && hp.resources.mounts.length === 0 ? (
                  <li>No project resources yet</li>
                ) : (
                  hp.resources.mounts.map((mount) => (
                    <li key={mount.id}>
                      <a
                        href={`/api/projects/${encodeURIComponent(hp.project!.id)}/resources/${encodeURIComponent(mount.id)}/content`}
                        download={mount.displayName}
                        data-rmx-document
                      >
                        {mount.displayName}
                      </a>
                      <small>
                        {mount.kind} · {Math.ceil(mount.size / 1024)} KiB
                      </small>
                      {hp.project?.role === "owner" && (
                        <button
                          type="button"
                          aria-label={`Remove ${mount.displayName}`}
                          disabled={hp.resources.busy}
                          mix={on(
                            "click",
                            () =>
                              void controller.removeHostedProjectResource(
                                mount.id,
                              ),
                          )}
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))
                )}
              </ul>
              <div
                id="hosted-resource-upload"
                hidden={hp.project?.role !== "owner"}
              >
                <label for="hosted-resource-files">Upload project files</label>
                <input
                  id="hosted-resource-files"
                  type="file"
                  multiple
                  accept=".wad,.lmp,.pcx,.fgd,.def,.ent,.spr"
                  mix={ref((node: HTMLInputElement) => {
                    resourceFilesInput = node;
                  })}
                />
                <button
                  id="hosted-resource-upload-button"
                  type="button"
                  disabled={hp.resources.busy}
                  mix={on("click", async () => {
                    const files = [...(resourceFilesInput?.files ?? [])];
                    try {
                      resourceUploads(files, false);
                    } catch {
                      // Handled inside controller status.
                    }
                    if (
                      await controller.uploadHostedProjectResources(
                        files,
                        false,
                      )
                    ) {
                      if (resourceFilesInput) resourceFilesInput.value = "";
                    }
                  })}
                >
                  Upload files
                </button>
                <label for="hosted-resource-folder">Game asset folder</label>
                <input
                  id="hosted-resource-folder"
                  type="file"
                  multiple
                  mix={ref((node: HTMLInputElement) => {
                    resourceFolderInput = node;
                    node.setAttribute("webkitdirectory", "");
                  })}
                />
                <button
                  id="hosted-resource-folder-button"
                  type="button"
                  disabled={hp.resources.busy}
                  mix={on("click", async () => {
                    const files = [...(resourceFolderInput?.files ?? [])];
                    if (
                      await controller.uploadHostedProjectResources(files, true)
                    ) {
                      if (resourceFolderInput) resourceFolderInput.value = "";
                    }
                  })}
                >
                  Upload folder assets
                </button>
                <small>
                  Up to 512 MiB per file. Files are copied into this project.
                </small>
              </div>
            </details>

            <details id="hosted-project-access" hidden={!hp.access.projectId}>
              <summary>Project access</summary>
              <p id="hosted-access-status" role="status">
                {hp.access.status ||
                  `${accessMembers} members · showing ${accessVisible.length} of ${accessMatching.length} matching users`}
              </p>
              <label for="hosted-access-search">Find a signed-in user</label>
              <input
                id="hosted-access-search"
                type="search"
                placeholder="Name or username"
                autoComplete="off"
                value={hp.access.query}
                mix={on<HTMLInputElement>("input", (event) => {
                  controller.setHostedAccessQuery(event.currentTarget.value);
                })}
              />
              <ul id="hosted-access-list">
                {accessVisible.length === 0 ? (
                  <li>
                    {hp.access.users.length
                      ? "No users match this search"
                      : "People appear after they sign in to Maps"}
                  </li>
                ) : (
                  accessVisible.map((user) => (
                    <li>
                      <span>
                        {user.displayName} · @{user.username}
                      </span>
                      {user.role === "owner" ? (
                        <strong>Owner</strong>
                      ) : (
                        <span class="hosted-access-actions">
                          <select
                            aria-label={`Access role for ${user.displayName}`}
                            mix={on<HTMLSelectElement>("change", (event) => {
                              controller.setHostedAccessRoleSelection(
                                user.id,
                                event.currentTarget.value as
                                  | "editor"
                                  | "viewer",
                              );
                            })}
                          >
                            <option
                              value="editor"
                              selected={
                                (hp.access.selectedRoles.get(user.id) ??
                                  user.role) !== "viewer"
                              }
                            >
                              Editor
                            </option>
                            <option
                              value="viewer"
                              selected={
                                (hp.access.selectedRoles.get(user.id) ??
                                  user.role) === "viewer"
                              }
                            >
                              Viewer
                            </option>
                          </select>
                          <button
                            type="button"
                            disabled={hp.access.pendingUserId !== null}
                            mix={on(
                              "click",
                              () =>
                                void controller.updateHostedMemberRole(
                                  user.id,
                                  user.role,
                                  false,
                                ),
                            )}
                          >
                            {user.role ? "Update" : "Add"}
                          </button>
                          {user.role ? (
                            <button
                              type="button"
                              aria-label={`Remove access for ${user.displayName}`}
                              disabled={hp.access.pendingUserId !== null}
                              mix={on(
                                "click",
                                () =>
                                  void controller.updateHostedMemberRole(
                                    user.id,
                                    user.role,
                                    true,
                                  ),
                              )}
                            >
                              Remove
                            </button>
                          ) : null}
                        </span>
                      )}
                    </li>
                  ))
                )}
              </ul>
            </details>

            <button
              id="hosted-source-open"
              type="button"
              disabled={
                !controller.hostedMap ||
                controller.hostedMap.role === "viewer" ||
                !derived.editing ||
                controller.hostedSourceDialog.opening
              }
              mix={on("click", () => void controller.openHostedSourceDialog())}
            >
              Edit hosted source
            </button>

            <div class="hosted-presence-panel">
              <div id="hosted-share" class="hosted-share" hidden={!presence}>
                <label for="hosted-share-link">Share link</label>
                <input
                  id="hosted-share-link"
                  type="url"
                  value={
                    presence
                      ? hostedShareUrl(presence.mapId, location.origin)
                      : ""
                  }
                  readOnly
                />
                <button
                  id="hosted-copy-link"
                  type="button"
                  disabled={!presence}
                  mix={on("click", async () => {
                    if (!presence) return;
                    try {
                      await navigator.clipboard.writeText(
                        hostedShareUrl(presence.mapId, location.origin),
                      );
                      controller.setStatus("Hosted map link copied");
                    } catch {
                      const input =
                        document.querySelector<HTMLInputElement>(
                          "#hosted-share-link",
                        );
                      input?.focus();
                      input?.select();
                      controller.setStatus("Select the share link to copy it");
                    }
                  })}
                >
                  Copy link
                </button>
              </div>
              <output id="hosted-participants" aria-live="polite">
                {connected
                  ? `${presence.participants.length + 1} ${presence.participants.length === 0 ? "person" : "people"} here`
                  : presence?.connection === "connecting"
                    ? "Connecting to live room…"
                    : presence?.connection === "disconnected"
                      ? "Reconnecting to live room…"
                      : presence
                        ? "Viewing hosted map"
                        : ""}
              </output>
              <ul id="hosted-participant-list" aria-label="Live collaborators">
                {connected ? <li>{presence.displayName} (you)</li> : null}
                {connected &&
                  presence.participants.map((participant) => (
                    <li data-color={participant.color ?? undefined}>
                      {[
                        participant.displayName,
                        participant.viewport,
                        participant.selectedCount
                          ? `${participant.selectedCount} selected`
                          : "No selection",
                        ...(participant.editing ? ["Editing"] : []),
                      ].join(" · ")}
                    </li>
                  ))}
              </ul>
              {presence && (
                <button
                  id="hosted-local-copy"
                  type="button"
                  mix={on("click", () => void controller.makeLocalCopy())}
                >
                  Continue as local copy
                </button>
              )}
            </div>

            <div class="detached-editor-controls">
              <label for="detached-editor-map">Recovery copies</label>
              <select
                id="detached-editor-map"
                disabled={!hp.detached.copies.length || hp.detached.busy}
                mix={on<HTMLSelectElement>("change", (event) => {
                  controller.setSelectedDetachedId(event.currentTarget.value);
                })}
              >
                {hp.detached.copies.map((copy) => (
                  <option
                    value={copy.id}
                    selected={copy.id === hp.detached.selectedId}
                  >
                    {copy.fileName} ·{" "}
                    {new Date(copy.createdAt).toLocaleString()}
                  </option>
                ))}
              </select>
              <button
                id="detached-editor-open"
                type="button"
                disabled={!hp.detached.copies.length || hp.detached.busy}
                mix={on(
                  "click",
                  () => void controller.openSelectedDetachedCopy(),
                )}
              >
                Open recovery copy
              </button>
              {hp.detached.status && (
                <output role="status">{hp.detached.status}</output>
              )}
            </div>

            <p>
              Hosted members can edit with live sync. Source changes replace the
              hosted map after a version check. Recovery copies and source
              drafts stay on this device.
            </p>
          </div>
        </details>

        <button
          id="hosted-presence-toggle"
          class="hosted-presence-toggle"
          type="button"
          aria-controls="hosted-editor-picker"
          aria-expanded={controller.hostedPickerOpen}
          mix={on("click", () => {
            if (!pickerDetails) return;
            pickerDetails.open = !pickerDetails.open;
            controller.hostedPickerOpen = pickerDetails.open;
            handle.update();
          })}
        >
          <span
            class="hosted-presence-indicator"
            data-connection={presence?.connection ?? "local"}
          />
          <span>{presenceLabel}</span>
          {connected && (
            <span class="hosted-presence-people" aria-hidden="true">
              {collaborators.slice(0, 3).map((person) => (
                <span
                  class="hosted-presence-person"
                  data-color={person.color ?? undefined}
                  title={person.displayName}
                >
                  {person.displayName.charAt(0).toUpperCase()}
                </span>
              ))}
              {collaborators.length > 3 && (
                <span>+{collaborators.length - 3}</span>
              )}
            </span>
          )}
        </button>

        <button
          id="performance-toggle"
          type="button"
          aria-label="Performance diagnostics"
          title="Performance diagnostics"
          aria-pressed={controller.performanceDiagnostics.state().enabled}
          mix={on("click", () => controller.performanceDiagnostics.toggle())}
        >
          <i class="ph ph-chart-line" aria-hidden="true" />
        </button>

        <button
          id="toggle-inspector"
          type="button"
          aria-controls="editor-inspector"
          aria-expanded={ws.inspectorOpen}
          aria-label={ws.inspectorOpen ? "Hide inspector" : "Show inspector"}
          disabled={!hydrated}
          mix={on("click", () => controller.workspace.toggleInspector())}
        >
          Inspector
        </button>
      </header>
    );
  };
}
