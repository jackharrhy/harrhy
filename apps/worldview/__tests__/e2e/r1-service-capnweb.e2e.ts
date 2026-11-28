import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { after, describe, it } from "node:test";
import {
  createBoxBrush,
  createSequentialIdFactory,
  insertBrush,
  serializeMap,
} from "@harrhy/maps-editor/core";
import { newHttpBatchRpcSession } from "capnweb";
import type { WorldviewApi } from "../../server/rpc-api.ts";
import {
  formatCookieHeader,
  launchGpuBrowser,
  loginBrowserUser,
  loginUserSession,
  mcpRequest,
  mcpToolCall,
  startWorldviewWorker,
  type GpuBrowserSession,
  type WorldviewWorkerHandle,
} from "./lib/harness.ts";

interface ServiceTestContext {
  readonly worker: WorldviewWorkerHandle;
  readonly browserSession: GpuBrowserSession;
}

let contextPromise: Promise<ServiceTestContext> | null = null;

function getTestContext(): Promise<ServiceTestContext> {
  contextPromise ??= (async () => {
    const worker = await startWorldviewWorker();
    try {
      const browserSession = await launchGpuBrowser();
      return { worker, browserSession };
    } catch (error) {
      await worker.stop();
      throw error;
    }
  })();
  return contextPromise;
}

after(async () => {
  if (!contextPromise) return;
  const ctx = await contextPromise.catch(() => null);
  if (!ctx) return;
  await ctx.browserSession.close();
  await ctx.worker.stop();
});

