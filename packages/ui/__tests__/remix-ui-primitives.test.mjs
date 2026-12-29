import assert from "node:assert/strict";
import test from "node:test";
import "remix/node-tsx";
import { createElement as h, on } from "remix/component";
import { renderToString } from "remix/component/server";
import { render } from "remix/component/test";
import { installRemixTestDom } from "./test-dom.mjs";

const interactive = await import("../src/interactive.ts");
const disclosures = await import("../src/disclosures.tsx");
const accordionMod = await import("../src/accordion.tsx");
const menuMod = await import("../src/menu.tsx");
const popoverMod = await import("../src/popover.tsx");
const tooltipMod = await import("../src/tooltip.tsx");
const toastMod = await import("../src/toast.tsx");
const dialogMod = await import("../src/dialog.tsx");

test("all @remix-run/ui primitive wrappers export consistently across interactive, disclosures, and subpath modules", () => {
  assert.equal(interactive.Accordion, accordionMod.Accordion);
  assert.equal(disclosures.Accordion, accordionMod.Accordion);
  assert.equal(interactive.Menu, menuMod.Menu);
  assert.equal(disclosures.Menu, menuMod.Menu);
  assert.equal(interactive.MenuContextTrigger, menuMod.MenuContextTrigger);
  assert.equal(interactive.MenuSubmenuTrigger, menuMod.MenuSubmenuTrigger);
  assert.equal(interactive.Popover, popoverMod.Popover);
  assert.equal(interactive.PopoverTrigger, popoverMod.PopoverTrigger);
  assert.equal(interactive.PopoverContent, popoverMod.PopoverContent);
  assert.equal(interactive.Tooltip, tooltipMod.Tooltip);
  assert.equal(interactive.TooltipGroup, tooltipMod.TooltipGroup);
  assert.equal(interactive.TooltipTrigger, tooltipMod.TooltipTrigger);
  assert.equal(interactive.TooltipContent, tooltipMod.TooltipContent);
  assert.equal(interactive.createToastManager, toastMod.createToastManager);
  assert.equal(interactive.Toaster, toastMod.Toaster);
  assert.equal(interactive.ToastProvider, toastMod.ToastProvider);
  assert.equal(interactive.DialogRoot, dialogMod.DialogRoot);
  assert.equal(interactive.DialogSurface, dialogMod.DialogSurface);
  // Existing native Dialog and legacy Toast remain intact
  assert.equal(interactive.Dialog, dialogMod.Dialog);
  assert.equal(typeof interactive.Toast, "function");
  assert.equal(typeof interactive.createToastController, "function");
});

test("Tooltip SSR renders trigger and closed/open popup with optional arrow and group context", async () => {
  const closedHtml = await renderToString(
    h(
      tooltipMod.TooltipGroup,
      { delay: 400 },
      h(
        tooltipMod.Tooltip,
        {},
        h(tooltipMod.TooltipTrigger, { "aria-label": "Bold" }, "B"),
        h(
          tooltipMod.TooltipContent,
          { arrow: true, placement: "top" },
          "Bold (⌘B)",
        ),
      ),
    ),
  );
  assert.match(closedHtml, /<button[^>]*type="button"/);
  assert.match(closedHtml, /<button[^>]*aria-label="Bold"/);
  assert.match(closedHtml, /data-part="tooltip-popup"/);
  assert.match(closedHtml, /data-state="closed"/);
  assert.match(closedHtml, /tabindex="-1"/);
  assert.match(closedHtml, /Bold \(⌘B\)/);
  assert.match(closedHtml, /aria-hidden="true"/);

  const openHtml = await renderToString(
    h(
      tooltipMod.Tooltip,
      { defaultOpen: true },
      h(
        "button",
        {
          type: "button",
          "aria-label": "Info",
          mix: tooltipMod.tooltipTrigger(),
        },
        "?",
      ),
      h(tooltipMod.TooltipContent, {}, "More details"),
    ),
  );
  assert.match(openHtml, /data-part="tooltip-popup"/);
  assert.match(openHtml, /data-state="open"/);
  assert.match(openHtml, /More details/);
});

