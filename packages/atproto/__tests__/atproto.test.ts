import assert from "node:assert/strict";
import test from "node:test";
import {
  BLOG_ENTRY_COLLECTION,
  buildBlogEntryRecord,
  buildOAuthClientMetadata,
  displayHandle,
  normalizeHandleInput,
  parseBlogEntry,
  sealSession,
  unsealSession,
} from "../src/index.ts";

test("normalizeHandleInput and displayHandle keep local *.harrhy.xyz accounts invisible", () => {
  assert.deepEqual(normalizeHandleInput("jack", "harrhy.xyz"), {
    handle: "jack.harrhy.xyz",
    isLocal: true,
  });
  assert.deepEqual(normalizeHandleInput("@alice.harrhy.xyz", "harrhy.xyz"), {
    handle: "alice.harrhy.xyz",
    isLocal: true,
  });
  assert.deepEqual(normalizeHandleInput("@bob.bsky.social", "harrhy.xyz"), {
    handle: "bob.bsky.social",
    isLocal: false,
  });
  assert.equal(displayHandle("jack.harrhy.xyz", "harrhy.xyz"), "@jack");
  assert.equal(
    displayHandle("bob.bsky.social", "harrhy.xyz"),
    "@bob.bsky.social",
  );
});

test("sealSession and unsealSession verify HMAC signatures and reject tampering", async () => {
  const secret = "test-secret-key-123";
  const session = {
    did: "did:plc:jack123",
    handle: "jack.harrhy.xyz",
    accessJwt: "jwt-a",
    refreshJwt: "jwt-r",
    pdsUrl: "http://127.0.0.1:2583",
    isLocal: true,
  };
  const sealed = await sealSession(session, secret);
  const unsealed = await unsealSession(sealed, secret);
  assert.deepEqual(unsealed, session);

  // Tampered token or wrong secret is rejected
  assert.equal(await unsealSession(`${sealed}x`, secret), null);
  assert.equal(await unsealSession(sealed, "wrong-secret"), null);
});

test("blog entry Lexicon helpers and OAuth client metadata format cleanly", () => {
  const raw = buildBlogEntryRecord({
    title: "Hello Orbit",
    content: "Written in Clank, published to PDS.",
  });
  const parsed = parseBlogEntry(
    `at://did:plc:jack/${BLOG_ENTRY_COLLECTION}/hello-orbit`,
    "bafycid1",
    raw,
  );
  assert.ok(parsed);
  assert.equal(parsed.title, "Hello Orbit");
  assert.equal(parsed.rkey, "hello-orbit");
  assert.equal(parsed.visibility, "public");

  const meta = buildOAuthClientMetadata("https://harrhy.xyz");
  assert.equal(
    meta.client_id,
    "https://harrhy.xyz/.well-known/oauth-client-metadata.json",
  );
  assert.equal(meta.dpop_bound_access_tokens, true);
});
