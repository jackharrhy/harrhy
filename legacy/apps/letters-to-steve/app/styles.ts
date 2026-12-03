import { cleanTheme, extendTheme, themeStyles } from "@harrhy/ui/theme";
import { css } from "remix/component";

export const steveThemeStyles = themeStyles(
  extendTheme(cleanTheme, {
    canvas: "#f7f7f5",
    surface: "#fcfcfa",
    ink: "#252525",
    muted: "#666661",
    border: "#d7d7d2",
    control: {
      border: "#aeada7",
      radius: "5px",
    },
    accent: "#2563c7",
    onAccent: "#fafafa",
    focus: "#2563c7",
    danger: "#a22931",
    success: "#27643e",
    font: {
      display: 'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
      ui: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    },
    textSize: "16px",
    lineHeight: "1.55",
  }),
);

export const steveFontFaces =
  '@font-face {\n  font-family: "Shantell Sans Variable";\n  font-style: normal;\n  font-display: swap;\n  font-weight: 300 800;\n  src: url("/assets/npm/@fontsource-variable/shantell-sans/files/shantell-sans-latin-wght-normal.woff2")\n    format("woff2-variations");\n}\n@font-face {\n  font-family: "Shantell Sans Variable";\n  font-style: italic;\n  font-display: swap;\n  font-weight: 300 800;\n  src: url("/assets/npm/@fontsource-variable/shantell-sans/files/shantell-sans-latin-wght-italic.woff2")\n    format("woff2-variations");\n}\n@font-face {\n  font-family: "Literata Variable";\n  font-style: normal;\n  font-display: swap;\n  font-weight: 200 900;\n  src: url("/assets/npm/@fontsource-variable/literata/files/literata-latin-wght-normal.woff2")\n    format("woff2-variations");\n}\n@font-face {\n  font-family: "Literata Variable";\n  font-style: italic;\n  font-display: swap;\n  font-weight: 200 900;\n  src: url("/assets/npm/@fontsource-variable/literata/files/literata-latin-wght-italic.woff2")\n    format("woff2-variations");\n}';

export const closedShellStyles = css({
  "& .site-closed-shell": {
    display: "grid",
    minHeight: "100dvh",
    padding: "24px 16px 18px",
    gridTemplateRows: "minmax(0, 1fr) auto",
  },
  "& .site-closed-main": {
    display: "flex",
    minHeight: 0,
    padding: "18px 0",
    alignItems: "center",
    justifyContent: "center",
  },
  "& .site-closed-main img": {
    display: "block",
    width: "auto",
    maxWidth: "80vw",
    height: "clamp(280px, 58dvh, 520px)",
  },
  "& .site-closed-footer": {
    textAlign: "center",
    opacity: 0.58,
  },
});

