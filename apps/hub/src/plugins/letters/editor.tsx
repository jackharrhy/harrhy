import type { ProseComponentRenderer } from "@harrhy/prose";
import { css, on, type Handle } from "remix/component";
import {
  mountProseNodeComponent,
  ProsePluginHeader,
  ProsePluginInput,
} from "../../client/prose-node-ui.tsx";
import {
  LETTER_FONT_LABELS,
  LETTERS_DEFAULTS,
  parseLettersConfig,
  type LettersBlockConfig,
} from "./config.ts";
import { LETTER_FONTS, type LetterFontKey } from "./orb.ts";

const lettersEditorStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.55rem",
  paddingTop: "0.2rem",
  "& .letters-section": {
    display: "flex",
    flexDirection: "column",
    gap: "0.4rem",
    paddingTop: "0.5rem",
    borderTop: "1px solid var(--prose-border, #e5e2d8)",
  },
  "& .letters-section:first-child": {
    paddingTop: 0,
    borderTop: "none",
  },
  "& .letters-section-title": {
    margin: 0,
    fontSize: "0.66rem",
    fontWeight: 700,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "var(--prose-muted, #6f6e69)",
  },
  "& .letters-grid": {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "0.35rem 0.55rem",
    "@media (max-width: 34rem)": {
      gridTemplateColumns: "1fr",
    },
  },
  "& .letters-field": {
    display: "flex",
    flexDirection: "column",
    gap: "0.15rem",
    minWidth: 0,
  },
  "& .letters-field-label": {
    fontSize: "0.7rem",
    fontWeight: 600,
    lineHeight: 1.2,
    color: "var(--prose-muted, #575653)",
  },
  "& .letters-input, & .letters-select": {
    flex: "none",
    display: "block",
    width: "100%",
    height: "1.85rem",
    boxSizing: "border-box",
    fontFamily: "inherit",
    fontSize: "0.78rem",
    lineHeight: 1.25,
    padding: "0.22rem 0.45rem",
    borderRadius: "4px",
    border: "1px solid var(--prose-border, #d8d3cb)",
    background: "var(--prose-surface, #ffffff)",
    color: "var(--prose-ink, #1c1b1a)",
  },
  "& .letters-feature": {
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    padding: "0.4rem 0.5rem",
    borderRadius: "5px",
    border: "1px solid var(--prose-border, #e5e2d8)",
    background: "var(--prose-surface-subtle, rgba(0, 0, 0, 0.015))",
  },
  "& .letters-toggle": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.4rem",
    fontSize: "0.78rem",
    fontWeight: 600,
    lineHeight: 1.25,
    color: "var(--prose-ink, #1c1b1a)",
    cursor: "pointer",
    userSelect: "none",
  },
  "& .letters-toggle input": {
    margin: 0,
    width: "0.88rem",
    height: "0.88rem",
    accentColor: "#2563c7",
  },
  "& .letters-subtoggle": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.35rem",
    fontSize: "0.73rem",
    fontWeight: 500,
    lineHeight: 1.25,
    color: "var(--prose-muted, #575653)",
    cursor: "pointer",
    userSelect: "none",
  },
  "& .letters-subtoggle input": {
    margin: 0,
    accentColor: "#2563c7",
  },
});

function LabeledInput(
  handle: Handle<{
    label: string;
    placeholder: string;
    value: string;
    onChange: (next: string) => void;
  }>,
) {
  return () => {
    const { label, placeholder, value, onChange } = handle.props;
    return (
      <label className="letters-field">
        <span className="letters-field-label">{label}</span>
        <ProsePluginInput
          className="letters-input"
          placeholder={placeholder}
          value={value}
          onChange={onChange}
        />
      </label>
    );
  };
}

