import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import { buildOrbWsUrl, connectOrbSignals } from "../src/client.ts";
import {
  JsonScript,
  ReactiveStore,
  mountClientRoot,
  mountDataIslands,
  readJsonScript,
  recallStorage,
  rememberStorage,
  runClientBoot,
  safeJsonForScript,
  useSignal,
  useStore,
  type SubscribableHandle,
  type WebStorageLike,
} from "../src/remix.tsx";
import { effect, signal } from "../src/signal.ts";
import { safeJsonForScript as safeJsonFromStd } from "../src/std.ts";

function makeScriptLikeEl(
  tagName: string,
  type: string | null,
  textContent: string | null,
): Element {
  return {
    tagName,
    textContent,
    getAttribute: (attr: string) => (attr === "type" ? type : null),
  } as unknown as Element;
}

describe("@harrhy/orbit/remix", () => {
  it("safeJsonForScript escapes <, >, &, U+2028, and U+2029 and round-trips via JSON.parse", () => {
    assert.equal(safeJsonForScript, safeJsonFromStd);
    const payload = {
      xss: "</script><script>alert(1)</script><!--&-->",
      lines: "a\u2028b\u2029c",
      count: 42,
    };
    const encoded = safeJsonForScript(payload);

    assert.ok(!encoded.includes("<"));
    assert.ok(!encoded.includes(">"));
    assert.ok(!encoded.includes("&"));
    assert.ok(!encoded.includes("\u2028"));
    assert.ok(!encoded.includes("\u2029"));
    assert.ok(encoded.includes("\\u003c/script\\u003e"));
    assert.ok(encoded.includes("\\u0026"));
    assert.ok(encoded.includes("\\u2028"));
    assert.ok(encoded.includes("\\u2029"));
    assert.deepEqual(JSON.parse(encoded), payload);
    assert.equal(safeJsonForScript(undefined), "null");
  });

  it("<JsonScript> renders escaped application/json script tags with optional id and data-* attrs", async () => {
    const withId = await renderToString(
      createElement(JsonScript, {
        id: "boot-state",
        data: { html: "</script>&\u2028", ok: true },
        "data-island": "main",
      }),
    );
    assert.match(withId, /<script\b[^>]*id="boot-state"/);
    assert.match(withId, /type="application\/json"/);
    assert.match(withId, /data-island="main"/);
    assert.doesNotMatch(withId, /<\/script>&/);
    assert.match(withId, /\\u003c\/script\\u003e\\u0026\\u2028/);

    const withoutId = await renderToString(
      createElement(JsonScript, { data: { n: 7 } }),
    );
    assert.doesNotMatch(withoutId, /\bid=/);
    assert.match(
      withoutId,
      /<script type="application\/json">\{"n":7\}<\/script>/,
    );
  });

  it("readJsonScript parses by id, #id, or script element and rejects non-JSON or malformed scripts", () => {
    const elements = new Map<string, Element>([
      [
        "valid",
        makeScriptLikeEl("SCRIPT", "application/json", '{"site":"jack","n":3}'),
      ],
      ["untyped", makeScriptLikeEl("script", null, '{"bare":true}')],
      ["module", makeScriptLikeEl("SCRIPT", "module", '{"nope":true}')],
      ["broken", makeScriptLikeEl("SCRIPT", "application/json", "{not-json")],
      ["empty", makeScriptLikeEl("SCRIPT", "application/json", "   ")],
      ["div", makeScriptLikeEl("DIV", "application/json", '{"nope":true}')],
    ]);
    const doc = {
      getElementById: (id: string) => elements.get(id) ?? null,
    };

    assert.deepEqual(readJsonScript("valid", doc), { site: "jack", n: 3 });
    assert.deepEqual(readJsonScript("#valid", doc), { site: "jack", n: 3 });
    assert.deepEqual(readJsonScript(elements.get("untyped"), doc), {
      bare: true,
    });
    assert.equal(readJsonScript("missing", doc), null);
    assert.equal(readJsonScript("module", doc), null);
    assert.equal(readJsonScript("broken", doc), null);
    assert.equal(readJsonScript("empty", doc), null);
    assert.equal(readJsonScript("div", doc), null);
    assert.equal(readJsonScript(null, doc), null);
  });

  it("runClientBoot defers while document.readyState is loading and aborts on pagehide", () => {
    const docTarget = new EventTarget();
    const winTarget = new EventTarget();
    let readyState: DocumentReadyState = "loading";
    const fakeDoc = Object.assign(docTarget, {
      get readyState() {
        return readyState;
      },
    }) as unknown as Document;
    const fakeWin = winTarget as unknown as Window;

    const events: string[] = [];
    let bootSignal = null as AbortSignal | null;

    runClientBoot(
      (bootSig) => {
        bootSignal = bootSig;
        events.push("boot");
        bootSig.addEventListener("abort", () => events.push("signal-abort"));
        return () => events.push("cleanup");
      },
      { document: fakeDoc, window: fakeWin },
    );

    assert.deepEqual(events, []);
    readyState = "interactive";
    docTarget.dispatchEvent(new Event("DOMContentLoaded"));
    assert.deepEqual(events, ["boot"]);
    assert.equal(bootSignal?.aborted, false);

    winTarget.dispatchEvent(new Event("pagehide"));
    assert.equal(bootSignal?.aborted, true);
    assert.deepEqual(events, ["boot", "signal-abort", "cleanup"]);

    // Missing target leaves markup untouched via mountClientRoot / mountDataIslands
    const emptyDoc = Object.assign(new EventTarget(), {
      readyState: "complete",
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    }) as unknown as Document;
    const stopRoot = mountClientRoot("nope", () => null, {
      document: emptyDoc,
      window: null,
    });
    const stopIslands = mountDataIslands("[data-none]", () => null, {
      document: emptyDoc,
      window: null,
    });
    stopRoot();
    stopIslands();
  });

  it("ReactiveStore, useStore, and useSignal notify and clean up on handle.signal abort", async () => {
    interface CustomEvents {
      change: Event;
      ping: CustomEvent<number>;
    }
    class CounterStore extends ReactiveStore<CustomEvents> {
      count = 0;
      inc() {
        this.count++;
        this.notify();
      }
      ping(n: number) {
        this.dispatchEvent(new CustomEvent("ping", { detail: n }));
      }
    }

    const store = new CounterStore();
    const pings: number[] = [];
    store.addEventListener("ping", (e) => pings.push(e.detail));
    store.ping(9);
    assert.deepEqual(pings, [9]);

    // SSR renderToString must never attach persistent listeners to a shared store
    function SsrProbe(handle: Parameters<typeof useStore>[0]) {
      useStore(handle, store);
      return () => createElement("span", {}, store.count);
    }
    assert.equal(
      await renderToString(createElement(SsrProbe, {})),
      "<span>0</span>",
    );
    assert.doesNotThrow(() => store.inc());
    assert.equal(store.count, 1);

    // Mounted client handle queues subscription on commit and tears down on abort
    const ac = new AbortController();
    let updates = 0;
    const tasks: Array<() => void> = [];
    const fakeHandle: SubscribableHandle = {
      signal: ac.signal,
      update: async () => {
        updates++;
        return ac.signal;
      },
      queueTask: (task) => {
        tasks.push(() => task(ac.signal));
      },
    };

    const sig = signal("a");
    useStore(fakeHandle, store);
    useSignal(fakeHandle, sig);

    // Before commit task drains, updates do not fire
    store.inc();
    sig.set("b");
    assert.equal(updates, 0);

    // Drain commit tasks
    for (const t of tasks.splice(0)) t();
    store.inc();
    assert.equal(updates, 1);
    sig.set("c");
    assert.equal(updates, 2);

    ac.abort();
    store.inc();
    sig.set("d");
    assert.equal(updates, 2);
  });

  it("recallStorage and rememberStorage safely handle JSON round-trips and blocked storage", () => {
    const map = new Map<string, string>();
    const memStorage: WebStorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
    };

    assert.deepEqual(
      recallStorage("missing", { ok: false }, { storage: memStorage }),
      { ok: false },
    );

    rememberStorage(
      "prefs",
      { zoom: 12, layers: ["roads"] },
      { storage: memStorage },
    );
    assert.deepEqual(recallStorage("prefs", null, { storage: memStorage }), {
      zoom: 12,
      layers: ["roads"],
    });

    map.set("corrupt", "{bad-json");
    assert.equal(
      recallStorage("corrupt", "fallback", { storage: memStorage }),
      "fallback",
    );

    const throwingStorage: WebStorageLike = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    assert.doesNotThrow(() =>
      rememberStorage("x", 123, { storage: throwingStorage }),
    );
    assert.equal(recallStorage("x", 456, { storage: throwingStorage }), 456);
  });

  it("buildOrbWsUrl resolves ws:/wss: URLs with query params", () => {
    assert.equal(
      buildOrbWsUrl(
        "/api/site/ws",
        { site: "jack", peerId: "peer-1", skip: undefined, nil: null },
        "https://hub.harrhy.xyz/jack/edit/home",
      ),
      "wss://hub.harrhy.xyz/api/site/ws?site=jack&peerId=peer-1",
    );
    assert.equal(
      buildOrbWsUrl(
        "/ws",
        { peerId: "abc" },
        {
          protocol: "http:",
          host: "127.0.0.1:4220",
        },
      ),
      "ws://127.0.0.1:4220/ws?peerId=abc",
    );
    assert.throws(() => buildOrbWsUrl("/ws"), /base location/);
  });

  it("effect and connectOrbSignals cancel cleanly when { signal } aborts", () => {
    const count = signal(0);
    const seen: number[] = [];
    let cleanups = 0;
    const ac = new AbortController();

    effect(
      () => {
        seen.push(count.get());
        return () => {
          cleanups++;
        };
      },
      { signal: ac.signal },
    );

    assert.deepEqual(seen, [0]);
    count.set(1);
    assert.deepEqual(seen, [0, 1]);
    assert.equal(cleanups, 1);

    ac.abort();
    assert.equal(cleanups, 2);
    count.set(2);
    assert.deepEqual(seen, [0, 1]);

    // Pre-aborted signal never runs effect
    let preAbortedRuns = 0;
    effect(
      () => {
        preAbortedRuns++;
      },
      { signal: ac.signal },
    );
    assert.equal(preAbortedRuns, 0);

    // Pre-aborted signal on connectOrbSignals does not open a WebSocket
    const preAbortedOrb = connectOrbSignals("ws://127.0.0.1:65535/ws", {
      signal: ac.signal,
    });
    assert.equal(preAbortedOrb.connected.peek(), false);
  });
});
