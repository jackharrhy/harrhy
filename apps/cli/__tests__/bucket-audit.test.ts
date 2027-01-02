import assert from "node:assert/strict";
import test from "node:test";
import { runBucket } from "../src/commands/bucket.ts";

test("harrhy bucket audit validates --grace-hours argument", async () => {
  let stderr = "";
  const code = await runBucket(["audit", "--grace-hours=-5"], {
    cfg: { authUrl: "https://auth.example", sessionToken: "tok" } as any,
    io: {
      stdout: () => {},
      stderr: (s) => {
        stderr += s;
      },
    },
  });
  assert.equal(code, 2);
  assert.match(stderr, /--grace-hours must be a non-negative number/);
});