async function sendOversizedUploadHeaderProbe(
  urlString: string,
  headers: Record<string, string>,
  contentLength: number,
): Promise<number> {
  const url = new URL(urlString);
  const reqFn = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolveStatus, reject) => {
    let settled = false;
    const req = reqFn(
      url,
      {
        method: "PUT",
        headers: {
          ...headers,
          "Content-Length": String(contentLength),
        },
      },
      (res) => {
        if (settled) return;
        settled = true;
        const status = res.statusCode ?? 0;
        res.resume();
        req.destroy();
        resolveStatus(status);
      },
    );
    req.setTimeout(10_000, () => {
      req.destroy(new Error(`Oversized upload probe timed out: ${urlString}`));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    req.flushHeaders();
  });
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeFakeWad(label: string): Uint8Array<ArrayBuffer> {
  // Minimal valid WAD2 header + padded payload for binary R2 storage testing.
  const payload = Buffer.from(`WAD2-E2E-${label}-${randomUUID()}`, "utf8");
  const buf = new Uint8Array(12 + payload.byteLength);
  const view = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  view.write("WAD2", 0, "ascii");
  view.writeInt32LE(0, 4);
  view.writeInt32LE(12, 8);
  payload.copy(view, 12);
  return buf;
}

async function createProjectViaUi(
  page: Awaited<ReturnType<GpuBrowserSession["newTrackedPage"]>>["page"],
  name: string,
  game: "quake" | "goldsrc" | "gower" = "quake",
): Promise<string> {
  const details = page.locator("#projects-create");
  if ((await details.count()) > 0) {
    const isOpen = await details.getAttribute("open");
    if (isOpen === null) {
      await details.locator("summary").click();
    }
  }
  const nameInput = page
    .getByLabel(/project name/i)
    .or(page.locator("#projects-create-name"))
    .first();
  await nameInput.waitFor({ timeout: 15_000 });
  await nameInput.fill(name);

  const gameSelect = page
    .getByLabel(/game/i)
    .or(page.locator("#projects-create-game"))
    .first();
  if ((await gameSelect.count()) > 0) {
    await gameSelect.selectOption(game);
  }

  const submitBtn = page
    .getByRole("button", { name: /create project/i })
    .or(page.locator("#projects-create-form button[type='submit']"))
    .first();
  await submitBtn.click();
  await page.waitForURL(/\/projects\/[a-z0-9-]+$/i, { timeout: 15_000 });
  const projectId = new URL(page.url()).pathname.split("/").at(-1);
  assert.ok(projectId, "Failed to extract created projectId from URL");
  return projectId;
}

describe("Tier 1: R1.2 Folded MapsServiceCell, R2 BLOBS, OAuth & MCP Coverage", () => {
  it("R1.2-T1-01: OAuth PKCE login establishes authenticated session inside single worldview Worker", async () => {
    const { worker } = await getTestContext();
    const anonRpc = newHttpBatchRpcSession<WorldviewApi>(
      new Request(`${worker.baseUrl}/rpc`, {
        headers: { Origin: worker.baseUrl },
      }),
    );
    const anonSession = await anonRpc.session();
    assert.equal(anonSession.user, null);

    const cookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const cookieHeader = formatCookieHeader(cookies);

    const rpc = newHttpBatchRpcSession<WorldviewApi>(
      new Request(`${worker.baseUrl}/rpc`, {
        headers: { Cookie: cookieHeader, Origin: worker.baseUrl },
      }),
    );
    const session = await rpc.session();
    assert.ok(session.user, "Expected authenticated session user");
    assert.equal(session.user.username, "owner");
    assert.equal(session.user.isAdmin, true);
  });

  it("R1.2-T1-02: MCP discovery advertises AUTH_ISSUER and admin POST /mcp manages projects and maps", async () => {
    const { worker } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    await loginUserSession(worker.baseUrl, worker.identity, "owner");

    const discoveryRes = await fetch(
      `${worker.baseUrl}/.well-known/oauth-protected-resource/mcp`,
    );
    assert.equal(discoveryRes.status, 200);
    const discovery = (await discoveryRes.json()) as {
      readonly resource: string;
      readonly authorization_servers: readonly string[];
      readonly scopes_supported: readonly string[];
    };
    assert.equal(discovery.resource, `${worker.baseUrl}/mcp`);
    assert.deepEqual(discovery.authorization_servers, [worker.identity.origin]);
    assert.ok(
      discovery.scopes_supported.includes(
        "urn:zitadel:iam:org:project:role:admin",
      ),
    );

    const token = worker.identity.mintAccessToken("owner");
    const initRes = await mcpRequest(worker.baseUrl, token, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "e2e-suite", version: "1.0.0" },
      },
    });
    assert.equal(initRes.status, 200);

    const projectName = `MCP-E2E-${randomUUID().slice(0, 6)}`;
    const createdProj = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_create_project",
      { name: projectName, game: "quake" },
    );
    const project = createdProj.project as {
      readonly id: string;
      readonly name: string;
    };
    assert.equal(project.name, projectName);

    const createdMap = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_create_map",
      {
        projectId: project.id,
        name: "mcp-room.map",
        format: "quake",
      },
    );
    const map = createdMap.map as {
      readonly id: string;
      readonly name: string;
    };
    assert.equal(map.name, "mcp-room.map");

    const fetchedMap = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_get_map",
      { mapId: map.id },
    );
    assert.equal(fetchedMap.mapVersion, 0);
    assert.match(String(fetchedMap.source), /worldspawn/);
  });

  it("R1.2-T1-03: browser project creation uses Capn Web / live-state and updates peer browser live", async () => {
    const { worker, browserSession } = await getTestContext();
    const ownerTab1 = await browserSession.newTrackedPage();
    const ownerTab2 = await browserSession.newTrackedPage();
    const rpcTraffic: string[] = [];
    try {
      ownerTab1.page.on("websocket", (ws) => {
        rpcTraffic.push(`ws:${ws.url()}`);
      });
      ownerTab1.page.on("request", (req) => {
        const path = new URL(req.url()).pathname;
        if (
          req.method() === "POST" &&
          (path.includes("rpc") ||
            path.includes("capnweb") ||
            path.includes("live") ||
            path.includes("api/"))
        ) {
          rpcTraffic.push(`post:${path}`);
        }
      });

      await loginBrowserUser(
        ownerTab1.page,
        worker.baseUrl,
        worker.identity,
        "owner",
      );
      await loginBrowserUser(
        ownerTab2.page,
        worker.baseUrl,
        worker.identity,
        "owner",
      );
      await ownerTab2.page.goto(`${worker.baseUrl}/projects`);

      const uniqueName = `LiveState-Proj-${randomUUID().slice(0, 6)}`;
      await createProjectViaUi(ownerTab1.page, uniqueName, "quake");

      // Second open tab on /projects converges without manual reload via @harrhy/live-state.
      await ownerTab2.page.getByText(uniqueName).waitFor({ timeout: 15_000 });
      assert.ok(
        rpcTraffic.length > 0,
        "Expected RPC or live-state transport activity during project lifecycle",
      );
      assert.deepEqual(ownerTab1.errors.pageErrors, []);
      assert.deepEqual(ownerTab2.errors.pageErrors, []);
    } finally {
      await ownerTab1.context.close();
      await ownerTab2.context.close();
    }
  });

  it("R1.2-T1-04: R2 BLOBS resource upload and content download return exact bytes, ETag, and immutable cache", async () => {
    const { worker } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    const ownerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const cookieHeader = formatCookieHeader(ownerCookies);
    const token = worker.identity.mintAccessToken("owner");
    const createdProj = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_create_project",
      { name: `R2-Blobs-${randomUUID().slice(0, 6)}`, game: "quake" },
    );
    const projectId = (createdProj.project as { readonly id: string }).id;

    const wadBytes = makeFakeWad("t1");
    const expectedSha = sha256Hex(wadBytes);
    const uploadRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/upload?name=${encodeURIComponent("textures/e2e.wad")}&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: cookieHeader,
          Origin: worker.baseUrl,
          "Content-Type": "application/octet-stream",
        },
        body: wadBytes,
      },
    );
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as {
      readonly mount: {
        readonly id: string;
        readonly expectedSha256: string;
        readonly displayName: string;
        readonly size: number;
      };
    };
    assert.equal(uploaded.mount.expectedSha256, expectedSha);
    assert.equal(uploaded.mount.displayName, "textures/e2e.wad");
    assert.equal(uploaded.mount.size, wadBytes.byteLength);

    const downloadRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/${encodeURIComponent(uploaded.mount.id)}/content`,
      { headers: { Cookie: cookieHeader } },
    );
    assert.equal(downloadRes.status, 200);
    assert.equal(downloadRes.headers.get("etag"), `"${expectedSha}"`);
    assert.match(downloadRes.headers.get("cache-control") ?? "", /immutable/i);
    const downloadedBytes = new Uint8Array(await downloadRes.arrayBuffer());
    assert.deepEqual(downloadedBytes, wadBytes);
  });

  it("R1.2-T1-05: owner grants editor access and editor sees hosted project and map", async () => {
    const { worker, browserSession } = await getTestContext();
    const ownerTab = await browserSession.newTrackedPage();
    const editorTab = await browserSession.newTrackedPage();
    try {
      await loginBrowserUser(
        ownerTab.page,
        worker.baseUrl,
        worker.identity,
        "owner",
      );
      await loginBrowserUser(
        editorTab.page,
        worker.baseUrl,
        worker.identity,
        "editor",
      );

      const projName = `Access-E2E-${randomUUID().slice(0, 6)}`;
      const projectId = await createProjectViaUi(ownerTab.page, projName);
      await ownerTab.page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId)}/access`,
      );
      const roleCombo = ownerTab.page.getByRole("combobox", {
        name: /Editor Mapper/i,
      });
      await roleCombo.waitFor({ timeout: 15_000 });
      await roleCombo.selectOption("editor");
      await ownerTab.page
        .locator(".project-row", { hasText: /Editor Mapper/i })
        .getByRole("button", { name: /^(Add|Update)$/i })
        .click();
      await ownerTab.page.getByText(/2 members/i).waitFor({ timeout: 15_000 });

      await editorTab.page.goto(`${worker.baseUrl}/projects`);
      await editorTab.page.getByText(projName).waitFor({ timeout: 15_000 });
      await editorTab.page
        .getByRole("link", { name: new RegExp(projName) })
        .click();
      await editorTab.page.waitForURL(new RegExp(`/projects/${projectId}$`), {
        timeout: 15_000,
      });
    } finally {
      await ownerTab.context.close();
      await editorTab.context.close();
    }
  });
});

