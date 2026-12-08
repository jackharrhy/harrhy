import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { Plugin } from "vite";

const execFileAsync = promisify(execFile);

/**
 * Dev-only Vite plugin that watches `formal/HarrhyFormal/*.lean` and re-runs
 * `mise run formal` on save. Updated `*.gen.ts` outputs then trigger normal
 * Vite HMR, and Lean proof/type errors surface in Vite's browser error overlay.
 */
export function harrhyFormalWatch(options?: { repoRoot?: string }): Plugin {
  return {
    name: "harrhy-formal-watch",
    apply: "serve",
    configureServer(server) {
      const repoRoot =
        options?.repoRoot ?? resolve(server.config.root, "../..");
      const formalDir = resolve(repoRoot, "formal/HarrhyFormal");
      server.watcher.add(formalDir);

      let running = false;
      let queued = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      async function rebuild(): Promise<void> {
        if (running) {
          queued = true;
          return;
        }
        running = true;
        const start = Date.now();
        try {
          await execFileAsync("mise", ["run", "formal"], {
            cwd: repoRoot,
            maxBuffer: 10 * 1024 * 1024,
          });
          server.config.logger.info(
            `[formal] Lean proofs verified & codegen updated in ${Date.now() - start}ms`,
          );
        } catch (err) {
          const stderr =
            err && typeof err === "object" && "stderr" in err
              ? String((err as { stderr?: unknown }).stderr ?? "")
              : "";
          const message =
            stderr.trim() ||
            (err instanceof Error ? err.message : "Lean formal build failed");
          server.config.logger.error(`[formal] ${message}`);
          server.ws.send({
            type: "error",
            err: { message: `[formal] ${message}`, stack: "" },
          });
        } finally {
          running = false;
          if (queued) {
            queued = false;
            void rebuild();
          }
        }
      }

      const onChange = (file: string) => {
        if (!file.startsWith(formalDir) || !file.endsWith(".lean")) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = undefined;
          void rebuild();
        }, 150);
      };

      server.watcher.on("change", onChange);
      server.watcher.on("add", onChange);
    },
  };
}
