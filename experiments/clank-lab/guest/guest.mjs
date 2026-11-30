import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { RpcTarget, newWebSocketRpcSession } from "capnweb";
import { WebSocketServer } from "ws";
import { exerciseStream, PushedStream, streamTtl } from "./stream.mjs";

const emit = (tag, data) => console.log(tag + " " + JSON.stringify(data));
const evidence = (step, data = {}) => emit("CLANK_EVIDENCE", { step, ...data });
const each = async (endpoints, fn) => {
  for (const [index, endpoint] of endpoints.entries())
    await fn(endpoint, index + 1);
};
const labIP =
  /^10\.(?:88|89)\.0\.(?:[1-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-4])$/;

// Trusted synthetic fixtures only: neither leases nor receipts are authenticated credentials.
class Authority extends RpcTarget {
  #db;
  constructor(db) {
    super();
    this.#db = db;
  }
  issue(short) {
    const ttl = short === "stream" ? streamTtl : short ? 4500 : 600000;
    const lease = {
      id: randomUUID(),
      expiresAt: Date.now() + ttl,
      revision: 1,
    };
    this.#db
      .prepare("INSERT INTO lease VALUES (?, ?, ?)")
      .run(lease.id, lease.expiresAt, lease.revision);
    return lease;
  }
  status(id) {
    const lease = this.#db
      .prepare("SELECT expiresAt, revision FROM lease WHERE id = ?")
      .get(id);
    assert(lease, "unknown synthetic lease");
    return { ...lease };
  }
  revoke(id) {
    const row = this.#db
      .prepare("UPDATE lease SET revision = 2 WHERE id = ? RETURNING revision")
      .get(id);
    assert(row, "unknown synthetic lease");
    return { id, revision: row.revision, committed: true };
  }
}