describe("Tier 2: R1.2 Service Auth, RBAC, R2 Path & MCP Boundaries", () => {
  it("R1.2-T2-01: signed-out browser /projects prompts sign-in and unauthenticated mutations fail 401", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/projects`);
      await page
        .getByText(/sign in to browse hosted projects/i)
        .or(page.locator("#projects-login"))
        .first()
        .waitFor({ timeout: 15_000 });

      const unauthUpload = await fetch(
        `${worker.baseUrl}/api/projects/fake-proj/resources/upload?name=textures/a.wad&kind=wad`,
        {
          method: "PUT",
          headers: { Origin: worker.baseUrl },
          body: new Uint8Array([1, 2, 3]),
        },
      );
      assert.equal(unauthUpload.status, 401);

      const unauthRedeem = await fetch(
        `${worker.baseUrl}/api/automation/redeem`,
        {
          method: "POST",
          headers: {
            Origin: worker.baseUrl,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ code: "a".repeat(32) }),
        },
      );
      assert.equal(unauthRedeem.status, 401);
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.2-T2-02: RBAC blocks editor/viewer R2 upload (403) and outsider MCP project access", async () => {
    const { worker, browserSession } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    const ownerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const editorCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "editor",
    );
    const viewerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "viewer",
    );
    const outsiderCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "outsider",
    );

    const ownerToken = worker.identity.mintAccessToken("owner");
    const createdProj = await mcpToolCall(
      worker.baseUrl,
      ownerToken,
      "tea_maps_create_project",
      { name: `RBAC-${randomUUID().slice(0, 6)}`, game: "quake" },
    );
    const projectId = (createdProj.project as { readonly id: string }).id;

    // Grant editor & viewer via browser access page.
    const ownerTab = await browserSession.newTrackedPage();
    try {
      await ownerTab.context.addCookies(
        [...ownerCookies.entries()].map(([name, value]) => ({
          name,
          value,
          url: worker.baseUrl,
        })),
      );
      await ownerTab.page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId)}/access`,
      );
      for (const [idx, [label, role]] of [
        ["Editor Mapper", "editor"],
        ["Viewer Observer", "viewer"],
      ].entries()) {
        const combo = ownerTab.page.getByRole("combobox", {
          name: new RegExp(label, "i"),
        });
        await combo.waitFor({ timeout: 15_000 });
        await combo.selectOption(role);
        await ownerTab.page
          .locator(".project-row", { hasText: new RegExp(label, "i") })
          .getByRole("button", { name: /^(Add|Update)$/i })
          .click();
        await ownerTab.page
          .getByText(idx === 0 ? /2 members/i : /3 members/i)
          .waitFor({ timeout: 15_000 });
      }
    } finally {
      await ownerTab.context.close();
    }

    const wadBytes = makeFakeWad("rbac");
    for (const [label, jar, expectedStatus] of [
      ["editor", editorCookies, 403],
      ["viewer", viewerCookies, 403],
      ["outsider", outsiderCookies, 403],
    ] as const) {
      const res = await fetch(
        `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/upload?name=textures/nope.wad&kind=wad`,
        {
          method: "PUT",
          headers: {
            Cookie: formatCookieHeader(jar),
            Origin: worker.baseUrl,
          },
          body: wadBytes,
        },
      );
      assert.equal(
        res.status,
        expectedStatus,
        `${label} upload should return ${expectedStatus}, got ${res.status}`,
      );
    }

    // Upload a real resource mount as owner and verify member read succeeds while outsider is denied.
    const ownerUploadRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/upload?name=textures/private.wad&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: formatCookieHeader(ownerCookies),
          Origin: worker.baseUrl,
          "Content-Type": "application/octet-stream",
        },
        body: wadBytes,
      },
    );
    assert.equal(ownerUploadRes.status, 201);
    const uploaded = (await ownerUploadRes.json()) as {
      readonly mount: { readonly id: string };
    };
    const viewerReadRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/${encodeURIComponent(uploaded.mount.id)}/content`,
      { headers: { Cookie: formatCookieHeader(viewerCookies) } },
    );
    assert.equal(viewerReadRes.status, 200);

    // Outsider cannot read owner's private project page or download the uploaded resource.
    const outsiderRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/${encodeURIComponent(uploaded.mount.id)}/content`,
      { headers: { Cookie: formatCookieHeader(outsiderCookies) } },
    );
    assert.ok(
      outsiderRes.status === 403 || outsiderRes.status === 404,
      `Expected outsider resource access rejected (403/404), got ${outsiderRes.status}`,
    );
  });

  it("R1.2-T2-03: R2 resource upload rejects path traversal, kind/extension mismatch (400), and >512 MiB (413)", async () => {
    const { worker } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    const ownerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const cookieHeader = formatCookieHeader(ownerCookies);
    const token = worker.identity.mintAccessToken("owner");
    const createdProj = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_create_project",
      { name: `UploadGuards-${randomUUID().slice(0, 6)}`, game: "quake" },
    );
    const projectId = (createdProj.project as { readonly id: string }).id;

    const traversal = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/upload?name=${encodeURIComponent("../bad.wad")}&kind=wad`,
      {
        method: "PUT",
        headers: { Cookie: cookieHeader, Origin: worker.baseUrl },
        body: makeFakeWad("bad"),
      },
    );
    assert.equal(traversal.status, 400);

    const mismatch = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/upload?name=${encodeURIComponent("badpath/test.txt")}&kind=png`,
      {
        method: "PUT",
        headers: { Cookie: cookieHeader, Origin: worker.baseUrl },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    assert.equal(mismatch.status, 400);

    const tooBigStatus = await sendOversizedUploadHeaderProbe(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId)}/resources/upload?name=${encodeURIComponent("textures/huge.wad")}&kind=wad`,
      {
        Cookie: cookieHeader,
        Origin: worker.baseUrl,
        "Content-Type": "application/octet-stream",
      },
      512 * 1024 * 1024 + 1024,
    );
    assert.equal(tooBigStatus, 413);
  });

  it("R1.2-T2-04: duplicate map name in the same project is rejected", async () => {
    const { worker } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    await loginUserSession(worker.baseUrl, worker.identity, "owner");
    const token = worker.identity.mintAccessToken("owner");
    const createdProj = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_create_project",
      { name: `DupMap-${randomUUID().slice(0, 6)}`, game: "quake" },
    );
    const projectId = (createdProj.project as { readonly id: string }).id;

    await mcpToolCall(worker.baseUrl, token, "tea_maps_create_map", {
      projectId,
      name: "arena.map",
      format: "quake",
    });

    await assert.rejects(
      mcpToolCall(worker.baseUrl, token, "tea_maps_create_map", {
        projectId,
        name: "arena.map",
        format: "quake",
      }),
      /already exists|409/i,
    );
  });

  it("R1.2-T2-05: MCP rejects GET (405 Allow: POST), cross-origin POST (403), anonymous (401), and non-admin Bearer (403)", async () => {
    const { worker } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    await loginUserSession(worker.baseUrl, worker.identity, "owner");
    await loginUserSession(worker.baseUrl, worker.identity, "editor");

    const getRes = await fetch(`${worker.baseUrl}/mcp`);
    assert.equal(getRes.status, 405);
    assert.equal(getRes.headers.get("allow"), "POST");

    const anonRes = await fetch(`${worker.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(anonRes.status, 401);
    assert.match(
      anonRes.headers.get("www-authenticate") ?? "",
      /resource_metadata=/,
    );

    const adminToken = worker.identity.mintAccessToken("owner");
    const crossOrigin = await mcpRequest(
      worker.baseUrl,
      adminToken,
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { Origin: "https://evil.example" },
    );
    assert.equal(crossOrigin.status, 403);

    const memberToken = worker.identity.mintAccessToken("editor", {
      roles: ["member"],
    });
    const nonAdmin = await mcpRequest(worker.baseUrl, memberToken, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    assert.ok(
      nonAdmin.status === 401 || nonAdmin.status === 403,
      `Expected 401/403 for non-admin MCP token, got ${nonAdmin.status}`,
    );
  });

  it("R1.2-T2-06: automation browser grant is single-use (replay 401) and scoped to one project", async () => {
    const { worker } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    const ownerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const token = worker.identity.mintAccessToken("owner");

    const projA = (
      await mcpToolCall(worker.baseUrl, token, "tea_maps_create_project", {
        name: `GrantA-${randomUUID().slice(0, 6)}`,
        game: "quake",
      })
    ).project as { readonly id: string };
    const projB = (
      await mcpToolCall(worker.baseUrl, token, "tea_maps_create_project", {
        name: `GrantB-${randomUUID().slice(0, 6)}`,
        game: "quake",
      })
    ).project as { readonly id: string };

    const projBUpload = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projB.id)}/resources/upload?name=textures/scoped.wad&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: formatCookieHeader(ownerCookies),
          Origin: worker.baseUrl,
          "Content-Type": "application/octet-stream",
        },
        body: makeFakeWad("grant-b"),
      },
    );
    assert.equal(projBUpload.status, 201);
    const projBMount = (await projBUpload.json()) as {
      readonly mount: { readonly id: string };
    };
    const ownerReadProjB = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projB.id)}/resources/${encodeURIComponent(projBMount.mount.id)}/content`,
      { headers: { Cookie: formatCookieHeader(ownerCookies) } },
    );
    assert.equal(ownerReadProjB.status, 200);

    const grant = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_create_browser_grant",
      { projectId: projA.id },
    );
    const code = String(grant.code);
    assert.ok(code.length >= 32);

    const redeem1 = await fetch(`${worker.baseUrl}/api/automation/redeem`, {
      method: "POST",
      headers: {
        Origin: worker.baseUrl,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code }),
    });
    assert.equal(redeem1.status, 200);
    const setCookies = redeem1.headers.getSetCookie();
    const grantCookie = setCookies.map((c) => c.split(";")[0]!).join("; ");
    assert.ok(grantCookie.length > 0, "Expected automation cookie");

    // Replay of same one-time code must fail 401.
    const redeem2 = await fetch(`${worker.baseUrl}/api/automation/redeem`, {
      method: "POST",
      headers: {
        Origin: worker.baseUrl,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code }),
    });
    assert.equal(redeem2.status, 401);

    // Scoped grant cookie cannot access projB's real resource mount.
    const crossProj = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projB.id)}/resources/${encodeURIComponent(projBMount.mount.id)}/content`,
      { headers: { Cookie: grantCookie } },
    );
    assert.equal(
      crossProj.status,
      401,
      `Expected cross-project access denial (401), got ${crossProj.status}`,
    );
  });
});

