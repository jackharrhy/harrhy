import {
  css,
  on,
  ref,
  type Handle,
  type Props,
  type RemixNode,
} from "remix/component";
import { focusStyles } from "./recipes.ts";
import { space } from "./spacing.ts";
import { tokens } from "./theme.ts";

export interface DismissOnOutsideOrEscapeOptions {
  isOpen: () => boolean;
  onDismiss: (reason: "outside" | "escape") => void;
  returnFocusTo?: () => HTMLElement | null | undefined;
  outsideEvent?: "click" | "pointerdown";
}

/** Dismisses an open disclosure/menu on outside pointer/click or Escape, with optional focus return. */
export function dismissOnOutsideOrEscape(
  options: DismissOnOutsideOrEscapeOptions,
) {
  return ref((node, signal) => {
    const ownerDoc = node.ownerDocument;
    if (!ownerDoc) return;
    ownerDoc.addEventListener(
      options.outsideEvent ?? "click",
      (event) => {
        if (!options.isOpen()) return;
        if (event.target instanceof Node && node.contains(event.target)) return;
        options.onDismiss("outside");
      },
      { signal },
    );
    ownerDoc.addEventListener(
      "keydown",
      (event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !options.isOpen()
        ) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        options.onDismiss("escape");
        const focusTarget = options.returnFocusTo?.();
        if (focusTarget) queueMicrotask(() => focusTarget.focus());
      },
      { signal },
    );
  });
}

export interface FileDropzoneProps extends Omit<
  Props<"div">,
  "children" | "onDrop"
> {
  as?: "div" | "label";
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  inputId?: string;
  dragOverClass?: string;
  disabled?: boolean;
  children?: RemixNode;
}

function pickAcceptedFiles(
  raw: FileList | null | undefined,
  accept: string | undefined,
  multiple: boolean,
): File[] {
  const list = Array.from(raw ?? []);
  if (list.length === 0) return [];
  const rules = (accept ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const filtered =
    rules.length === 0
      ? list
      : list.filter((file) => {
          const mime = (file.type || "").toLowerCase();
          const name = (file.name || "").toLowerCase();
          return rules.some((rule) =>
            rule === "*/*"
              ? true
              : rule.startsWith(".")
                ? name.endsWith(rule)
                : rule.endsWith("/*")
                  ? mime.startsWith(rule.slice(0, -1))
                  : mime === rule,
          );
        });
  return multiple ? filtered : filtered.slice(0, 1);
}

export function FileDropzone(handle: Handle<FileDropzoneProps>) {
  let dragOver = false;

  return () => {
    const {
      as = "div",
      onFiles,
      accept,
      multiple = false,
      inputId,
      dragOverClass,
      disabled = false,
      class: className,
      mix,
      children,
      ...rest
    } = handle.props;

    const mergedClass =
      dragOver && dragOverClass
        ? className
          ? `${className} ${dragOverClass}`
          : dragOverClass
        : className;

    const dragHandlers: Props<"div">["mix"] = [
      on("dragover", (event) => {
        if (disabled) return;
        event.preventDefault();
        if (!dragOver) {
          dragOver = true;
          handle.update();
        }
      }),
      on("dragleave", (event) => {
        const related = event.relatedTarget as Node | null;
        if ((!related || !event.currentTarget.contains(related)) && dragOver) {
          dragOver = false;
          handle.update();
        }
      }),
      on("drop", (event) => {
        if (disabled) return;
        event.preventDefault();
        const wasDragOver = dragOver;
        dragOver = false;
        const picked = pickAcceptedFiles(
          event.dataTransfer?.files,
          accept,
          multiple,
        );
        if (picked.length > 0) onFiles(picked);
        if (wasDragOver) handle.update();
      }),
    ];

    if (as === "label") {
      return (
        <label
          {...(rest as unknown as Props<"label">)}
          class={mergedClass}
          data-drag={dragOver ? "true" : "false"}
          mix={[mix, dragHandlers] as unknown as Props<"label">["mix"]}
        >
          {children}
          <input
            id={inputId}
            type="file"
            accept={accept}
            multiple={multiple || undefined}
            disabled={disabled || undefined}
            hidden
            mix={on("change", (event) => {
              const picked = pickAcceptedFiles(
                event.currentTarget.files,
                accept,
                multiple,
              );
              event.currentTarget.value = "";
              if (picked.length > 0) onFiles(picked);
            })}
          />
        </label>
      );
    }

    return (
      <div
        {...rest}
        class={mergedClass}
        data-drag={dragOver ? "true" : "false"}
        mix={[mix, dragHandlers]}
      >
        {children}
      </div>
    );
  };
}

const defaultRenameFormStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.75),
  margin: 0,
  maxWidth: "100%",
});

