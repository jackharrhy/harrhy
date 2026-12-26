import assert from "node:assert/strict";
import test from "node:test";
import "remix/node-tsx";
import { createElement as h } from "remix/component";
import { renderToString } from "remix/component/server";

const directCombobox = await import("../src/combobox.tsx");
const directCopyButton = await import("../src/copy-button.tsx");
const directPagination = await import("../src/pagination.tsx");
const {
  Field,
  SearchableSelect,
  Combobox,
  TagCombobox,
  CopyButton,
  Pagination,
  createOffsetPageHrefBuilder,
} = await import("../src/components.tsx");
const interactive = await import("../src/interactive.ts");
const client = await import("../src/client.ts");

const companyOptions = [
  {
    value: "verafin",
    label: "Verafin",
    iconSrc: "/images/verafin.webp",
    badge: "Company",
  },
  {
    value: "ctsnl",
    label: "CTS-NL",
    monogram: "C",
    badge: "Group",
  },
  {
    value: "disabled-co",
    label: "Archived Org",
    disabled: true,
  },
];

test("SearchableSelect, Combobox, and TagCombobox exports match across native, interactive, and direct entries", () => {
  assert.equal(SearchableSelect, Combobox);
  assert.equal(directCombobox.SearchableSelect, SearchableSelect);
  assert.equal(directCombobox.TagCombobox, TagCombobox);
  assert.equal(typeof directCombobox.sanitizeTagSlug, "function");
  assert.equal(directCopyButton.CopyButton, CopyButton);
  assert.equal(directPagination.Pagination, Pagination);
  assert.equal(interactive.SearchableSelect, SearchableSelect);
  assert.equal(interactive.Combobox, Combobox);
  assert.equal(interactive.TagCombobox, TagCombobox);
  assert.equal(typeof interactive.FileDropzone, "function");
  assert.equal(typeof interactive.InlineRename, "function");
  assert.equal(typeof interactive.InlineConfirmDelete, "function");
  assert.equal(typeof interactive.Toast, "function");
  assert.equal(typeof interactive.createToastController, "function");
  assert.equal(typeof interactive.dismissOnOutsideOrEscape, "function");
  assert.equal(typeof client.bindUiEnhancements, "function");
  assert.equal(typeof client.bindAutoSubmitSelects, "function");
  assert.equal(typeof client.createIslandRuntime, "function");
  assert.equal(typeof client.createModuleLoader, "function");
  assert.equal(typeof client.handOffToDocumentNavigation, "function");
  assert.equal(typeof client.commitWithViewTransition, "function");
  assert.equal("bindSearchableSelects" in client, false);
  assert.equal("bindCopyButtons" in client, false);
  assert.equal("bindTagComboboxes" in client, false);
  assert.equal("bindDomainSwitcher" in client, false);
  assert.equal("bindStudioChrome" in client, false);
});

test("SearchableSelect SSR renders hidden input, Field wiring, icon/monogram, badge search data, and clear option", async () => {
  const html = await renderToString(
    h(
      Field,
      {
        id: "entity-id",
        label: "Organization",
        description: "Pick an existing listing",
        error: "Organization is required",
      },
      h(SearchableSelect, {
        id: "ignored-id",
        name: "entity_id",
        options: companyOptions,
        defaultValue: "verafin",
        emptyLabel: "None (enter a new organization)",
        placeholder: "Select an organization",
        searchPlaceholder: "Search organizations...",
        emptySearchHint: "No matching organizations.",
      }),
    ),
  );

  assert.match(html, /<details[^>]*data-hui-combobox=""/);
  assert.match(
    html,
    /<summary[^>]*id="entity-id"[^>]*aria-haspopup="listbox"[^>]*aria-controls="entity-id-listbox"/,
  );
  assert.match(
    html,
    /aria-describedby="entity-id-description entity-id-error"/,
  );
  assert.match(html, /aria-invalid="true"/);
  assert.doesNotMatch(html, /id="ignored-id"/);
  assert.match(
    html,
    /<input[^>]*type="hidden"[^>]*name="entity_id"[^>]*value="verafin"[^>]*data-hui-combobox-input=""/,
  );
  assert.match(
    html,
    /<input[^>]*type="search"[^>]*placeholder="Search organizations\.\.\."[^>]*data-hui-combobox-search=""/,
  );
  assert.match(html, /id="entity-id-listbox"[^>]*role="listbox"/);
  assert.match(html, /src="\/images\/verafin\.webp"/);
  assert.match(html, /data-label="Verafin Company"/);
  assert.match(html, /data-label="CTS-NL Group"/);
  assert.match(html, />Company<\/span>/);
  assert.match(html, />C<\/span>/);
  assert.match(
    html,
    /data-value=""[^>]*data-label="None \(enter a new organization\)"/,
  );
  assert.match(html, /aria-disabled="true"/);
  assert.match(html, /No matching organizations\./);
  assert.doesNotMatch(html, /data-hui-hydrated|rmx:h:|<script/);
});

