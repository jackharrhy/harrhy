import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
} from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
} from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";

export type TestUserKey = "owner" | "editor" | "viewer" | "outsider";

interface TestUserProfile {
  readonly key: TestUserKey;
  readonly subject: string;
  readonly username: string;
  readonly displayName: string;
  readonly roles: readonly string[];
}

const TEST_USERS: Readonly<Record<TestUserKey, TestUserProfile>> = {
  owner: {
    key: "owner",
    subject: "tea-owner",
    username: "owner",
    displayName: "Owner Mapper",
    roles: ["member", "admin"],
  },
  editor: {
    key: "editor",
    subject: "tea-editor",
    username: "editor",
    displayName: "Editor Mapper",
    roles: ["member"],
  },
  viewer: {
    key: "viewer",
    subject: "tea-viewer",
    username: "viewer",
    displayName: "Viewer Observer",
    roles: ["member"],
  },
  outsider: {
    key: "outsider",
    subject: "tea-outsider",
    username: "outsider",
    displayName: "Outsider User",
    roles: ["member"],
  },
};

export interface IdentityFixture {
  readonly origin: string;
  readonly clientId: string;
  readonly projectId: string;
  readonly organizationId: string;
  readonly introspectionClientId: string;
  readonly introspectionSecret: string;
  setNextUser(user: TestUserKey): void;
  mintAccessToken(
    user: TestUserKey,
    options?: {
      readonly roles?: readonly string[];
      readonly scopes?: readonly string[];
      readonly principalType?: "user" | "service";
      readonly audience?: string;
    },
  ): string;
  close(): Promise<void>;
}

export interface WorldviewWorkerHandle {
  readonly baseUrl: string;
  readonly targetDir: string;
  readonly worldviewDir: string;
  readonly stateDir: string;
  readonly managed: boolean;
  readonly realtimeTicketSecret: string;
  readonly identity: IdentityFixture | null;
  logs(): string;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

interface BrowserErrorLog {
  readonly pageErrors: string[];
  readonly cspErrors: string[];
  readonly serverErrors: { readonly url: string; readonly status: number }[];
  readonly failedAssets: { readonly url: string; readonly status: number }[];
}

export interface GpuBrowserSession {
  readonly browser: Browser;
  newTrackedPage(options?: { readonly webmcpPolyfill?: boolean }): Promise<{
    readonly context: BrowserContext;
    readonly page: Page;
    readonly errors: BrowserErrorLog;
  }>;
  close(): Promise<void>;
}

const DEFAULT_PROJECT_ID = "maps-e2e-project";
const DEFAULT_ORGANIZATION_ID = "maps-e2e-org";
const DEFAULT_CLIENT_ID = "maps-e2e-browser";
const DEFAULT_INTROSPECTION_CLIENT_ID = "maps-e2e-server";
const DEFAULT_INTROSPECTION_SECRET = "maps-e2e-introspection-secret";
const WEBGPU_LAUNCH_FLAGS = [
  "--enable-features=Vulkan",
  "--use-angle=swiftshader",
  "--use-vulkan=swiftshader",
  "--use-webgpu-adapter=swiftshader",
  "--disable-vulkan-surface",
  "--enable-unsafe-webgpu",
];

export function resolveTargetDir(): string {
  const dir = process.env.HARRHY_E2E_TARGET_DIR
    ? resolve(process.env.HARRHY_E2E_TARGET_DIR)
    : fileURLToPath(new URL("../../../../..", import.meta.url));
  assert.ok(
    existsSync(join(dir, "apps/worldview/package.json")),
    `Resolved targetDir is not a Harrhy monorepo root: ${dir}`,
  );
  return dir;
}

export async function createScratchDir(prefix: string): Promise<string> {
  const root = process.env.HARRHY_E2E_STATE_DIR ?? tmpdir();
  await mkdir(root, { recursive: true });
  return mkdtemp(join(root, prefix));
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() =>
          reject(new Error("Failed to allocate ephemeral port")),
        );
        return;
      }
      const port = address.port;
      server.close(() => resolvePort(port));
    });
  });
}

