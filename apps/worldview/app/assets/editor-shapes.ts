import {
  createBrushSelection,
  createSequentialIdFactory,
  createSimpleShapeBrushes,
  DEFAULT_SIMPLE_SHAPE_OPTIONS,
  type BrushBatchCreationCandidate,
  type EditorObjectViewState,
  type EditorSession,
  type EntityId,
  type SimpleShapeKind,
  type SimpleShapeOptions,
} from "@harrhy/maps-editor/core";
import {
  type EditorBrushCreateEvent,
  type EditorSourceRenderer,
} from "@harrhy/maps-editor/render";

export interface ShapeFields {
  readonly kind: SimpleShapeKind;
  readonly axis: string;
  readonly sides: string;
  readonly circleMode: SimpleShapeOptions["circleMode"];
  readonly thickness: string;
  readonly rings: string;
  readonly accuracy: string;
  readonly stepHeight: string;
  readonly stairDirection: SimpleShapeOptions["stairDirection"];
}

export interface EditorShapeState {
  readonly fields: ShapeFields;
  readonly hollow: boolean;
  readonly result: string;
  readonly visible: boolean;
}

function shapeFieldsFromOptions(options: SimpleShapeOptions): ShapeFields {
  return {
    kind: options.kind,
    axis: String(options.axis),
    sides: String(options.sides),
    circleMode: options.circleMode,
    thickness: String(options.thickness),
    rings: String(options.rings),
    accuracy: String(options.accuracy),
    stepHeight: String(options.stepHeight),
    stairDirection: options.stairDirection,
  };
}

function number(raw: string): number {
  const value = raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(value))
    throw new Error("Shape values must be finite numbers");
  return value;
}

function integer(
  value: number,
  min: number,
  max: number,
  label: string,
): number {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${label} must be an integer from ${min} to ${max}`);
  return value;
}

function shapeLabel(kind: SimpleShapeKind): string {
  return kind === "uv-sphere"
    ? "UV spheroid"
    : kind === "ico-sphere"
      ? "icosphere"
      : kind;
}

export function createEditorShapes(options: {
  session(): EditorSession;
  renderer(): EditorSourceRenderer | null;
  viewState(): EditorObjectViewState;
  tool(): string;
  selectTool(tool: string): void;
  material(): string;
  openGroupEntityId(): EntityId | undefined;
  canEdit(): boolean;
  status(message: string): void;
  onUpdate(): void;
}) {
  let shapeOptions = DEFAULT_SIMPLE_SHAPE_OPTIONS;
  let fields: ShapeFields = shapeFieldsFromOptions(shapeOptions);
  let hollow = shapeOptions.hollow;
  let result = "Drag to draw";
  let candidate: BrushBatchCreationCandidate | null = null;
  let prefix: string | null = null;

  function state(): EditorShapeState {
    return {
      fields,
      hollow,
      result,
      visible: options.tool() === "create",
    };
  }

  function sync() {
    fields = shapeFieldsFromOptions(shapeOptions);
    hollow = shapeOptions.hollow;
    options.onUpdate();
  }

  function readOptions(): SimpleShapeOptions {
    const next: SimpleShapeOptions = {
      kind: fields.kind,
      axis: integer(Number(fields.axis), 0, 2, "Shape axis") as 0 | 1 | 2,
      sides: integer(number(fields.sides), 3, 96, "Sides"),
      circleMode: fields.circleMode,
      hollow,
      thickness: integer(number(fields.thickness), 1, 1024, "Thickness"),
      rings: integer(number(fields.rings), 1, 32, "Rings"),
      accuracy: integer(number(fields.accuracy), 1, 3, "Accuracy"),
      stepHeight: integer(number(fields.stepHeight), 1, 1024, "Step height"),
      stairDirection: fields.stairDirection,
    };
    if (
      next.circleMode === "scalable" &&
      ![12, 24, 48, 96].includes(next.sides)
    )
      return { ...next, sides: 12 };
    return next;
  }

  function handleInput() {
    try {
      shapeOptions = readOptions();
      result = `${shapeLabel(shapeOptions.kind)} ready`;
      sync();
    } catch (error) {
      options.status(error instanceof Error ? error.message : String(error));
      options.onUpdate();
    }
  }

  function restore() {
    const session = options.session();
    options
      .renderer()
      ?.setDocument(session.document, session.selection, options.viewState());
  }

  function handleCreate(event: EditorBrushCreateEvent) {
    if (event.phase === "cancel" || !event.bounds) {
      candidate = null;
      prefix = null;
      result = "Drag to draw";
      restore();
      options.onUpdate();
      return;
    }
    if (!options.canEdit()) return;
    try {
      prefix ??= `tea-shape-${crypto.randomUUID()}`;
      const brushes = createSimpleShapeBrushes(
        event.bounds,
        options.material(),
        shapeOptions,
        createSequentialIdFactory(prefix),
      );
      const label = `Create ${shapeLabel(shapeOptions.kind)}`;
      const next = options
        .session()
        .createBrushesCandidate(brushes, label, options.openGroupEntityId());
      if (event.phase === "preview") {
        candidate = next;
        options
          .renderer()
          ?.setPreviewDocument(
            next.document,
            createBrushSelection(next.selectionAfter),
            next.selectionAfter,
          );
        result = `${brushes.length} ${brushes.length === 1 ? "brush" : "brushes"}`;
        options.onUpdate();
      } else {
        options.session().commitBatchCreationCandidate(candidate ?? next);
        candidate = null;
        prefix = null;
        result = `${brushes.length} created`;
        options.status(label);
        options.onUpdate();
      }
    } catch (error) {
      candidate = null;
      prefix = null;
      result = "Invalid bounds or options";
      restore();
      options.status(error instanceof Error ? error.message : String(error));
      options.onUpdate();
    }
  }

  return {
    state,
    setField<K extends keyof ShapeFields>(field: K, value: ShapeFields[K]) {
      fields = { ...fields, [field]: value };
      handleInput();
    },
    setHollow(next: boolean) {
      hollow = next;
      handleInput();
    },
    activate() {
      options.selectTool("create");
    },
    handleCreate,
    refresh() {
      sync();
    },
    reset() {
      candidate = null;
      prefix = null;
      result = "Drag to draw";
      options.onUpdate();
    },
  };
}