test("SearchableSelect required mode omits clear option and falls back to first enabled option", async () => {
  const html = await renderToString(
    h(Combobox, {
      id: "req-entity",
      name: "entity_id",
      required: true,
      fallbackMonogram: true,
      emptyLabel: "Should not render",
      options: [
        { value: "skip", label: "Disabled First", disabled: true },
        { value: "spellbook", label: "Spellbook" },
      ],
    }),
  );

  assert.doesNotMatch(html, /Should not render/);
  assert.match(html, /name="entity_id"[^>]*value="spellbook"/);
  assert.match(html, />S<\/span>/);
  assert.match(html, /data-value="spellbook"[^>]*data-label="Spellbook"/);
});

test("SearchableSelect blank state renders placeholder and escapes untrusted option text", async () => {
  const html = await renderToString(
    h(SearchableSelect, {
      id: "blank-select",
      name: "company",
      placeholder: "Choose a company",
      options: [{ value: "xss", label: "<img onerror=alert(1)>" }],
    }),
  );

  assert.match(
    html,
    /data-hui-combobox-placeholder=""[^>]*>Choose a company<\/span>/,
  );
  assert.match(html, /name="company"[^>]*value=""/);
  assert.match(html, /&lt;img onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img onerror/);
});

test("TagCombobox SSR renders initial chips, hidden CSV input, and kind suggestion metadata", async () => {
  const html = await renderToString(
    h(
      Field,
      { id: "entity-tags", label: "Tags" },
      h(TagCombobox, {
        name: "entity_tags_csv",
        defaultTags: ["SaaS", "AI"],
        initialKind: "company",
        suggestionsByKind: {
          company: [{ slug: "saas", count: 8 }, "fintech"],
        },
      }),
    ),
  );

  assert.match(html, /data-hui-tags=""/);
  assert.match(html, /data-initial-kind="company"/);
  assert.match(html, /data-hui-tag-chip=""[^>]*data-tag-val="saas"/);
  assert.match(html, /aria-label="Remove ai"/);
  assert.match(html, /id="entity-tags"[^>]*data-hui-tag-entry=""/);
  assert.match(
    html,
    /<input[^>]*type="hidden"[^>]*name="entity_tags_csv"[^>]*value="saas, ai"[^>]*data-hui-tag-hidden=""/,
  );
  assert.doesNotMatch(html, /rmx:h:|<script/);
});

test("CopyButton SSR emits accessible button markup, variant, and binder attributes without scripts", async () => {
  const html = await renderToString(
    h(
      "div",
      {},
      h(CopyButton, {
        value: "https://siliconharbour.dev/mcp",
        label: "Copy URL",
        copiedLabel: "URL copied!",
        resetMs: 1500,
        variant: "primary",
      }),
      h(CopyButton, {
        value: 'a"b<script>alert(1)</script>',
        disabled: true,
      }),
    ),
  );

  assert.match(html, /<button[^>]*type="button"/);
  assert.match(html, /data-variant="primary"/);
  assert.match(html, /data-hui-copy="https:\/\/siliconharbour\.dev\/mcp"/);
  assert.match(html, /data-hui-copy-label="Copy URL"/);
  assert.match(html, /data-hui-copy-copied-label="URL copied!"/);
  assert.match(html, /data-hui-copy-reset-ms="1500"/);
  assert.match(html, /<span[^>]*data-hui-copy-text=""[^>]*>Copy URL<\/span>/);
  assert.match(html, /disabled/);
  assert.doesNotMatch(
    html,
    /<script>alert\(1\)<\/script>|data-hui-hydrated|rmx:h:/,
  );
});

