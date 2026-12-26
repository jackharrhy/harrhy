import { InlineRename } from "@harrhy/ui/interactive";
import type { Handle } from "remix/component";

export function RefBoardTitle(
  handle: Handle<{
    title: string;
    renameSignal: number;
    onRename: (nextTitle: string) => Promise<void> | void;
  }>,
) {
  return () => {
    const { title, renameSignal, onRename } = handle.props;
    return (
      <div class="ref-title-wrap">
        <InlineRename
          value={title}
          editSignal={renameSignal}
          maxLength={100}
          ariaLabel="Board title"
          formClass="ref-rename-form"
          inputClass="ref-rename-input"
          triggerClass="ref-board-title-btn"
          triggerTitle="Rename board"
          onCommit={onRename}
        />
      </div>
    );
  };
}