class SyntheticAccess extends RpcTarget {
  #db;
  #id;
  constructor(db, id) {
    super();
    this.#db = db;
    this.#id = id;
  }
  read() {
    const { expiresAt, revision } = this.#db
      .prepare("SELECT expiresAt, revision FROM lease WHERE id = ?")
      .get(this.#id);
    if (revision === 2) return { allowed: false, reason: "revoked", revision };
    if (Date.now() >= expiresAt)
      return { allowed: false, reason: "expired", revision };
    return { allowed: true, value: "synthetic-clank", revision };
  }
}

class Provider extends RpcTarget {
  #db;
  #authorityURL;
  constructor(db, authorityURL) {
    super();
    this.#db = db;
    this.#authorityURL = authorityURL;
  }
  subscribe({ id, expiresAt, revision }, sink) {
    assert(this.#authorityURL, "stream provider needs an authority URL");
    assert(
      typeof id === "string" &&
        revision === 1 &&
        Number.isSafeInteger(expiresAt),
    );
    assert(expiresAt > Date.now() && expiresAt <= Date.now() + streamTtl);
    const { changes } = this.#db
      .prepare("INSERT OR IGNORE INTO lease VALUES (?, ?, ?)")
      .run(id, expiresAt, revision);
    assert.equal(changes, 1, "stream lease already used");
    return new PushedStream(this.#authorityURL, id, expiresAt, sink.dup());
  }
  install({ id, expiresAt, revision }) {
    assert(
      revision === 1 &&
        typeof id === "string" &&
        Number.isSafeInteger(expiresAt),
    );
    this.#db
      .prepare("INSERT OR IGNORE INTO lease VALUES (?, ?, ?)")
      .run(id, expiresAt, revision);
    return this.open(id);
  }
  open(id) {
    assert(
      this.#db.prepare("SELECT 1 FROM lease WHERE id = ?").get(id),
      "unknown synthetic lease",
    );
    return new SyntheticAccess(this.#db, id);
  }
  apply({ id, revision, committed }) {
    assert(committed === true && revision === 2, "invalid synthetic receipt");
    const row = this.#db
      .prepare("UPDATE lease SET revision = ? WHERE id = ? RETURNING revision")
      .get(revision, id);
    assert(row, "unknown synthetic lease");
    return { id, revision: row.revision, enforced: true };
  }
}

function labURL(value) {
  const url = new URL(value);
  assert(
    url.protocol === "ws:" &&
      labIP.test(url.hostname) &&
      url.port &&
      !url.username &&
      !url.password,
    "expected a WebSocket URL on the lab subnet",
  );
  return url;
}

function serve(role, host, portString, dbPath, authorityURL) {
  const port = Number(portString);
  assert(
    labIP.test(host) &&
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535 &&
      dbPath,
    "expected a lab bind address, port, and SQLite path",
  );
  const db = new DatabaseSync(dbPath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS lease(id TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL, revision INTEGER NOT NULL)",
  );
  const api =
    role === "authority"
      ? new Authority(db)
      : new Provider(db, authorityURL && labURL(authorityURL));
  const listener = new WebSocketServer({ host, port, maxPayload: 16 * 1024 });
  listener.on("connection", (socket) => newWebSocketRpcSession(socket, api));
  listener.once("listening", () => emit("CLANK_READY", { role, host, port }));
}

const actions = ["baseline", "probe", "revoke", "apply", "expire"];
async function exercise(args) {
  const interactive = actions.includes(args[0]);
  const [action, dbPath, ...urls] = interactive
    ? args
    : ["full", ":memory:", ...args];
  assert(
    dbPath && (urls.length === 2 || urls.length === 3),
    "expected authority and one or two providers",
  );
  const stream =
    !interactive &&
    urls.length === 3 &&
    new URL(urls[0]).hostname.startsWith("10.89.0.");
  const sockets = [];
  function connect(value) {
    const socket = new WebSocket(labURL(value));
    sockets.push(socket);
    return newWebSocketRpcSession(socket);
  }

  const timer = setTimeout(
    () => {
      console.error("Clank fixture timed out");
      process.exit(1);
    },
    stream ? 85_000 : 45_000,
  );
  const db = new DatabaseSync(dbPath);
  try {
    if (stream) return await exerciseStream(urls.map(connect), evidence);
    db.exec(
      "CREATE TABLE IF NOT EXISTS fixture(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), lease TEXT NOT NULL, receipt TEXT)",
    );
    const [authorityURL, ...providerURLs] = urls;
    const authority = () => connect(authorityURL);
    const providers = () => providerURLs.map(connect);
    let state = db
      .prepare("SELECT lease, receipt FROM fixture WHERE singleton = 1")
      .get();
    const requireLease = () => {
      assert(state, "run baseline first");
      return JSON.parse(state.lease);
    };
    const baseline = async (auth, endpoints) => {
      const lease = await auth.issue(false);
      evidence("lease-issued", lease);
      const access = [];
      await each(endpoints, async (endpoint, provider) => {
        const cap = await endpoint.install(lease);
        const outcome = await cap.read();
        assert.deepEqual(outcome, {
          allowed: true,
          value: "synthetic-clank",
          revision: 1,
        });
        evidence("access-before-revoke", { provider, ...outcome });
        access.push(cap);
      });
      db.prepare("INSERT OR REPLACE INTO fixture VALUES (1, ?, NULL)").run(
        JSON.stringify(lease),
      );
      state = { lease: JSON.stringify(lease), receipt: null };
      return access;
    };
    const revoke = async (auth) => {
      const { id } = requireLease();
      const receipt = await auth.revoke(id);
      assert.deepEqual(receipt, { id, revision: 2, committed: true });
      state.receipt = JSON.stringify(receipt);
      db.prepare("UPDATE fixture SET receipt = ? WHERE singleton = 1").run(
        state.receipt,
      );
      evidence("revocation-committed", receipt);
    };
    const apply = async (endpoints, existing) => {
      assert(state?.receipt, "run revoke first");
      const receipt = JSON.parse(state.receipt);
      await each(endpoints, async (endpoint, provider) => {
        const applied = await endpoint.apply(receipt);
        assert.deepEqual(applied, {
          id: receipt.id,
          revision: 2,
          enforced: true,
        });
        evidence("revocation-enforced", { provider, ...applied });
        const access = existing
          ? existing[provider - 1]
          : await endpoint.open(receipt.id);
        const outcome = await access.read();
        assert.deepEqual(outcome, {
          allowed: false,
          reason: "revoked",
          revision: 2,
        });
        evidence("access-after-enforcement", { provider, ...outcome });
      });
    };
    const expire = async (auth, endpoints) => {
      const lease = await auth.issue(true);
      const caps = await Promise.all(
        endpoints.map((endpoint) => endpoint.install(lease)),
      );
      await delay(Math.max(0, lease.expiresAt - Date.now()) + 150);
      await each(caps, async (cap, provider) => {
        const outcome = await cap.read();
        assert.deepEqual(outcome, {
          allowed: false,
          reason: "expired",
          revision: 1,
        });
        evidence("lease-expired", { provider, id: lease.id, ...outcome });
      });
    };
    switch (action) {
      case "baseline":
        await baseline(authority(), providers());
        break;
      case "revoke":
        await revoke(authority());
        break;
      case "apply":
        await apply(providers());
        break;
      case "expire":
        await expire(authority(), providers());
        break;
      case "probe": {
        const { id } = requireLease();
        await each(providers(), async (endpoint, provider) => {
          const cap = await endpoint.open(id);
          evidence("access-probed", { provider, ...(await cap.read()) });
        });
        break;
      }
      case "full": {
        const auth = authority();
        const endpoints = providers();
        const caps = await baseline(auth, endpoints);
        await revoke(auth);
        await each(caps, async (cap, provider) => {
          const outcome = await cap.read();
          assert.equal(outcome.allowed, true);
          assert.equal(outcome.revision, 1);
          evidence("access-after-commit", { provider, ...outcome });
        });
        await apply(endpoints, caps);
        await expire(auth, endpoints);
        evidence("complete", { providers: endpoints.length });
        break;
      }
    }
  } finally {
    clearTimeout(timer);
    db.close();
    for (const socket of sockets) socket.close();
  }
}

const [role, ...args] = process.argv.slice(2);
if (role === "authority" || role === "provider") serve(role, ...args);
else if (role === "client") await exercise(args);
else throw new Error("expected authority, provider, or client");