export function runCommand(
  binary: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ readonly code: number; readonly output: string }> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(binary, [...args], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      resolveResult({ code: code ?? 1, output });
    });
  });
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) {
    body += typeof chunk === "string" ? chunk : chunk.toString("utf8");
  }
  return body;
}

function encodeBase64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function buildRoleClaims(
  projectId: string,
  organizationId: string,
  roles: readonly string[],
): Record<string, Record<string, Record<string, string>>> {
  return {
    [`urn:zitadel:iam:org:project:${projectId}:roles`]: Object.fromEntries(
      roles.map((role) => [role, { [organizationId]: "maps-e2e" }]),
    ),
  };
}

async function startIdentityServer(
  mapsOrigin: string,
): Promise<IdentityFixture> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const transactions = new Map<
    string,
    {
      readonly nonce: string | null;
      readonly challenge: string | null;
      readonly redirectUri: string;
      readonly user: TestUserProfile;
    }
  >();
  const issued = new Map<
    string,
    {
      readonly user: TestUserProfile;
      readonly roles: readonly string[];
      readonly scopes: readonly string[];
      readonly principalType: "user" | "service";
      readonly audience: string;
      readonly expiresAt: number;
    }
  >();
  let nextUser: TestUserKey = "owner";
  let authCounter = 0;

  const server: Server = createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", origin);
      const sendJson = (body: unknown, status = 200) => {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify(body));
      };

      if (url.pathname === "/.well-known/openid-configuration") {
        sendJson({
          issuer,
          authorization_endpoint: `${origin}/oauth/v2/authorize`,
          token_endpoint: `${origin}/oauth/v2/token`,
          userinfo_endpoint: `${origin}/oidc/v1/userinfo`,
          jwks_uri: `${origin}/oauth/v2/keys`,
          introspection_endpoint: `${origin}/oauth/v2/introspect`,
        });
        return;
      }

      if (url.pathname === "/oauth/v2/keys") {
        sendJson({
          keys: [
            {
              ...keys.publicKey.export({ format: "jwk" }),
              kid: "maps-e2e",
              alg: "RS256",
            },
          ],
        });
        return;
      }

      if (url.pathname === "/oauth/v2/authorize") {
        const redirectUri = url.searchParams.get("redirect_uri");
        if (!redirectUri) {
          response.writeHead(400).end("Missing redirect_uri");
          return;
        }
        const callback = new URL(redirectUri);
        assert.equal(callback.origin, new URL(mapsOrigin).origin);
        assert.equal(url.searchParams.get("client_id"), DEFAULT_CLIENT_ID);
        assert.equal(url.searchParams.get("code_challenge_method"), "S256");

        const hint = url.searchParams.get("login_hint") as TestUserKey | null;
        const selectedKey = hint && hint in TEST_USERS ? hint : nextUser;
        const user = TEST_USERS[selectedKey];

        authCounter += 1;
        const code = `e2e-auth-code-${authCounter}`;
        transactions.set(code, {
          nonce: url.searchParams.get("nonce"),
          challenge: url.searchParams.get("code_challenge"),
          redirectUri: callback.toString(),
          user,
        });
        const stateParam = url.searchParams.get("state");
        if (stateParam) callback.searchParams.set("state", stateParam);
        callback.searchParams.set("code", code);
        response.writeHead(302, { Location: callback.toString() }).end();
        return;
      }

      if (url.pathname === "/oauth/v2/token") {
        const body = await readBody(request);
        const params = new URLSearchParams(body);
        const code = params.get("code") ?? "";
        const tx = transactions.get(code);
        const expectedChallenge = createHash("sha256")
          .update(params.get("code_verifier") ?? "")
          .digest("base64url");
        if (
          !tx ||
          params.get("redirect_uri") !==
            `${new URL(tx.redirectUri).origin}/auth/callback` ||
          expectedChallenge !== tx.challenge
        ) {
          response.writeHead(400).end();
          return;
        }
        transactions.delete(code);
        const now = Math.floor(Date.now() / 1000);
        const unsigned = `${encodeBase64UrlJson({ alg: "RS256", kid: "maps-e2e" })}.${encodeBase64UrlJson(
          {
            iss: origin,
            sub: tx.user.subject,
            aud: DEFAULT_CLIENT_ID,
            azp: DEFAULT_CLIENT_ID,
            nonce: tx.nonce,
            iat: now,
            exp: now + 3600,
          },
        )}`;
        const signature = sign(
          "RSA-SHA256",
          Buffer.from(unsigned),
          keys.privateKey,
        ).toString("base64url");
        const accessToken = `e2e-access-token-${++authCounter}`;
        issued.set(accessToken, {
          user: tx.user,
          roles: tx.user.roles,
          scopes: [
            "openid",
            "profile",
            `urn:zitadel:iam:org:project:id:${DEFAULT_PROJECT_ID}:aud`,
            "urn:zitadel:iam:org:projects:roles",
            ...tx.user.roles.map(
              (r) => `urn:zitadel:iam:org:project:role:${r}`,
            ),
          ],
          principalType: "user",
          audience: DEFAULT_PROJECT_ID,
          expiresAt: now + 3600,
        });
        sendJson({
          access_token: accessToken,
          id_token: `${unsigned}.${signature}`,
          token_type: "Bearer",
          expires_in: 3600,
        });
        return;
      }

      if (url.pathname === "/oidc/v1/userinfo") {
        const token =
          request.headers.authorization?.replace(/^Bearer /, "") ?? "";
        const entry = issued.get(token);
        if (!entry || entry.expiresAt <= Date.now() / 1000) {
          response.writeHead(401).end();
          return;
        }
        sendJson({
          sub: entry.user.subject,
          jack_auth_username: entry.user.username,
          jack_auth_principal_type: entry.principalType,
          name: entry.user.displayName,
          ...buildRoleClaims(
            DEFAULT_PROJECT_ID,
            DEFAULT_ORGANIZATION_ID,
            entry.roles,
          ),
        });
        return;
      }

      if (url.pathname === "/oauth/v2/introspect") {
        const basic =
          request.headers.authorization?.replace(/^Basic /, "") ?? "";
        const given = Buffer.from(basic, "base64");
        const expected = Buffer.from(
          `${DEFAULT_INTROSPECTION_CLIENT_ID}:${DEFAULT_INTROSPECTION_SECRET}`,
        );
        if (
          given.length !== expected.length ||
          !timingSafeEqual(given, expected)
        ) {
          response.writeHead(401).end();
          return;
        }
        const params = new URLSearchParams(await readBody(request));
        const token = params.get("token") ?? "";
        const entry = issued.get(token);
        if (!entry || entry.expiresAt <= Date.now() / 1000) {
          sendJson({ active: false });
          return;
        }
        sendJson({
          active: true,
          iss: origin,
          sub: entry.user.subject,
          client_id: DEFAULT_CLIENT_ID,
          exp: entry.expiresAt,
          token_type: "Bearer",
          jack_auth_principal_type: entry.principalType,
          aud: [entry.audience],
          scope: entry.scopes.join(" "),
          ...buildRoleClaims(
            DEFAULT_PROJECT_ID,
            DEFAULT_ORGANIZATION_ID,
            entry.roles,
          ),
        });
        return;
      }

      response.writeHead(404).end();
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });

  const issuer = origin;
  await new Promise<void>((resolveListen) => {
    server.listen(port, "127.0.0.1", () => resolveListen());
  });

  return {
    origin,
    clientId: DEFAULT_CLIENT_ID,
    projectId: DEFAULT_PROJECT_ID,
    organizationId: DEFAULT_ORGANIZATION_ID,
    introspectionClientId: DEFAULT_INTROSPECTION_CLIENT_ID,
    introspectionSecret: DEFAULT_INTROSPECTION_SECRET,
    setNextUser(user: TestUserKey) {
      nextUser = user;
    },
    mintAccessToken(userKey, options = {}) {
      const user = TEST_USERS[userKey];
      const roles = options.roles ?? user.roles;
      const scopes = options.scopes ?? [
        "openid",
        "profile",
        `urn:zitadel:iam:org:project:id:${DEFAULT_PROJECT_ID}:aud`,
        "urn:zitadel:iam:org:projects:roles",
        ...roles.map((r) => `urn:zitadel:iam:org:project:role:${r}`),
      ];
      const token = `e2e-direct-token-${++authCounter}-${randomBytes(6).toString("hex")}`;
      issued.set(token, {
        user,
        roles,
        scopes,
        principalType: options.principalType ?? "user",
        audience: options.audience ?? DEFAULT_PROJECT_ID,
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });
      return token;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    },
  };
}

