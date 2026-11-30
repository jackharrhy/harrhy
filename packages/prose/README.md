# `@harrhy/prose`

Canonical rich-text editor for TeaCMS built on TipTap 3 with Obsidian-flavored Markdown round-tripping and zero-flash SSR HTML.

## Exports

- `@harrhy/prose` — TipTap 3 editor mount (`mountProseEditor`), slash commands, wikilink/embed/component NodeViews.
- `@harrhy/prose/ssr` — server-side `.ProseMirror` HTML rendering (`renderProseSsrHtml`) matching the client editor markup.
- `@harrhy/prose/styles` — shared editor CSS (`proseEditorStyles`).

## Checks

```sh
pnpm --filter @harrhy/prose run check
```
