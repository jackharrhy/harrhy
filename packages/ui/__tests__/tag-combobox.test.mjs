import assert from "node:assert/strict";
import test from "node:test";
import "remix/node-tsx";
import { createElement as h } from "remix/component";
import { renderToString } from "remix/component/server";
import { render } from "remix/component/test";
import { installRemixTestDom } from "./test-dom.mjs";

const { Field, TagCombobox, sanitizeTagSlug } =
  await import("../src/components.tsx");
const studio = await import("../src/studio.tsx");

test("sanitizeTagSlug normalizes casing, punctuation, and leading/trailing hyphens", () => {
  assert.equal(sanitizeTagSlug("  Machine Learning! "), "machine-learning");
  assert.equal(sanitizeTagSlug("---SaaS / B2B---"), "saas-b2b");
  assert.equal(sanitizeTagSlug("!!!"), "");
});

test("TagCombobox SSR wires Field error/description, deduplicates slugs, and emits combobox ARIA", async () => {
  const html = await renderToString(
    h(
      Field,
      {
        id: "org-tags",
        label: "Tags",
        description: "Add relevant topics",
        error: "At least one tag is required",
      },
      h(TagCombobox, {
        id: "ignored",
        name: "tags_csv",
        defaultTags: ["SaaS", "saas", "FinTech Ops"],
        suggestions: [{ slug: "saas", count: 4 }, "ocean-tech"],
      }),
    ),
  );

  assert.match(html, /data-hui-tags=""/);
  assert.match(html, /data-invalid="true"/);
  assert.doesNotMatch(html, /id="ignored"/);
  assert.match(
    html,
    /id="org-tags"[^>]*role="combobox"[^>]*aria-expanded="false"[^>]*aria-controls="org-tags-listbox"/,
  );
  assert.match(html, /aria-describedby="org-tags-description org-tags-error"/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(
    html,
    /<input[^>]*type="hidden"[^>]*name="tags_csv"[^>]*value="saas, fintech-ops"[^>]*data-hui-tag-hidden=""/,
  );
  assert.doesNotMatch(html, /hui-tag-combobox-styles|data-hui-hydrated/);
});

test("TagCombobox Remix 3 component handles chip removal, live filtering, create-new, keyboard navigation, and outside click", async (t) => {
  const dom = installRemixTestDom();
  t.after(() => dom.restore());

  const tagChanges = [];
  let formSubmitted = false;
  let hiddenChangeCount = 0;

  const { $, $$, act, cleanup } = render(
    h(
      "form",
      {},
      h(TagCombobox, {
        id: "tags-input",
        name: "entity_tags_csv",
        defaultTags: ["saas", "ai"],
        suggestions: [
          { slug: "saas", count: 8 },
          { slug: "fintech", count: 5 },
          { slug: "ocean-tech", count: 3 },
          { slug: "robotics", count: 2 },
        ],
        onTagsChange: (next) => tagChanges.push(next),
      }),
      h("button", { type: "button", id: "outside-btn" }, "Outside"),
    ),
  );
  t.after(cleanup);

  const form = $("form");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    formSubmitted = true;
  });
  form.addEventListener("change", (e) => {
    if (e.target.hasAttribute("data-hui-tag-hidden")) {
      hiddenChangeCount++;
    }
  });

  const tagRoot = $("[data-hui-tags]");
  const entry = $("[data-hui-tag-entry]");
  const hidden = $("[data-hui-tag-hidden]");
  const popover = $("[data-hui-tag-popover]");

  assert.equal(tagRoot.dataset.huiHydrated, "1");
  assert.equal(dom.doc.getElementById("hui-tag-combobox-styles"), null);
  assert.ok(dom.doc.adoptedStyleSheets.length > 0);
  assert.equal(hidden.value, "saas, ai");
  assert.equal(popover.hidden, true);
  assert.equal($$("[data-hui-tag-chip]").length, 2);

  await act(() => {
    $('[data-hui-tag-remove="saas"]').click();
  });
  assert.equal(hidden.value, "ai");
  assert.equal(hiddenChangeCount, 1);
  assert.deepEqual(tagChanges.at(-1), ["ai"]);
  assert.deepEqual(
    $$("[data-hui-tag-chip]").map((el) => el.getAttribute("data-tag-val")),
    ["ai"],
  );

  await act(() => {
    entry.focus();
  });
  assert.equal(popover.hidden, false);
  assert.equal(entry.getAttribute("aria-expanded"), "true");
  assert.deepEqual(
    $$("[data-hui-tag-option]").map((el) => el.getAttribute("data-value")),
    ["saas", "fintech", "ocean-tech", "robotics"],
  );
  assert.equal(
    $('[data-hui-tag-option][data-value="saas"] [data-hui-tag-count]')
      ?.textContent,
    "8",
  );

  await act(() => {
    const downEv = dom.keydown(entry, "ArrowDown");
    assert.equal(downEv.defaultPrevented, true);
  });
  assert.equal(
    $('[data-hui-tag-option][data-value="fintech"]').getAttribute(
      "data-active",
    ),
    "true",
  );
  await act(() => {
    const enterEv = dom.keydown(entry, "Enter");
    assert.equal(enterEv.defaultPrevented, true);
  });
  assert.equal(formSubmitted, false);
  assert.equal(hidden.value, "ai, fintech");

  await act(() => {
    dom.typeInput(entry, "Ocean");
  });
  assert.deepEqual(
    $$("[data-hui-tag-option]").map((el) => ({
      value: el.getAttribute("data-value"),
      isNew: el.getAttribute("data-new") === "true",
      label: el.querySelector("span")?.textContent,
    })),
    [
      { value: "ocean-tech", isNew: false, label: "ocean-tech" },
      { value: "ocean", isNew: true, label: '+ Create "ocean"' },
    ],
  );

  await act(() => {
    $('[data-hui-tag-option][data-new="true"]').click();
  });
  assert.equal(entry.value, "");
  assert.equal(hidden.value, "ai, fintech, ocean");

  await act(() => {
    dom.typeInput(entry, "AI");
  });
  assert.equal($$("[data-hui-tag-option]").length, 0);
  assert.equal($("[data-hui-tag-empty]")?.textContent, "Tag already added");

  await act(() => {
    dom.typeInput(entry, "Deep Tech");
  });
  await act(() => {
    dom.keydown(entry, ",");
  });
  assert.equal(hidden.value, "ai, fintech, ocean, deep-tech");

  await act(() => {
    dom.keydown(entry, "Backspace");
  });
  assert.equal(hidden.value, "ai, fintech, ocean");

  assert.equal(popover.hidden, false);
  await act(() => {
    const outsideBtn = $("#outside-btn");
    dom.mousedown(outsideBtn);
    outsideBtn.click();
  });
  assert.equal(popover.hidden, true);
  assert.equal(entry.getAttribute("aria-expanded"), "false");
});

