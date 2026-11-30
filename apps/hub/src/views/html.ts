import { css, type RemixNode } from "remix/component";
import { renderToString } from "remix/component/server";
import { displayHandle } from "@harrhy/atproto";
import {
  composeTheme,
  densityOverrides,
  graphiteTheme,
  tokens,
} from "@harrhy/ui/theme";
import { space } from "@harrhy/ui/spacing";

export interface PageUser {
  did: string;
  handle: string;
}

export const compactGraphiteTheme = composeTheme(
  graphiteTheme,
  densityOverrides.compact,
);

export const docShellStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
});

export const workbenchContainerStyles = css({
  width: "min(62rem, 100%)",
  margin: "0 auto",
  padding: `${space(2.5)} ${space(2)} ${space(5)}`,
  boxSizing: "border-box",
});

export function shortUsername(handle: string, localDomain: string): string {
  const formatted = displayHandle(handle, localDomain);
  return formatted.startsWith("@") ? formatted.slice(1) : formatted;
}

export async function renderHtml(
  node: RemixNode,
  status = 200,
): Promise<Response> {
  const html = await renderToString(node);
  return new Response(`<!doctype html>${html}`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