function LettersNodeEditor(
  handle: Handle<{
    props: Record<string, string>;
    updateProps: (next: Record<string, string>) => void;
    deleteNode: () => void;
  }>,
) {
  let localProps: Record<string, string> = { ...handle.props.props };
  let lastIncoming = handle.props.props;

  const setProp = <K extends keyof LettersBlockConfig>(
    key: K,
    value: LettersBlockConfig[K],
  ) => {
    const next: Record<string, string> = { ...localProps };
    if (value === LETTERS_DEFAULTS[key]) {
      delete next[key];
    } else {
      next[key] = String(value);
    }
    localProps = next;
    handle.props.updateProps(next);
    handle.update();
  };

  return () => {
    if (handle.props.props !== lastIncoming) {
      lastIncoming = handle.props.props;
      localProps = { ...handle.props.props };
    }
    const cfg = parseLettersConfig(localProps);
    const enabledSummary = [
      cfg.showEmail ? "email" : null,
      cfg.showFontPicker ? "fonts" : null,
      cfg.showPermission ? "publish permission" : null,
      cfg.showBoard ? "published board" : null,
    ].filter(Boolean);
    const subtitle =
      enabledSummary.length > 0
        ? `Includes ${enabledSummary.join(" · ")}`
        : "Letter dialog only";

    return (
      <>
        <ProsePluginHeader
          pillText="Letters"
          subtitle={subtitle}
          onDelete={handle.props.deleteNode}
        />
        <div mix={lettersEditorStyles}>
          <div className="letters-section">
            <p className="letters-section-title">Button & Dialog Copy</p>
            <div className="letters-grid">
              <LabeledInput
                label="Trigger button"
                placeholder={LETTERS_DEFAULTS.buttonLabel}
                value={cfg.buttonLabel}
                onChange={(v) => setProp("buttonLabel", v)}
              />
              <LabeledInput
                label="Dialog heading"
                placeholder={LETTERS_DEFAULTS.heading}
                value={cfg.heading}
                onChange={(v) => setProp("heading", v)}
              />
              <LabeledInput
                label="Letter field label"
                placeholder={LETTERS_DEFAULTS.letterLabel}
                value={cfg.letterLabel}
                onChange={(v) => setProp("letterLabel", v)}
              />
              <LabeledInput
                label="Letter placeholder"
                placeholder={LETTERS_DEFAULTS.letterPlaceholder}
                value={cfg.letterPlaceholder}
                onChange={(v) => setProp("letterPlaceholder", v)}
              />
              <LabeledInput
                label="Name field label"
                placeholder={LETTERS_DEFAULTS.nameLabel}
                value={cfg.nameLabel}
                onChange={(v) => setProp("nameLabel", v)}
              />
              <LabeledInput
                label="Submit button"
                placeholder={LETTERS_DEFAULTS.submitLabel}
                value={cfg.submitLabel}
                onChange={(v) => setProp("submitLabel", v)}
              />
            </div>
            <LabeledInput
              label="Sent confirmation notice"
              placeholder={LETTERS_DEFAULTS.sentNotice}
              value={cfg.sentNotice}
              onChange={(v) => setProp("sentNotice", v)}
            />
          </div>

          <div className="letters-section">
            <p className="letters-section-title">Dialog Features</p>

            <div className="letters-feature">
              <label className="letters-toggle">
                <input
                  type="checkbox"
                  checked={cfg.showEmail}
                  mix={on("change", (e) =>
                    setProp(
                      "showEmail",
                      (e.currentTarget as HTMLInputElement).checked,
                    ),
                  )}
                />
                <span>Show email field</span>
              </label>
              {cfg.showEmail && (
                <LabeledInput
                  label="Email field label"
                  placeholder={LETTERS_DEFAULTS.emailLabel}
                  value={cfg.emailLabel}
                  onChange={(v) => setProp("emailLabel", v)}
                />
              )}
            </div>

            <div className="letters-feature">
              <label className="letters-toggle">
                <input
                  type="checkbox"
                  checked={cfg.showFontPicker}
                  mix={on("change", (e) =>
                    setProp(
                      "showFontPicker",
                      (e.currentTarget as HTMLInputElement).checked,
                    ),
                  )}
                />
                <span>Allow sender to choose font</span>
              </label>
              <div className="letters-grid">
                {cfg.showFontPicker && (
                  <LabeledInput
                    label="Font picker label"
                    placeholder={LETTERS_DEFAULTS.fontLabel}
                    value={cfg.fontLabel}
                    onChange={(v) => setProp("fontLabel", v)}
                  />
                )}
                <label
                  className="letters-field"
                  mix={on("change", (e) => {
                    const target = e.target;
                    if (!(target instanceof HTMLSelectElement)) return;
                    setProp("defaultFont", target.value as LetterFontKey);
                  })}
                >
                  <span className="letters-field-label">
                    {cfg.showFontPicker ? "Default font" : "Fixed font"}
                  </span>
                  <select className="letters-select" value={cfg.defaultFont}>
                    {LETTER_FONTS.map((key) => (
                      <option key={key} value={key}>
                        {LETTER_FONT_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <div className="letters-feature">
              <label className="letters-toggle">
                <input
                  type="checkbox"
                  checked={cfg.showPermission}
                  mix={on("change", (e) =>
                    setProp(
                      "showPermission",
                      (e.currentTarget as HTMLInputElement).checked,
                    ),
                  )}
                />
                <span>Show publish permission checkbox</span>
              </label>
              {cfg.showPermission && (
                <LabeledInput
                  label="Permission checkbox copy"
                  placeholder={LETTERS_DEFAULTS.permissionLabel}
                  value={cfg.permissionLabel}
                  onChange={(v) => setProp("permissionLabel", v)}
                />
              )}
              <label className="letters-subtoggle">
                <input
                  type="checkbox"
                  checked={cfg.permissionDefault}
                  mix={on("change", (e) =>
                    setProp(
                      "permissionDefault",
                      (e.currentTarget as HTMLInputElement).checked,
                    ),
                  )}
                />
                <span>
                  {cfg.showPermission
                    ? "Checked by default"
                    : "Allow publishing incoming letters by default"}
                </span>
              </label>
            </div>
          </div>

          <div className="letters-section">
            <p className="letters-section-title">Published Letters Board</p>
            <div className="letters-feature">
              <label className="letters-toggle">
                <input
                  type="checkbox"
                  checked={cfg.showBoard}
                  mix={on("change", (e) =>
                    setProp(
                      "showBoard",
                      (e.currentTarget as HTMLInputElement).checked,
                    ),
                  )}
                />
                <span>Show published letters & replies below</span>
              </label>
              {cfg.showBoard && (
                <div className="letters-grid">
                  <LabeledInput
                    label="Board heading"
                    placeholder={LETTERS_DEFAULTS.boardHeading}
                    value={cfg.boardHeading}
                    onChange={(v) => setProp("boardHeading", v)}
                  />
                  <LabeledInput
                    label="Empty state text"
                    placeholder={LETTERS_DEFAULTS.emptyText}
                    value={cfg.emptyText}
                    onChange={(v) => setProp("emptyText", v)}
                  />
                  <LabeledInput
                    label="Reply signature"
                    placeholder={LETTERS_DEFAULTS.replySignature}
                    value={cfg.replySignature}
                    onChange={(v) => setProp("replySignature", v)}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </>
    );
  };
}

export const renderLettersNode: ProseComponentRenderer = (dom, ctx) =>
  mountProseNodeComponent(
    dom,
    <LettersNodeEditor
      props={{ ...ctx.props }}
      updateProps={ctx.updateProps}
      deleteNode={ctx.deleteNode}
    />,
  );
