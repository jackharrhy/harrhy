import {
  cleanTheme,
  extendTheme,
  themeRoot,
  themeStyles,
} from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { EightMbApp } from "./client/app.tsx";
import { DEFAULT_LIMIT } from "./client/domain.ts";
import { legacyStyles } from "./styles.ts";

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
  display: "flex",
  flexDirection: "column",
  padding: "24px 0",
  boxSizing: "border-box",
  "& .eightmb-app-mount": {
    width: "100%",
    margin: "auto 0",
  },
  "& .workspace": {
    width: "100%",
    margin: "0 auto",
  },
});

export function EightMbPublic(
  handle: Handle<{ props: Record<string, string> }>,
) {
  return () => {
    const { props } = handle.props;
    const rawTarget = Number(props.targetMb ?? "");
    const defaultTargetMb =
      Number.isFinite(rawTarget) && rawTarget > 0
        ? rawTarget
        : DEFAULT_LIMIT / 1e6;

    return (
      <div
        class="eightmb-plugin-root"
        mix={[eightMbTheme, themeRoot, ...legacyStyles, eightMbHostStyles]}
      >
        <div
          class="eightmb-app-mount"
          data-default-target-mb={String(defaultTargetMb)}
        >
          <EightMbApp defaultTargetMb={defaultTargetMb} />
        </div>
        <script type="module" src="/assets/eightmb-client.js" />
      </div>
    );
  };
}