test("TagCombobox switches suggestions when enclosing form kind select changes and preserves Escape precedence inside StudioEditorDialog", async (t) => {
  const dom = installRemixTestDom();
  t.after(() => dom.restore());

  let assignedHref = null;
  dom.doc.defaultView.location.assign = (url) => {
    assignedHref = url;
  };

  const { $, $$, act, cleanup } = render(
    h(
      studio.StudioEditorDialog,
      { title: "Edit Entity", closeHref: "/manage?tab=entities" },
      h(
        "form",
        {},
        h(
          "select",
          {
            name: "entity_kind",
            "data-entity-kind-select": "",
            value: "company",
          },
          h("option", { value: "company" }, "Company"),
          h("option", { value: "group" }, "Group"),
          h("option", { value: "education" }, "Education"),
        ),
        h(TagCombobox, {
          id: "kind-tags",
          name: "entity_tags_csv",
          initialKind: "company",
          kindSelectSelector: "[data-entity-kind-select]",
          suggestionsByKind: {
            company: [{ slug: "b2b", count: 4 }],
            group: [{ slug: "meetup", count: 6 }],
          },
        }),
      ),
    ),
  );
  t.after(cleanup);

  const kindSelect = $("[data-entity-kind-select]");
  const entry = $("[data-hui-tag-entry]");
  const popover = $("[data-hui-tag-popover]");

  assert.equal($("[data-hui-tags]").dataset.huiHydrated, "1");

  await act(() => {
    entry.focus();
  });
  assert.deepEqual(
    $$("[data-hui-tag-option]").map((el) => el.getAttribute("data-value")),
    ["b2b"],
  );

  await act(() => {
    kindSelect.value = "group";
    kindSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.deepEqual(
    $$("[data-hui-tag-option]").map((el) => el.getAttribute("data-value")),
    ["meetup"],
  );

  await act(() => {
    kindSelect.value = "education";
    kindSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(
    $("[data-hui-tag-empty]")?.textContent,
    "No existing education tags yet. Type to create one.",
  );

  // First Escape closes only the open TagCombobox popover, NOT StudioEditorDialog
  await act(() => {
    dom.keydown(entry, "Escape");
  });
  assert.equal(popover.hidden, true);
  assert.equal(assignedHref, null);

  // Second Escape (when popover is closed) bubbles up to close StudioEditorDialog
  await act(() => {
    dom.keydown(entry, "Escape");
  });
  assert.equal(assignedHref, "/manage?tab=entities");
});

test("TagCombobox supports controlled tags and kind updates", async (t) => {
  const dom = installRemixTestDom();
  t.after(() => dom.restore());

  const controlled = render(
    h(TagCombobox, {
      id: "ctrl-tags",
      name: "tags_csv",
      tags: ["rust"],
      kind: "company",
      suggestionsByKind: {
        company: ["wasm"],
        group: ["community"],
      },
    }),
  );
  t.after(controlled.cleanup);

  assert.equal(controlled.$("[data-hui-tag-hidden]").value, "rust");
  controlled.root.render(
    h(TagCombobox, {
      id: "ctrl-tags",
      name: "tags_csv",
      tags: ["rust", "zig"],
      kind: "group",
      suggestionsByKind: {
        company: ["wasm"],
        group: ["community"],
      },
    }),
  );
  controlled.root.flush();
  assert.equal(controlled.$("[data-hui-tag-hidden]").value, "rust, zig");

  await controlled.act(() => {
    controlled.$("[data-hui-tag-entry]").focus();
  });
  assert.deepEqual(
    controlled
      .$$("[data-hui-tag-option]")
      .map((el) => el.getAttribute("data-value")),
    ["community"],
  );
});
