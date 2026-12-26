import { InlineConfirmDelete, InlineRename } from "@harrhy/ui/interactive";
import { on, type Handle } from "remix/component";
import {
  DEFAULT_FAVORITES,
  loadSavedCommands,
  persistSavedCommands,
  renameSavedCommand,
} from "../saved-commands.ts";

export interface SavedCommandsBarProps {
  commandText: string;
  disabled: boolean;
  onSelectCommand: (command: string) => void;
  onError: (message: string) => void;
}

export function SavedCommandsBar(handle: Handle<SavedCommandsBarProps>) {
  let favorites: Record<string, string> = { ...DEFAULT_FAVORITES };
  let hydratedStorage = false;
  let selectedName = Object.keys(favorites)[0] ?? "";
  let mode: "idle" | "save" | "rename" | "confirm-delete" = "idle";

  function persist(next: Record<string, string>) {
    favorites = next;
    if (!persistSavedCommands(next)) {
      handle.props.onError(
        "This browser could not save favorites. Allow local storage, or copy the command before leaving.",
      );
    }
  }

  function commitEditor(trimmed: string) {
    if (!trimmed) return;
    if (mode === "rename" && selectedName) {
      persist(renameSavedCommand(favorites, selectedName, trimmed));
      selectedName = trimmed;
    } else {
      persist({ ...favorites, [trimmed]: handle.props.commandText });
      selectedName = trimmed;
    }
    mode = "idle";
    handle.update();
  }

  function confirmDelete() {
    if (!selectedName || !(selectedName in favorites)) {
      mode = "idle";
      handle.update();
      return;
    }
    const next = { ...favorites };
    delete next[selectedName];
    persist(next);
    selectedName = Object.keys(next)[0] ?? "";
    mode = "idle";
    handle.update();
  }

  return () => {
    const { disabled, onSelectCommand } = handle.props;

    if (!hydratedStorage) {
      handle.queueTask(() => {
        if (hydratedStorage) return;
        hydratedStorage = true;
        const stored = loadSavedCommands();
        favorites = stored;
        const names = Object.keys(stored);
        if (!names.includes(selectedName)) {
          selectedName = names[0] ?? "";
          if (selectedName) {
            onSelectCommand(stored[selectedName]);
          }
        }
        handle.update();
      });
    }

    const names = Object.keys(favorites);
    const hasSelected = Boolean(selectedName && selectedName in favorites);

    return (
      <>
        <div class="favorite-row">
          <label
            mix={on("change", (event) => {
              if (!(event.target instanceof HTMLSelectElement)) return;
              const chosen = event.target.value;
              selectedName = chosen;
              mode = "idle";
              if (chosen in favorites) {
                onSelectCommand(favorites[chosen]);
              }
              handle.update();
            })}
          >
            Saved commands
            <select
              id="favorites"
              name="favorites"
              value={selectedName}
              disabled={names.length === 0 || disabled}
            >
              {names.length === 0 ? (
                <option value="">No saved commands</option>
              ) : (
                names.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))
              )}
            </select>
          </label>

          <button
            id="save-favorite"
            type="button"
            disabled={disabled}
            mix={on("click", () => {
              mode = "save";
              handle.update();
            })}
          >
            Save command
          </button>

          <button
            id="rename-favorite"
            type="button"
            disabled={!hasSelected || disabled}
            mix={on("click", () => {
              mode = "rename";
              handle.update();
            })}
          >
            Rename
          </button>

          <button
            id="delete-favorite"
            type="button"
            disabled={!hasSelected || disabled}
            mix={on("click", () => {
              mode = "confirm-delete";
              handle.update();
            })}
          >
            Delete saved
          </button>
        </div>

        <InlineRename
          value={
            mode === "rename" ? selectedName : selectedName || "My command"
          }
          editing={mode === "save" || mode === "rename"}
          commitUnchanged
          maxLength={80}
          placeholder="My command"
          fieldLabel={
            mode === "rename"
              ? "Rename saved command"
              : "Name this saved command"
          }
          submitLabel={mode === "rename" ? "Save name" : "Save"}
          submitClass="primary"
          formClass="favorite-inline-panel"
          onCommit={commitEditor}
          onCancel={() => {
            mode = "idle";
            handle.update();
          }}
          renderDisplay={() => null}
        />

        <InlineConfirmDelete
          open={mode === "confirm-delete" && hasSelected}
          class="favorite-inline-panel"
          ariaLabel="Confirm delete saved command"
          prompt={`Delete “${selectedName}” from saved commands?`}
          confirmLabel="Confirm delete"
          confirmClass="danger"
          onConfirm={confirmDelete}
          onCancel={() => {
            mode = "idle";
            handle.update();
          }}
        />
      </>
    );
  };
}