const defaultRenameInputStyles = css({
  boxSizing: "border-box",
  font: "inherit",
  color: tokens.ink,
  background: tokens.surface,
  border: `1px solid ${tokens.control.border}`,
  borderRadius: "4px",
  padding: "0.18rem 0.4rem",
  minWidth: 0,
});

const defaultRenameTriggerStyles = css({
  appearance: "none",
  border: "1px solid transparent",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  padding: "0.15rem 0.35rem",
  borderRadius: "4px",
  cursor: "pointer",
  textAlign: "left",
  maxWidth: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "&:hover": { background: tokens.hoverSurface },
});

export interface InlineRenameProps {
  value: string;
  onCommit: (nextValue: string) => void | Promise<void>;
  onCancel?: () => void;
  editing?: boolean;
  editSignal?: number;
  allowEmpty?: boolean;
  commitUnchanged?: boolean;
  commitOnBlur?: boolean;
  disabled?: boolean;
  maxLength?: number;
  placeholder?: string;
  ariaLabel?: string;
  fieldLabel?: string;
  submitLabel?: string;
  cancelLabel?: string;
  formClass?: string;
  inputClass?: string;
  inputStyle?: Props<"input">["style"];
  triggerClass?: string;
  triggerTitle?: string;
  submitClass?: string;
  cancelClass?: string;
  formMix?: Props<"form">["mix"];
  inputMix?: Props<"input">["mix"];
  triggerMix?: Props<"button">["mix"];
  renderDisplay?: (startEditing: () => void) => RemixNode;
}

export function InlineRename(handle: Handle<InlineRenameProps>) {
  let internalEditing = Boolean(handle.props.editing);
  let lastControlledEditing = handle.props.editing;
  let seenSignal = handle.props.editSignal;
  let draft = handle.props.value;
  let focusQueued = false;
  let inputEl: HTMLInputElement | null = null;

  function isEditing(): boolean {
    return handle.props.editing !== undefined
      ? handle.props.editing
      : internalEditing;
  }

  function queueSelectFocus(): void {
    if (focusQueued) return;
    focusQueued = true;
    queueMicrotask(() => {
      focusQueued = false;
      if (inputEl?.isConnected) {
        inputEl.focus();
        inputEl.select();
      }
    });
  }

  function start(): void {
    if (handle.props.disabled) return;
    draft = handle.props.value;
    internalEditing = true;
    queueSelectFocus();
    handle.update();
  }

  function cancel(): void {
    if (!isEditing()) return;
    internalEditing = false;
    handle.props.onCancel?.();
    handle.update();
  }

  function commit(): void {
    if (!isEditing() || handle.props.disabled) return;
    const {
      value,
      maxLength,
      allowEmpty = false,
      commitUnchanged = false,
      onCommit,
      onCancel,
    } = handle.props;
    let next = draft.trim();
    if (typeof maxLength === "number" && maxLength > 0) {
      next = next.slice(0, maxLength);
    }
    internalEditing = false;
    if (!allowEmpty && !next) {
      onCancel?.();
      handle.update();
      return;
    }
    handle.update();
    if (commitUnchanged || next !== value) void onCommit(next);
    else onCancel?.();
  }

  return () => {
    const props = handle.props;
    if (props.editing !== lastControlledEditing) {
      const becameActive = Boolean(props.editing) && !lastControlledEditing;
      lastControlledEditing = props.editing;
      internalEditing = Boolean(props.editing);
      if (becameActive) {
        draft = props.value;
        queueSelectFocus();
      }
    }
    if (props.editSignal !== undefined && props.editSignal !== seenSignal) {
      seenSignal = props.editSignal;
      draft = props.value;
      internalEditing = true;
      queueSelectFocus();
    }

    if (!isEditing()) {
      if (props.renderDisplay) return props.renderDisplay(start);
      return (
        <button
          type="button"
          class={props.triggerClass}
          title={props.triggerTitle ?? "Rename"}
          disabled={props.disabled}
          mix={
            props.triggerClass
              ? [props.triggerMix, on("click", start)]
              : [
                  defaultRenameTriggerStyles,
                  focusStyles,
                  props.triggerMix,
                  on("click", start),
                ]
          }
        >
          {props.value}
        </button>
      );
    }

    const commitOnBlur = props.commitOnBlur ?? !props.submitLabel;
    const inputNode = (
      <input
        type="text"
        class={props.inputClass}
        style={props.inputStyle}
        value={draft}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        aria-label={props.fieldLabel ? undefined : props.ariaLabel}
        disabled={props.disabled}
        required={!props.allowEmpty || undefined}
        mix={[
          props.inputClass ? undefined : defaultRenameInputStyles,
          props.inputMix,
          ref((node, signal) => {
            inputEl = node;
            queueSelectFocus();
            signal.addEventListener(
              "abort",
              () => {
                if (inputEl === node) inputEl = null;
              },
              { once: true },
            );
          }),
          on("click", (event) => event.stopPropagation()),
          on("input", (event) => {
            draft = event.currentTarget.value;
            handle.update();
          }),
          on("keydown", (event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancel();
            } else if (event.key === "Enter" && !props.submitLabel) {
              event.preventDefault();
              commit();
            }
          }),
          on("blur", () => {
            if (commitOnBlur && isEditing()) commit();
          }),
        ]}
      />
    );

    return (
      <form
        class={props.formClass}
        mix={[
          props.formClass ? undefined : defaultRenameFormStyles,
          props.formMix,
          on("submit", (event) => {
            event.preventDefault();
            commit();
          }),
        ]}
      >
        {props.fieldLabel ? (
          <label>
            {props.fieldLabel}
            {inputNode}
          </label>
        ) : (
          inputNode
        )}
        {props.submitLabel ? (
          <>
            <button
              type="submit"
              class={props.submitClass}
              disabled={props.disabled || (!props.allowEmpty && !draft.trim())}
            >
              {props.submitLabel}
            </button>
            <button
              type="button"
              class={props.cancelClass}
              mix={on("click", cancel)}
            >
              {props.cancelLabel ?? "Cancel"}
            </button>
          </>
        ) : null}
      </form>
    );
  };
}