function resolveWranglerBin(worldviewDir: string, targetDir: string): string {
  const localBin = join(worldviewDir, "node_modules/.bin/wrangler");
  if (existsSync(localBin)) return localBin;
  const rootBin = join(targetDir, "node_modules/.bin/wrangler");
  if (existsSync(rootBin)) return rootBin;
  return "wrangler";
}

interface SpawnedProcess {
  readonly child: ChildProcess;
  logs: string;
  error: Error | null;
}

async function waitForReady(proc: SpawnedProcess, url: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (proc.error) throw proc.error;
    if (proc.child.exitCode !== null || proc.child.signalCode !== null) {
      throw new Error(
        `wrangler dev exited prematurely (${proc.child.exitCode ?? proc.child.signalCode})\n${proc.logs.slice(-12000)}`,
      );
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch {
      // Retry until ready or deadline.
    }
    await delay(200);
  }
  throw new Error(
    `wrangler dev did not become ready at ${url}\n${proc.logs.slice(-12000)}`,
  );
}

async function stopProcessGroup(proc: SpawnedProcess | null): Promise<void> {
  if (!proc) return;
  const child = proc.child;
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = new Promise<void>((resolveExit) => {
    child.once("exit", () => resolveExit());
  });
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      exited,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("wrangler did not stop")),
          10_000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface BuildArtifactsSnapshot {
  readonly manifestPath: string;
  readonly manifestContent: string | null;
  readonly distDir: string;
  readonly hadDist: boolean;
}

