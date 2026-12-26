import { type RemixNode } from "remix/component";
import { renderToString } from "remix/component/server";
import { createHtmlResponse } from "remix/response/html";
import { displayHandle } from "@harrhy/atproto";
import {
  composeTheme,
  densityOverrides,
  graphiteTheme,
} from "@harrhy/ui/theme";

export interface PageUser {
  did: string;
  handle: string;
}

export const compactGraphiteTheme = composeTheme(
  graphiteTheme,
  densityOverrides.compact,
);

export function shortUsername(handle: string, localDomain: string): string {
  const formatted = displayHandle(handle, localDomain);
  return formatted.startsWith("@") ? formatted.slice(1) : formatted;
}

export async function renderHtml(
  node: RemixNode,
  status = 200,
): Promise<Response> {
  return createHtmlResponse(`<!doctype html>${await renderToString(node)}`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
