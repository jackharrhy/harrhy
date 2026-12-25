import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { connect as netConnect } from "node:net";
import { resolve } from "node:path";

/**
 * Shared local-dev live-reload runner for Cloudflare Workers (`wrangler dev`).
 *
 * Usage:
 *   node ../../scripts/dev-reload.mjs --port 4200 -- wrangler dev ...
 *
 * 1. Runs an initial `pnpm run build`.
 * 2. Spawns `wrangler dev` on an internal loopback port (`port + 10000`).
 * 3. Serves a transparent HTTP + WebSocket proxy on `127.0.0.1:<port>` that
 *    preserves `Host` headers, exposes `/__dev/reload` (SSE), and injects a
 *    tiny auto-reload script into `text/html` responses.
 * 4. Watches `src/`, `public/`, and monorepo `packages/` — on edit, rebuilds
 *    via `pnpm run build`, waits briefly for `wrangler dev` to reload `dist/`,
 *    and pushes a reload event to all connected browser tabs.
 */

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
const flagArgs = sep === -1 ? argv : argv.slice(0, sep);
const cmdArgs = sep === -1 ? [] : argv.slice(sep + 1);

let publicPort = 4200;
const extraWatchDirs = [];
for (let i = 0; i < flagArgs.length; i++) {
  if (flagArgs[i] === "--port" && flagArgs[i + 1]) {
    publicPort = Number(flagArgs[++i]);
  } else if (flagArgs[i] === "--watch" && flagArgs[i + 1]) {
    extraWatchDirs.push(resolve(process.cwd(), flagArgs[++i]));
  }
}

if (cmdArgs.length === 0) {
  console.error("Usage: dev-reload.mjs --port <port> -- <wrangler command...>");
  process.exit(1);
}

const internalPort = publicPort + 10000;
const appDir = process.cwd();
const repoRoot = resolve(import.meta.dirname, "..");

const RELOAD_SNIPPET = `<script>(()=>{let r=false;const c=()=>{const e=new EventSource("/__dev/reload");e.onopen=()=>{if(r)location.reload()};e.onmessage=()=>location.reload();e.onerror=()=>{r=true;e.close();setTimeout(c,800)}};c()})();</script>`;

/** @type {Set<import("node:http").ServerResponse>} */
const sseClients = new Set();