async function snapshotBuildArtifacts(
  worldviewDir: string,
): Promise<BuildArtifactsSnapshot> {
  const manifestPath = join(worldviewDir, "app/assets/build-manifest.ts");
  const distDir = join(worldviewDir, "dist");
  const manifestContent = existsSync(manifestPath)
    ? await readFile(manifestPath, "utf8")
    : null;
  const hadDist = existsSync(distDir);
  return { manifestPath, manifestContent, distDir, hadDist };
}

async function restoreBuildArtifacts(
  snapshot: BuildArtifactsSnapshot,
): Promise<void> {
  if (snapshot.manifestContent !== null && existsSync(snapshot.manifestPath)) {
    const current = await readFile(snapshot.manifestPath, "utf8");
    if (current !== snapshot.manifestContent) {
      await writeFile(snapshot.manifestPath, snapshot.manifestContent, "utf8");
    }
  }
  if (!snapshot.hadDist && existsSync(snapshot.distDir)) {
    await rm(snapshot.distDir, { recursive: true, force: true });
  }
}

export async function withPreservedBuildArtifacts<T>(
  worldviewDir: string,
  fn: () => Promise<T>,
): Promise<T> {
  const snapshot = await snapshotBuildArtifacts(worldviewDir);
  try {
    return await fn();
  } finally {
    await restoreBuildArtifacts(snapshot);
  }
}

export async function buildWorldviewClient(
  worldviewDir: string,
  args: readonly string[] = ["scripts/build.mjs", "--dev"],
): Promise<void> {
  const lockDir = join(worldviewDir, "node_modules/.e2e-build.lock");
  const deadline = Date.now() + 60_000;
  let acquired = false;
  while (Date.now() < deadline) {
    try {
      await mkdir(lockDir);
      acquired = true;
      break;
    } catch {
      await delay(100);
    }
  }
  if (!acquired) {
    throw new Error("Timed out waiting for worldview build lock");
  }
  try {
    const result = await runCommand(process.execPath, args, worldviewDir);
    if (result.code !== 0) {
      throw new Error(
        `apps/worldview build failed (${args.join(" ")}):\n${result.output}`,
      );
    }
  } finally {
    await rm(lockDir, { recursive: true, force: true });
  }
}

