import assert from "node:assert/strict";
import test from "node:test";
import "remix/node-tsx";
import { createElement as h } from "remix/component";
import { renderToString } from "remix/component/server";
import { render } from "remix/component/test";
import { installRemixTestDom } from "./test-dom.mjs";

const studio = await import("../src/studio.tsx");
const interactive = await import("../src/interactive.ts");
const client = await import("../src/client.ts");

test("StudioShell, StudioDomainSwitcher, and StudioEditorDialog emit Remix 3 clientEntry hydration boundaries", async () => {
  assert.equal("STUDIO_DIALOG_SCRIPT" in studio, false);
  assert.equal("STUDIO_SIDEBAR_TOGGLE_SCRIPT" in studio, false);

  const html = await renderToString(
    h(
      studio.StudioShell,
      {
        topLeft: h(studio.StudioDomainSwitcher, {
          currentDomain: "infra.harrhy.xyz",
          items: [
            {
              id: "infra",
              domain: "infra.harrhy.xyz",
              label: "Telemetry",
              href: "https://infra.harrhy.xyz",
              current: true,
            },
            {
              id: "hub",
              domain: "harrhy.xyz",
              label: "Hub",
              href: "https://harrhy.xyz",
            },
          ],
        }),
        sidebar: h(studio.StudioSidebarNav, {
          sections: [
            {
              title: "Main",
              items: [{ id: "overview", label: "Overview", href: "/manage" }],
            },
          ],
        }),
      },
      h(
        studio.StudioMainPane,
        {
          dialog: h(
            studio.StudioEditorDialog,
            { title: "Edit Item", closeHref: "/manage" },
            h("p", {}, "Form"),
          ),
        },
        h("div", {}, "Content"),
      ),
    ),
  );

  assert.match(html, /data-studio-sidebar-toggle=""/);
  assert.match(html, /data-studio-sidebar-backdrop=""/);
  assert.match(html, /data-studio-sidebar=""/);
  assert.match(html, /data-hui-domain-switcher=""/);
  assert.match(html, /data-studio-dialog-backdrop="\/manage"/);
  assert.match(html, /data-studio-dialog-close=""/);
  assert.match(html, /id="rmx-data"/);

  const loadModule = client.createModuleLoader();
  assert.equal(
    await loadModule(studio.HUI_STUDIO_CLIENT_MODULE_URL, "StudioShell"),
    studio.StudioShell,
  );
  assert.equal(
    await loadModule(
      studio.HUI_STUDIO_CLIENT_MODULE_URL,
      "StudioDomainSwitcher",
    ),
    studio.StudioDomainSwitcher,
  );
  assert.equal(
    await loadModule(studio.HUI_STUDIO_CLIENT_MODULE_URL, "StudioEditorDialog"),
    studio.StudioEditorDialog,
  );
});

test("StudioShell handles desktop collapse, storageKey persistence, mobile drawer, backdrop dismissal, Escape, and hero hints", async (t) => {
  const dom = installRemixTestDom({ initialMobile: false });
  t.after(() => dom.restore());

  dom.sessionStorage.setItem("test:sidebar-collapsed", "true");

  const { $, act, cleanup } = render(
    h(
      studio.StudioShell,
      {
        storageKey: "test:sidebar-collapsed",
        topLeft: h("span", {}, "Studio"),
        sidebar: h(studio.StudioSidebarNav, {
          sections: [
            {
              title: "Main",
              items: [{ id: "overview", label: "Overview", href: "/manage" }],
            },
          ],
        }),
      },
      h(
        "div",
        { "data-vt-row": "1" },
        h("div", { "data-vt-thumb": "1" }),
        h("a", { href: "/manage?edit=1", "data-vt-hero": "1" }, "Edit"),
      ),
    ),
  );
  t.after(cleanup);

  const toggle = $("[data-studio-sidebar-toggle]");
  const grid = $("[data-workspace-grid]");
  const backdrop = $("[data-studio-sidebar-backdrop]");

  // Hydrated initial desktop collapse state from sessionStorage
  assert.equal(grid.getAttribute("data-sidebar-collapsed"), "true");

  await act(() => {
    toggle.click();
  });
  assert.equal(grid.getAttribute("data-sidebar-collapsed"), "false");
  assert.equal(dom.sessionStorage.getItem("test:sidebar-collapsed"), "false");

  await act(() => {
    toggle.click();
  });
  assert.equal(grid.getAttribute("data-sidebar-collapsed"), "true");
  assert.equal(dom.sessionStorage.getItem("test:sidebar-collapsed"), "true");

  // Mobile viewport toggles drawer open state + backdrop
  dom.setMobile(true);
  await act(() => {
    toggle.click();
  });
  assert.equal(grid.getAttribute("data-sidebar-open"), "true");
  assert.equal(backdrop.getAttribute("data-open"), "true");

  // Backdrop click closes drawer
  await act(() => {
    backdrop.click();
  });
  assert.equal(grid.getAttribute("data-sidebar-open"), "false");
  assert.equal(backdrop.getAttribute("data-open"), "false");

  // Escape closes open mobile drawer
  await act(() => {
    toggle.click();
  });
  assert.equal(grid.getAttribute("data-sidebar-open"), "true");
  await act(() => {
    dom.keydown(dom.doc.body, "Escape");
  });
  assert.equal(grid.getAttribute("data-sidebar-open"), "false");

  // Clicking a[data-vt-hero] marks sibling [data-vt-thumb] with viewTransitionName
  await act(() => {
    $("a[data-vt-hero]").click();
  });
  assert.equal(
    $("[data-vt-thumb]").style.viewTransitionName,
    "studio-record-hero",
  );
  client.clearStudioHeroTransitionHints(dom.doc);
  assert.equal($("[data-vt-thumb]").style.viewTransitionName, "");
});

