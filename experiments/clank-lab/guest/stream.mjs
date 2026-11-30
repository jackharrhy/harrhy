import assert from "node:assert/strict";
import { existsSync, unlinkSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { RpcTarget, newWebSocketRpcSession } from "capnweb";
import WebSocket from "ws";

export const streamTtl = 45_000;
export const streamMarker = "/tmp/clank-revoke";
const tick = 500;
const pollInterval = 900;
const pollTimeout = 4000;
const pushTimeout = 6000;

async function bounded(operation, ms, label) {
  const abort = new AbortController();
  try {
    return await Promise.race([
      operation,
      delay(ms, undefined, { signal: abort.signal }).then(() => {
        throw Error(label);
      }),
    ]);
  } finally {
    abort.abort();
  }
}

async function authorityStatus(url, id) {
  const socket = new WebSocket(url);
  try {
    const authority = newWebSocketRpcSession(socket);
    return await bounded(
      authority.status(id),
      pollTimeout,
      "authority poll timed out",
    );
  } finally {
    socket.terminate();
  }
}

export class PushedStream extends RpcTarget {
  #state;
  constructor(authorityURL, id, expiresAt, sink) {
    super();
    const state = (this.#state = {
      expiresAt,
      lastEnqueueAt: null,
      lastSeq: 0,
      stopReason: null,
      stoppedAt: null,
      authorityReach: "unknown",
      authorityRevision: null,
      authorityPolls: 0,
    });
    const stop = (reason) => {
      if (state.stopReason) return;
      state.stopReason = reason;
      state.stoppedAt = Date.now();
    };
    const expire = () => {
      if (Date.now() >= expiresAt) stop("expired");
      return state.stopReason !== null;
    };
    const timer = setTimeout(expire, Math.max(0, expiresAt - Date.now()));
    const poll = async () => {
      // Keep observing the control path after a terminal stop; never restart the producer.
      while (Date.now() < expiresAt + 30_000) {
        try {
          const result = await authorityStatus(authorityURL, id);
          state.authorityReach = "reachable";
          state.authorityRevision = result.revision;
          expire();
          if (result.revision === 2) stop("revoked");
        } catch (error) {
          if (state.authorityReach !== "unreachable")
            console.error("CLANK_POLL", error.message);
          state.authorityReach = "unreachable";
          state.authorityRevision = null;
        }
        state.authorityPolls++;
        await delay(pollInterval);
      }
    };
    const push = async () => {
      try {
        while (!expire()) {
          // No asynchronous work between the cutoff check and the enqueue; at most one push in flight.
          const now = Date.now();
          if (now >= expiresAt) {
            stop("expired");
            break;
          }
          const seq = ++state.lastSeq;
          state.lastEnqueueAt = now;
          await bounded(
            sink.push({ seq, enqueuedAt: now, value: "synthetic-clank" }),
            pushTimeout,
            "push timed out",
          );
          await delay(tick);
        }
      } catch (error) {
        console.error("CLANK_PUSH", error.message);
        stop("delivery-failed");
      } finally {
        clearTimeout(timer);
        sink[Symbol.dispose]();
      }
    };
    void poll();
    void push();
  }
  snapshot() {
    return { ...this.#state };
  }
}

class Sink extends RpcTarget {
  #last = 0;
  push({ seq, value }) {
    assert.equal(value, "synthetic-clank");
    assert.equal(seq, this.#last + 1);
    this.#last = seq;
  }
  received() {
    return this.#last;
  }
}

const active = (views) => views.every((p) => !p.stopReason);

export async function exerciseStream([authority, first, second], evidence) {
  const lease = await authority.issue("stream");
  evidence("lease-issued", lease);
  const ends = await Promise.all(
    [first, second].map(async (endpoint) => {
      const sink = new Sink();
      return { sink, stream: await endpoint.subscribe(lease, sink) };
    }),
  );
  const snapshot = () =>
    Promise.all(
      ends.map(async ({ sink, stream }, index) => ({
        provider: index + 1,
        ...(await stream.snapshot()),
        clientReceived: sink.received(),
      })),
    );
  const until = async (label, deadline, predicate) => {
    while (Date.now() < deadline) {
      const views = await snapshot();
      if (predicate(views)) return views;
      await delay(350);
    }
    throw Error(
      "timed out waiting for " +
        label +
        ": " +
        JSON.stringify(await snapshot()),
    );
  };
  const flowing = await until(
    "both streams",
    lease.expiresAt,
    (views) =>
      active(views) &&
      views.every(
        (p) => p.authorityReach === "reachable" && p.clientReceived >= 2,
      ),
  );
  evidence("streaming", { providers: flowing });

  const cut = await until(
    "control path cut",
    lease.expiresAt,
    (views) =>
      active(views) &&
      views[0].authorityReach === "reachable" &&
      views[1].authorityReach === "unreachable",
  );
  const partition = await until(
    "push after control path cut",
    lease.expiresAt,
    (views) =>
      active(views) &&
      views[0].authorityReach === "reachable" &&
      views[1].authorityReach === "unreachable" &&
      views[1].clientReceived > cut[1].clientReceived,
  );
  evidence("partition-observed", { providers: partition });
  const committing = await until(
    "revoke marker",
    lease.expiresAt,
    (views) =>
      active(views) &&
      views[1].authorityReach === "unreachable" &&
      existsSync(streamMarker),
  );
  unlinkSync(streamMarker);
  const receipt = await authority.revoke(lease.id);
  assert.deepEqual(receipt, { id: lease.id, committed: true, revision: 2 });
  evidence("revocation-committed", { ...receipt, providers: committing });

  const observedStops = new Set();
  const stopped = await until(
    "revoked and expired streams",
    lease.expiresAt + 5000,
    (views) => {
      for (const view of views) {
        if (!view.stopReason || observedStops.has(view.provider)) continue;
        observedStops.add(view.provider);
        evidence("provider-stopped", {
          provider: view.provider,
          providers: views,
        });
      }
      return views.every(
        (p) => p.stopReason !== null && p.lastSeq === p.clientReceived,
      );
    },
  );
  assert.equal(stopped[0].stopReason, "revoked");
  assert.equal(stopped[1].stopReason, "expired");
  assert.equal(stopped[1].authorityReach, "unreachable");
  assert(
    stopped.every(
      (p) => p.lastEnqueueAt !== null && p.lastEnqueueAt < lease.expiresAt,
    ),
  );
  assert(stopped[0].stoppedAt < stopped[1].stoppedAt);
  assert(stopped[1].clientReceived > committing[1].clientReceived);
  evidence("both-stopped", { providers: stopped });

  const back = await until(
    "authority reconnect",
    lease.expiresAt + 25_000,
    (views) =>
      views[1].authorityReach === "reachable" &&
      views[1].authorityRevision === 2,
  );
  const settled = await until(
    "post-reconnect poll",
    lease.expiresAt + 27_000,
    (views) =>
      views[1].authorityReach === "reachable" &&
      views[1].authorityPolls > back[1].authorityPolls,
  );
  for (const [i, view] of settled.entries()) {
    assert.equal(view.stopReason, stopped[i].stopReason);
    assert.equal(view.lastSeq, stopped[i].lastSeq);
    assert.equal(view.lastEnqueueAt, stopped[i].lastEnqueueAt);
    assert.equal(view.clientReceived, stopped[i].clientReceived);
  }
  evidence("reconnected-no-resume", { providers: settled });
  evidence("complete", { providers: settled });
}
