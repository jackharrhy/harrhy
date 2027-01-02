import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import * as assert from "remix/assert";
import { createTestServer } from "remix/node-fetch-server/test";
import { it, type TestContext } from "remix/test";
import type { PdsSession } from "@harrhy/atproto";
import { unsafeStorageDbValue } from "@harrhy/orbit/storage";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createFourmRouter } from "../src/routers/fourm/index.ts";
import { resetRateLimits } from "../src/shared/rate-limit.ts";

// Built client assets (`pnpm --filter @harrhy/hub build`)
const ASSETS = new URL("../dist/client/", import.meta.url);
const JACK_DID = "did:plc:jacke2eowner";

function makeSession(did: string, handle: string): PdsSession {
  return {
    did,
    handle,
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "password",
  };
}

function makeMemoryBucket() {
  const files = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const bucket = {
    async put(
      key: string,
      value: ArrayBuffer | Uint8Array | string | ReadableStream | null,
      options?: { httpMetadata?: { contentType?: string } },
    ) {
      let bytes: Uint8Array;
      if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
      else if (ArrayBuffer.isView(value))
        bytes = new Uint8Array(
          value.buffer,
          value.byteOffset,
          value.byteLength,
        );
      else if (typeof value === "string")
        bytes = new TextEncoder().encode(value);
      else bytes = new Uint8Array(0);
      const contentType =
        options?.httpMetadata?.contentType ?? "application/octet-stream";
      files.set(key, { bytes, contentType });
      return {
        key,
        size: bytes.byteLength,
        etag: `etag-${key}`,
        uploaded: new Date(),
        httpMetadata: { contentType },
      };
    },
    async get(key: string) {
      const f = files.get(key);
      if (!f) return null;
      return {
        key,
        size: f.bytes.byteLength,
        etag: `etag-${key}`,
        uploaded: new Date(),
        httpMetadata: { contentType: f.contentType },
        writeHttpMetadata(headers: Headers) {
          headers.set("Content-Type", f.contentType);
        },
        body: new ReadableStream({
          start(c) {
            c.enqueue(f.bytes);
            c.close();
          },
        }),
        async arrayBuffer() {
          return f.bytes.buffer.slice(
            f.bytes.byteOffset,
            f.bytes.byteOffset + f.bytes.byteLength,
          ) as ArrayBuffer;
        },
      };
    },
    async head(key: string) {
      const f = files.get(key);
      if (!f) return null;
      return {
        key,
        size: f.bytes.byteLength,
        etag: `etag-${key}`,
        uploaded: new Date(),
        httpMetadata: { contentType: f.contentType },
      };
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) files.delete(k);
    },
  };
  return { bucket, files };
}

async function setupFourmE2E(t: TestContext) {
  resetRateLimits();
  const db = new DatabaseSync(":memory:");
  const store = await createFourmStore(db, { operatorDid: JACK_DID });
  const { bucket, files } = makeMemoryBucket();

  store.importSnapshot(
    {
      users: [
        {
          id: 1,
          did: JACK_DID,
          username: "jack",
          display_name: "Jack",
          content: "<p>hello</p>",
          content_format: "html",
          avatar_media_id: null,
          custom_css: "",
          custom_html: "",
          layout: "default",
          guestbook_css: "",
          guestbook_html: "",
          counter_css: "",
          counter_html: "",
          in_webring: 1,
          status_emoji: "",
          status_text: "",
          status_updated_at: null,
          status_css: "",
          status_html: "",
          player_css: "",
          player_html: "",
          forum_signature: "",
          is_admin: 1,
          has_accepted_trust: 1,
          notifications_enabled: 1,
          watch_all_threads: 0,
          is_disabled: 0,
          invited_by_user_id: null,
          invite_id: null,
          created_at: "2026-01-01 00:00:00",
          updated_at: "2026-01-01 00:00:00",
        },
      ],
      media: [
        {
          id: 1,
          user_id: 1,
          storage_path: unsafeStorageDbValue<"fourm-media">("jack/cat.png"),
          mime_type: "image/png",
          width: 100,
          height: 100,
          size_bytes: 123,
          alt_text: "a cat",
          created_at: "2026-01-01 00:00:00",
        },
      ],
    },
    true,
  );
  await bucket.put("jack/cat.png", new Uint8Array([137, 80, 78, 71]), {
    httpMetadata: { contentType: "image/png" },
  });

  const router = createFourmRouter(store, {
    bucket: bucket as never,
    readSession: async () => makeSession(JACK_DID, "jack.harrhy.xyz"),
    getSessionSecret: () => "fourm-e2e-test-secret-0123456789ab",
    getAuthOrigin: () => "https://auth.harrhy.xyz",
  });

  const server = await createTestServer(async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/assets/")) {
      const body = await readFile(new URL(`.${pathname}`, ASSETS)).catch(
        () => null,
      );
      if (!body) return new Response("Not found", { status: 404 });
      const ct = pathname.endsWith(".css")
        ? "text/css; charset=utf-8"
        : "text/javascript; charset=utf-8";
      return new Response(body, { headers: { "Content-Type": ct } });
    }
    return router.fetch(request);
  });

  const page = await t.serve(server);
  const errors: string[] = [];
  page.on("pageerror", (error: Error) => errors.push(error.message));
  return { page, store, files, errors };
}