export async function startWorldviewWorker(
  options: {
    readonly targetDir?: string;
    readonly buildMode?: "dev" | "prod";
    readonly compilerUrl?: string;
    readonly goldsrcCompilerUrl?: string;
    readonly gowerCompilerUrl?: string;
  } = {},
): Promise<WorldviewWorkerHandle> {
  const targetDir = options.targetDir ?? resolveTargetDir();
  const worldviewDir = join(targetDir, "apps/worldview");
  const stateDir = await createScratchDir("worldview-e2e-");
  const externalBaseUrl = process.env.HARRHY_WORLDVIEW_BASE_URL?.trim();
  const realtimeTicketSecret = externalBaseUrl
    ? process.env.HARRHY_MAPS_REALTIME_TICKET_SECRET ||
      randomBytes(32).toString("hex")
    : randomBytes(32).toString("hex");

  if (externalBaseUrl) {
    const baseUrl = externalBaseUrl.replace(/\/$/, "");
    return {
      baseUrl,
      targetDir,
      worldviewDir,
      stateDir,
      managed: false,
      realtimeTicketSecret,
      identity: null,
      logs: () => "(external HARRHY_WORLDVIEW_BASE_URL)",
      async restart() {
        throw new Error("Cannot restart externally managed Worker URL");
      },
      async stop() {
        await rm(stateDir, { recursive: true, force: true });
      },
    };
  }

  const artifactsSnapshot = await snapshotBuildArtifacts(worldviewDir);
  const buildArgs =
    options.buildMode === "dev"
      ? ["scripts/build.mjs", "--dev"]
      : ["scripts/build.mjs"];
  try {
    await buildWorldviewClient(worldviewDir, buildArgs);
  } catch (error) {
    await restoreBuildArtifacts(artifactsSnapshot);
    await rm(stateDir, { recursive: true, force: true });
    throw error;
  }

  const port = await freePort();
  const baseUrl = `http://localhost:${port}`;
  const identity = await startIdentityServer(baseUrl);
  const persistDir = join(stateDir, "wrangler-persist");
  const envFile = join(stateDir, "wrangler.env");
  const envLines = [
    `HARRHY_MAPS_URL=${baseUrl}`,
    `HARRHY_MAPS_REALTIME_TICKET_SECRET=${realtimeTicketSecret}`,
    `AUTH_ISSUER=${identity.origin}`,
    `AUTH_CLIENT_ID=${identity.clientId}`,
    `AUTH_PROJECT_ID=${identity.projectId}`,
    `AUTH_ORGANIZATION_ID=${identity.organizationId}`,
    `AUTH_INTROSPECTION_CLIENT_ID=${identity.introspectionClientId}`,
    `AUTH_INTROSPECTION_SECRET=${identity.introspectionSecret}`,
  ];
  if (options.compilerUrl) {
    envLines.push(`HARRHY_MAPS_QUAKE_COMPILER_URL=${options.compilerUrl}`);
  }
  if (options.goldsrcCompilerUrl) {
    envLines.push(
      `HARRHY_MAPS_GOLDSRC_COMPILER_URL=${options.goldsrcCompilerUrl}`,
    );
  }
  if (options.gowerCompilerUrl) {
    envLines.push(`HARRHY_MAPS_GOWER_COMPILER_URL=${options.gowerCompilerUrl}`);
  }
  await writeFile(envFile, `${envLines.join("\n")}\n`, "utf8");

  const wranglerBin = resolveWranglerBin(worldviewDir, targetDir);
  const configFile = existsSync(join(worldviewDir, "wrangler.jsonc"))
    ? "wrangler.jsonc"
    : "wrangler.dev.jsonc";

  const spawnWorker = (): SpawnedProcess => {
    const child = spawn(
      wranglerBin,
      [
        "dev",
        "--config",
        configFile,
        "--port",
        String(port),
        "--persist-to",
        persistDir,
        "--env-file",
        envFile,
      ],
      {
        cwd: worldviewDir,
        env: { ...process.env },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      },
    );
    const proc: SpawnedProcess = { child, logs: "", error: null };
    child.stdout.on("data", (chunk: Buffer) => {
      proc.logs = (proc.logs + chunk.toString("utf8")).slice(-24_000);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      proc.logs = (proc.logs + chunk.toString("utf8")).slice(-24_000);
    });
    child.once("error", (error) => {
      proc.error = error;
    });
    return proc;
  };

  let activeProc: SpawnedProcess | null = spawnWorker();
  try {
    await waitForReady(activeProc, `${baseUrl}/new-map`);
  } catch (error) {
    await stopProcessGroup(activeProc);
    await identity.close();
    await restoreBuildArtifacts(artifactsSnapshot);
    await rm(stateDir, { recursive: true, force: true });
    throw error;
  }

  return {
    baseUrl,
    targetDir,
    worldviewDir,
    stateDir,
    managed: true,
    realtimeTicketSecret,
    identity,
    logs: () => activeProc?.logs ?? "",
    async restart() {
      await stopProcessGroup(activeProc);
      activeProc = spawnWorker();
      await waitForReady(activeProc, `${baseUrl}/new-map`);
    },
    async stop() {
      await stopProcessGroup(activeProc);
      activeProc = null;
      await identity.close();
      await restoreBuildArtifacts(artifactsSnapshot);
      await rm(stateDir, { recursive: true, force: true });
    },
  };
}

