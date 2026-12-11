/**
 * GUIDE: Hub capability context (`createHubContext`) & `Redacted` secrets.
 *
 * Rules:
 * - Construct `createHubContext(env)` ONCE at the Worker `fetch` boundary.
 * - Pass narrow capabilities (`hub.sites`, `hub.plugins`, `hub.media`, `hub.auth`)
 *   instead of threading raw `HubEnv` through view/route helpers.
 * - `hub.sites.getViews(siteId)` and `hub.auth.readSession(req)` are memoized
 *   per request and never retain DO stubs across invocations.
 * - Keep `AsyncLocalStorage` strictly for `@harrhy/logger` (`currentLog()`).
 *   Never store `HubEnv`, auth sessions, or DO stubs in ALS.
 * - Wrap secrets with `redact()` and only unwrap at the exact call site via `reveal()`.
 */
import {
  createHubContext,
  redact,
  reveal,
  type HubContext,
} from "../apps/hub/src/context.ts";
import type { HubEnv } from "../apps/hub/src/env.ts";

export async function exampleWorkerEntry(
  request: Request,
  env: HubEnv,
): Promise<Response> {
  const hub: HubContext = createHubContext(env);

  // Repeated calls within one request hit the SiteOrb DO only once.
  const [views, plugins, session] = await Promise.all([
    hub.sites.getViews("jack"),
    hub.plugins.getEnabled("jack"),
    hub.auth.readSession(request),
  ]);

  // Secrets cannot leak into JSON/logs unless explicitly unwrapped with `reveal()`.
  const apiKey = redact("example-secret");
  const safeForLogs = String(apiKey); // "[REDACTED]"
  const rawSecret = reveal(hub.secrets.sessionSecret);

  return Response.json({
    pages: views.pages.length,
    plugins: plugins.length,
    signedIn: Boolean(session),
    safeForLogs,
    hasSecret: rawSecret.length > 0,
  });
}
