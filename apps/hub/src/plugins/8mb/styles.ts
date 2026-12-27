import { css } from "remix/component";

/**
 * Consolidated, single-block styles for `/8mb` (light + dark mode, vertical
 * centering, responsive breakpoints, WCAG 2.2 focus-visible & reduced motion).
 */
export const eightMbStyles = css({
  fontFamily: "Inter, Arial, sans-serif",
  fontSize: "14px",
  colorScheme: "light dark",
  width: "100%",
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "column",
  padding: "24px 0",
  boxSizing: "border-box",
  "--bg": "#fafaf9",
  "--panel": "#f5f5f4",
  "--ink": "#0c0a09",
  "--muted": "#57534e",
  "--line": "#e7e5e4",
  "--border": "#78716c",
  "--hover": "#e7e5e4",
  "--accent": "#2563eb",
  "--selected": "#dbeafe",
  "--error": "#b91c1c",
  "--on-primary": "#fafaf9",
  background: "var(--bg)",
  color: "var(--ink)",
  fontSynthesis: "none",
  WebkitFontSmoothing: "antialiased",

  "& *, & *::before, & *::after": {
    boxSizing: "border-box",
  },
  "& .eightmb-app-mount": {
    width: "100%",
    margin: "auto 0",
  },
  "& .workspace": {
    width: "100%",
    maxWidth: "900px",
    padding: "0 24px",
    margin: "0 auto",
  },
  "& #edit-panel": {
    minWidth: "0",
  },

  // Controls & typography
  "& button, & input, & select, & textarea": {
    font: "inherit",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    background: "var(--bg)",
    color: "var(--ink)",
  },
  "& button, & .button": {
    display: "inline-flex",
    minHeight: "40px",
    alignItems: "center",
    justifyContent: "center",
    padding: "8px 13px",
    cursor: "pointer",
    fontWeight: "500",
    textDecoration: "none",
    whiteSpace: "nowrap",
    gap: "8px",
    touchAction: "manipulation",
  },
  "& button:hover, & .button:hover": {
    background: "var(--hover)",
  },
  "& button:active, & .button:active": {
    transform: "translateY(1px)",
  },
  "& button:disabled": {
    color: "var(--muted)",
    cursor: "not-allowed",
    opacity: "0.55",
  },
  "& button.danger": {
    color: "var(--error)",
    borderColor: "var(--error)",
  },
  "& input, & select": {
    width: "100%",
    height: "40px",
    padding: "0 10px",
    minWidth: "0",
  },
  "& input": {
    fontVariantNumeric: "tabular-nums",
    caretColor: "var(--ink)",
  },
  "& textarea": {
    width: "100%",
    padding: "12px",
    resize: "vertical",
    lineHeight: "1.6",
    fontFamily: "ui-monospace, monospace",
  },
  "& label": {
    display: "grid",
    gap: "8px",
    fontWeight: "500",
  },
  "& a": {
    color: "inherit",
    textUnderlineOffset: "4px",
  },
  "& a:hover": {
    textDecorationThickness: "2px",
  },
  "& summary": {
    cursor: "pointer",
    minHeight: "40px",
    display: "list-item",
    padding: "10px 0",
  },
  "& h1, & h2, & p": {
    margin: "0",
  },
  "& h2": {
    fontSize: "14px",
    lineHeight: "22px",
    fontWeight: "600",
    textWrap: "balance",
  },
  "& p": {
    lineHeight: "1.6",
  },
  "& code": {
    fontSize: "12px",
  },
  "& fieldset": {
    border: "0",
    padding: "0",
    margin: "0",
    minWidth: "0",
  },
  "& fieldset:disabled": {
    opacity: "0.6",
  },
  "& legend": {
    fontSize: "12px",
    marginBottom: "10px",
    color: "var(--muted)",
  },
  "& :where(a, button, input, select, textarea, summary, [tabindex]):focus-visible":
    {
      outline: "2px solid var(--accent)",
      outlineOffset: "2px",
      scrollMarginBlock: "48px",
    },
  "& ::selection": {
    background: "var(--selected)",
    color: "var(--ink)",
  },
  "& [hidden]": {
    display: "none !important",
  },
  "& .sr-only": {
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: "0",
    margin: "-1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    border: "0",
  },
  "& .muted, & .hint": {
    color: "var(--muted)",
  },
  "& .hint": {
    fontSize: "12px",
    lineHeight: "1.6",
  },
  "& .primary": {
    background: "var(--ink)",
    color: "var(--on-primary)",
    border: "1px solid var(--ink)",
    borderRadius: "6px",
  },
  "& .primary:hover": {
    background: "var(--muted)",
    color: "var(--on-primary)",
  },
  "& .with-icon svg": {
    width: "16px",
    height: "16px",
    strokeWidth: "1.6",
  },
  "& .error": {
    padding: "12px 0 20px",
    color: "var(--error)",
    fontSize: "13px",
    overflowWrap: "anywhere",
  },

  // File toolbar
  "& .toolbar": {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: "16px",
    marginBottom: "20px",
  },
  "& .file-info": {
    display: "flex",
    gap: "16px",
    alignItems: "center",
    minHeight: "20px",
    flex: "1",
    minWidth: "0",
    fontSize: "12px",
  },
  "& .file-info strong": {
    fontWeight: "500",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    maxWidth: "55%",
  },
  "& .file-info span": {
    marginLeft: "auto",
    textAlign: "right",
  },

  // Preview stage & crop overlay
  "& .preview": {
    height: "370px",
    position: "relative",
    display: "grid",
    placeItems: "center",
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: "8px",
    overflow: "hidden",
  },
  "& .preview:has(video:not([hidden])), & .preview:has(#frame:not([hidden]))": {
    background: "#0c0a09",
  },
  "& .preview.dragover": {
    outline: "2px dashed var(--accent)",
    outlineOffset: "4px",
  },
  "& .preview video, & .preview > canvas": {
    width: "100%",
    height: "100%",
    objectFit: "contain",
    minWidth: "0",
    minHeight: "0",
  },
  "& .empty-state": {
    display: "flex",
    alignItems: "center",
    flexDirection: "column",
    textAlign: "center",
    padding: "28px",
    gap: "16px",
  },
  "& .empty-state p": {
    fontSize: "13px",
    color: "var(--muted)",
  },
  "& .empty-state .hint": {
    marginTop: "2px",
  },
  "& .film-icon": {
    width: "30px",
    height: "30px",
    strokeWidth: "1.2",
    color: "var(--muted)",
  },
  "& #crop-overlay": {
    position: "absolute",
    inset: "0",
    touchAction: "none",
    cursor: "crosshair",
  },
  "& #crop-box": {
    position: "absolute",
    border: "2px solid #fff",
    boxShadow: "0 0 0 9999px #0008",
    pointerEvents: "none",
  },
  "& #crop-box:after": {
    content: '""',
    position: "absolute",
    inset: "33%",
    border: "1px solid #ffffff80",
  },

  // Trim timeline
  "& .timeline-section": {
    marginTop: "28px",
  },
  "& .section-line": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    marginBottom: "14px",
  },
  "& .section-line > span": {
    fontSize: "12px",
  },
  "& .timeline": {
    position: "relative",
    height: "66px",
    border: "1px solid var(--line)",
    background: "var(--panel)",
    borderRadius: "5px",
    isolation: "isolate",
    touchAction: "none",
    userSelect: "none",
    cursor: "crosshair",
  },
  "& .timeline canvas": {
    width: "100%",
    height: "100%",
    display: "block",
    opacity: "0.75",
  },
  "& .trim-selection": {
    position: "absolute",
    inset: "0",
    background: "color-mix(in srgb, var(--accent) 10%, transparent)",
    border: "1px solid var(--accent)",
    pointerEvents: "none",
  },
  '& .timeline input[type="range"]': {
    zIndex: "3",
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    margin: "0",
    padding: "0",
    background: "transparent",
    border: "0",
    appearance: "none",
    pointerEvents: "none",
  },
  '& .timeline input[type="range"]::-webkit-slider-thumb': {
    appearance: "none",
    width: "12px",
    height: "66px",
    background: "var(--accent)",
    border: "3px solid var(--bg)",
    borderRadius: "3px",
    pointerEvents: "auto",
    cursor: "ew-resize",
    boxShadow: "0 0 0 1px var(--accent)",
  },
  '& .timeline input[type="range"]::-moz-range-thumb': {
    width: "8px",
    height: "60px",
    background: "var(--accent)",
    border: "2px solid var(--bg)",
    borderRadius: "3px",
    pointerEvents: "auto",
    cursor: "ew-resize",
  },
  "& #playhead": {
    zIndex: "2",
  },
  "& #playhead::-webkit-slider-thumb, & #playhead::-moz-range-thumb": {
    width: "2px",
    height: "76px",
    border: "0",
    borderRadius: "0",
    background: "var(--ink)",
    boxShadow: "0 0 0 1px var(--bg)",
  },
  "& .encode-position": {
    position: "absolute",
    inset: "0 auto 0 0",
    width: "0",
    pointerEvents: "none",
    overflow: "hidden",
    zIndex: "1",
    background: "color-mix(in srgb, var(--accent) 24%, transparent)",
    borderRight: "2px solid var(--accent)",
    transition: "width 180ms linear",
  },
  "& .encode-position::before": {
    content: '""',
    position: "absolute",
    bottom: "0",
    left: "0",
    right: "0",
    height: "4px",
    background: "var(--accent)",
  },
  "& .time-ruler": {
    display: "flex",
    justifyContent: "space-between",
    fontSize: "11px",
    color: "var(--muted)",
    fontVariantNumeric: "tabular-nums",
    marginTop: "7px",
  },
  "& #current-time": {
    color: "var(--ink)",
  },
  "& .timeline-section > .hint": {
    marginTop: "12px",
  },

  // Export & job status
  "& .export-actions": {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    marginTop: "24px",
  },
  "& .job-status": {
    marginTop: "12px",
    display: "grid",
    gridTemplateColumns: "1fr auto",
    alignItems: "center",
    columnGap: "16px",
  },
  "& #status": {
    gridColumn: "1",
  },
  "& #elapsed": {
    gridColumn: "2",
    fontVariantNumeric: "tabular-nums",
  },
  "& #encoding-preview": {
    gridColumn: "1/-1",
    display: "flex",
    alignItems: "center",
    gap: "16px",
    marginTop: "16px",
  },
  "& #encoder-frame": {
    width: "auto",
    height: "auto",
    maxWidth: "160px",
    maxHeight: "110px",
    borderRadius: "4px",
    background: "#0c0a09",
  },
  "& #result": {
    maxWidth: "640px",
    marginTop: "20px",
    paddingTop: "20px",
    borderTop: "1px solid var(--line)",
  },
  "& #result strong": {
    display: "block",
    fontSize: "12px",
    fontWeight: "500",
    marginBottom: "10px",
  },
  "& #result video": {
    width: "100%",
    maxHeight: "360px",
    objectFit: "contain",
    marginTop: "12px",
    borderRadius: "4px",
    background: "#0c0a09",
  },

  // Advanced settings, crop, and FFmpeg panel
  "& #advanced-settings, & #ffmpeg-workspace": {
    marginTop: "28px",
    borderTop: "1px solid var(--line)",
  },
  "& #advanced-settings > summary": {
    color: "var(--muted)",
  },
  "& .advanced-controls": {
    padding: "8px 0 28px",
  },
  "& .preview-tools": {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    marginTop: "12px",
  },
  "& .preview-tools button": {
    fontSize: "12px",
    minHeight: "36px",
    padding: "6px 10px",
  },
  "& .preview-tools span": {
    marginLeft: "auto",
    fontSize: "12px",
  },
  '& .preview-tools button[aria-pressed="true"]': {
    background: "var(--selected)",
    borderColor: "var(--accent)",
  },
  "& #crop-fields": {
    marginTop: "18px",
  },
  "& .four-fields": {
    display: "grid",
    gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
    gap: "10px",
  },
  "& .four-fields label, & .trim-fields label, & details label": {
    fontSize: "12px",
  },
  "& details label": {
    margin: "8px 0 16px",
  },
  "& .trim-fields": {
    display: "grid",
    gridTemplateColumns: "1fr 1fr auto",
    gap: "16px",
    alignItems: "end",
    marginTop: "16px",
  },
  "& .trim-fields button": {
    fontSize: "12px",
  },
  "& .input-unit": {
    display: "flex",
    alignItems: "center",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    minWidth: "0",
  },
  "& .input-unit input": {
    border: "0",
    background: "transparent",
  },
  "& .input-unit > span": {
    paddingRight: "12px",
    color: "var(--muted)",
    fontSize: "12px",
    fontWeight: "400",
  },
  "& .input-unit:focus-within": {
    outline: "2px solid var(--accent)",
    outlineOffset: "2px",
  },
  "& .input-unit input:focus-visible": {
    outline: "0",
  },
  "& #settings": {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "16px",
    marginTop: "24px",
  },
  "& #settings label": {
    margin: "0",
  },
  "& .export-summary": {
    margin: "22px 0",
    display: "grid",
    gap: "12px",
    fontSize: "12px",
  },
  "& .export-summary > div": {
    display: "flex",
    justifyContent: "space-between",
    gap: "8px",
  },
  "& .export-summary dt": {
    color: "var(--muted)",
  },
  "& .export-summary dd": {
    margin: "0",
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
  },
  "& .advanced-intro": {
    maxWidth: "75ch",
    marginBottom: "24px",
  },
  "& .advanced-intro p": {
    marginTop: "8px",
  },
  "& .favorite-row": {
    display: "flex",
    gap: "10px",
    alignItems: "end",
    marginBottom: "20px",
  },
  "& .favorite-row label": {
    maxWidth: "360px",
    flex: "1",
  },
  "& .favorite-inline-panel": {
    display: "flex",
    flexWrap: "wrap",
    gap: "10px",
    alignItems: "end",
    marginBottom: "20px",
    padding: "12px",
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: "6px",
  },
  "& .favorite-inline-panel label": {
    flex: "1 1 220px",
    margin: "0",
  },
  "& .favorite-inline-panel > span": {
    flex: "1 1 220px",
    alignSelf: "center",
    fontSize: "13px",
  },
  "& .advanced-actions": {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    marginTop: "12px",
  },
  "& pre": {
    background: "var(--panel)",
    border: "1px solid var(--line)",
    padding: "18px",
    height: "245px",
    overflow: "auto",
    borderRadius: "6px",
    fontSize: "12px",
    lineHeight: "1.6",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  "& #advanced-result": {
    marginTop: "24px",
  },
  "& #advanced-image": {
    display: "block",
    maxWidth: "100%",
    height: "auto",
    maxHeight: "360px",
    objectFit: "contain",
  },
  "& #advanced-video": {
    maxHeight: "360px",
    maxWidth: "100%",
    background: "#0c0a09",
    borderRadius: "6px",
  },

  // Color scheme & responsive breakpoints
  "@media (prefers-color-scheme: dark)": {
    "--bg": "#0c0a09",
    "--panel": "#1c1917",
    "--ink": "#f5f5f4",
    "--muted": "#a8a29e",
    "--line": "#292524",
    "--border": "#78716c",
    "--hover": "#292524",
    "--accent": "#93b4f7",
    "--selected": "#1e3a5f",
    "--error": "#fca5a5",
    "--on-primary": "#0c0a09",
  },
  "@media (max-width: 800px)": {
    "& .preview": { height: "360px" },
    "& .file-info": { flexWrap: "wrap", gap: "4px" },
    "& .file-info span": { marginLeft: "0" },
    "& .file-info strong": { maxWidth: "100%" },
  },
  "@media (max-width: 600px)": {
    "& #settings": { gridTemplateColumns: "1fr 1fr" },
    "& .export-actions, & .preview-tools": { flexWrap: "wrap" },
    "& .trim-fields": { gridTemplateColumns: "1fr 1fr" },
    "& .trim-fields button": { gridColumn: "1/-1", justifySelf: "start" },
  },
  "@media (max-width: 480px)": {
    "& .workspace": { padding: "0 16px" },
    "& .preview": { height: "260px" },
    "& .empty-state": { padding: "20px 12px", gap: "12px" },
    "& .empty-state .hint, & .preview-tools span, & .file-info span, & .section-line > span":
      {
        fontSize: "11px",
      },
    "& .trim-fields": { gap: "12px" },
    "& .four-fields": { gridTemplateColumns: "1fr 1fr" },
    "& button, & input, & select, & .button": { minHeight: "44px" },
    "& .favorite-row, & .advanced-actions": { flexWrap: "wrap" },
    "& .favorite-row label": { flexBasis: "100%", maxWidth: "none" },
    "& .timeline-section": { marginTop: "24px" },
    "& .section-line": { gap: "6px" },
    "& #result video": { maxHeight: "240px" },
  },
  "@media (prefers-reduced-motion: reduce)": {
    "& *, & *::before, & *::after": {
      animation: "none !important",
      transition: "none !important",
      scrollBehavior: "auto !important",
    },
  },
} as Parameters<typeof css>[0]);
