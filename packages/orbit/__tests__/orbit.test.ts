import assert from "node:assert/strict";
import test from "node:test";
import {
  applyDeltaOps,
  defineUnit,
  diffJson,
  MemoryKVStore,
  OrbitAuthError,
  SpaceRuntime,
  type PdsBridge,
  type SpaceServerMessage,
} from "../src/index.ts";

const DraftUnit = defineUnit({
  nsid: "xyz.harrhy.draft",
  visibility: "publishable",
  initialState: () => ({
    title: "Untitled",
    body: "",
    meta: { tags: ["orbit"], locked: false },
    publishedUri: null as string | null,
  }),
  methods: {
    edit(ctx, patch: { title?: string; body?: string }) {
      ctx.require("editor");
      return ctx.tx((draft) => {
        if (patch.title !== undefined) draft.title = patch.title;
        if (patch.body !== undefined) draft.body = patch.body;
      });
    },
    async publish(ctx) {
      ctx.require("owner");
      const res = await ctx.pds.putRecord("com.whtwnd.blog.entry", {
        title: ctx.state.title,
        content: ctx.state.body,
      });
      ctx.tx((draft) => {
        draft.publishedUri = res.uri;
      });
      return res;
    },
  },
});

const stubPds: PdsBridge = {
  async putRecord(collection, _record, rkey = "test-rkey") {
    return {
      uri: `at://did:plc:jack/${collection}/${rkey}`,
      cid: "bafyreitestcid",
      rkey,
    };
  },
  async listRecords() {
    return [];
  },
  async uploadBlob(bytes, mimeType) {
    return { cid: "bafyblob", mimeType, size: bytes.byteLength };
  },
};

test("diffJson and applyDeltaOps preserve referential identity for unchanged subtrees", () => {
  const before = {
    title: "Hello",
    meta: { tags: ["a", "b"], nested: { ok: true } },
  };
  const after = {
    title: "Hello Orbit",
    meta: { tags: ["a", "b"], nested: { ok: true } },
  };
  const ops = diffJson(before, after);
  assert.equal(ops.length, 1);
  assert.deepEqual(ops[0], {
    op: "set",
    path: ["title"],
    value: "Hello Orbit",
  });

  const applied = applyDeltaOps(before, ops);
  assert.equal(applied.title, "Hello Orbit");
  assert.equal(
    applied.meta,
    before.meta,
    "unchanged subtree kept === identity",
  );
});

test("SpaceRuntime enforces DID ACLs, invite claims, structural delta broadcasts, ephemeral lane, and durable reload", async () => {
  const store = new MemoryKVStore();
  const runtime = new SpaceRuntime(store, DraftUnit);
  runtime.init({
    id: "space-1",
    title: "Orbit Notes",
    ownerDid: "did:plc:jack",
    ownerHandle: "jack.harrhy.xyz",
  });

  const jackInbox: SpaceServerMessage[] = [];
  const aliceInbox: SpaceServerMessage[] = [];
  const jackPeer = {
    did: "did:plc:jack",
    handle: "jack.harrhy.xyz",
    send: (m: SpaceServerMessage) => jackInbox.push(m),
  };
  runtime.attachPeer(jackPeer);
  assert.equal(jackInbox[0]?.type, "snapshot");

  // Uninvited user is rejected
  await assert.rejects(
    () =>
      runtime.invoke(
        { did: "did:plc:alice", handle: "alice.harrhy.xyz" },
        "edit",
        { title: "Nope" },
        stubPds,
      ),
    OrbitAuthError,
  );

  // Owner creates editor invite and Alice claims it
  const invite = runtime.createInvite("did:plc:jack", "editor", 2);
  const aliceMember = runtime.claimInvite(
    invite.code,
    "did:plc:alice",
    "alice.harrhy.xyz",
  );
  assert.equal(aliceMember.role, "editor");

  const alicePeer = {
    did: "did:plc:alice",
    handle: "alice.harrhy.xyz",
    send: (m: SpaceServerMessage) => aliceInbox.push(m),
  };
  runtime.attachPeer(alicePeer);

  // Alice can edit (editor role) and Jack receives a structural delta
  const rev = await runtime.invoke(
    { did: "did:plc:alice", handle: "alice.harrhy.xyz" },
    "edit",
    { title: "Shared Orbit Draft", body: "Hello from Alice" },
    stubPds,
  );
  assert.equal(rev, 1);
  const lastJack = jackInbox.at(-1);
  assert.equal(lastJack?.type, "delta");
  if (lastJack?.type === "delta") {
    assert.equal(lastJack.delta.toRev, 1);
    assert.equal(lastJack.delta.ops.length, 2);
  }

  // Alice cannot publish (requires owner role)
  await assert.rejects(
    () =>
      runtime.invoke(
        { did: "did:plc:alice", handle: "alice.harrhy.xyz" },
        "publish",
        undefined,
        stubPds,
      ),
    OrbitAuthError,
  );

  // Jack publishes to PDS and state persists across cold SpaceRuntime reload
  await runtime.invoke(
    { did: "did:plc:jack", handle: "jack.harrhy.xyz" },
    "publish",
    undefined,
    stubPds,
  );
  const reloaded = new SpaceRuntime(store, DraftUnit);
  assert.equal(reloaded.getRev(), 2);
  assert.equal(reloaded.getState().title, "Shared Orbit Draft");
  assert.equal(
    reloaded.getState().publishedUri,
    "at://did:plc:jack/com.whtwnd.blog.entry/test-rkey",
  );

  // Low-orbit ephemeral stream broadcasts and cleans up on detach
  runtime.publishEphemeral("did:plc:alice", "alice.harrhy.xyz", {
    cursor: 42,
    typing: true,
  });
  assert.equal(jackInbox.at(-1)?.type, "ephemeral");
  runtime.detachPeer(alicePeer);
  assert.equal(jackInbox.at(-1)?.type, "ephemeral-leave");
});

test("private units never receive a PDS write capability", async () => {
  const PrivateChatUnit = defineUnit({
    nsid: "xyz.harrhy.clank.chat",
    visibility: "private",
    initialState: () => ({ messages: [] as string[] }),
    methods: {
      send(ctx, text: string) {
        ctx.require("editor");
        assert.equal(ctx.pds, undefined, "private unit must not have ctx.pds");
        return ctx.tx((draft) => {
          draft.messages.push(text);
        });
      },
    },
  });

  const runtime = new SpaceRuntime(new MemoryKVStore(), PrivateChatUnit);
  runtime.init({
    id: "chat-1",
    title: "Private AI Chat",
    ownerDid: "did:plc:jack",
    ownerHandle: "jack.harrhy.xyz",
  });
  const rev = await runtime.invoke(
    { did: "did:plc:jack", handle: "jack.harrhy.xyz" },
    "send",
    "secret prompt",
    stubPds,
  );
  assert.equal(rev, 1);
  assert.deepEqual(runtime.getState().messages, ["secret prompt"]);
});
