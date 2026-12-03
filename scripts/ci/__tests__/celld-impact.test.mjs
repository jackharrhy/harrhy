import assert from "node:assert/strict";
import { test } from "node:test";
import { selectPublishedApps } from "../publish-impact.mjs";

const fleet = ["ref", "world"];

test("canonical artifact changes publish only Dockerfiles consuming Celld", () => {
  const apps = [...fleet, "auth"];
  const manifests = new Map([
    ["", { name: "root" }],
    ...apps.map((app) => [`apps/${app}`, { name: app }]),
  ]);
  assert.deepEqual(
    selectPublishedApps({
      apps,
      paths: ["celld.json"],
      beforeManifests: manifests,
      afterManifests: manifests,
      dockerfiles: Object.fromEntries(
        fleet.map((app) => [app, "ARG CELLD_IMAGE=example"]),
      ),
    }),
    fleet,
  );
});