test("Pagination returns empty markup when total fits within a single page", async () => {
  for (const [total, limit] of [
    [0, 20],
    [20, 20],
    [15, 20],
    [50, 0],
  ]) {
    const html = await renderToString(
      h(Pagination, {
        total,
        limit,
        offset: 0,
        buildHref: (p) => `/jobs?page=${p}`,
      }),
    );
    assert.equal(html, "");
  }
});

test("Pagination top and bottom placements render accessible landmarks, summaries, ellipses, and active states", async () => {
  const buildHref = createOffsetPageHrefBuilder({
    basePath: "/jobs",
    limit: 20,
    query: { q: "rust", company: ["verafin", "spellbook"], empty: "" },
  });

  assert.equal(buildHref(1), "/jobs?q=rust&company=verafin&company=spellbook");
  assert.equal(
    buildHref(5),
    "/jobs?q=rust&company=verafin&company=spellbook&offset=80",
  );

  const topHtml = await renderToString(
    h(Pagination, {
      total: 200,
      limit: 20,
      offset: 80,
      placement: "top",
      itemLabel: "jobs",
      buildHref,
    }),
  );

  assert.match(topHtml, /data-placement="top"/);
  assert.match(topHtml, /Page 5 of 10 · Showing 81–100 of 200 jobs/);
  assert.match(topHtml, /<nav[^>]*aria-label="Pagination"/);
  assert.match(topHtml, /rel="prev"[^>]*aria-label="Previous page"/);
  assert.match(topHtml, /rel="next"[^>]*aria-label="Next page"/);
  assert.match(topHtml, /aria-current="page"[^>]*>5<\/a>/);
  assert.match(topHtml, />1<\/a>/);
  assert.match(topHtml, />10<\/a>/);
  assert.match(topHtml, /…/);
  assert.doesNotMatch(topHtml, /rmx:h:|<script/);

  const firstPageBottomHtml = await renderToString(
    h(Pagination, {
      total: 45,
      limit: 20,
      offset: 0,
      buildHref: (p) => `/news?page=${p}`,
    }),
  );

  assert.match(firstPageBottomHtml, /data-placement="bottom"/);
  assert.match(
    firstPageBottomHtml,
    /<span[^>]*aria-disabled="true"[^>]*>← Prev<\/span>/,
  );
  assert.match(firstPageBottomHtml, /href="\/news\?page=2"[^>]*rel="next"/);
  assert.match(firstPageBottomHtml, /aria-current="page"[^>]*>1<\/a>/);
  assert.doesNotMatch(firstPageBottomHtml, /…/);

  const lastPageHtml = await renderToString(
    h(Pagination, {
      total: 100,
      limit: 10,
      offset: 90,
      buildHref: (p) => `/events?page=${p}`,
    }),
  );
  assert.match(lastPageHtml, /href="\/events\?page=9"[^>]*rel="prev"/);
  assert.match(
    lastPageHtml,
    /<span[^>]*aria-disabled="true"[^>]*>Next →<\/span>/,
  );
  assert.match(lastPageHtml, /aria-current="page"[^>]*>10<\/a>/);
});

test("SearchableSelect supports link options and CopyButton supports custom children", async () => {
  const html = await renderToString(
    h(
      "div",
      {},
      h(SearchableSelect, {
        id: "filter-company",
        placeholder: "All companies",
        autoSubmit: true,
        options: [
          {
            value: "verafin",
            label: "Verafin",
            href: "/jobs?company=verafin",
            keywords: "nasdaq fraud",
          },
        ],
      }),
      h(CopyButton, { value: "npx @harrhy/cli" }, "Copy command"),
    ),
  );

  assert.match(html, /data-hui-autosubmit=""/);
  assert.match(
    html,
    /<a[^>]*href="\/jobs\?company=verafin"[^>]*role="option"[^>]*data-label="Verafin nasdaq fraud"/,
  );
  assert.match(
    html,
    /<span[^>]*data-hui-copy-text=""[^>]*>Copy command<\/span>/,
  );
});

test("client enhancement helpers are safe no-ops in non-DOM SSR environments", async () => {
  const dispose = client.bindUiEnhancements();
  assert.equal(typeof dispose, "function");
  dispose();
  assert.equal(await client.copyTextToClipboard("hello"), false);
});