test("Popover SSR renders anchored trigger and controlled surface in closed and open states", async () => {
  const closedHtml = await renderToString(
    h(
      popoverMod.Popover,
      {},
      h(popoverMod.PopoverTrigger, { placement: "bottom-end" }, "Filters"),
      h(
        popoverMod.PopoverContent,
        { open: false, onHide() {} },
        h("p", {}, "Filter options"),
      ),
    ),
  );
  assert.match(closedHtml, /<button[^>]*type="button"[^>]*>Filters<\/button>/);
  assert.match(closedHtml, /data-part="popover-surface"/);
  assert.match(closedHtml, /data-popover/);
  assert.match(closedHtml, /data-state="closed"/);
  assert.doesNotMatch(closedHtml, /data-open(?:[\s=>])/);
  assert.match(closedHtml, /Filter options/);

  const openHtml = await renderToString(
    h(
      popoverMod.Popover,
      {},
      h(popoverMod.PopoverTrigger, {}, "Options"),
      h(
        popoverMod.PopoverContent,
        { open: true, onHide() {} },
        h(
          "button",
          { type: "button", mix: popoverMod.popoverFocusOnShow() },
          "Apply",
        ),
      ),
    ),
  );
  assert.match(openHtml, /data-part="popover-surface"/);
  assert.match(openHtml, /data-state="open"/);
  assert.match(openHtml, /data-open/);
  assert.match(openHtml, />Apply<\/button>/);
});

test("Popover client render toggles open state cleanly via trigger", async (t) => {
  const dom = installRemixTestDom();

  function Harness(handle) {
    let open = false;
    return () =>
      h(
        popoverMod.Popover,
        {},
        h(
          popoverMod.PopoverTrigger,
          {
            mix: on("click", () => {
              open = !open;
              handle.update();
            }),
          },
          "Toggle",
        ),
        h(
          popoverMod.PopoverContent,
          {
            open,
            onHide() {
              open = false;
              handle.update();
            },
          },
          h("span", {}, "Body"),
        ),
      );
  }

  const { $, act, cleanup } = render(h(Harness, {}));
  t.after(() => {
    cleanup();
    dom.restore();
  });

  const trigger = $("button");
  const surface = $('[data-part="popover-surface"]');
  assert.ok(trigger);
  assert.ok(surface);
  assert.equal(surface.getAttribute("data-state"), "closed");

  await act(() => {
    trigger.click();
  });
  assert.equal(surface.getAttribute("data-state"), "open");

  await act(() => {
    trigger.click();
  });
  assert.equal(surface.getAttribute("data-state"), "closed");
});

test("Menu SSR renders PopoverContext, trigger, items, checkboxes, disabled items, and submenu trigger", async () => {
  const html = await renderToString(
    h(
      menuMod.Menu,
      { label: "File actions" },
      h(menuMod.MenuTrigger, { variant: "quiet" }, "Actions"),
      h(
        menuMod.MenuContent,
        {},
        h(menuMod.MenuItem, { name: "rename" }, "Rename"),
        h(
          menuMod.MenuItem,
          { name: "wrap", type: "checkbox", checked: true },
          "Word wrap",
        ),
        h(menuMod.MenuItem, { name: "archive", disabled: true }, "Archive"),
        h(
          menuMod.Menu,
          { label: "Share" },
          h(menuMod.MenuSubmenuTrigger, { value: "share" }, "Share"),
          h(
            menuMod.MenuContent,
            {},
            h(menuMod.MenuItem, { name: "copy-link" }, "Copy link"),
          ),
        ),
      ),
    ),
  );
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /data-variant="quiet"/);
  assert.match(html, /data-part="menu-popover"/);
  assert.match(html, /role="menu"/);
  assert.match(html, /role="menuitem"/);
  assert.match(html, /role="menuitemcheckbox"/);
  assert.match(html, /aria-checked="true"/);
  assert.match(html, /aria-disabled="true"/);
  assert.match(html, /Copy link/);
});

test("Accordion SSR supports multiple mode, disabled items, and client toggle", async (t) => {
  const html = await renderToString(
    h(
      accordionMod.Accordion,
      { type: "multiple", defaultValue: ["a", "b"] },
      h(
        accordionMod.AccordionItem,
        { value: "a" },
        h(accordionMod.AccordionTrigger, {}, "Section A"),
        h(accordionMod.AccordionContent, {}, "Body A"),
      ),
      h(
        accordionMod.AccordionItem,
        { value: "b" },
        h(accordionMod.AccordionTrigger, {}, "Section B"),
        h(accordionMod.AccordionContent, {}, "Body B"),
      ),
      h(
        accordionMod.AccordionItem,
        { value: "c", disabled: true },
        h(accordionMod.AccordionTrigger, {}, "Section C"),
        h(accordionMod.AccordionContent, {}, "Body C"),
      ),
    ),
  );
  const bodyHtml = html.replace(/<head>[\s\S]*?<\/head>/, "");
  assert.equal([...bodyHtml.matchAll(/aria-expanded="true"/g)].length, 2);
  assert.equal([...bodyHtml.matchAll(/aria-expanded="false"/g)].length, 1);
  assert.match(html, /disabled/);

  const dom = installRemixTestDom();

  const { $$, act, cleanup } = render(
    h(
      accordionMod.Accordion,
      { defaultValue: "a" },
      h(
        accordionMod.AccordionItem,
        { value: "a" },
        h(accordionMod.AccordionTrigger, {}, "First"),
        h(accordionMod.AccordionContent, {}, "First content"),
      ),
      h(
        accordionMod.AccordionItem,
        { value: "b" },
        h(accordionMod.AccordionTrigger, {}, "Second"),
        h(accordionMod.AccordionContent, {}, "Second content"),
      ),
    ),
  );
  t.after(() => {
    cleanup();
    dom.restore();
  });

  const buttons = $$("button");
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].getAttribute("aria-expanded"), "true");
  assert.equal(buttons[1].getAttribute("aria-expanded"), "false");

  await act(() => {
    buttons[1].click();
  });
  assert.equal(buttons[0].getAttribute("aria-expanded"), "false");
  assert.equal(buttons[1].getAttribute("aria-expanded"), "true");
});

