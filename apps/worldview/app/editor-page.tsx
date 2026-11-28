import type { Handle } from "remix/component";
import { browserAssets } from "./assets/build-manifest.ts";
import { EditorApp } from "./assets/editor-app.tsx";
import { mapsEditorStyles } from "./editor-maps-styles.ts";
import { editorStyles } from "./editor-styles.ts";

export function EditorPage(handle: Handle<{ nonce?: string }>) {
  return () => (
    <html lang="en" mix={[editorStyles, mapsEditorStyles]}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#252527" />
        <title>Editor · Worldview</title>
        <link rel="icon" href="/favicon.svg" />
        <link rel="stylesheet" href="/icons/style.css" />
      </head>
      <body>
        <EditorApp />
        <script
          type="module"
          src={browserAssets.entry}
          nonce={handle.props.nonce}
        ></script>
      </body>
    </html>
  );
}
