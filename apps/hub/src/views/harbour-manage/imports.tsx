import {
  Button,
  ButtonLink,
  Field,
  Input,
  Text,
  Textarea,
} from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import type { HarbourManageSnapshot } from "../../orbs/harbour/store/index.ts";
import { HarbourEntityPicker } from "../harbour/entity-picker.tsx";
import {
  formatDateTime,
  resolveImageSrc,
  type HarbourHrefBuilder,
} from "./helpers.ts";
import { HarbourBadge, HarbourPageHeader } from "./shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  formGridStyles,
  formStackStyles,
  harbourTableStyles,
  listCardStyles,
  rowActionsStyles,
  tableCardStyles,
  type HarbourBadgeTone,
} from "./styles.ts";

export function ImportSourceEditorDialog(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    editId?: string;
    isNew?: boolean;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const { snapshot, editId, isNew, actionPath, buildHref } = handle.props;

    const editingSource = editId
      ? snapshot.importSources.find((s) => s.source_id === editId)
      : undefined;
    if (!editingSource && !isNew) return null;

    const closeImportsHref = buildHref({ tab: "imports" });

    return (
      <StudioEditorDialog
        title={
          editingSource
            ? `Edit ${editingSource.source_id}`
            : "New Import Source"
        }
        closeHref={closeImportsHref}
      >
        <form method="post" action={actionPath} mix={formStackStyles}>
          <input type="hidden" name="op" value="upsertImportSource" />
          <input type="hidden" name="tab" value="imports" />
          <div mix={formGridStyles}>
            <Field id="imp-id" label="Source Name">
              <Input
                id="imp-id"
                name="source_id"
                required
                value={editingSource?.source_id ?? ""}
                placeholder="colab-ashby"
              />
            </Field>
            <Field id="imp-adapter" label="Feed Type">
              <Input
                id="imp-adapter"
                name="adapter"
                required
                value={editingSource?.adapter ?? ""}
                placeholder="ashby, greenhouse, lever"
              />
            </Field>
            <Field id="imp-entity" label="Company">
              <HarbourEntityPicker
                id="imp-entity"
                name="entity_id"
                entities={snapshot.entities}
                selectedId={editingSource?.entity_id}
                emptyLabel="Multiple companies"
                placeholder="Multiple companies"
                showKind
                searchPlaceholder="Search directory..."
                ariaLabel="Company"
                resolveLogoSrc={resolveImageSrc}
              />
            </Field>
          </div>
          <Field id="imp-cfg" label="Configuration (JSON)">
            <Textarea
              id="imp-cfg"
              name="config_json"
              rows={3}
              value={editingSource?.config_json ?? "{}"}
            />
          </Field>
          <div mix={dialogFooterStyles}>
            <div style="display:flex;align-items:center;gap:0.5rem">
              <Button type="submit" variant="primary">
                Save Source
              </Button>
              <ButtonLink href={closeImportsHref} variant="quiet">
                Cancel
              </ButtonLink>
            </div>
          </div>
        </form>
      </StudioEditorDialog>
    );
  };
}

export function ImportsTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const { snapshot, buildHref } = handle.props;

    return (
      <>
        <HarbourPageHeader
          title="Automated Imports"
          count={snapshot.importSources.length}
          description="Connected job boards and automated feeds."
          createHref={buildHref({ tab: "imports", new: "1" })}
          createLabel="+ New Source"
        />

        {snapshot.importSources.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                No automated import sources configured yet.
              </Text>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Feed Type</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last Run</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {snapshot.importSources.map((src) => {
                  const statusTone: HarbourBadgeTone = !src.enabled
                    ? "muted"
                    : src.last_status === "error"
                      ? "danger"
                      : "success";
                  const statusLabel = !src.enabled
                    ? "Paused"
                    : src.last_status === "error"
                      ? "Error"
                      : "Active";
                  return (
                    <tr key={src.source_id}>
                      <td>
                        <strong style="font-size:0.88rem;font-weight:600">
                          {src.source_id}
                        </strong>
                      </td>
                      <td>
                        <HarbourBadge tone="soft">{src.adapter}</HarbourBadge>
                      </td>
                      <td>
                        <HarbourBadge tone={statusTone}>
                          {statusLabel}
                        </HarbourBadge>
                      </td>
                      <td style="color:var(--hui-muted);white-space:nowrap">
                        {src.last_run_at
                          ? formatDateTime(src.last_run_at)
                          : "Never"}
                      </td>
                      <td data-align="right">
                        <div data-sh-actions="1" mix={rowActionsStyles}>
                          <ButtonLink
                            href={buildHref({
                              tab: "imports",
                              edit: src.source_id,
                            })}
                            variant="secondary"
                          >
                            Edit
                          </ButtonLink>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  };
}