const defaultConfirmWrapStyles = css({
  display: "inline-flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: space(0.75),
});
const defaultConfirmPromptStyles = css({
  fontSize: "0.76rem",
  color: tokens.ink,
  fontWeight: 500,
});
const defaultConfirmActionsStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.5),
});
const defaultConfirmBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.danger}`,
  background: tokens.danger,
  color: tokens.onDanger,
  font: "inherit",
  fontSize: "0.74rem",
  fontWeight: 600,
  padding: "0.2rem 0.5rem",
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover:not(:disabled)": { opacity: 0.9 },
  "&:disabled": { opacity: 0.6, cursor: "wait" },
});
const defaultCancelBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  font: "inherit",
  fontSize: "0.74rem",
  fontWeight: 500,
  padding: "0.2rem 0.5rem",
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover": { background: tokens.hoverSurface },
});
const defaultDeleteTriggerStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.danger,
  font: "inherit",
  fontSize: "0.74rem",
  fontWeight: 500,
  padding: "0.2rem 0.45rem",
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover:not(:disabled)": { background: tokens.dangerSurface },
});

export interface InlineConfirmDeleteProps {
  prompt: RemixNode;
  onConfirm?: () => void | Promise<void>;
  confirmAction?: RemixNode;
  open?: boolean;
  onCancel?: () => void;
  triggerLabel?: RemixNode;
  confirmLabel?: RemixNode;
  cancelLabel?: RemixNode;
  ariaLabel?: string;
  class?: string;
  promptClass?: string;
  actionsClass?: string;
  triggerClass?: string;
  triggerRole?: Props<"button">["role"];
  confirmClass?: string;
  cancelClass?: string;
  disabled?: boolean;
  mix?: Props<"div">["mix"];
  triggerMix?: Props<"button">["mix"];
}

export function InlineConfirmDelete(handle: Handle<InlineConfirmDeleteProps>) {
  let internalOpen = Boolean(handle.props.open);
  let busy = false;

  function cancel(): void {
    internalOpen = false;
    handle.props.onCancel?.();
    handle.update();
  }

  async function confirm(): Promise<void> {
    if (busy || handle.props.disabled) return;
    const fn = handle.props.onConfirm;
    if (!fn) {
      internalOpen = false;
      handle.update();
      return;
    }
    busy = true;
    handle.update();
    try {
      await fn();
    } finally {
      busy = false;
      internalOpen = false;
      if (!handle.signal.aborted) handle.update();
    }
  }

  return () => {
    const props = handle.props;
    const active = props.open !== undefined ? props.open : internalOpen;
    if (!active) {
      if (props.open !== undefined) return null;
      return (
        <button
          type="button"
          role={props.triggerRole}
          class={props.triggerClass}
          disabled={props.disabled}
          mix={[
            props.triggerClass ? undefined : defaultDeleteTriggerStyles,
            props.triggerMix,
            on("click", () => {
              internalOpen = true;
              handle.update();
            }),
          ]}
        >
          {props.triggerLabel ?? "Delete"}
        </button>
      );
    }

    return (
      <div
        class={props.class}
        role="region"
        aria-label={props.ariaLabel ?? "Confirm delete"}
        mix={[
          props.class ? undefined : defaultConfirmWrapStyles,
          props.mix,
          on("keydown", (event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }),
        ]}
      >
        <span
          class={props.promptClass}
          mix={props.promptClass ? undefined : defaultConfirmPromptStyles}
        >
          {props.prompt}
        </span>
        <div
          class={props.actionsClass}
          mix={props.actionsClass ? undefined : defaultConfirmActionsStyles}
        >
          {props.confirmAction ?? (
            <button
              type="button"
              class={props.confirmClass}
              disabled={busy || props.disabled}
              mix={[
                props.confirmClass ? undefined : defaultConfirmBtnStyles,
                on("click", () => void confirm()),
              ]}
            >
              {props.confirmLabel ?? "Delete"}
            </button>
          )}
          <button
            type="button"
            class={props.cancelClass}
            mix={[
              props.cancelClass ? undefined : defaultCancelBtnStyles,
              on("click", cancel),
            ]}
          >
            {props.cancelLabel ?? "Cancel"}
          </button>
        </div>
      </div>
    );
  };
}

export type ToastKind = "info" | "loading" | "error" | "success";

export interface ToastMessage {
  kind: ToastKind;
  message: string;
}

export interface CreateToastControllerOptions {
  initial?: ToastMessage | null;
  initialDurationMs?: number;
}

export interface ToastController {
  readonly current: ToastMessage | null;
  show: (message: string, kind?: ToastKind, durationMs?: number) => void;
  loading: (message: string) => void;
  info: (message: string, durationMs?: number) => void;
  success: (message: string, durationMs?: number) => void;
  error: (message: string, durationMs?: number) => void;
  hide: () => void;
}

export function createToastController(
  handle: Handle<unknown>,
  options: CreateToastControllerOptions = {},
): ToastController {
  let current: ToastMessage | null = options.initial ?? null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearTimer(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  handle.signal.addEventListener("abort", clearTimer, { once: true });

  function scheduleAutoHide(durationMs: number): void {
    clearTimer();
    if (durationMs > 0 && typeof setTimeout === "function") {
      timer = setTimeout(() => {
        timer = undefined;
        current = null;
        if (!handle.signal.aborted) handle.update();
      }, durationMs);
    }
  }

  if (current && typeof window !== "undefined") {
    scheduleAutoHide(options.initialDurationMs ?? 5200);
  }

  function show(
    message: string,
    kind: ToastKind = "info",
    durationMs = 2400,
  ): void {
    current = { kind, message };
    scheduleAutoHide(durationMs);
    if (!handle.signal.aborted) handle.update();
  }

  function hide(): void {
    clearTimer();
    if (current !== null) {
      current = null;
      if (!handle.signal.aborted) handle.update();
    }
  }

  return {
    get current() {
      return current;
    },
    show,
    loading: (msg) => show(msg, "loading", 0),
    info: (msg, ms = 2400) => show(msg, "info", ms),
    success: (msg, ms = 2400) => show(msg, "success", ms),
    error: (msg, ms = 5200) => show(msg, "error", ms),
    hide,
  };
}

const toastStyles = css({
  position: "absolute",
  left: "0.875rem",
  bottom: "0.875rem",
  zIndex: 45,
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  maxWidth: "min(25rem, calc(100% - 1.75rem))",
  padding: "0.5rem 0.75rem",
  borderRadius: "8px",
  background: "#1d1b19",
  color: "#ffffff",
  fontSize: "0.78rem",
  fontWeight: 500,
  boxShadow: "0 8px 24px rgba(20, 18, 15, 0.22)",
  "&[data-kind='error']": { background: "#9f1d1d" },
  "&[data-kind='success']": { background: "#166534" },
  "@media (max-width: 52rem)": {
    left: "0.625rem",
    right: "0.625rem",
    bottom: "calc(4.625rem + env(safe-area-inset-bottom, 0px))",
    maxWidth: "none",
  },
});

const toastCloseStyles = css({
  appearance: "none",
  border: "none",
  background: "transparent",
  color: "rgba(255, 255, 255, 0.78)",
  fontSize: "0.95rem",
  lineHeight: 1,
  padding: "0 0.15rem",
  marginLeft: "auto",
  cursor: "pointer",
  "&:hover": { color: "#ffffff" },
});

export interface ToastProps extends Omit<Props<"div">, "children"> {
  toast: ToastMessage | null;
  onDismiss?: () => void;
}

export function Toast(handle: Handle<ToastProps>) {
  return () => {
    const { toast, onDismiss, mix, ...rest } = handle.props;
    if (!toast) return null;
    return (
      <div
        {...rest}
        data-kind={toast.kind}
        role="status"
        aria-live="polite"
        mix={[toastStyles, mix]}
      >
        <span>{toast.message}</span>
        {onDismiss ? (
          <button
            type="button"
            aria-label="Dismiss notification"
            mix={[toastCloseStyles, on("click", onDismiss)]}
          >
            ×
          </button>
        ) : null}
      </div>
    );
  };
}
