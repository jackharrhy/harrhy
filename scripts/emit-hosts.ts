import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  BOWRING_HOST,
  EDGE_PEERS,
  NEWPORT_HOST,
  emitHostdCapnpFor,
  emitHostdUnitFor,
  emitNodeExporterDefaultsFor,
  emitWorkerdUnit,
} from "../packages/host/src/hosts.ts";

const repoRoot = resolve(import.meta.dirname, "..");

const outputs: ReadonlyArray<readonly [string, string]> = [
  [
    "apps/hostd/hostd.gen.capnp",
    emitHostdCapnpFor(BOWRING_HOST, EDGE_PEERS, {
      withCaddy: true,
      withData: true,
    }),
  ],
  [
    "apps/hostd/hostd-newport.gen.capnp",
    emitHostdCapnpFor(NEWPORT_HOST, [], {
      withCaddy: false,
      withData: false,
    }),
  ],
  [
    "infra/hosts/bowring/systemd/harrhy-hostd.service",
    emitHostdUnitFor("hostd.gen.capnp", { withCaddy: true }),
  ],
  [
    "infra/hosts/newport/systemd/harrhy-hostd.service",
    emitHostdUnitFor("hostd-newport.gen.capnp", { withCaddy: false }),
  ],
  [
    "infra/hosts/bowring/systemd/harrhy-hub.service",
    emitWorkerdUnit("hub", "Harrhy Hub", 4200),
  ],
  [
    "infra/hosts/bowring/systemd/harrhy-infra.service",
    emitWorkerdUnit("infra", "Harrhy Infra", 4220),
  ],
  [
    "infra/hosts/bowring/node-exporter.gen.env",
    emitNodeExporterDefaultsFor(BOWRING_HOST),
  ],
  [
    "infra/hosts/newport/node-exporter.gen.env",
    emitNodeExporterDefaultsFor(NEWPORT_HOST),
  ],
];

for (const [relPath, content] of outputs) {
  const fullPath = resolve(repoRoot, relPath);
  writeFileSync(fullPath, content, "utf8");
  console.log(`Emitted ${relPath}`);
}
