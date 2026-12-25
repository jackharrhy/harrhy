import assert from "node:assert/strict";
import test from "node:test";
import "remix/node-tsx";
import { createElement as h } from "remix/component";
import { renderToString } from "remix/component/server";

const studio = await import("../src/studio.tsx");
const client = await import("../src/client.ts");

function matchesSimpleSelector(el, single) {
  const sel = single.trim();
  if (!sel) return false;
  if (sel.includes(">")) {
    const [parentSel, childSel] = sel.split(">").map((s) => s.trim());
    return (
      Boolean(
        el.parentElement && matchesSelector(el.parentElement, parentSel),
      ) && matchesSimpleSelector(el, childSel)
    );
  }
  let rest = sel;
  const tagMatch = /^[a-zA-Z0-9-]+/.exec(rest);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  const idMatch = /#([a-zA-Z0-9_-]+)/.exec(rest);
  if (idMatch) {
    if (el.getAttribute("id") !== idMatch[1]) return false;
    rest = rest.replace(idMatch[0], "");
  }
  const attrRe = /\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]/g;
  let m;
  while ((m = attrRe.exec(rest)) !== null) {
    const attrName = m[1];
    const expected = m[2] ?? m[3] ?? m[4];
    if (!el.hasAttribute(attrName)) return false;
    if (expected !== undefined && el.getAttribute(attrName) !== expected) {
      return false;
    }
  }
  return true;
}

function matchesSelector(el, selector) {
  return selector.split(",").some((part) => matchesSimpleSelector(el, part));
}

function createFakeDom(initialMobile = false) {
  let isMobile = initialMobile;
  const assignedUrls = [];

  class FakeNode extends EventTarget {
    parentElement = null;
    ownerDocument = null;
    children = [];

    appendChild(child) {
      child.parentElement = this instanceof FakeElement ? this : null;
      child.ownerDocument =
        this instanceof FakeDocument ? this : this.ownerDocument;
      this.children.push(child);
      for (const desc of child.querySelectorAll("*")) {
        desc.ownerDocument = child.ownerDocument;
      }
      return child;
    }

    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur =
          cur.parentElement ??
          (this instanceof FakeDocument ? cur.ownerDocument : null);
        if (cur === this) return true;
        if (cur instanceof FakeDocument) break;
      }
      return false;
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = (nodes) => {
        for (const n of nodes) {
          if (n instanceof FakeElement) {
            if (selector === "*" || matchesSelector(n, selector)) out.push(n);
            walk(n.children);
          }
        }
      };
      walk(this.children);
      return out;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }

    dispatchBubbling(event) {
      Object.defineProperty(event, "target", {
        value: this,
        configurable: true,
      });
      const path = [];
      let cur = this;
      while (cur) {
        path.push(cur);
        cur = cur.parentElement;
      }
      if (this.ownerDocument && path.at(-1) !== this.ownerDocument) {
        path.push(this.ownerDocument);
      }
      let stopped = false;
      const origStopImmediate = event.stopImmediatePropagation.bind(event);
      event.stopImmediatePropagation = () => {
        stopped = true;
        origStopImmediate();
      };
      const origStop = event.stopPropagation.bind(event);
      event.stopPropagation = () => {
        stopped = true;
        origStop();
      };
      for (const node of path) {
        node.dispatchEvent(event);
        if (stopped) break;
      }
      return !event.defaultPrevented;
    }
  }

  class FakeElement extends FakeNode {
    attrs = new Map();
    style = { viewTransitionName: "" };
    dataset = {};
    constructor(tagName) {
      super();
      this.tagName = tagName.toUpperCase();
    }
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
    }
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    hasAttribute(name) {
      return this.attrs.has(name);
    }
    removeAttribute(name) {
      this.attrs.delete(name);
    }
    matches(selector) {
      return matchesSelector(this, selector);
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
  }

  class FakeHTMLElement extends FakeElement {}
  class FakeHTMLButtonElement extends FakeHTMLElement {
    disabled = false;
    constructor() {
      super("button");
    }
  }
  class FakeHTMLAnchorElement extends FakeHTMLElement {
    constructor() {
      super("a");
    }
  }
  class FakeHTMLDetailsElement extends FakeHTMLElement {
    constructor() {
      super("details");
    }
    get open() {
      return this.hasAttribute("open");
    }
  }

  class FakeMouseEvent extends Event {
    constructor(type, init = {}) {
      super(type, init);
      this.button = init.button ?? 0;
    }
  }

  class FakeDocument extends FakeNode {
    activeElement = null;
    body = new FakeHTMLElement("body");
    head = new FakeHTMLElement("head");
    defaultView = {
      matchMedia: () => ({ matches: isMobile }),
      location: {
        assign(url) {
          assignedUrls.push(url);
        },
      },
    };
    constructor() {
      super();
      this.appendChild(this.head);
      this.appendChild(this.body);
    }
    createElement(tag) {
      const lower = tag.toLowerCase();
      let el;
      if (lower === "button") el = new FakeHTMLButtonElement();
      else if (lower === "a") el = new FakeHTMLAnchorElement();
      else if (lower === "details") el = new FakeHTMLDetailsElement();
      else el = new FakeHTMLElement(lower);
      el.ownerDocument = this;
      return el;
    }
  }

  const prev = {
    Node: globalThis.Node,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    HTMLButtonElement: globalThis.HTMLButtonElement,
    HTMLAnchorElement: globalThis.HTMLAnchorElement,
    HTMLDetailsElement: globalThis.HTMLDetailsElement,
    Document: globalThis.Document,
    MouseEvent: globalThis.MouseEvent,
    document: globalThis.document,
    window: globalThis.window,
  };

  const doc = new FakeDocument();
  globalThis.Node = FakeNode;
  globalThis.Element = FakeElement;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.HTMLButtonElement = FakeHTMLButtonElement;
  globalThis.HTMLAnchorElement = FakeHTMLAnchorElement;
  globalThis.HTMLDetailsElement = FakeHTMLDetailsElement;
  globalThis.Document = FakeDocument;
  globalThis.MouseEvent = FakeMouseEvent;
  globalThis.document = doc;
  globalThis.window = doc.defaultView;

  // Patch dispatchEvent on anchors so closeLink.dispatchEvent bubbles through doc
  FakeHTMLAnchorElement.prototype.dispatchEvent = function (ev) {
    if (!ev.target) {
      return this.dispatchBubbling(ev);
    }
    return EventTarget.prototype.dispatchEvent.call(this, ev);
  };

  return {
    doc,
    assignedUrls,
    setMobile(next) {
      isMobile = next;
    },
    click(el) {
      const ev = new FakeMouseEvent("click", {
        bubbles: true,
        cancelable: true,
      });
      el.dispatchBubbling(ev);
      return ev;
    },
    keydown(target, key) {
      const ev = new Event("keydown", { bubbles: true, cancelable: true });
      ev.key = key;
      target.dispatchBubbling(ev);
      return ev;
    },
    restore() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
    },
  };
}

