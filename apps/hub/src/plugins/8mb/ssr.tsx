import {
  cleanTheme,
  extendTheme,
  themeRoot,
  themeStyles,
} from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle } from "remix/component";
import { legacyStyles } from "./styles.ts";
import { EIGHT_MB_WORKSPACE_HTML } from "./workspace-html.ts";

const eightMbTheme = themeStyles(
  extendTheme(cleanTheme, {
    canvas: "#fafaf9",
    surface: "#f5f5f4",
    ink: "#0c0a09",
    muted: "#57534e",
    border: "#e7e5e4",
    control: {
      border: "#78716c",
      radius: "6px",
    },
    hoverSurface: "#e7e5e4",
    accent: "#2563eb",
    selectedSurface: "#dbeafe",
    danger: "#b91c1c",
    textSize: "14px",
  }),
);

const eightMbHostStyles = css({
  colorScheme: "light dark",
  width: "100%",
  minHeight: "100dvh",
  "& .workspace": {
    margin: "0 auto",
  },
});

export function EightMbPublic(
  handle: Handle<{ props: Record<string, string> }>,
) {
  return () => {
    const { props } = handle.props;
    const defaultTargetMb = props.targetMb || "8";
    return (
      <div
        className="eightmb-plugin-root"
        data-default-target-mb={defaultTargetMb}
        mix={[eightMbTheme, themeRoot, ...legacyStyles, eightMbHostStyles]}
      >
        <div innerHTML={unsafeHTML(EIGHT_MB_WORKSPACE_HTML)} />
        <script type="module" src="/assets/eightmb-client.js" />
      </div>
    );
  };
}
