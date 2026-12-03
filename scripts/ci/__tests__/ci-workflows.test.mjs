import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const ci = readFileSync(
  new URL("../../../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);

test("main push compares across failed and cancelled runs or has no baseline", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ci-baseline-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=CI", "-c", "user.email=ci@example.invalid", ...args],
      {
        cwd,
        encoding: "utf8",
      },
    ).trim();
  git("init", "-qb", "main");
  const commits = ["success", "failure", "cancelled", "current"].map(
    (status) => {
      writeFileSync(join(cwd, status), status);
      git("add", status);
      git("commit", "-qm", status);
      return git("rev-parse", "HEAD");
    },
  );
  const output = join(cwd, "output");
  const script = new URL("../main-baseline.sh", import.meta.url).pathname;
  function baseline(candidate, head = commits[3]) {
    writeFileSync(output, "");
    execFileSync(
      "bash",
      [
        "-c",
        `gh() { [[ "$2" == *'branch=main&event=push&status=success&per_page=1' ]] && echo "$CANDIDATE"; }; source "$1"`,
        "test",
        script,
      ],
      {
        cwd,
        env: {
          ...process.env,
          CANDIDATE: candidate,
          GITHUB_SHA: head,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: "example/repo",
        },
      },
    );
    return readFileSync(output, "utf8").trim();
  }
  const selected = baseline(commits[0]);
  assert.equal(selected, "sha=" + commits[0]);
  assert.deepEqual(
    git("diff", "--name-only", selected.slice(4), commits[3]).split("\n"),
    ["cancelled", "current", "failure"],
  );
  assert.equal(baseline(""), "");
  assert.equal(baseline(commits[3], commits[1]), "");
});

test("CI gate accepts only successful selected jobs and intentional skips", () => {
  const script = ci
    .split("\n  gate:")[1]
    .split("        run: |\n")[1]
    .replace(/^ {10}/gm, "");
  const gate = (results) =>
    spawnSync("bash", ["-e", "-c", script], {
      env: {
        ...process.env,
        RESULTS: JSON.stringify(results),
      },
    }).status;

  assert.equal(
    gate({
      select: { result: "success", outputs: { any: "true" } },
      check: { result: "success" },
      workflows: { result: "success" },
    }),
    0,
  );
  assert.equal(
    gate({
      select: { result: "success", outputs: { any: "false" } },
      check: { result: "skipped" },
      workflows: { result: "success" },
    }),
    0,
  );
  for (const invalid of [
    {
      select: { result: "success", outputs: { any: "true" } },
      check: { result: "skipped" },
      workflows: { result: "success" },
    },
    {
      select: { result: "success", outputs: { any: "false" } },
      check: { result: "failure" },
      workflows: { result: "success" },
    },
    {
      select: { result: "success", outputs: { any: "true" } },
      check: { result: "success" },
      workflows: { result: "failure" },
    },
    {
      select: { result: "success", outputs: {} },
      check: { result: "success" },
      workflows: { result: "success" },
    },
  ]) {
    assert.notEqual(gate(invalid), 0);
  }
});