test("studio module removes inline script string exports and renders semantic data hooks", async () => {
  assert.equal("STUDIO_DIALOG_SCRIPT" in studio, false);
  assert.equal("STUDIO_SIDEBAR_TOGGLE_SCRIPT" in studio, false);

  const html = await renderToString(
    h(
      studio.StudioShell,
      {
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
  assert.match(html, /data-studio-dialog-backdrop="\/manage"/);
  assert.match(html, /data-studio-dialog-close=""/);
  assert.doesNotMatch(html, /<script/);
});

test("bindStudioChrome toggles desktop collapse, mobile drawer, backdrop dismissal, and Escape", (t) => {
  const dom = createFakeDom(false);
  t.after(() => dom.restore());

  const toggle = dom.doc.createElement("button");
  toggle.setAttribute("id", "studio-sidebar-toggle");
  toggle.setAttribute("data-studio-sidebar-toggle", "");

  const grid = dom.doc.createElement("div");
  grid.setAttribute("data-workspace-grid", "true");

  const backdrop = dom.doc.createElement("div");
  backdrop.setAttribute("id", "studio-sidebar-backdrop");
  backdrop.setAttribute("data-studio-sidebar-backdrop", "");
  backdrop.setAttribute("data-open", "false");

  const sidebar = dom.doc.createElement("aside");
  sidebar.setAttribute("id", "studio-sidebar");
  sidebar.setAttribute("data-studio-sidebar", "");

  grid.appendChild(backdrop);
  grid.appendChild(sidebar);
  dom.doc.body.appendChild(toggle);
  dom.doc.body.appendChild(grid);

  const dispose = client.bindUiEnhancements(dom.doc);
  // Idempotent second call returns same cleanup without double-binding
  const dispose2 = client.bindStudioChrome(dom.doc);
  assert.equal(typeof dispose2, "function");

  // Desktop viewport toggles data-sidebar-collapsed on grid
  dom.click(toggle);
  assert.equal(grid.getAttribute("data-sidebar-collapsed"), "true");
  dom.click(toggle);
  assert.equal(grid.getAttribute("data-sidebar-collapsed"), "false");

  // Mobile viewport toggles data-open on sidebar & backdrop
  dom.setMobile(true);
  dom.click(toggle);
  assert.equal(sidebar.getAttribute("data-open"), "true");
  assert.equal(backdrop.getAttribute("data-open"), "true");

  // Clicking mobile backdrop closes drawer
  dom.click(backdrop);
  assert.equal(sidebar.getAttribute("data-open"), "false");
  assert.equal(backdrop.getAttribute("data-open"), "false");

  // Escape also closes open mobile drawer when no dialog is active
  dom.click(toggle);
  assert.equal(sidebar.getAttribute("data-open"), "true");
  dom.keydown(dom.doc.body, "Escape");
  assert.equal(sidebar.getAttribute("data-open"), "false");

  // Dispose removes listeners cleanly
  dispose();
  dom.click(toggle);
  assert.equal(sidebar.getAttribute("data-open"), "false");
});

test("bindStudioChrome handles dialog backdrop, Escape precedence, SPA close interception, and hero hints", (t) => {
  const dom = createFakeDom(false);
  t.after(() => dom.restore());

  const dialogBackdrop = dom.doc.createElement("div");
  dialogBackdrop.setAttribute(
    "data-studio-dialog-backdrop",
    "/manage?tab=jobs",
  );

  const dialogCard = dom.doc.createElement("section");
  const closeLink = dom.doc.createElement("a");
  closeLink.setAttribute("href", "/manage?tab=jobs");
  closeLink.setAttribute("data-studio-dialog-close", "");
  dialogCard.appendChild(closeLink);

  const openDetails = dom.doc.createElement("details");
  openDetails.setAttribute("data-hui-combobox", "");
  openDetails.setAttribute("open", "");
  dialogCard.appendChild(openDetails);

  dialogBackdrop.appendChild(dialogCard);
  dom.doc.body.appendChild(dialogBackdrop);

  // Hero row
  const row = dom.doc.createElement("div");
  row.setAttribute("data-vt-row", "1");
  const thumb = dom.doc.createElement("div");
  thumb.setAttribute("data-vt-thumb", "1");
  const editLink = dom.doc.createElement("a");
  editLink.setAttribute("href", "/manage?edit=1");
  editLink.setAttribute("data-vt-hero", "1");
  row.appendChild(thumb);
  row.appendChild(editLink);
  dom.doc.body.appendChild(row);

  const dispose = client.bindUiEnhancements(dom.doc);

  // Clicking inside dialog card does NOT close dialog
  dom.click(dialogCard);
  assert.deepEqual(dom.assignedUrls, []);

  // Open combobox inside dialog: first Escape closes only the combobox, not the dialog
  openDetails.setAttribute("open", "");
  dom.keydown(openDetails, "Escape");
  assert.equal(openDetails.hasAttribute("open"), false);
  assert.deepEqual(dom.assignedUrls, []);

  // Second Escape closes dialog via location.assign fallback when no SPA router intercepts
  dom.keydown(dialogCard, "Escape");
  assert.deepEqual(dom.assignedUrls, ["/manage?tab=jobs"]);

  // Direct click on backdrop also closes dialog; if SPA router prevents default on closeLink, location.assign is skipped
  let spaNavigatedHref = null;
  dom.doc.addEventListener("click", (e) => {
    if (
      e.target instanceof globalThis.HTMLAnchorElement &&
      e.target.hasAttribute("data-studio-dialog-close")
    ) {
      e.preventDefault();
      spaNavigatedHref = e.target.getAttribute("href");
    }
  });
  dom.click(dialogBackdrop);
  assert.equal(spaNavigatedHref, "/manage?tab=jobs");
  assert.equal(dom.assignedUrls.length, 1);

  // Clicking a[data-vt-hero] marks sibling [data-vt-thumb] with viewTransitionName
  dom.click(editLink);
  assert.equal(thumb.style.viewTransitionName, "studio-record-hero");

  dispose();
});
