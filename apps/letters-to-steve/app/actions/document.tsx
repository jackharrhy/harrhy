import { themeRoot } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle, type RemixNode } from "remix/component";
import { ImportMap } from "remix/component/server";
import { getContext } from "remix/middleware/async-context";
import { getCspNonce } from "remix/middleware/csp";

import { browserEntry } from "../assets.ts";
import {
  steveFontFaces,
  steveStyles,
  steveThemeStyles,
} from "../styles.ts";

export interface DocumentProps {
  browserRuntime?: boolean;
  children?: RemixNode;
  description?: string;
  extraStyles?: ReturnType<typeof css>[];
  head?: RemixNode;
  title?: string;
}

export function Document(handle: Handle<DocumentProps>) {
  return () => {
    const nonce = getCspNonce(getContext());
    let {
      children,
      browserRuntime = true,
      description = "A letter for Steve.",
      extraStyles = [],
      head,
      title = "Letters to Steve",
    } = handle.props;

    return (
      <html
        lang="en"
        mix={[steveThemeStyles, themeRoot, ...steveStyles, ...extraStyles]}
      >
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="color-scheme" content="light" />
          <meta name="description" content={description} />
          <meta name="theme-color" content="#f7f7f5" />
          <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
          <style nonce={nonce} innerHTML={unsafeHTML(steveFontFaces)} />
          <title>{title}</title>
          {head}
          {browserRuntime ? (
            <ImportMap value={browserEntry.importMap} nonce={nonce} />
          ) : null}
          {browserRuntime
            ? browserEntry.preloads.map((preload) => (
                <link rel="modulepreload" href={preload} />
              ))
            : null}
        </head>
        <body>
          {children}
          {browserRuntime ? (
            <script type="module" src={browserEntry.href} nonce={nonce} />
          ) : null}
        </body>
      </html>
    );
  };
}
