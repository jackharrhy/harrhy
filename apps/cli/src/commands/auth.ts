import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import {
  configPath,
  getAuthUrl,
  getSessionToken,
  loadConfig,
  saveConfig,
} from "../config.ts";
import { printJson, wantsJson } from "../format.ts";

function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const args =
    process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(cmd, args, { stdio: "ignore", detached: true });
  child.unref();
}

export async function runLogin(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      "telemetry-token": { type: "string" },
      "no-open": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });

  const cfg = loadConfig();

  if (values["telemetry-token"]) {
    cfg.telemetryToken = values["telemetry-token"].trim();
    saveConfig(cfg);
    if (wantsJson(values.json)) {
      printJson({ ok: true, saved: "telemetryToken", path: configPath() });
    } else {
      process.stdout.write(`Saved telemetry token to ${configPath()}\n`);
    }
    return 0;
  }

  const state = randomBytes(16).toString("hex");
  const authUrl = getAuthUrl(cfg);

  const result = await new Promise<{
    token: string;
    handle: string;
    did: string;
  }>((resolve, reject) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      if (reqUrl.pathname !== "/callback") {
        res.writeHead(404).end("Not found");
        return;
      }
      const gotState = reqUrl.searchParams.get("state") ?? "";
      const token = reqUrl.searchParams.get("token") ?? "";
      const handle = reqUrl.searchParams.get("handle") ?? "";
      const did = reqUrl.searchParams.get("did") ?? "";
      if (gotState !== state || !token) {
        res.writeHead(400).end("Invalid CLI login callback");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        "<!doctype html><meta charset=utf-8><title>harrhy CLI</title><body style='font-family:system-ui;display:grid;place-items:center;min-height:100vh;background:#141617;color:#e7ebee'><p>Signed in to <code>harrhy</code> CLI — you can close this tab.</p></body>",
      );
      server.close();
      resolve({ token, handle, did });
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind local callback port"));
        return;
      }
      const loginUrl = `${authUrl}/cli/login?port=${addr.port}&state=${encodeURIComponent(state)}`;
      process.stderr.write(`Opening ${loginUrl}\n`);
      if (!values["no-open"]) {
        openBrowser(loginUrl);
      }
    });

    const timer = setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for browser sign-in (2m)"));
    }, 120_000);
    server.on("close", () => clearTimeout(timer));
  });

  cfg.token = result.token;
  cfg.handle = result.handle;
  cfg.did = result.did;
  // Fetch capabilities from /cli/whoami so the CLI immediately knows what to expose
  try {
    const whoRes = await fetch(`${authUrl}/cli/whoami`, {
      headers: { Authorization: `Bearer ${result.token}` },
    });
    if (whoRes.ok) {
      const who = (await whoRes.json()) as { capabilities?: string[] };
      cfg.capabilities = Array.isArray(who.capabilities)
        ? who.capabilities
        : [];
    }
  } catch {
    // Non-fatal; capabilities refresh on `harrhy whoami`
  }
  saveConfig(cfg);

  if (wantsJson(values.json)) {
    printJson({ ok: true, handle: result.handle, did: result.did });
  } else {
    process.stdout.write(
      `Signed in as ${result.handle} (${result.did})\nSaved to ${configPath()}\n`,
    );
  }
  return 0;
}

export async function runWhoami(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { json: { type: "boolean", default: false } },
  });
  const cfg = loadConfig();
  const token = getSessionToken(cfg);
  if (!token) {
    if (wantsJson(values.json)) {
      printJson({ authenticated: false });
    } else {
      process.stderr.write("Not signed in. Run `harrhy login`.\n");
    }
    return 3;
  }
  const authUrl = getAuthUrl(cfg);
  const res = await fetch(`${authUrl}/cli/whoami`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    if (wantsJson(values.json)) {
      printJson({ authenticated: false, status: res.status });
    } else {
      process.stderr.write(
        `Session expired or invalid (HTTP ${res.status}). Run \`harrhy login\`.\n`,
      );
    }
    return 3;
  }
  const data = (await res.json()) as {
    handle: string;
    did: string;
    authMode?: string;
    pdsUrl?: string;
    capabilities?: string[];
  };
  if (Array.isArray(data.capabilities)) {
    cfg.capabilities = data.capabilities;
    saveConfig(cfg);
  }
  if (wantsJson(values.json)) {
    printJson(data);
  } else {
    process.stdout.write(`${data.handle} (${data.did})\n`);
  }
  return 0;
}

export async function runLogout(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { json: { type: "boolean", default: false } },
  });
  const cfg = loadConfig();
  delete cfg.token;
  delete cfg.handle;
  delete cfg.did;
  delete cfg.capabilities;
  saveConfig(cfg);
  if (wantsJson(values.json)) {
    printJson({ ok: true });
  } else {
    process.stdout.write("Signed out.\n");
  }
  return 0;
}