it("4orm E2E: quick-upload video, insert BBCode snippet, preview, post thread, quote, switch to Markdown, and edit", async (t) => {
  const { page, files, errors } = await setupFourmE2E(t);

  // 1. Open /forum/new — verify initial media button visibility matches selected PNG (img visible, video hidden)
  await page.goto("/forum/new");
  await page.locator("#media-select-thread-content").waitFor();
  assert.equal(
    await page
      .locator("#media-buttons-thread-content .media-btn-img")
      .isVisible(),
    true,
    "image button should be visible for initial PNG media item",
  );
  assert.equal(
    await page
      .locator("#media-buttons-thread-content .media-btn-video")
      .isVisible(),
    false,
    "video button should be hidden when a PNG is selected",
  );

  // 2. Clicking upload with no file shows inline status (no blocking alert)
  await page.locator("[data-media-upload='thread-content']").click();
  await page
    .locator("#media-upload-status-thread-content")
    .getByText("Please select a file first.")
    .waitFor();

  // 3. Upload a video via quick-upload and verify clean filename + video button shown
  await page.locator("#media-upload-file-thread-content").setInputFiles({
    name: "clip.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("fake-mp4-bytes"),
  });
  await page.locator("[data-media-upload='thread-content']").click();
  await page
    .locator("#media-upload-status-thread-content")
    .getByText(/^Uploaded /)
    .waitFor();
  assert.ok(
    files.has("jack/clip.mp4"),
    "uploaded file uses clean jack/clip.mp4 key",
  );

  assert.equal(
    await page
      .locator("#media-buttons-thread-content .media-btn-video")
      .isVisible(),
    true,
    "video button should become visible after uploading MP4",
  );

  // 4. Insert video into default BBCode thread — MUST insert [video]...[/video], NOT raw HTML!
  await page.locator("#media-buttons-thread-content .media-btn-video").click();
  assert.equal(
    await page.locator("#thread-content").inputValue(),
    "[video]/uploads/jack/clip.mp4[/video]",
  );

  // 5. Live Preview renders playable <video> tag (not escaped literal text)
  await page.locator("button[data-preview-editor='thread-content']").click();
  await page
    .locator('#preview-thread-content video[src="/uploads/jack/clip.mp4"]')
    .waitFor();

  // 6. Submit thread and verify <video> renders on the live thread page
  await page.locator('input[name="title"]').fill("Video test thread");
  await page.getByRole("button", { name: "create thread" }).click();
  await page
    .locator('.forum-post video[src="/uploads/jack/clip.mp4"]')
    .waitFor();

  // 7. Quote post #1 -> opens reply details, shows quote preview, remove clears it
  await page.locator(".forum-post button[data-post-id]").first().click();
  await page.locator("#quote-preview").waitFor({ state: "visible" });
  assert.equal(
    await page.locator("#quote-preview-author").textContent(),
    "jack",
  );
  await page.locator("#quote-preview button").click();
  await page.locator("#quote-preview").waitFor({ state: "hidden" });

  // 8. Switch reply format to Markdown and insert cat.png -> must insert Markdown ![a cat](...)
  await page
    .locator('#reply-details select[name="content_format"]')
    .selectOption("markdown");
  await page
    .locator("#media-select-reply-content")
    .selectOption("jack/cat.png");
  await page.locator("#media-buttons-reply-content .media-btn-img").click();
  assert.equal(
    await page.locator("#reply-content").inputValue(),
    "![a cat](/uploads/jack/cat.png)",
  );
  await page.getByRole("button", { name: "post reply" }).click();
  await page.locator('.forum-post img[src="/uploads/jack/cat.png"]').waitFor();

  // 9. Edit post #1 -> verify textarea is pre-populated with BBCode video and saves cleanly
  await page.locator('.forum-post a[href$="/edit"]').first().click();
  await page.locator("#edit-post-content").waitFor();
  assert.equal(
    await page.locator("#edit-post-content").inputValue(),
    "[video]/uploads/jack/clip.mp4[/video]",
  );
  await page
    .locator("#edit-post-content")
    .fill("[video]/uploads/jack/clip.mp4[/video]\n\nedited!");
  await page.getByRole("button", { name: "save" }).click();
  await page.locator(".forum-post").getByText("edited!").waitFor();

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
});

it("4orm E2E: chat sends message & resets input, and settings pages editor switches HTML/Markdown media snippets", async (t) => {
  const { page, errors } = await setupFourmE2E(t);

  // 1. Chat: post message via HTMX and verify input resets & message appears
  await page.goto("/chat");
  const chatInput = page.locator('.chat-input input[name="message"]');
  await chatInput.waitFor();
  await chatInput.fill("hello from e2e!");
  await page.locator('.chat-input button[type="submit"]').click();
  await page.locator("#chat-messages").getByText("hello from e2e!").waitFor();
  assert.equal(await chatInput.inputValue(), "");

  // 2. Settings -> create page: radio toggle between HTML and Markdown updates MediaPicker snippet format
  await page.goto("/settings");
  await page.locator("summary", { hasText: "create page" }).click();
  await page.locator("#media-select-create_content").waitFor();
  await page.locator("#media-buttons-create_content .media-btn-img").click();
  const htmlDoc = await page.evaluate(
    () => window._cmEditors?.create_content?.state.doc.toString() ?? "",
  );
  assert.equal(htmlDoc, '<img src="/uploads/jack/cat.png" alt="a cat" />');

  await page
    .locator(
      'form[action="/settings/pages"] input[type="radio"][name="content_format"][value="markdown"]',
    )
    .check();
  await page.locator("#media-buttons-create_content .media-btn-img").click();
  const afterMd = await page.evaluate(
    () => window._cmEditors?.create_content?.state.doc.toString() ?? "",
  );
  assert.ok(
    afterMd.includes("![a cat](/uploads/jack/cat.png)"),
    `Expected Markdown image snippet after switching radio, got: ${afterMd}`,
  );

  // 3. Settings -> Media shows 100 MB limit and uploaded files
  await page.goto("/settings/media");
  await page.getByText("file (max 100 MB)").waitFor();
  await page.getByText("jack/cat.png").waitFor();

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
});
