function matchesCompoundSelector(el, compound) {
  const sel = compound.trim();
  if (!sel) return false;
  if (sel === "*") return true;
  let rest = sel;
  const tagMatch = /^[a-zA-Z0-9-]+/.exec(rest);
  if (tagMatch) {
    if (el.localName !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  const idMatch = /#([a-zA-Z0-9_-]+)/.exec(rest);
  if (idMatch) {
    if (el.getAttribute("id") !== idMatch[1]) return false;
    rest = rest.replace(idMatch[0], "");
  }
  const classRe = /\.([a-zA-Z0-9_-]+)/g;
  let cm;
  while ((cm = classRe.exec(rest)) !== null) {
    const classes = (el.getAttribute("class") ?? "").split(/\s+/);
    if (!classes.includes(cm[1])) return false;
  }
  const attrRe = /\[([a-zA-Z0-9_:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]/g;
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

function splitSelectorCombinators(sel) {
  const tokens = [];
  let current = "";
  let bracketDepth = 0;
  let quote = null;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "[") {
      bracketDepth++;
      current += ch;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
      continue;
    }
    if (bracketDepth === 0 && (ch === ">" || /\s/.test(ch))) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      if (ch === ">") {
        if (tokens.at(-1) === " ") tokens.pop();
        tokens.push(">");
      } else if (
        tokens.length > 0 &&
        tokens.at(-1) !== ">" &&
        tokens.at(-1) !== " "
      ) {
        tokens.push(" ");
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  if (tokens.at(-1) === " " || tokens.at(-1) === ">") tokens.pop();
  return tokens;
}

function matchesSimpleSelector(el, single) {
  const parts = splitSelectorCombinators(single.trim());
  if (parts.length === 0) return false;
  if (!matchesCompoundSelector(el, parts.at(-1))) return false;
  let cur = el;
  for (let i = parts.length - 2; i >= 0; i -= 2) {
    const combinator = parts[i];
    const ancestorSel = parts[i - 1];
    if (combinator === ">") {
      if (
        !cur.parentElement ||
        !matchesCompoundSelector(cur.parentElement, ancestorSel)
      ) {
        return false;
      }
      cur = cur.parentElement;
    } else {
      let anc = cur.parentElement;
      while (anc && !matchesCompoundSelector(anc, ancestorSel)) {
        anc = anc.parentElement;
      }
      if (!anc) return false;
      cur = anc;
    }
  }
  return true;
}

function matchesSelector(el, selector) {
  return selector.split(",").some((part) => matchesSimpleSelector(el, part));
}

function attrToDatasetKey(attrName) {
  return attrName.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function datasetKeyToAttr(prop) {
  return `data-${prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
}

export function installRemixTestDom({ initialMobile = false } = {}) {
  let isMobile = initialMobile;
  const sessionStore = new Map();
  const fakeSessionStorage = {
    getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
    setItem: (k, v) => sessionStore.set(String(k), String(v)),
    removeItem: (k) => sessionStore.delete(String(k)),
    clear: () => sessionStore.clear(),
  };

  class FakeCSSStyleDeclaration {
    getPropertyValue(name) {
      return this[name] ?? "";
    }
    setProperty(name, value) {
      this[name] = String(value);
    }
    removeProperty(name) {
      delete this[name];
    }
  }

  class FakeCSSStyleSheet {
    cssRules = [];
    insertRule(rule, index = this.cssRules.length) {
      const layerMatch = /^\s*@layer\s+([^\s{]+)\s*\{/.exec(rule);
      const entry = layerMatch
        ? {
            name: layerMatch[1],
            cssText: rule,
            cssRules: [],
            insertRule(nestedRule, nestedIndex = this.cssRules.length) {
              this.cssRules.splice(nestedIndex, 0, { cssText: nestedRule });
              return nestedIndex;
            },
            deleteRule(nestedIndex) {
              this.cssRules.splice(nestedIndex, 1);
            },
          }
        : { cssText: rule };
      this.cssRules.splice(index, 0, entry);
      return index;
    }
    deleteRule(index) {
      this.cssRules.splice(index, 1);
    }
    replaceSync(text) {
      this.cssRules = [];
      if (text) this.insertRule(text, 0);
    }
  }

  class FakeNode extends EventTarget {
    static ELEMENT_NODE = 1;
    static TEXT_NODE = 3;
    static COMMENT_NODE = 8;
    static DOCUMENT_NODE = 9;
    static DOCUMENT_POSITION_PRECEDING = 2;
    static DOCUMENT_POSITION_FOLLOWING = 4;

    nodeType = 1;
    parentNode = null;
    ownerDocument = null;
    childNodes = [];
    #listeners = [];

    get parentElement() {
      return this.parentNode instanceof FakeElement ? this.parentNode : null;
    }
    get firstChild() {
      return this.childNodes[0] ?? null;
    }
    get lastChild() {
      return this.childNodes.at(-1) ?? null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null;
    }
    get isConnected() {
      let cur = this;
      while (cur.parentNode) cur = cur.parentNode;
      return cur instanceof FakeDocument;
    }
    getRootNode() {
      let cur = this;
      while (cur.parentNode) cur = cur.parentNode;
      return cur;
    }

    addEventListener(type, listener, options) {
      if (!listener) return;
      const capture =
        typeof options === "boolean" ? options : Boolean(options?.capture);
      const once = typeof options === "object" && Boolean(options?.once);
      const signal = typeof options === "object" ? options?.signal : undefined;
      if (signal?.aborted) return;
      const entry = { type, listener, capture, once };
      this.#listeners.push(entry);
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            this.removeEventListener(type, listener, capture);
          },
          { once: true },
        );
      }
    }

    removeEventListener(type, listener, options) {
      const capture =
        typeof options === "boolean" ? options : Boolean(options?.capture);
      const idx = this.#listeners.findIndex(
        (e) =>
          e.type === type && e.listener === listener && e.capture === capture,
      );
      if (idx >= 0) this.#listeners.splice(idx, 1);
    }

    invokeListeners(event, phaseCapture) {
      const snapshot = [...this.#listeners];
      for (const entry of snapshot) {
        if (entry.type !== event.type || entry.capture !== phaseCapture) {
          continue;
        }
        if (entry.once) {
          this.removeEventListener(entry.type, entry.listener, entry.capture);
        }
        Object.defineProperty(event, "currentTarget", {
          value: this,
          configurable: true,
        });
        if (typeof entry.listener === "function") {
          entry.listener.call(this, event);
        } else if (typeof entry.listener.handleEvent === "function") {
          entry.listener.handleEvent(event);
        }
        if (event.immediateStoppedFlag) break;
      }
    }

    dispatchEvent(event) {
      Object.defineProperty(event, "target", {
        value: this,
        configurable: true,
      });
      event.stoppedFlag = false;
      event.immediateStoppedFlag = false;
      event.stopPropagation = () => {
        event.stoppedFlag = true;
      };
      event.stopImmediatePropagation = () => {
        event.stoppedFlag = true;
        event.immediateStoppedFlag = true;
      };

      const ancestors = [];
      let cur = this.parentNode;
      while (cur) {
        ancestors.push(cur);
        cur = cur.parentNode;
      }
      if (
        this.ownerDocument &&
        this !== this.ownerDocument &&
        ancestors.at(-1) !== this.ownerDocument
      ) {
        ancestors.push(this.ownerDocument);
      }

      for (let i = ancestors.length - 1; i >= 0; i--) {
        ancestors[i].invokeListeners(event, true);
        if (event.stoppedFlag) return !event.defaultPrevented;
      }
      this.invokeListeners(event, true);
      if (!event.stoppedFlag) {
        this.invokeListeners(event, false);
      }
      if (event.bubbles && !event.stoppedFlag) {
        for (const anc of ancestors) {
          anc.invokeListeners(event, false);
          if (event.stoppedFlag) break;
        }
      }
      return !event.defaultPrevented;
    }

    #adoptSubtree(node) {
      const doc = this instanceof FakeDocument ? this : this.ownerDocument;
      const walk = (n) => {
        n.ownerDocument = doc;
        for (const ch of n.childNodes) walk(ch);
      };
      walk(node);
    }

    appendChild(child) {
      return this.insertBefore(child, null);
    }

    insertBefore(child, refNode) {
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.#adoptSubtree(child);
      if (refNode == null) {
        this.childNodes.push(child);
      } else {
        const idx = this.childNodes.indexOf(refNode);
        if (idx < 0) throw new Error("Reference node is not a child");
        this.childNodes.splice(idx, 0, child);
      }
      return child;
    }

    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx < 0) throw new Error("Node is not a child");
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }

    replaceChildren(...nodes) {
      while (this.firstChild) {
        this.removeChild(this.firstChild);
      }
      for (const n of nodes) {
        this.appendChild(
          typeof n === "string" ? this.ownerDocument.createTextNode(n) : n,
        );
      }
    }

    remove() {
      if (this.parentNode) {
        this.parentNode.removeChild(this);
      }
    }

    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    compareDocumentPosition(other) {
      if (this === other) return 0;
      const pathOf = (node) => {
        const path = [];
        let cur = node;
        while (cur) {
          path.push(cur);
          cur = cur.parentNode;
        }
        return path.reverse();
      };
      const a = pathOf(this);
      const b = pathOf(other);
      if (a[0] !== b[0]) return 1;
      const minLen = Math.min(a.length, b.length);
      for (let i = 1; i < minLen; i++) {
        if (a[i] !== b[i]) {
          const siblings = a[i - 1].childNodes;
          return siblings.indexOf(a[i]) < siblings.indexOf(b[i])
            ? FakeNode.DOCUMENT_POSITION_FOLLOWING
            : FakeNode.DOCUMENT_POSITION_PRECEDING;
        }
      }
      return a.length < b.length
        ? FakeNode.DOCUMENT_POSITION_FOLLOWING | 16
        : FakeNode.DOCUMENT_POSITION_PRECEDING | 8;
    }

    get textContent() {
      if (
        this.nodeType === FakeNode.TEXT_NODE ||
        this.nodeType === FakeNode.COMMENT_NODE
      ) {
        return this.data ?? "";
      }
      return this.childNodes
        .filter((n) => n.nodeType !== FakeNode.COMMENT_NODE)
        .map((n) => n.textContent)
        .join("");
    }

    set textContent(val) {
      if (
        this.nodeType === FakeNode.TEXT_NODE ||
        this.nodeType === FakeNode.COMMENT_NODE
      ) {
        this.data = String(val ?? "");
        return;
      }
      this.replaceChildren();
      if (val) {
        this.appendChild(this.ownerDocument.createTextNode(String(val)));
      }
    }
  }

  class FakeText extends FakeNode {
    constructor(data = "") {
      super();
      this.nodeType = FakeNode.TEXT_NODE;
      this.data = data;
    }
    get nodeValue() {
      return this.data;
    }
    set nodeValue(v) {
      this.data = v;
    }
  }

  class FakeComment extends FakeNode {
    constructor(data = "") {
      super();
      this.nodeType = FakeNode.COMMENT_NODE;
      this.data = data;
    }
    get nodeValue() {
      return this.data;
    }
    set nodeValue(v) {
      this.data = v;
    }
  }

  class FakeElement extends FakeNode {
    attrs = new Map();
    style = new FakeCSSStyleDeclaration();
    namespaceURI = "http://www.w3.org/1999/xhtml";

    constructor(tagName, namespaceURI) {
      super();
      this.nodeType = FakeNode.ELEMENT_NODE;
      this.localName = String(tagName).toLowerCase();
      this.tagName = this.localName.toUpperCase();
      if (namespaceURI) this.namespaceURI = namespaceURI;
      const self = this;
      this.dataset = new Proxy(
        {},
        {
          get(_, prop) {
            if (typeof prop !== "string") return undefined;
            const attr = datasetKeyToAttr(prop);
            return self.attrs.has(attr) ? self.attrs.get(attr) : undefined;
          },
          set(_, prop, val) {
            if (typeof prop === "string") {
              self.setAttribute(datasetKeyToAttr(prop), String(val));
            }
            return true;
          },
          deleteProperty(_, prop) {
            if (typeof prop === "string") {
              self.removeAttribute(datasetKeyToAttr(prop));
            }
            return true;
          },
          has(_, prop) {
            return (
              typeof prop === "string" &&
              self.hasAttribute(datasetKeyToAttr(prop))
            );
          },
          ownKeys() {
            return Array.from(self.attrs.keys())
              .filter((k) => k.startsWith("data-"))
              .map(attrToDatasetKey);
          },
          getOwnPropertyDescriptor(_, prop) {
            if (
              typeof prop === "string" &&
              self.hasAttribute(datasetKeyToAttr(prop))
            ) {
              return {
                enumerable: true,
                configurable: true,
                value: self.getAttribute(datasetKeyToAttr(prop)),
              };
            }
            return undefined;
          },
        },
      );
    }

    get children() {
      return this.childNodes.filter((n) => n instanceof FakeElement);
    }
    get firstElementChild() {
      return this.children[0] ?? null;
    }
    get innerHTML() {
      return this.childNodes
        .map((n) =>
          n instanceof FakeElement
            ? `<${n.localName}>${n.innerHTML}</${n.localName}>`
            : (n.data ?? ""),
        )
        .join("");
    }
    set innerHTML(val) {
      this.replaceChildren();
      if (val) {
        this.appendChild(this.ownerDocument.createTextNode(val));
      }
    }
    get className() {
      return this.getAttribute("class") ?? "";
    }
    set className(v) {
      if (v) this.setAttribute("class", String(v));
      else this.removeAttribute("class");
    }
    get id() {
      return this.getAttribute("id") ?? "";
    }
    set id(v) {
      if (v) this.setAttribute("id", String(v));
      else this.removeAttribute("id");
    }
    get hidden() {
      return this.hasAttribute("hidden");
    }
    set hidden(v) {
      if (v) this.setAttribute("hidden", v === "until-found" ? v : "");
      else this.removeAttribute("hidden");
    }

    hasAttributes() {
      return this.attrs.size > 0;
    }
    getAttributeNames() {
      return Array.from(this.attrs.keys());
    }
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
    }
    setAttributeNS(_ns, name, value) {
      this.setAttribute(name, value);
    }
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    hasAttribute(name) {
      return this.attrs.has(name);
    }
    hasAttributeNS(_ns, name) {
      return this.hasAttribute(name);
    }
    removeAttribute(name) {
      this.attrs.delete(name);
    }
    removeAttributeNS(_ns, name) {
      this.removeAttribute(name);
    }
    toggleAttribute(name, force) {
      const next =
        force !== undefined ? Boolean(force) : !this.hasAttribute(name);
      if (next) this.setAttribute(name, "");
      else this.removeAttribute(name);
      return next;
    }
    matches(selector) {
      return matchesSelector(this, selector);
    }
    closest(selector) {
      let cur = this;
      while (cur instanceof FakeElement) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (nodes) => {
        for (const n of nodes) {
          if (n instanceof FakeElement) {
            if (matchesSelector(n, selector)) out.push(n);
            walk(n.childNodes);
          }
        }
      };
      walk(this.childNodes);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    getBoundingClientRect() {
      return {
        top: 0,
        left: 0,
        right: 100,
        bottom: 32,
        width: 100,
        height: 32,
        x: 0,
        y: 0,
      };
    }
    getClientRects() {
      return [this.getBoundingClientRect()];
    }
    getAnimations() {
      return [];
    }
    focus() {
      if (this.ownerDocument) {
        this.ownerDocument.activeElement = this;
      }
      this.dispatchEvent(new Event("focus", { bubbles: false }));
      this.dispatchEvent(new Event("focusin", { bubbles: true }));
    }
    blur() {
      if (this.ownerDocument && this.ownerDocument.activeElement === this) {
        this.ownerDocument.activeElement = null;
      }
      this.dispatchEvent(new Event("blur", { bubbles: false }));
      this.dispatchEvent(new Event("focusout", { bubbles: true }));
    }
    click() {
      if ("disabled" in this && this.disabled) return;
      const ev = new FakeMouseEvent("click", {
        bubbles: true,
        cancelable: true,
      });
      this.dispatchEvent(ev);
    }
  }

  class FakeHTMLElement extends FakeElement {}
  class FakeHTMLButtonElement extends FakeHTMLElement {
    get disabled() {
      return this.hasAttribute("disabled");
    }
    set disabled(v) {
      this.toggleAttribute("disabled", v);
    }
  }
  class FakeHTMLInputElement extends FakeHTMLElement {
    #liveValue = undefined;
    files = null;
    select() {}
    get type() {
      return this.getAttribute("type") ?? "text";
    }
    set type(v) {
      this.setAttribute("type", String(v));
    }
    get name() {
      return this.getAttribute("name") ?? "";
    }
    set name(v) {
      this.setAttribute("name", String(v));
    }
    get disabled() {
      return this.hasAttribute("disabled");
    }
    set disabled(v) {
      this.toggleAttribute("disabled", v);
    }
    get value() {
      if (this.type === "hidden") {
        return this.#liveValue ?? this.getAttribute("value") ?? "";
      }
      return this.#liveValue !== undefined
        ? this.#liveValue
        : (this.getAttribute("value") ?? "");
    }
    set value(v) {
      const str = String(v ?? "");
      this.#liveValue = str;
      if (this.type === "hidden") {
        this.setAttribute("value", str);
      }
    }
    setAttribute(name, value) {
      super.setAttribute(name, value);
      if (name === "value" && this.type === "hidden") {
        this.#liveValue = String(value);
      }
    }
  }
  class FakeHTMLSelectElement extends FakeHTMLElement {
    #value = "";
    options = [];
    multiple = false;
    get value() {
      return this.#value || this.getAttribute("value") || "";
    }
    set value(v) {
      this.#value = String(v ?? "");
      this.setAttribute("value", this.#value);
    }
  }
  class FakeHTMLOptionElement extends FakeHTMLElement {
    selected = false;
    defaultSelected = false;
    disabled = false;
    get value() {
      return this.getAttribute("value") ?? this.textContent;
    }
    set value(v) {
      this.setAttribute("value", String(v));
    }
  }
  class FakeHTMLTextAreaElement extends FakeHTMLElement {
    value = "";
  }
  class FakeHTMLDetailsElement extends FakeHTMLElement {
    get open() {
      return this.hasAttribute("open");
    }
    set open(v) {
      this.toggleAttribute("open", v);
    }
  }
  class FakeHTMLDialogElement extends FakeHTMLElement {
    get open() {
      return this.hasAttribute("open");
    }
    set open(v) {
      this.toggleAttribute("open", v);
    }
  }
  class FakeHTMLStyleElement extends FakeHTMLElement {
    sheet = new FakeCSSStyleSheet();
  }
  class FakeHTMLAnchorElement extends FakeHTMLElement {}

  class FakeMouseEvent extends Event {
    constructor(type, init = {}) {
      super(type, init);
      this.button = init.button ?? 0;
    }
  }

  class FakeDocument extends FakeNode {
    adoptedStyleSheets = [];
    activeElement = null;
    defaultView = {
      matchMedia: () => ({ matches: isMobile }),
      location: { assign() {}, replace() {} },
      sessionStorage: fakeSessionStorage,
      innerWidth: 1024,
      innerHeight: 768,
      navigator: { platform: "MacIntel", userAgent: "" },
      CSS: { supports: () => false },
      CSSStyleSheet: FakeCSSStyleSheet,
      scrollX: 0,
      scrollY: 0,
      scrollTo() {},
      requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
      cancelAnimationFrame: (id) => clearTimeout(id),
      addEventListener() {},
      removeEventListener() {},
      getComputedStyle: (el) => {
        const decl = new FakeCSSStyleDeclaration();
        decl.fontSize = "16px";
        decl.position = el?.style?.position || "static";
        decl.display = el?.style?.display || "block";
        decl.visibility = "visible";
        decl.overflow = "visible";
        decl.overflowX = "visible";
        decl.overflowY = "visible";
        decl.direction = "ltr";
        return decl;
      },
    };

    constructor() {
      super();
      this.nodeType = FakeNode.DOCUMENT_NODE;
      this.ownerDocument = this;
      this.documentElement = new FakeHTMLElement("html");
      this.documentElement.ownerDocument = this;
      this.documentElement.clientWidth = 1024;
      this.documentElement.clientHeight = 768;
      this.head = new FakeHTMLElement("head");
      this.body = new FakeHTMLElement("body");
      this.head.ownerDocument = this;
      this.body.ownerDocument = this;
      this.documentElement.appendChild(this.head);
      this.documentElement.appendChild(this.body);
      this.appendChild(this.documentElement);
    }

    createElement(tag) {
      const lower = String(tag).toLowerCase();
      let el;
      if (lower === "input") el = new FakeHTMLInputElement("input");
      else if (lower === "button") el = new FakeHTMLButtonElement("button");
      else if (lower === "select") el = new FakeHTMLSelectElement("select");
      else if (lower === "option") el = new FakeHTMLOptionElement("option");
      else if (lower === "textarea")
        el = new FakeHTMLTextAreaElement("textarea");
      else if (lower === "details") el = new FakeHTMLDetailsElement("details");
      else if (lower === "dialog") el = new FakeHTMLDialogElement("dialog");
      else if (lower === "style") el = new FakeHTMLStyleElement("style");
      else if (lower === "a") el = new FakeHTMLAnchorElement("a");
      else el = new FakeHTMLElement(lower);
      el.ownerDocument = this;
      return el;
    }

    createElementNS(ns, tag) {
      const el = this.createElement(tag);
      el.namespaceURI = ns;
      return el;
    }

    createTextNode(text) {
      const n = new FakeText(text);
      n.ownerDocument = this;
      return n;
    }

    createComment(data) {
      const n = new FakeComment(data);
      n.ownerDocument = this;
      return n;
    }

    getElementById(id) {
      return this.querySelector(`#${id}`);
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = (nodes) => {
        for (const n of nodes) {
          if (n instanceof FakeElement) {
            if (matchesSelector(n, selector)) out.push(n);
            walk(n.childNodes);
          }
        }
      };
      walk(this.childNodes);
      return out;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    getBoundingClientRect() {
      return {
        top: 0,
        left: 0,
        right: 100,
        bottom: 32,
        width: 100,
        height: 32,
        x: 0,
        y: 0,
      };
    }
    getClientRects() {
      return [this.getBoundingClientRect()];
    }
    getAnimations() {
      return [];
    }
  }

  const keys = [
    "CSSStyleDeclaration",
    "CSSStyleSheet",
    "Node",
    "Element",
    "HTMLElement",
    "HTMLButtonElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLOptionElement",
    "HTMLTextAreaElement",
    "HTMLDetailsElement",
    "HTMLDialogElement",
    "HTMLStyleElement",
    "HTMLAnchorElement",
    "Document",
    "MouseEvent",
    "PointerEvent",
    "MutationObserver",
    "CSS",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "reportError",
    "sessionStorage",
    "document",
    "window",
  ];
  const prev = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));

  const doc = new FakeDocument();
  globalThis.CSSStyleDeclaration = FakeCSSStyleDeclaration;
  globalThis.CSSStyleSheet = FakeCSSStyleSheet;
  globalThis.Node = FakeNode;
  globalThis.Element = FakeElement;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.HTMLButtonElement = FakeHTMLButtonElement;
  globalThis.HTMLInputElement = FakeHTMLInputElement;
  globalThis.HTMLSelectElement = FakeHTMLSelectElement;
  globalThis.HTMLOptionElement = FakeHTMLOptionElement;
  globalThis.HTMLTextAreaElement = FakeHTMLTextAreaElement;
  globalThis.HTMLDetailsElement = FakeHTMLDetailsElement;
  globalThis.HTMLDialogElement = FakeHTMLDialogElement;
  globalThis.HTMLStyleElement = FakeHTMLStyleElement;
  globalThis.HTMLAnchorElement = FakeHTMLAnchorElement;
  globalThis.Document = FakeDocument;
  globalThis.MouseEvent = FakeMouseEvent;
  globalThis.PointerEvent = FakeMouseEvent;
  globalThis.MutationObserver = class FakeMutationObserver {
    observe() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
  globalThis.CSS = doc.defaultView.CSS;
  globalThis.getComputedStyle = doc.defaultView.getComputedStyle;
  globalThis.requestAnimationFrame = doc.defaultView.requestAnimationFrame;
  globalThis.cancelAnimationFrame = doc.defaultView.cancelAnimationFrame;
  globalThis.reportError = (err) => {
    throw err;
  };
  globalThis.sessionStorage = fakeSessionStorage;
  globalThis.document = doc;
  globalThis.window = doc.defaultView;

  return {
    doc,
    sessionStorage: fakeSessionStorage,
    setMobile(next) {
      isMobile = Boolean(next);
    },
    typeInput(inputEl, nextValue) {
      inputEl.value = nextValue;
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    },
    keydown(target, key) {
      const ev = new Event("keydown", { bubbles: true, cancelable: true });
      ev.key = key;
      target.dispatchEvent(ev);
      return ev;
    },
    mousedown(target) {
      const ev = new FakeMouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(ev);
      return ev;
    },
    restore() {
      for (const k of keys) {
        if (prev[k] === undefined) delete globalThis[k];
        else globalThis[k] = prev[k];
      }
    },
  };
}
