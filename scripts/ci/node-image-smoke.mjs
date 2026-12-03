import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// Uses only a disposable container layer, with no host ports or mounts.
const [app, image] = process.argv.slice(2);
const configs = {
  auth: {
    port: 3000,
    env: [
      "ORGANIZATION_ID=fixture-org",
      "LORE_PROJECT_ID=fixture-project",
      "LORE_CLIENT_ID=fixture-client",
      "PUBLIC_ORIGIN=http://127.0.0.1:3000",
    ],
    paths: [
      ["/healthz", 200],
      ["/login", 200],
    ],
  },
};
assert.ok(
  configs[app] && image,
  "Usage: node scripts/ci/node-image-smoke.mjs APP IMAGE",
);
const config = configs[app];
const docker = (...args) => {
  const output = execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 120_000,
  });
  if (args[0] === "exec" || args.includes(runtimeCheck))
    process.stdout.write(output);
  return output;
};
const runtimeCheck = `
const assert = require('node:assert/strict');
assert.equal(process.versions.node.split('.')[0], '26');
assert.equal(process.config.variables.v8_enable_pointer_compression, 1);
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE smoke(value TEXT); INSERT INTO smoke VALUES ('compressed')");
assert.equal(db.prepare('SELECT value FROM smoke').get().value, 'compressed');
db.close();
console.log(JSON.stringify({node: process.version, compression: process.config.variables.v8_enable_pointer_compression, uid: process.getuid()}));
assert.notEqual(process.getuid(), 0);
`;
// Fail before startup when a standard Node image accidentally gets selected.
docker("run", "--rm", "--network", "none", image, "node", "-e", runtimeCheck);
const id = docker(
  "run",
  "-d",
  "--network",
  "none",
  ...config.env.flatMap((value) => ["-e", value]),
  image,
).trim();
try {
  const requestCheck = `
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
const paths = ${JSON.stringify(config.paths)};
for (const [path, status, headers = {}, method = 'GET', sha256] of paths) {
  let response;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      response = await new Promise((resolve, reject) => {
        const req = request('http://127.0.0.1:${config.port}' + path, {headers, method}, async res => {
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          resolve({status: res.statusCode, body: Buffer.concat(chunks)});
        });
        req.on('error', reject);
        req.end();
      });
      break;
    } catch (error) { if (attempt === 59) throw error; await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  assert.equal(response.status, status, path + ': ' + response.body.toString());
  if (sha256) assert.equal(createHash('sha256').update(response.body).digest('hex'), sha256, path);
  console.log(method + ' ' + path + ' ' + status);
}
`;
  docker("exec", id, "node", "--input-type=module", "-e", requestCheck);
  console.log(`${app}: runtime, startup and request checks passed`);
} catch (error) {
  console.error(docker("logs", id));
  throw error;
} finally {
  docker("rm", "-f", id);
}