function broadcastReload() {
  for (const res of sseClients) {
    try {
      res.write(`data: reload\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

function runBuild() {
  return new Promise((resolveBuild, rejectBuild) => {
    const child = spawn("pnpm", ["run", "build"], {
      cwd: appDir,
      stdio: "inherit",
      env: process.env,
    });
    child.once("exit", (code) => {
      if (code === 0) resolveBuild();
      else rejectBuild(new Error(`build exited with code ${code}`));
    });
    child.once("error", rejectBuild);
  });
}

function waitForUpstream(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((accept, reject) => {
    const attempt = () => {
      const sock = netConnect({ host: "127.0.0.1", port: internalPort });
      sock.once("connect", () => {
        sock.destroy();
        accept();
      });
      sock.once("error", () => {
        sock.destroy();
        if (Date.now() > deadline) {
          reject(
            new Error(`Timed out waiting for upstream on :${internalPort}`),
          );
        } else {
          setTimeout(attempt, 150);
        }
      });
    };
    attempt();
  });
}

// Initial build before booting wrangler dev.
await runBuild();

// Inject internal --port into the wrangler command.
const wranglerCmd = cmdArgs[0];
const wranglerArgs = [
  ...cmdArgs.slice(1),
  "--ip",
  "127.0.0.1",
  "--port",
  String(internalPort),
];

const wrangler = spawn(wranglerCmd, wranglerArgs, {
  cwd: appDir,
  stdio: "inherit",
  env: process.env,
});

wrangler.once("exit", (code) => {
  if (!stopping) {
    console.error(`[dev-reload] upstream exited with code ${code ?? 1}`);
    process.exit(code ?? 1);
  }
});

let stopping = false;
let rebuilding = false;
let rebuildQueued = false;

async function triggerRebuild(changedPath) {
  rebuildQueued = true;
  if (rebuilding || stopping) return;
  rebuilding = true;
  // `stopping` is flipped by the signal handler while this loop awaits.
  // oxlint-disable-next-line eslint/no-unmodified-loop-condition
  while (rebuildQueued && !stopping) {
    rebuildQueued = false;
    const t0 = Date.now();
    console.log(
      `[dev-reload] change detected (${changedPath}) — rebuilding...`,
    );
    try {
      await runBuild();
      // Give wrangler dev a brief moment to hot-swap the updated dist/ bundle.
      await new Promise((r) => setTimeout(r, 350));
      console.log(
        `[dev-reload] rebuilt in ${Date.now() - t0}ms — reloading ${sseClients.size} tab(s)`,
      );
      broadcastReload();
    } catch (err) {
      console.error("[dev-reload] rebuild failed:", err?.message ?? err);
    }
  }
  rebuilding = false;
}

const server = createServer((req, res) => {
  if (req.url === "/__dev/reload") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });
    res.write(": connected\n\n");
    sseClients.add(res);
    const keepalive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepalive);
        sseClients.delete(res);
      }
    }, 20_000);
    req.once("close", () => {
      clearInterval(keepalive);
      sseClients.delete(res);
    });
    return;
  }

  const headers = { ...req.headers };
  // Disable upstream compression so we can cleanly inject the live-reload snippet on HTML.
  delete headers["accept-encoding"];

  const proxyReq = httpRequest(
    {
      host: "127.0.0.1",
      port: internalPort,
      method: req.method,
      path: req.url,
      headers,
    },
    (proxyRes) => {
      const contentType = proxyRes.headers["content-type"] ?? "";
      const isHtml =
        contentType.includes("text/html") &&
        req.method !== "HEAD" &&
        proxyRes.statusCode !== 204 &&
        proxyRes.statusCode !== 304;

      if (!isHtml) {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
        return;
      }

      const chunks = [];
      proxyRes.on("data", (chunk) => chunks.push(chunk));
      proxyRes.on("end", () => {
        let html = Buffer.concat(chunks).toString("utf8");
        if (html.includes("</body>")) {
          html = html.replace("</body>", `${RELOAD_SNIPPET}</body>`);
        } else {
          html += RELOAD_SNIPPET;
        }
        const outHeaders = { ...proxyRes.headers };
        delete outHeaders["content-length"];
        delete outHeaders["content-encoding"];
        res.writeHead(proxyRes.statusCode ?? 200, outHeaders);
        res.end(html);
      });
    },
  );

  proxyReq.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Dev server is restarting...");
    }
  });

  req.pipe(proxyReq);
});

// Forward WebSocket upgrades transparently (Yjs, Orbit Cap'n Web, etc.).
server.on("upgrade", (req, socket, head) => {
  const upstream = netConnect(internalPort, "127.0.0.1", () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    raw += "\r\n";
    upstream.write(raw);
    if (head.length > 0) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

await waitForUpstream();
server.listen(publicPort, "127.0.0.1", () => {
  console.log(
    `[dev-reload] Live-reload proxy ready on http://127.0.0.1:${publicPort} -> :${internalPort}`,
  );
});

const watchTargets = [
  resolve(appDir, "src"),
  resolve(appDir, "public"),
  resolve(repoRoot, "packages"),
  ...extraWatchDirs,
];

let debounceTimer = null;
const watchers = [];
for (const dir of watchTargets) {
  try {
    const w = watch(dir, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      const normalized = filename.replaceAll("\\", "/");
      if (
        normalized.includes("node_modules/") ||
        normalized.includes("__tests__/") ||
        normalized.includes("dist/") ||
        normalized.endsWith(".md")
      ) {
        return;
      }
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => void triggerRebuild(normalized), 150);
    });
    watchers.push(w);
  } catch {
    // Directory may not exist for every app (e.g. public/).
  }
}

function shutdown() {
  stopping = true;
  clearTimeout(debounceTimer);
  for (const w of watchers) w.close();
  for (const res of sseClients) res.end();
  sseClients.clear();
  wrangler.kill("SIGTERM");
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
