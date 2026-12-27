import { Field, Input } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { clientEntry, css, on, ref, type Handle } from "remix/component";
import { getEntityKindMeta } from "./entity-form.ts";
import { HARBOUR_MANAGE_CLIENT_URL } from "./media-cropper.ts";
import { HarbourRichEditor } from "./prose-editor.tsx";
import { HarbourEntityPicker } from "../../views/harbour/entity-picker.tsx";
import {
  ENTITY_KIND_TABS,
  formatEntityKind,
  resolveImageSrc,
  TECH_CATEGORY_OPTIONS,
} from "../../views/harbour-manage/helpers.ts";
import { formGridStyles } from "../../views/harbour-manage/styles.ts";

export interface BuilderEntityOption {
  entity_id: string;
  entity_name: string;
  entity_kind: string;
  entity_logo_r2_key: string | null;
}

interface HarbourEntityKindFieldsProps {
  recordKey: string;
  initialKind: string;
  entityName: string;
  entitySlug: string;
  entityWebsite: string;
  isTechCompany: boolean;
  existingTechCategory: string;
  existingBuiltBy: string;
  builderEntities: readonly BuilderEntityOption[];
}

interface HarbourEntityDescriptionFieldProps {
  recordKey: string;
  initialKind: string;
  value: string;
}

const fullSpanStyles = css({
  gridColumn: "1 / -1",
});

const selectWrapStyles = css({
  "& select": {
    width: "100%",
    height: "2.15rem",
    padding: "0.38rem 0.65rem",
    borderRadius: "0px",
    border: "1px solid var(--hui-control-border)",
    background: tokens.surface,
    color: tokens.ink,
    fontFamily: tokens.font.ui,
    fontSize: "0.85rem",
  },
});

const techCompanyLabelStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.55rem",
  fontSize: "0.86rem",
  cursor: "pointer",
  color: tokens.ink,
});

export const HarbourEntityKindFields = clientEntry(
  `${HARBOUR_MANAGE_CLIENT_URL}#HarbourEntityKindFields`,
  function HarbourEntityKindFields(
    handle: Handle<HarbourEntityKindFieldsProps>,
  ) {
    let lastRecordKey = handle.props.recordKey;
    let selectedKind = handle.props.initialKind;

    return () => {
      const p = handle.props;
      if (p.recordKey !== lastRecordKey) {
        lastRecordKey = p.recordKey;
        selectedKind = p.initialKind;
      }

      const ph = getEntityKindMeta(selectedKind);

      return (
        <>
          <div
            mix={[
              formGridStyles,
              selectWrapStyles,
              on<HTMLDivElement, "change">("change", (event) => {
                if (
                  event.target instanceof HTMLSelectElement &&
                  event.target.name === "entity_kind"
                ) {
                  selectedKind = event.target.value;
                  handle.update();
                }
              }),
            ]}
          >
            <Field id="e-name" label="Name">
              <Input
                id="e-name"
                name="entity_name"
                required
                defaultValue={p.entityName}
                placeholder={ph.name}
              />
            </Field>
            <Field id="e-slug" label="URL Path">
              <Input
                id="e-slug"
                name="entity_slug"
                required
                defaultValue={p.entitySlug}
                placeholder={ph.slug}
              />
            </Field>
            <Field id="e-kind" label="Type">
              <select
                id="e-kind"
                name="entity_kind"
                required
                data-entity-kind-select=""
                value={selectedKind}
              >
                {ENTITY_KIND_TABS.map(([k]) => (
                  <option key={k} value={k}>
                    {formatEntityKind(k)}
                  </option>
                ))}
              </select>
            </Field>
            <div mix={fullSpanStyles}>
              <Field id="e-website" label="Website">
                <Input
                  id="e-website"
                  name="entity_website"
                  type="url"
                  defaultValue={p.entityWebsite}
                  placeholder={ph.website}
                />
              </Field>
            </div>
          </div>

          {selectedKind === "company" ? (
            <div>
              <label mix={techCompanyLabelStyles}>
                <input
                  type="checkbox"
                  name="is_tech_company"
                  value="1"
                  defaultChecked={p.isTechCompany}
                />
                <span>
                  Tech company (include all roles from this company on community
                  tech job boards)
                </span>
              </label>
            </div>
          ) : null}

          {selectedKind === "technology" ? (
            <div mix={selectWrapStyles}>
              <Field id="e-tech-cat" label="Technology Category">
                <select
                  id="e-tech-cat"
                  name="tech_category"
                  defaultValue={p.existingTechCategory}
                >
                  <option value="">Uncategorized (Other)</option>
                  {TECH_CATEGORY_OPTIONS.map(([slug, label]) => (
                    <option key={slug} value={slug}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : null}

          {selectedKind === "project" || selectedKind === "product" ? (
            <div>
              <Field id="e-built-by" label="Built By">
                <HarbourEntityPicker
                  id="e-built-by"
                  name="built_by_entity_id"
                  entities={p.builderEntities}
                  selectedId={p.existingBuiltBy}
                  emptyLabel="Independent / Not linked"
                  placeholder="Independent / Not linked"
                  showKind
                  searchPlaceholder="Search companies, groups, or people..."
                  ariaLabel="Built By"
                  resolveLogoSrc={resolveImageSrc}
                />
              </Field>
            </div>
          ) : null}
        </>
      );
    };
  },
);

export const HarbourEntityDescriptionField = clientEntry(
  `${HARBOUR_MANAGE_CLIENT_URL}#HarbourEntityDescriptionField`,
  function HarbourEntityDescriptionField(
    handle: Handle<HarbourEntityDescriptionFieldProps>,
  ) {
    let lastRecordKey = handle.props.recordKey;
    let selectedKind = handle.props.initialKind;

    return () => {
      const p = handle.props;
      if (p.recordKey !== lastRecordKey) {
        lastRecordKey = p.recordKey;
        selectedKind = p.initialKind;
      }

      const ph = getEntityKindMeta(selectedKind);

      return (
        <div
          mix={ref((node, signal) => {
            const form = node.closest("form");
            form?.addEventListener(
              "change",
              (event) => {
                if (
                  event.target instanceof HTMLSelectElement &&
                  event.target.name === "entity_kind"
                ) {
                  selectedKind = event.target.value;
                  handle.update();
                }
              },
              { signal },
            );
          })}
        >
          <Field id="e-desc" label={ph.descLabel}>
            <HarbourRichEditor
              id="e-desc"
              name="entity_description"
              rows={4}
              value={p.value}
              placeholder="Write a description."
            />
          </Field>
        </div>
      );
    };
  },
);