export const steveStyles = [
  css({
    "&": {
      "color-scheme": "light",
      "font-family":
        'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      "font-synthesis": "none",
      "--page": "#f7f7f5",
      "--surface": "#fcfcfa",
      "--ink": "#252525",
      "--muted": "#666661",
      "--line": "#d7d7d2",
      "--accent": "#2563c7",
      "--accent-dark": "#184b9d",
      "--danger": "#a22931",
      "--success": "#27643e",
      "--handwritten": '"Shantell Sans Variable", "Comic Sans MS", cursive',
      "--book": '"Literata Variable", Georgia, serif',
    },
  } as Parameters<typeof css>[0]),
  css({ "& *": { "box-sizing": "border-box" } } as Parameters<typeof css>[0]),
  css({
    "& body": {
      margin: "0",
      "min-width": "320px",
      background: "var(--page)",
      color: "var(--ink)",
      "font-size": "16px",
      "line-height": "1.55",
      "-webkit-font-smoothing": "antialiased",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& button, & input, & textarea, & select": { font: "inherit" },
  } as Parameters<typeof css>[0]),
  css({ "& a": { color: "var(--accent-dark)" } } as Parameters<typeof css>[0]),
  css({
    "& :focus-visible": {
      outline: "3px solid var(--accent)",
      "outline-offset": "3px",
    },
  } as Parameters<typeof css>[0]),
  css({ "& ::selection": { background: "#d9e5f8" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .site-shell, & .admin-shell": {
      width: "min(100% - 32px, 680px)",
      margin: "0 auto",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .site-shell": {
      display: "flex",
      "min-height": "100dvh",
      "flex-direction": "column",
      padding: "34px 0 24px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .steve-header": { "margin-bottom": "42px", "text-align": "center" },
  } as Parameters<typeof css>[0]),
  css({
    "& .steve-header h1, & .composer h1, & .letters h2, & .admin-header h1, & .admin-section h2, & .setup h2":
      {
        "font-family":
          'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
      },
  } as Parameters<typeof css>[0]),
  css({
    "& .steve-header h1": {
      margin: "0 0 16px",
      "font-size": "28px",
      "letter-spacing": "-0.04em",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .steve-header h1 a": { color: "inherit", "text-decoration": "none" },
  } as Parameters<typeof css>[0]),
  css({
    "& .steve-header img": {
      display: "block",
      width: "auto",
      height: "280px",
      margin: "0 auto",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .letters": {
      "padding-top": "30px",
      "border-top": "1px solid var(--line)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .composer h1, & .letters h2, & .admin-section h2": {
      margin: "0 0 20px",
      "font-size": "21px",
      "letter-spacing": "-0.02em",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .composer form, & .field, & .new-issue, & .issue-editor form": {
      display: "grid",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .composer form, & .new-issue, & .issue-editor form": { gap: "18px" },
  } as Parameters<typeof css>[0]),
  css({ "& .field": { gap: "6px" } } as Parameters<typeof css>[0]),
  css({
    "& .field-row": {
      display: "grid",
      "grid-template-columns": "repeat(2, minmax(0, 1fr))",
      gap: "16px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& label, & legend": { "font-size": "13px", "font-weight": "650" },
  } as Parameters<typeof css>[0]),
  css({
    '& input[type="text"], & input[type="email"], & textarea, & select': {
      width: "100%",
      border: "1px solid #aeada7",
      "border-radius": "5px",
      background: "var(--surface)",
      color: "var(--ink)",
    },
  } as Parameters<typeof css>[0]),
  css({
    '& input[type="text"], & input[type="email"]': {
      "min-height": "42px",
      padding: "8px 10px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& textarea": {
      "min-height": "150px",
      padding: "10px",
      "line-height": "1.55",
      resize: "vertical",
    },
  } as Parameters<typeof css>[0]),
  css({
    '& input[type="text"]:focus, & input[type="email"]:focus, & textarea:focus, & select:focus':
      {
        "border-color": "var(--accent)",
        outline: "3px solid #d9e5f8",
        "outline-offset": "0",
      },
  } as Parameters<typeof css>[0]),
  css({
    '& [aria-invalid="true"]': { "border-color": "var(--danger) !important" },
  } as Parameters<typeof css>[0]),
  css({
    "& .permission, & .select-letter": {
      display: "inline-flex",
      "align-items": "center",
      gap: "8px",
      "font-weight": "450",
      cursor: "pointer",
    },
  } as Parameters<typeof css>[0]),
  css({
    '& input[type="checkbox"]': {
      width: "17px",
      height: "17px",
      margin: "0",
      "accent-color": "var(--accent)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& button, & .button-link": {
      "min-height": "42px",
      "justify-self": "start",
      padding: "8px 18px",
      border: "1px solid var(--accent)",
      "border-radius": "5px",
      background: "var(--accent)",
      color: "#fafafa",
      "font-weight": "700",
      cursor: "pointer",
      "white-space": "nowrap",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& button:hover, & .button-link:hover": {
      "border-color": "var(--accent-dark)",
      background: "var(--accent-dark)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& button:active, & .button-link:active": { transform: "translateY(1px)" },
  } as Parameters<typeof css>[0]),
  css({
    "& .button-link": {
      display: "inline-flex",
      "align-items": "center",
      "text-decoration": "none",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .secondary-button": {
      background: "transparent",
      color: "var(--accent-dark)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .text-button": {
      "min-height": "auto",
      padding: "0",
      border: "0",
      "border-radius": "0",
      background: "transparent",
      color: "var(--accent-dark)",
      "font-size": "13px",
      "font-weight": "650",
      "text-decoration": "underline",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .text-button:hover": {
      border: "0",
      background: "transparent",
      color: "var(--ink)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .danger-button, & .danger-button:hover": { color: "var(--danger)" },
  } as Parameters<typeof css>[0]),
  css({
    "& .button-row, & .letter-controls": {
      display: "flex",
      "flex-wrap": "wrap",
      "align-items": "center",
      gap: "10px 18px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .form-success, & .field-error": { "font-size": "13px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .field-help": { color: "var(--muted)", "font-size": "12px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .form-success": {
      margin: "-8px 0 16px",
      color: "var(--success)",
      "font-weight": "700",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .field-error": { margin: "0", color: "var(--danger)" },
  } as Parameters<typeof css>[0]),
  css({
    "& .honeypot": {
      position: "absolute",
      left: "-10000px",
      width: "1px",
      height: "1px",
      overflow: "hidden",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .write-prompt": {
      margin: "0",
      "padding-top": "30px",
      "border-top": "1px solid var(--line)",
      "text-align": "center",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .letters": { "margin-top": "64px" } } as Parameters<typeof css>[0]),
  css({
    "& .site-footer": {
      "margin-top": "auto",
      "padding-top": "36px",
      "text-align": "center",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .footer-link": {
      color: "#6f6f6a",
      "font-size": "12px",
      "font-weight": "400",
      "text-decoration-color": "#b1b1ac",
      "text-decoration-thickness": "1px",
      "text-underline-offset": "3px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .footer-link:hover": {
      color: "var(--ink)",
      "text-decoration-color": "currentColor",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .empty": { margin: "0", color: "var(--muted)" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .issue-list, & .inbox-list, & .editorial-list": { display: "grid" },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue": {
      padding: "38px 0 42px",
      "border-top": "1px solid var(--line)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue:first-child": { "padding-top": "0", "border-top": "0" },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-meta": {
      display: "flex",
      "justify-content": "space-between",
      gap: "20px",
      "margin-bottom": "26px",
      color: "var(--muted)",
      "font-size": "13px",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .issue-meta a": { "font-weight": "700" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .issue-questions": {
      display: "grid",
      gap: "22px",
      "margin-bottom": "30px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-question": {
      margin: "0",
      "padding-left": "18px",
      "border-left": "1px solid #aaa9a4",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-question p, & .issue-response p, & .inbox-body, & .original-letter p":
      { margin: "0", "white-space": "pre-wrap", "overflow-wrap": "anywhere" },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-question footer": {
      "margin-top": "12px",
      color: "var(--muted)",
      "font-size": "13px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-response": {
      "padding-left": "18px",
      "border-left": "3px solid var(--accent)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-response strong": {
      display: "block",
      "margin-top": "14px",
      "font-size": "13px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-page .steve-header": { "margin-bottom": "26px" },
  } as Parameters<typeof css>[0]),
  css({ "& .issue-page .issue": { "padding-top": "26px" } } as Parameters<
    typeof css
  >[0]),
  css({ "& .back-link": { margin: "0", "font-size": "13px" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .write-shell": {
      display: "flex",
      width: "min(100% - 40px, 860px)",
      "min-height": "100dvh",
      margin: "0 auto",
      padding: "28px 0 48px",
      "flex-direction": "column",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .write-header": {
      "margin-bottom": "36px",
      "font-size": "13px",
      "font-weight": "650",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .write-main, & .write-composer": { width: "100%" } } as Parameters<
    typeof css
  >[0]),
  css({ "& .write-main": { display: "flex", flex: "1" } } as Parameters<
    typeof css
  >[0]),
  css({ "& .write-composer h1": { "font-size": "28px" } } as Parameters<
    typeof css
  >[0]),
  css({ "& .rich-editor": { width: "100%" } } as Parameters<typeof css>[0]),
  css({
    '& .rich-editor[data-font="handwritten"] .editor-writing-surface, & .font-handwritten':
      { "font-family": "var(--handwritten)" },
  } as Parameters<typeof css>[0]),
  css({
    '& .rich-editor[data-font="book"] .editor-writing-surface, & .font-book': {
      "font-family": "var(--book)",
    },
  } as Parameters<typeof css>[0]),
  css({
    '& .rich-editor[data-font="plain"] .editor-writing-surface, & .font-plain':
      {
        "font-family":
          'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-toolbar, & .tiptap-mount, & .editor-lower-row, & .editor-status":
      { display: "none" },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-writing-surface": {
      border: "1px solid #aeada7",
      "border-radius": "5px",
      background: "var(--surface)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor .editor-fallback, & .tiptap": {
      "min-height": "clamp(320px, 55dvh, 640px)",
      padding: "24px 26px 48px",
      color: "var(--ink)",
      "font-size": "19px",
      "line-height": "1.72",
      "overflow-wrap": "anywhere",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor .editor-fallback": {
      display: "block",
      border: "0",
      "border-radius": "0",
      background: "transparent",
      outline: "0",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor .editor-fallback:focus": {
      "border-color": "transparent",
      outline: "0",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor .editor-fallback::placeholder": {
      color: "var(--muted)",
      opacity: "1",
    },
  } as Parameters<typeof css>[0]),
  css({
    "@media (scripting: enabled)": {
      "& .editor-toolbar, & .editor-lower-row, & .editor-status": {
        display: "flex",
      },
      "& .editor-toolbar .editor-tools, & .editor-lower-row, & .editor-status":
        { visibility: "hidden" },
      "& .editor-writing-surface": { "border-radius": "0 0 5px 5px" },
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor.is-enhanced .editor-toolbar, & .rich-editor.is-enhanced .editor-lower-row, & .rich-editor.is-enhanced .editor-status":
      { display: "flex", visibility: "visible" },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor.is-enhanced .editor-toolbar .editor-tools": {
      visibility: "visible",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor.is-enhanced .tiptap-mount": { display: "block" },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor.is-enhanced .editor-fallback": { display: "none" },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-toolbar": {
      "align-items": "center",
      "justify-content": "space-between",
      gap: "12px",
      "min-height": "42px",
      padding: "5px 6px",
      border: "1px solid #aeada7",
      "border-bottom": "0",
      "border-radius": "5px 5px 0 0",
      background: "#f4f4f1",
      "font-family":
        'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-tools": {
      display: "flex",
      "flex-wrap": "wrap",
      "align-items": "center",
      gap: "2px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-tools button, & .editor-tools button:hover": {
      "min-height": "30px",
      padding: "3px 8px",
      border: "1px solid transparent",
      "border-radius": "4px",
      background: "transparent",
      color: "#494945",
      "font-size": "12px",
      "font-weight": "600",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-tools button:hover": {
      "border-color": "#c8c8c2",
      background: "#e9e9e4",
      color: "var(--ink)",
    },
  } as Parameters<typeof css>[0]),
  css({
    '& .editor-tools button[aria-pressed="true"]': {
      "border-color": "#b9c9e3",
      background: "#dfe8f6",
      color: "var(--accent-dark)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-tools button:disabled": { opacity: "0.35", cursor: "default" },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor:focus-within .editor-toolbar, & .rich-editor:focus-within .editor-writing-surface":
      { "border-color": "var(--accent)" },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor:focus-within .editor-writing-surface": {
      "box-shadow": "0 0 0 3px #d9e5f8",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-editor:focus-within .editor-toolbar": {
      "box-shadow":
        "0 -3px 0 0 #d9e5f8,\n    3px 0 0 0 #d9e5f8,\n    -3px 0 0 0 #d9e5f8",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .tiptap": { outline: "0" } } as Parameters<typeof css>[0]),
  css({ "& .tiptap p, & .rich-prose p": { margin: "0 0 1em" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .tiptap p:last-child, & .rich-prose p:last-child": {
      "margin-bottom": "0",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .tiptap blockquote, & .rich-prose blockquote": {
      margin: "1.4em 0",
      "padding-left": "1em",
      "border-left": "2px solid #aaa9a4",
      color: "#4e4e4a",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .tiptap ul, & .rich-prose ul": {
      margin: "1em 0",
      "padding-left": "1.4em",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .tiptap a, & .rich-prose a": {
      color: "var(--accent-dark)",
      "text-decoration-thickness": "1px",
      "text-underline-offset": "3px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .tiptap figure, & .rich-prose figure": { margin: "1.6em 0" },
  } as Parameters<typeof css>[0]),
  css({
    "& .tiptap img, & .rich-prose img": {
      display: "block",
      width: "auto",
      "max-width": "100%",
      height: "auto",
      "border-radius": "5px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .tiptap img.ProseMirror-selectednode": {
      outline: "3px solid var(--accent)",
      "outline-offset": "3px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .tiptap p.is-editor-empty:first-child::before": {
      height: "0",
      float: "left",
      color: "var(--muted)",
      content: "attr(data-placeholder)",
      "pointer-events": "none",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-file-input": {
      position: "absolute",
      width: "1px",
      height: "1px",
      overflow: "hidden",
      opacity: "0",
      "pointer-events": "none",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-lower-row": {
      "align-items": "end",
      "justify-content": "space-between",
      gap: "16px",
      "min-height": "36px",
      "padding-top": "7px",
      "font-family":
        'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .font-picker": {
      display: "flex",
      "align-items": "center",
      gap: "8px",
      color: "var(--muted)",
      "font-size": "12px",
      "font-weight": "500",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .font-picker select": {
      width: "auto",
      "min-height": "30px",
      padding: "3px 24px 3px 7px",
      "border-color": "#c0c0ba",
      background: "var(--surface)",
      color: "var(--ink)",
      "font-size": "12px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-count": {
      color: "var(--muted)",
      "font-size": "12px",
      "font-variant-numeric": "tabular-nums",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-count.is-over-limit, & .editor-status.is-error": {
      color: "var(--danger)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .editor-status": {
      "min-height": "19px",
      margin: "2px 0 0",
      "align-items": "center",
      color: "var(--success)",
      "font-family":
        'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      "font-size": "12px",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .editor-status:empty": { "min-height": "0" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .rich-editor.is-uploading .editor-writing-surface": {
      cursor: "progress",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .rich-prose": { "white-space": "normal", "overflow-wrap": "anywhere" },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-question > .rich-prose": {
      "font-size": "17px",
      "line-height": "1.7",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-response .steve-prose": {
      "font-size": "17px",
      "line-height": "1.72",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .inbox-body.rich-prose": { margin: "18px 0" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .new-issue .tiptap, & .new-issue .editor-fallback, & .issue-editor .tiptap, & .issue-editor .editor-fallback":
      {
        "min-height": "160px",
        padding: "14px 16px 24px",
        "font-size": "16px",
        "line-height": "1.62",
      },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-editor-letters .tiptap, & .issue-editor-letters .editor-fallback":
      { "min-height": "120px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .original-letter .rich-prose": { "margin-top": "10px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .admin-shell": { "min-height": "100dvh", padding: "42px 0 80px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .admin-header": {
      "margin-bottom": "38px",
      "padding-bottom": "22px",
      "border-bottom": "1px solid var(--line)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .admin-header a, & .letter-controls a": { "font-size": "13px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .admin-header h1": {
      margin: "8px 0 0",
      "font-size": "28px",
      "letter-spacing": "-0.04em",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .site-availability": {
      display: "flex",
      "padding-bottom": "28px",
      "border-bottom": "1px solid var(--line)",
      "align-items": "center",
      "justify-content": "space-between",
      gap: "24px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .site-availability h2": {
      margin: "0",
      "font-family":
        'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
      "font-size": "18px",
      "letter-spacing": "-0.02em",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .site-availability p": {
      margin: "3px 0 0",
      color: "var(--muted)",
      "font-size": "13px",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .site-switch, & .site-switch:hover": {
      display: "inline-flex",
      "min-height": "36px",
      padding: "4px 9px 4px 6px",
      "border-color": "#b8b8b2",
      background: "var(--surface)",
      color: "var(--ink)",
      "align-items": "center",
      gap: "8px",
      "font-size": "12px",
      "font-weight": "650",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .site-switch-track": {
      display: "flex",
      width: "38px",
      height: "22px",
      padding: "3px",
      border: "1px solid #aaa9a4",
      "border-radius": "999px",
      background: "#d7d7d2",
      "align-items": "center",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .site-switch-track span": {
      width: "14px",
      height: "14px",
      "border-radius": "50%",
      background: "var(--surface)",
      "box-shadow": "0 1px 2px rgb(37 37 37 / 0.18)",
    },
  } as Parameters<typeof css>[0]),
  css({
    '& .site-switch[aria-checked="true"] .site-switch-track': {
      "border-color": "var(--accent-dark)",
      background: "var(--accent)",
      "justify-content": "flex-end",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .setup h2": { margin: "0 0 8px", "font-size": "20px" },
  } as Parameters<typeof css>[0]),
  css({ "& .setup p": { margin: "0" } } as Parameters<typeof css>[0]),
  css({
    "& code": {
      padding: "1px 4px",
      "border-radius": "3px",
      background: "#e9e9e5",
      "font-family": 'ui-monospace, "SFMono-Regular", Consolas, monospace',
      "font-size": "0.9em",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .admin-section": { "margin-top": "48px" } } as Parameters<
    typeof css
  >[0]),
  css({ "& .admin-section:first-child": { "margin-top": "0" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .inbox-letter, & .issue-editor": {
      padding: "26px 0",
      "border-top": "1px solid var(--line)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .inbox-letter:first-child, & .issue-editor:first-child": {
      "padding-top": "0",
      "border-top": "0",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .inbox-letter > header, & .issue-editor > header": {
      display: "flex",
      "align-items": "start",
      "justify-content": "space-between",
      gap: "20px",
      "font-size": "13px",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .inbox-letter > header div": { display: "grid" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .inbox-letter time, & .inbox-letter > header span, & .issue-editor > header span":
      { color: "var(--muted)" },
  } as Parameters<typeof css>[0]),
  css({ "& .inbox-body": { margin: "18px 0" } } as Parameters<typeof css>[0]),
  css({ "& .letter-controls form": { display: "contents" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .new-issue": {
      "margin-top": "32px",
      padding: "24px",
      border: "1px solid var(--line)",
      background: "var(--surface)",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .issue-editor > header": { "margin-bottom": "20px" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .issue-editor-letters": { display: "grid", gap: "18px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-editor fieldset": {
      display: "grid",
      "min-width": "0",
      gap: "12px",
      margin: "0",
      padding: "16px",
      border: "1px solid var(--line)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .issue-editor legend": { padding: "0 5px", color: "var(--muted)" },
  } as Parameters<typeof css>[0]),
  css({
    "& .original-letter": { color: "var(--muted)", "font-size": "13px" },
  } as Parameters<typeof css>[0]),
  css({ "& .original-letter p": { "margin-top": "10px" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .original-letter strong": { display: "block", "margin-top": "8px" },
  } as Parameters<typeof css>[0]),
  css({
    "& .archive": {
      "margin-top": "52px",
      "padding-top": "20px",
      "border-top": "1px solid var(--line)",
    },
  } as Parameters<typeof css>[0]),
  css({
    "& .archive > summary": {
      color: "var(--muted)",
      "font-size": "13px",
      "font-weight": "700",
      cursor: "pointer",
    },
  } as Parameters<typeof css>[0]),
  css({ "& .archive .inbox-list": { "margin-top": "22px" } } as Parameters<
    typeof css
  >[0]),
  css({
    "& .compact-letter > header": { "align-items": "start" },
  } as Parameters<typeof css>[0]),
  css({
    "@media (max-width: 560px)": {
      "& .site-shell, & .admin-shell": { width: "min(100% - 28px, 680px)" },
      "& .site-shell": { "padding-top": "26px" },
      "& .write-shell": {
        width: "min(100% - 28px, 860px)",
        "padding-top": "22px",
      },
      "& .write-header": { "margin-bottom": "28px" },
      "& .steve-header": { "margin-bottom": "34px" },
      "& .steve-header img": { height: "235px" },
      "& .field-row": { "grid-template-columns": "1fr" },
      "& .issue-meta, & .inbox-letter > header": {
        "align-items": "start",
        "flex-direction": "column",
        gap: "6px",
      },
      "& .new-issue": { padding: "18px" },
      "& .editor-toolbar": {
        "align-items": "flex-start",
        "flex-direction": "column",
      },
      "& .editor-history": { display: "none" },
      "& .rich-editor .editor-fallback, & .tiptap": {
        padding: "20px 18px 40px",
        "font-size": "18px",
      },
    },
  } as Parameters<typeof css>[0]),
  css({
    "@media (prefers-reduced-motion: reduce)": {
      "& button:active, & .button-link:active": { transform: "none" },
    },
  } as Parameters<typeof css>[0]),
];