test("StudioDomainSwitcher closes on outside click and restores summary focus on Escape", async (t) => {
  const dom = installRemixTestDom();
  t.after(() => dom.restore());

  const { $, act, cleanup } = render(
    h(
      "div",
      {},
      h(studio.StudioDomainSwitcher, {
        currentDomain: "infra.harrhy.xyz",
        items: [
          {
            id: "infra",
            domain: "infra.harrhy.xyz",
            label: "Telemetry",
            href: "https://infra.harrhy.xyz",
            current: true,
          },
          {
            id: "hub",
            domain: "harrhy.xyz",
            label: "Hub",
            href: "https://harrhy.xyz",
          },
        ],
      }),
      h("button", { id: "outside", type: "button" }, "Outside"),
    ),
  );
  t.after(cleanup);

  const details = $("details[data-hui-domain-switcher]");
  const summary = $("details[data-hui-domain-switcher] summary");

  await act(() => {
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  assert.equal(details.open, true);

  await act(() => {
    $("#outside").click();
  });
  assert.equal(details.open, false);

  await act(() => {
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  assert.equal(details.open, true);
  await act(async () => {
    dom.keydown(details, "Escape");
    await Promise.resolve();
  });
  assert.equal(details.open, false);
  assert.equal(dom.doc.activeElement, summary);
});

test("StudioEditorDialog dismisses on backdrop click and Escape while ignoring inner card clicks", async (t) => {
  const dom = installRemixTestDom();
  t.after(() => dom.restore());

  const assigned = [];
  dom.doc.defaultView.location.assign = (url) => assigned.push(url);

  const { $, act, cleanup } = render(
    h(
      studio.StudioEditorDialog,
      { title: "Edit Job", closeHref: "/manage?tab=jobs" },
      h("button", { id: "inner-btn", type: "button" }, "Inside"),
    ),
  );
  t.after(cleanup);

  await act(() => {
    $("#inner-btn").click();
  });
  assert.deepEqual(assigned, []);

  await act(() => {
    $("[data-studio-dialog-backdrop]").click();
  });
  assert.deepEqual(assigned, ["/manage?tab=jobs"]);

  await act(() => {
    dom.keydown($("#inner-btn"), "Escape");
  });
  assert.deepEqual(assigned, ["/manage?tab=jobs", "/manage?tab=jobs"]);
});

test("Interactive micro-primitives: InlineRename, InlineConfirmDelete, FileDropzone, and Toast controller", async (t) => {
  const dom = installRemixTestDom();
  t.after(() => dom.restore());

  const committed = [];
  let deleted = 0;
  const droppedNames = [];

  function Harness(handle) {
    const toast = interactive.createToastController(handle);
    return () =>
      h(
        "div",
        {},
        h(interactive.InlineRename, {
          value: "Moodboard",
          triggerClass: "rename-trigger",
          inputClass: "rename-input",
          onCommit: (next) => committed.push(next),
        }),
        h(interactive.InlineConfirmDelete, {
          prompt: "Delete Moodboard?",
          triggerClass: "del-trigger",
          confirmClass: "del-confirm",
          cancelClass: "del-cancel",
          onConfirm: () => {
            deleted += 1;
            toast.info("Deleted", 0);
          },
        }),
        h(
          interactive.FileDropzone,
          {
            id: "dropzone",
            accept: "image/*",
            dragOverClass: "is-over",
            onFiles: (files) => droppedNames.push(...files.map((f) => f.name)),
          },
          "Drop here",
        ),
        h(interactive.Toast, {
          class: "test-toast",
          toast: toast.current,
          onDismiss: toast.hide,
        }),
      );
  }

  const { $, act, cleanup } = render(h(Harness, {}));
  t.after(cleanup);

  // 1. InlineRename: click -> type -> Enter commits; Escape cancels
  await act(() => {
    $(".rename-trigger").click();
  });
  const input = $(".rename-input");
  assert.ok(input);
  await act(() => {
    dom.typeInput(input, "  Brutalist Refs  ");
    dom.keydown(input, "Enter");
  });
  assert.deepEqual(committed, ["Brutalist Refs"]);

  // 2. InlineConfirmDelete + Toast + createToastController
  await act(() => {
    $(".del-trigger").click();
  });
  assert.ok($(".del-confirm"));
  await act(() => {
    $(".del-cancel").click();
  });
  assert.equal(deleted, 0);

  await act(() => {
    $(".del-trigger").click();
  });
  await act(() => {
    $(".del-confirm").click();
  });
  assert.equal(deleted, 1);
  assert.match($(".test-toast")?.textContent ?? "", /Deleted/);
  await act(() => {
    $(".test-toast button").click();
  });
  assert.equal($(".test-toast"), null);

  // 3. FileDropzone filters by accept MIME and toggles drag state
  const zone = $("#dropzone");
  await act(() => {
    const over = new Event("dragover", { bubbles: true, cancelable: true });
    zone.dispatchEvent(over);
  });
  assert.equal(zone.getAttribute("data-drag"), "true");
  assert.match(zone.getAttribute("class") ?? "", /is-over/);

  await act(() => {
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    drop.dataTransfer = {
      files: [
        new File(["x"], "notes.txt", { type: "text/plain" }),
        new File(["y"], "photo.png", { type: "image/png" }),
      ],
    };
    zone.dispatchEvent(drop);
  });
  assert.equal(zone.getAttribute("data-drag"), "false");
  assert.deepEqual(droppedNames, ["photo.png"]);
});
