import { connectSchemaSpace } from "@harrhy/orbit/client";
import { displayHandle } from "@harrhy/atproto";
import { mountProseEditor } from "@harrhy/prose";
import type {
  WorkspaceEphemeral,
  WorkspaceTaskRow,
  WorkspaceViews,
} from "../routers/workspace-space.ts";

const root = document.getElementById("orbit-space-root");
if (root) {
  const spaceId = root.dataset.spaceId!;
  const docId = root.dataset.docId ?? "main";
  const localDomain = root.dataset.localDomain ?? "harrhy.xyz";
  const isViewer = root.dataset.role === "viewer";

  const titleInput = document.getElementById(
    "space-doc-title",
  ) as HTMLInputElement;
  const mdHidden = document.getElementById(
    "space-doc-markdown",
  ) as HTMLTextAreaElement;
  const proseHost = document.getElementById("space-prose-host") as HTMLElement;
  const connBadge = document.getElementById("space-conn-badge")!;
  const saveStatus = document.getElementById("space-save-status")!;
  const tasksList = document.getElementById("space-tasks-list")!;
  const taskForm = document.getElementById(
    "space-task-form",
  ) as HTMLFormElement | null;
  const taskInput = document.getElementById(
    "space-task-input",
  ) as HTMLInputElement | null;
  const presenceEl = document.getElementById("space-presence")!;
  const membersEl = document.getElementById("space-members")!;
  const inviteBtn = document.getElementById(
    "space-invite-btn",
  ) as HTMLButtonElement | null;
  const inviteOutput = document.getElementById(
    "space-invite-output",
  ) as HTMLInputElement | null;

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${proto}//${location.host}/api/spaces/${encodeURIComponent(spaceId)}/ws`;
  const space = connectSchemaSpace<WorkspaceViews, WorkspaceEphemeral>(wsUrl);

  let saveTimer = 0;
  let lastSavedMd = mdHidden.value;

  const prose = mountProseEditor({
    parent: proseHost,
    initialMarkdown: mdHidden.value,
    placeholder: "Write workspace notes, specs, or drafts…",
    onChange(nextMd) {
      lastSavedMd = nextMd;
      if (isViewer) return;
      saveStatus.textContent = "Saving…";
      space.sendEphemeral({ typing: true, activeDocId: docId });
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        void space
          .call("saveDoc", {
            id: docId,
            title: titleInput.value.trim() || "Untitled",
            markdown: nextMd,
          })
          .then(() => {
            saveStatus.textContent = "Synced";
          })
          .catch((err) => {
            saveStatus.textContent =
              err instanceof Error ? err.message : "Save error";
          });
      }, 240);
    },
  });

  if (isViewer) {
    prose.editor.setEditable(false);
  }

  titleInput.addEventListener("input", () => {
    if (isViewer) return;
    saveStatus.textContent = "Saving…";
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      void space
        .call("saveDoc", {
          id: docId,
          title: titleInput.value.trim() || "Untitled",
          markdown: prose.getMarkdown(),
        })
        .then(() => {
          saveStatus.textContent = "Synced";
        });
    }, 240);
  });

  function renderTasks(items: WorkspaceTaskRow[]) {
    if (items.length === 0) {
      const empty = document.createElement("span");
      empty.textContent = "No tasks yet.";
      empty.style.color = "var(--hui-muted)";
      empty.style.fontSize = "0.84rem";
      tasksList.replaceChildren(empty);
      return;
    }
    tasksList.replaceChildren(
      ...items.map((t) => {
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.alignItems = "center";
        row.style.justifyContent = "space-between";
        row.style.gap = "0.45rem";
        row.style.fontSize = "0.84rem";

        const label = document.createElement("label");
        label.style.display = "flex";
        label.style.alignItems = "center";
        label.style.gap = "0.4rem";
        label.style.cursor = "pointer";
        label.style.textDecoration = t.done ? "line-through" : "none";
        label.style.color = t.done ? "var(--hui-muted)" : "var(--hui-ink)";

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = t.done;
        cb.disabled = isViewer;
        cb.addEventListener("change", () => {
          void space.call("toggleTask", { id: t.id, done: cb.checked });
        });

        const text = document.createElement("span");
        text.textContent = t.title;

        label.appendChild(cb);
        label.appendChild(text);
        row.appendChild(label);

        if (!isViewer) {
          const del = document.createElement("button");
          del.type = "button";
          del.textContent = "×";
          del.title = `Delete ${t.title}`;
          del.style.border = "1px solid var(--hui-border)";
          del.style.background = "var(--hui-surface)";
          del.style.borderRadius = "4px";
          del.style.cursor = "pointer";
          del.style.width = "1.5rem";
          del.style.height = "1.5rem";
          del.addEventListener("click", () => {
            void space.call("deleteTask", { id: t.id });
          });
          row.appendChild(del);
        }
        return row;
      }),
    );
  }

  taskForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const title = taskInput?.value.trim() ?? "";
    if (!title) return;
    taskInput!.value = "";
    void space.call("addTask", { title });
  });

  space.watch((snap) => {
    connBadge.textContent = snap.connected ? "Live" : "Reconnecting…";

    const doc =
      snap.views.docs?.find((d) => d.id === docId) ?? snap.views.docs?.[0];
    if (doc) {
      if (
        document.activeElement !== titleInput &&
        titleInput.value !== doc.title
      ) {
        titleInput.value = doc.title;
      }
      if (!prose.editor.isFocused && doc.markdown !== lastSavedMd) {
        lastSavedMd = doc.markdown;
        // Remote update while not focused
        prose.editor.commands.setContent(doc.markdown);
      }
    }

    if (snap.views.tasks) {
      renderTasks(snap.views.tasks);
    }

    const peers = Object.values(snap.ephemeral);
    if (peers.length === 0) {
      presenceEl.textContent = "Just you here";
    } else {
      presenceEl.replaceChildren(
        ...peers.map((p) => {
          const el = document.createElement("div");
          el.textContent = `${displayHandle(p.handle, localDomain)}${p.payload.typing ? " (typing…)" : ""}`;
          return el;
        }),
      );
    }

    membersEl.replaceChildren(
      ...snap.members.map((m) => {
        const row = document.createElement("div");
        row.textContent = `${displayHandle(m.handle, localDomain)} · ${m.role}`;
        return row;
      }),
    );
  });

  inviteBtn?.addEventListener("click", async () => {
    inviteBtn.disabled = true;
    try {
      const res = await fetch(
        `/api/spaces/${encodeURIComponent(spaceId)}/invites`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "editor" }),
        },
      );
      if (!res.ok) throw new Error("Could not create invite");
      const data = (await res.json()) as { url: string };
      if (inviteOutput) {
        inviteOutput.hidden = false;
        inviteOutput.value = data.url;
        inviteOutput.select();
      }
    } finally {
      inviteBtn.disabled = false;
    }
  });
}