describe("Tier 3: R1.2 Cross-Feature Pairwise Interactions", () => {
  it("R1.2-T3-01: MCP browser grant -> automation redeem -> R2 upload -> POST /auth/logout invalidates session", async () => {
    const { worker } = await getTestContext();
    assert.ok(worker.identity, "Managed identity server required");
    const ownerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const token = worker.identity.mintAccessToken("owner");
    const proj = (
      await mcpToolCall(worker.baseUrl, token, "tea_maps_create_project", {
        name: `Pairwise-Logout-${randomUUID().slice(0, 6)}`,
        game: "quake",
      })
    ).project as { readonly id: string };

    const grant = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_create_browser_grant",
      { projectId: proj.id },
    );
    const redeemRes = await fetch(`${worker.baseUrl}/api/automation/redeem`, {
      method: "POST",
      headers: {
        Origin: worker.baseUrl,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: grant.code }),
    });
    assert.equal(redeemRes.status, 200);
    const automationCookie = redeemRes.headers
      .getSetCookie()
      .map((header) => header.split(";")[0]?.trim() ?? "")
      .find((pair) => pair.startsWith("tea_maps_automation="));
    assert.ok(
      automationCookie,
      "Expected tea_maps_automation cookie from /api/automation/redeem",
    );

    const wadBytes = makeFakeWad("pw");
    const uploadRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(proj.id)}/resources/upload?name=textures/pw.wad&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: automationCookie,
          Origin: worker.baseUrl,
        },
        body: wadBytes,
      },
    );
    assert.equal(uploadRes.status, 201);
    const mountId = (
      (await uploadRes.json()) as { readonly mount: { readonly id: string } }
    ).mount.id;

    const grantDownloadRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(proj.id)}/resources/${encodeURIComponent(mountId)}/content`,
      { headers: { Cookie: automationCookie } },
    );
    assert.equal(grantDownloadRes.status, 200);
    assert.deepEqual(
      new Uint8Array(await grantDownloadRes.arrayBuffer()),
      wadBytes,
    );

    // Logout must invalidate session cookie.
    const logoutRes = await fetch(`${worker.baseUrl}/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: formatCookieHeader(ownerCookies),
        Origin: worker.baseUrl,
      },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutDownload = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(proj.id)}/resources/${encodeURIComponent(mountId)}/content`,
      { headers: { Cookie: formatCookieHeader(ownerCookies) } },
    );
    assert.equal(afterLogoutDownload.status, 401);
  });

  it("R1.2-T3-02: two browsers on same project observe live map creation without reload and fetch R2 WAD", async () => {
    const { worker, browserSession } = await getTestContext();
    const ownerTab = await browserSession.newTrackedPage();
    const peerTab = await browserSession.newTrackedPage();
    try {
      await loginBrowserUser(
        ownerTab.page,
        worker.baseUrl,
        worker.identity,
        "owner",
      );
      await loginBrowserUser(
        peerTab.page,
        worker.baseUrl,
        worker.identity,
        "owner",
      );

      const projName = `LiveMapList-${randomUUID().slice(0, 6)}`;
      const projectId = await createProjectViaUi(ownerTab.page, projName);
      await peerTab.page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId)}`,
      );
      await peerTab.page.getByText(projName).waitFor({ timeout: 15_000 });

      // Upload a WAD via resources tab on ownerTab.
      await ownerTab.page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId)}/resources`,
      );
      const wadBytes = makeFakeWad("peer");
      const fileInput = ownerTab.page.locator("#project-resource-files");
      await fileInput.waitFor({ timeout: 15_000 });
      await fileInput.setInputFiles({
        name: "live.wad",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(wadBytes),
      });
      await ownerTab.page.locator("#project-resource-upload-button").click();
      const wadLink = ownerTab.page.getByRole("link", {
        name: /^live\.wad$/i,
      });
      await wadLink.waitFor({ timeout: 15_000 });
      const wadHref = await wadLink.getAttribute("href");
      assert.ok(
        wadHref &&
          wadHref.startsWith(
            `/api/projects/${encodeURIComponent(projectId)}/resources/`,
          ) &&
          wadHref.endsWith("/content"),
        `Expected project resource content URL, got ${wadHref}`,
      );
      const wadRes = await ownerTab.page.request.get(
        `${worker.baseUrl}${wadHref}`,
      );
      assert.equal(wadRes.status(), 200);
      assert.equal(wadRes.headers()["etag"], `"${sha256Hex(wadBytes)}"`);
      assert.deepEqual(new Uint8Array(await wadRes.body()), wadBytes);

      // Create map via MCP and assert peerTab shows it live without reloading.
      assert.ok(worker.identity);
      const token = worker.identity.mintAccessToken("owner");
      await mcpToolCall(worker.baseUrl, token, "tea_maps_create_map", {
        projectId,
        name: "live-sync-map.map",
        format: "quake",
      });
      await peerTab.page
        .getByText("live-sync-map.map")
        .waitFor({ timeout: 15_000 });

      assert.deepEqual(ownerTab.errors.pageErrors, []);
      assert.deepEqual(ownerTab.errors.cspErrors, []);
      assert.deepEqual(ownerTab.errors.failedAssets, []);
      assert.deepEqual(ownerTab.errors.serverErrors, []);
      assert.deepEqual(peerTab.errors.pageErrors, []);
      assert.deepEqual(peerTab.errors.cspErrors, []);
      assert.deepEqual(peerTab.errors.failedAssets, []);
      assert.deepEqual(peerTab.errors.serverErrors, []);
    } finally {
      await ownerTab.context.close();
      await peerTab.context.close();
    }
  });
});

describe("Tier 4: R1.2 Multi-Role Project + R2 BLOBS + Worker Restart Durability", () => {
  it("T4-R1-02: multi-role memberships, maps, MapCell edits, checkpoints, and R2 BLOBS persist across Worker restart", async () => {
    const { worker, browserSession } = await getTestContext();
    assert.ok(worker.managed, "T4-R1-02 requires managed wrangler dev");
    assert.ok(worker.identity, "Managed identity server required");

    const ownerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const editorCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "editor",
    );
    const viewerCookies = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "viewer",
    );
    const token = worker.identity.mintAccessToken("owner");
    const projName = `Restart-Proj-${randomUUID().slice(0, 6)}`;
    const projectId = (
      await mcpToolCall(worker.baseUrl, token, "tea_maps_create_project", {
        name: projName,
        game: "quake",
      })
    ).project as { readonly id: string };

    // Upload WAD into R2 BLOBS.
    const wadBytes = makeFakeWad("durable-r2");
    const expectedSha = sha256Hex(wadBytes);
    const uploadRes = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId.id)}/resources/upload?name=textures/durable.wad&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: formatCookieHeader(ownerCookies),
          Origin: worker.baseUrl,
        },
        body: wadBytes,
      },
    );
    assert.equal(uploadRes.status, 201);
    const mountId = (
      (await uploadRes.json()) as { readonly mount: { readonly id: string } }
    ).mount.id;

    // Create map via MCP.
    const createdMap = (
      await mcpToolCall(worker.baseUrl, token, "tea_maps_create_map", {
        projectId: projectId.id,
        name: "durable.map",
        format: "quake",
      })
    ).map as { readonly id: string };

    // Add editor & viewer memberships via UI.
    const ownerTab = await browserSession.newTrackedPage();
    try {
      await ownerTab.context.addCookies(
        [...ownerCookies.entries()].map(([name, value]) => ({
          name,
          value,
          url: worker.baseUrl,
        })),
      );
      await ownerTab.page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId.id)}/access`,
      );
      for (const [idx, [label, role]] of [
        ["Editor Mapper", "editor"],
        ["Viewer Observer", "viewer"],
      ].entries()) {
        const combo = ownerTab.page.getByRole("combobox", {
          name: new RegExp(label, "i"),
        });
        await combo.waitFor({ timeout: 15_000 });
        await combo.selectOption(role);
        await ownerTab.page
          .locator(".project-row", { hasText: new RegExp(label, "i") })
          .getByRole("button", { name: /^(Add|Update)$/i })
          .click();
        await ownerTab.page
          .getByText(idx === 0 ? /2 members/i : /3 members/i)
          .waitFor({ timeout: 15_000 });
      }
    } finally {
      await ownerTab.context.close();
    }

    // Perform a MapCell edit + checkpoint as editor via Cap'n Web RPC before restart.
    const makeRpc = (cookies: ReadonlyMap<string, string>) =>
      newHttpBatchRpcSession<WorldviewApi>(
        new Request(`${worker.baseUrl}/rpc`, {
          headers: {
            Cookie: formatCookieHeader(cookies),
            Origin: worker.baseUrl,
          },
        }),
      );

    const beforeEditorLaunch = await makeRpc(editorCookies).getMap(
      createdMap.id,
    );
    const ids = createSequentialIdFactory("t4-svc");
    const editedDoc = insertBrush(
      beforeEditorLaunch.document,
      beforeEditorLaunch.document.entities[0]!.id,
      createBoxBrush([0, 0, 0], [64, 64, 64], "T4_SVC_TEX", ids),
    );
    const editedSource = serializeMap(editedDoc);
    const replaceResult = await makeRpc(editorCookies).replaceMapSource(
      projectId.id,
      createdMap.id,
      {
        expectedMapVersion: beforeEditorLaunch.mapVersion,
        expectedSourceSha256: beforeEditorLaunch.sourceSha256,
        source: editedSource,
      },
    );
    assert.equal(replaceResult.status, "replaced");
    assert.ok(replaceResult.map.mapVersion >= 1);

    const createdCheckpoint = await makeRpc(editorCookies).createCheckpoint(
      createdMap.id,
      "T4 Service Checkpoint",
    );
    assert.equal(createdCheckpoint.name, "T4 Service Checkpoint");
    assert.ok(createdCheckpoint.mapVersion >= 1);

    // Cold-restart Worker keeping the exact --persist-to state directory.
    await worker.restart();

    // Verify project, map, MapCell edits, checkpoints, editor/viewer roles, and R2 BLOBS survive restart cleanly.
    const afterMcp = await mcpToolCall(
      worker.baseUrl,
      token,
      "tea_maps_get_project",
      { projectId: projectId.id },
    );
    const recoveredProject = afterMcp.project as {
      readonly name: string;
      readonly maps: readonly { readonly id: string; readonly name: string }[];
    };
    assert.equal(recoveredProject.name, projName);
    assert.ok(recoveredProject.maps.some((m) => m.id === createdMap.id));

    const editorAfterMap = await makeRpc(editorCookies).getMap(createdMap.id);
    assert.ok(editorAfterMap.mapVersion >= 1);
    assert.equal(editorAfterMap.mapVersion, replaceResult.map.mapVersion);
    assert.ok(editorAfterMap.source.includes("T4_SVC_TEX"));

    const editorAfterCheckpoints = await makeRpc(editorCookies).listCheckpoints(
      createdMap.id,
    );
    assert.ok(
      editorAfterCheckpoints.some(
        (c) =>
          c.id === createdCheckpoint.id &&
          c.name === "T4 Service Checkpoint" &&
          c.mapVersion === replaceResult.map.mapVersion,
      ),
    );
    const editorAfterCkptSource = await makeRpc(editorCookies).checkpointSource(
      createdMap.id,
      createdCheckpoint.id,
    );
    assert.equal(editorAfterCkptSource.source, editedSource);

    const editorDownload = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId.id)}/resources/${encodeURIComponent(mountId)}/content`,
      { headers: { Cookie: formatCookieHeader(editorCookies) } },
    );
    assert.equal(editorDownload.status, 200);
    assert.equal(editorDownload.headers.get("etag"), `"${expectedSha}"`);
    assert.deepEqual(
      new Uint8Array(await editorDownload.arrayBuffer()),
      wadBytes,
    );

    const viewerAfterMap = await makeRpc(viewerCookies).getMap(createdMap.id);
    assert.equal(viewerAfterMap.role, "viewer");
    assert.equal(viewerAfterMap.mapVersion, replaceResult.map.mapVersion);
    assert.ok(viewerAfterMap.source.includes("T4_SVC_TEX"));

    const viewerDownload = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId.id)}/resources/${encodeURIComponent(mountId)}/content`,
      { headers: { Cookie: formatCookieHeader(viewerCookies) } },
    );
    assert.equal(viewerDownload.status, 200);
    assert.deepEqual(
      new Uint8Array(await viewerDownload.arrayBuffer()),
      wadBytes,
    );

    await assert.rejects(
      async () =>
        await makeRpc(viewerCookies).createCheckpoint(
          createdMap.id,
          "Viewer Blocked Checkpoint",
        ),
      /Editor access required|403/i,
    );

    const viewerUpload = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(projectId.id)}/resources/upload?name=textures/viewer-blocked.wad&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: formatCookieHeader(viewerCookies),
          Origin: worker.baseUrl,
        },
        body: wadBytes,
      },
    );
    assert.equal(viewerUpload.status, 403);
  });
});