export function signTestRealtimeTicket(
  payload: {
    readonly mapId: string;
    readonly actorId: string;
    readonly role: "owner" | "editor" | "viewer";
    readonly principalId?: string;
    readonly expiresAt?: number;
  },
  secret: string,
): string {
  const header = Buffer.from(
    JSON.stringify({ algorithm: "HS256", type: "WVT" }),
  ).toString("base64url");
  const content = Buffer.from(
    JSON.stringify({
      version: 2,
      mapId: payload.mapId,
      principalId: payload.principalId ?? payload.actorId,
      actorId: payload.actorId,
      role: payload.role,
      expiresAt: payload.expiresAt ?? Date.now() + 60_000,
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(`${header}.${content}`)
    .digest("base64url");
  return `${header}.${content}.${signature}`;
}

function collectSetCookies(response: Response, jar: Map<string, string>): void {
  const setCookies = response.headers.getSetCookie();
  for (const header of setCookies) {
    const pair = header.split(";")[0]?.trim();
    if (!pair) continue;
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    const name = pair.slice(0, idx);
    const value = pair.slice(idx + 1);
    if (!value) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

export function formatCookieHeader(jar: ReadonlyMap<string, string>): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

export async function loginUserSession(
  baseUrl: string,
  identity: IdentityFixture | null,
  user: TestUserKey,
): Promise<Map<string, string>> {
  const jar = new Map<string, string>();
  identity?.setNextUser(user);
  const start = await fetch(`${baseUrl}/auth/login?returnTo=%2Fprojects`, {
    redirect: "manual",
  });
  collectSetCookies(start, jar);
  assert.ok(
    start.status === 302 || start.status === 303,
    `Expected /auth/login redirect, got ${start.status}`,
  );
  const authorizeLocation = start.headers.get("location");
  assert.ok(authorizeLocation, "Missing /auth/login Location header");

  const authorizeUrl = new URL(authorizeLocation);
  authorizeUrl.searchParams.set("login_hint", user);
  const authResponse = await fetch(authorizeUrl, { redirect: "manual" });
  assert.equal(
    authResponse.status,
    302,
    `Expected identity authorize redirect, got ${authResponse.status}`,
  );
  const callbackLocation = authResponse.headers.get("location");
  assert.ok(callbackLocation, "Missing identity callback Location");

  const callbackResponse = await fetch(callbackLocation, {
    redirect: "manual",
    headers: { Cookie: formatCookieHeader(jar) },
  });
  collectSetCookies(callbackResponse, jar);
  assert.ok(
    callbackResponse.status === 302 || callbackResponse.status === 303,
    `Expected /auth/callback redirect, got ${callbackResponse.status}`,
  );
  assert.ok(jar.size > 0, "Expected session cookie from /auth/callback");
  return jar;
}

export async function mcpRequest(
  baseUrl: string,
  token: string | null,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{
  readonly status: number;
  readonly headers: Headers;
  readonly json: unknown;
}> {
  const response = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-11-25",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!text.trim()) {
    return { status: response.status, headers: response.headers, json: null };
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const line = text.split("\n").find((l) => l.startsWith("data: "));
    return {
      status: response.status,
      headers: response.headers,
      json: line ? (JSON.parse(line.slice(6)) as unknown) : null,
    };
  }
  return {
    status: response.status,
    headers: response.headers,
    json: JSON.parse(text) as unknown,
  };
}

export async function mcpToolCall(
  baseUrl: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const result = await mcpRequest(baseUrl, token, {
    jsonrpc: "2.0",
    id: Math.floor(Math.random() * 100_000) + 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  assert.equal(result.status, 200, `MCP ${name} failed with ${result.status}`);
  const payload = result.json as {
    readonly result?: {
      readonly isError?: boolean;
      readonly content?: readonly { readonly text?: string }[];
      readonly structuredContent?: Record<string, unknown>;
    };
  };
  if (payload.result?.isError) {
    throw new Error(
      `MCP tool ${name} returned error: ${payload.result.content?.[0]?.text ?? "unknown"}`,
    );
  }
  assert.ok(
    payload.result?.structuredContent,
    `MCP tool ${name} missing structuredContent`,
  );
  return payload.result.structuredContent;
}

export async function launchGpuBrowser(
  options: { readonly webgpu?: boolean } = {},
): Promise<GpuBrowserSession> {
  const browser = await chromium.launch({
    headless: true,
    args: options.webgpu ? WEBGPU_LAUNCH_FLAGS : [],
  });
  const contexts: BrowserContext[] = [];
  return {
    browser,
    async newTrackedPage(pageOpts = {}) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        ignoreHTTPSErrors: true,
      });
      contexts.push(context);
      const page = await context.newPage();
      const errors: BrowserErrorLog = {
        pageErrors: [],
        cspErrors: [],
        serverErrors: [],
        failedAssets: [],
      };
      page.on("pageerror", (error) => {
        errors.pageErrors.push(error.message);
      });
      page.on("console", (message) => {
        if (
          message.type() === "error" &&
          /Content Security Policy|Refused to/.test(message.text())
        ) {
          errors.cspErrors.push(message.text());
        }
      });
      page.on("response", (response) => {
        const status = response.status();
        const url = response.url();
        if (status >= 500) {
          errors.serverErrors.push({ url, status });
        }
        const pathname = new URL(url).pathname;
        if (
          status >= 400 &&
          (pathname.startsWith("/assets/") || pathname.startsWith("/icons/"))
        ) {
          errors.failedAssets.push({ url, status });
        }
      });
      if (pageOpts.webmcpPolyfill) {
        await page.addInitScript(() => {
          const tools = new Map<string, unknown>();
          Object.defineProperty(document, "modelContext", {
            value: {
              registerTool: async (
                tool: {
                  readonly name: string;
                  execute: (input: unknown, ctx: unknown) => unknown;
                },
                { signal }: { readonly signal: AbortSignal },
              ) => {
                tools.set(tool.name, {
                  ...tool,
                  execute: (input: unknown) =>
                    tool.execute(input, {
                      signal: new AbortController().signal,
                    }),
                });
                signal.addEventListener(
                  "abort",
                  () => tools.delete(tool.name),
                  {
                    once: true,
                  },
                );
              },
            },
          });
          (
            window as unknown as { teaMapsTestTools: Map<string, unknown> }
          ).teaMapsTestTools = tools;
        });
      }
      return { context, page, errors };
    },
    async close() {
      for (const context of contexts) {
        await context.close().catch(() => {});
      }
      await browser.close();
    },
  };
}

export async function loginBrowserUser(
  page: Page,
  baseUrl: string,
  identity: IdentityFixture | null,
  user: TestUserKey,
): Promise<void> {
  identity?.setNextUser(user);
  await page.goto(`${baseUrl}/projects`);
  const signInLink = page
    .getByRole("link", { name: /sign in/i })
    .or(page.locator("#projects-login"))
    .first();
  await signInLink.waitFor({ timeout: 15_000 });
  await signInLink.click();
  await page.waitForURL(/\/projects(?:\?.*)?$/, { timeout: 15_000 });
  const profile = TEST_USERS[user];
  await page
    .getByText(new RegExp(profile.displayName, "i"))
    .or(page.locator("#projects-create"))
    .first()
    .waitFor({ timeout: 15_000 });
}