test("Toast SSR renders accessible notification region without retaining server items, and client Toaster renders/dismisses items", async (t) => {
  const ssrManager = toastMod.createToastManager();
  ssrManager.add({ title: "Ignored on server" });
  assert.equal(ssrManager.items.length, 0);

  const html = await renderToString(
    h(toastMod.Toaster, { manager: ssrManager, label: "Alerts" }),
  );
  assert.match(html, /data-part="toast-viewport"/);
  assert.match(html, /role="region"/);
  assert.match(html, /aria-label="Alerts"/);

  const dom = installRemixTestDom();

  const clientManager = toastMod.createToastManager();
  const { $, $$, act, cleanup } = render(
    h(toastMod.Toaster, {
      manager: clientManager,
      label: "Notifications",
      limit: 3,
    }),
  );
  t.after(() => {
    cleanup();
    dom.restore();
  });

  let id = "";
  await act(() => {
    id = clientManager.add({
      title: "Saved",
      description: "Configuration updated.",
      data: { tone: "success" },
    });
  });

  const item = $('[data-part="toast-item"]');
  assert.ok(item);
  assert.equal(item.getAttribute("data-tone"), "success");
  assert.match(item.textContent ?? "", /Saved/);
  assert.match(item.textContent ?? "", /Configuration updated\./);

  const closeBtn = $('[data-part="toast-item"] button');
  assert.ok(closeBtn);
  await act(() => {
    closeBtn.click();
  });
  assert.equal(clientManager.items.length, 0);
  assert.equal($$('[data-part="toast-item"]').length, 0);
  assert.ok(id.length > 0);
});

test("DialogRoot SSR and client render wire trigger, backdrop, surface, title, description, and close", async (t) => {
  const html = await renderToString(
    h(
      dialogMod.DialogRoot,
      { defaultOpen: false },
      h(dialogMod.DialogTrigger, {}, "Open dialog"),
      h(
        dialogMod.DialogSurface,
        { backdrop: true },
        h(dialogMod.DialogTitle, {}, "Confirm deploy"),
        h(dialogMod.DialogDescription, {}, "This publishes the build."),
        h(dialogMod.DialogClose, {}, "Cancel"),
      ),
    ),
  );
  assert.match(html, />Open dialog<\/button>/);
  assert.match(html, /data-part="dialog-backdrop"/);
  assert.match(html, /data-part="dialog-surface"/);
  assert.match(html, /role="dialog"/);
  assert.match(html, /data-state="closed"/);
  assert.match(html, /Confirm deploy/);
  assert.match(html, /This publishes the build\./);

  const dom = installRemixTestDom();

  const { $, act, cleanup } = render(
    h(
      dialogMod.DialogRoot,
      {},
      h(dialogMod.DialogTrigger, {}, "Edit"),
      h(
        dialogMod.DialogSurface,
        { backdrop: true },
        h(dialogMod.DialogTitle, {}, "Edit item"),
        h(dialogMod.DialogClose, {}, "Done"),
      ),
    ),
  );
  t.after(() => {
    cleanup();
    dom.restore();
  });

  const trigger = $("button");
  const surface = $('[data-part="dialog-surface"]');
  assert.ok(trigger);
  assert.ok(surface);
  assert.equal(surface.getAttribute("data-state"), "closed");

  await act(() => {
    trigger.click();
  });
  assert.equal(surface.getAttribute("data-state"), "open");

  const closeBtn = $('[data-part="dialog-surface"] button');
  assert.ok(closeBtn);
  await act(() => {
    closeBtn.click();
  });
  assert.equal(surface.getAttribute("data-state"), "closed");
});
