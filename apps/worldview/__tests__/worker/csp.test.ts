import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://worldview.harrhy.xyz";

describe("Worldview HTML policy", () => {
  it.each(["/", "/viewer", "/editor", "/projects", "/new-map"])(
    "nonces %s without shared caching",
    async (path) => {
      const response = await SELF.fetch(origin + path);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const policy = response.headers.get("Content-Security-Policy") ?? "";
      const nonce = /script-src[^;]*'nonce-([^']+)'/.exec(policy)?.[1];
      expect(nonce).toBeTruthy();
      expect(policy).toContain("wss://worldview.harrhy.xyz");
      expect(await response.text()).toContain(`nonce="${nonce}"`);
    },
  );
});
