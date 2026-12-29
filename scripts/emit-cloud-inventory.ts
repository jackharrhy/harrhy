import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

interface CloudflareDnsRecordSpec {
  readonly key: string;
  readonly zone: string;
  readonly name: string;
  readonly type: string;
  readonly content: string;
  readonly priority?: number;
  readonly ttl: number;
  readonly proxied?: boolean;
}

interface AwsAccountSpec {
  readonly id: string;
  readonly name: string;
  readonly profile: string;
  readonly role: string;
}

interface AwsStackSpec {
  readonly dir: string;
  readonly project: string;
  readonly stack: string;
  readonly accountId: string;
  readonly description: string;
  readonly resources: ReadonlyArray<{
    readonly type: string;
    readonly name: string;
  }>;
}

function parseTfVariables(source: string): Map<string, string> {
  const vars = new Map<string, string>();
  const varRe = /variable\s+"([a-zA-Z0-9_]+)"\s*\{([\s\S]*?)\n\}/g;
  let m: RegExpExecArray | null;
  while ((m = varRe.exec(source)) !== null) {
    const name = m[1];
    const body = m[2];
    const def = body.match(/default\s*=\s*"((?:\\.|[^"\\])*)"/)?.[1];
    if (def !== undefined) {
      vars.set(name, def.replace(/\\"/g, '"'));
    }
  }
  return vars;
}

function parseTfStringSet(source: string, localName: string): string[] {
  const re = new RegExp(`${localName}\\s*=\\s*toset\\(\\[([\\s\\S]*?)\\]\\)`);
  const match = source.match(re);
  if (!match) return [];
  return Array.from(match[1].matchAll(/"([^"]+)"/g), (m) => m[1]).toSorted();
}

function parseCloudflareZones(source: string): string[] {
  return parseTfStringSet(source, "zones");
}

function resolveTfValue(
  raw: string,
  vars: ReadonlyMap<string, string>,
): string {
  if (!raw.startsWith("var.")) return raw;
  const varName = raw.slice("var.".length);
  const resolved = vars.get(varName);
  if (resolved === undefined) {
    throw new Error(
      `emit-cloud-inventory: unresolved Terraform variable reference "${raw}"`,
    );
  }
  return resolved;
}

function parseCloudflareRecords(
  source: string,
  vars: ReadonlyMap<string, string>,
): CloudflareDnsRecordSpec[] {
  const byKey = new Map<string, CloudflareDnsRecordSpec>();

  // 1. Expand `bowring_base_records` from `bowring_apex_and_wildcard_zones` + `bowring_apex_only_zones`
  const apexAndWildcard = parseTfStringSet(
    source,
    "bowring_apex_and_wildcard_zones",
  );
  const apexOnly = parseTfStringSet(source, "bowring_apex_only_zones");
  const allBowringZones = Array.from(
    new Set([...apexAndWildcard, ...apexOnly]),
  ).toSorted();

  const bowringIpv4 = resolveTfValue("var.bowring_ipv4", vars);
  const bowringIpv6 = resolveTfValue("var.bowring_ipv6", vars);

  for (const z of allBowringZones) {
    byKey.set(`${z}/@/A`, {
      key: `${z}/@/A`,
      zone: z,
      name: z,
      type: "A",
      content: bowringIpv4,
      ttl: 300,
    });
    byKey.set(`${z}/@/AAAA`, {
      key: `${z}/@/AAAA`,
      zone: z,
      name: z,
      type: "AAAA",
      content: bowringIpv6,
      ttl: 300,
    });
  }
  for (const z of apexAndWildcard) {
    byKey.set(`${z}/*/A`, {
      key: `${z}/*/A`,
      zone: z,
      name: `*.${z}`,
      type: "A",
      content: bowringIpv4,
      ttl: 300,
    });
    byKey.set(`${z}/*/AAAA`, {
      key: `${z}/*/AAAA`,
      zone: z,
      name: `*.${z}`,
      type: "AAAA",
      content: bowringIpv6,
      ttl: 300,
    });
  }

  // 2. Parse `extra_records` (overrides `bowring_base_records` on key collision, matching OpenTofu `merge()`)
  const blockRe = /"([^"]+)"\s*=\s*\{([\s\S]*?)\n\s*\}/g;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(source)) !== null) {
    const key = m[1];
    const body = m[2];
    const zone = body.match(/zone\s*=\s*"([^"]+)"/)?.[1];
    const name = body.match(/name\s*=\s*"([^"]+)"/)?.[1];
    const type = body.match(/type\s*=\s*"([^"]+)"/)?.[1];
    const contentRaw =
      body.match(/content\s*=\s*"((?:\\.|[^"\\])*)"/)?.[1] ??
      body.match(/content\s*=\s*(var\.[a-zA-Z0-9_]+)/)?.[1];
    const ttlRaw = body.match(/ttl\s*=\s*(\d+)/)?.[1];
    const priorityRaw = body.match(/priority\s*=\s*(\d+)/)?.[1];
    const proxiedRaw = body.match(/proxied\s*=\s*(true|false)/)?.[1];
    if (!zone || !name || !type || !contentRaw) continue;
    const content = resolveTfValue(contentRaw.replace(/\\"/g, '"'), vars);
    byKey.set(key, {
      key,
      zone,
      name,
      type,
      content,
      ...(priorityRaw ? { priority: Number(priorityRaw) } : {}),
      ttl: ttlRaw ? Number(ttlRaw) : 300,
      ...(proxiedRaw === "true" ? { proxied: true } : {}),
    });
  }

  return Array.from(byKey.values()).toSorted(
    (a, b) =>
      a.zone.localeCompare(b.zone) ||
      a.name.localeCompare(b.name) ||
      a.type.localeCompare(b.type) ||
      a.key.localeCompare(b.key),
  );
}

function parsePulumiResources(
  source: string,
): Array<{ type: string; name: string }> {
  const out: Array<{ type: string; name: string }> = [];
  const re = /new\s+(aws\.[a-zA-Z0-9_.]+)\(\s*["'`]([^"'`]+)["'`]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const type = m[1];
    const rawName = m[2];
    if (rawName === "owner-${name}") {
      const tupleBlock = source.match(
        /const\s+ownerAssignments\s*=\s*\(\s*\[([\s\S]*?)\]\s*as\s+const\s*\)/,
      )?.[1];
      const names = tupleBlock
        ? Array.from(tupleBlock.matchAll(/\[\s*"([^"]+)"\s*,/g), (t) => t[1])
        : ["management", "production", "sandbox"];
      for (const n of names) {
        out.push({ type, name: `owner-${n}` });
      }
      continue;
    }
    out.push({ type, name: rawName });
  }
  return out;
}

function parsePulumiYaml(source: string): {
  name: string;
  description: string;
} {
  return {
    name: source.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "",
    description: source.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "",
  };
}

const variablesTf = readFileSync(
  resolve(ROOT, "infra/cloudflare/variables.tf"),
  "utf8",
);
const zonesTf = readFileSync(
  resolve(ROOT, "infra/cloudflare/zones.tf"),
  "utf8",
);
const dnsTf = readFileSync(resolve(ROOT, "infra/cloudflare/dns.tf"), "utf8");
const cfVars = parseTfVariables(variablesTf);
const cfZones = parseCloudflareZones(zonesTf);
const cfRecords = parseCloudflareRecords(dnsTf, cfVars);

const foundationYaml = parsePulumiYaml(
  readFileSync(resolve(ROOT, "infra/aws/foundation/Pulumi.yaml"), "utf8"),
);
const foundationTs = readFileSync(
  resolve(ROOT, "infra/aws/foundation/index.ts"),
  "utf8",
);
const mailYaml = parsePulumiYaml(
  readFileSync(resolve(ROOT, "infra/aws/mail/Pulumi.yaml"), "utf8"),
);
const mailTs = readFileSync(resolve(ROOT, "infra/aws/mail/index.ts"), "utf8");

const awsAccounts: AwsAccountSpec[] = [
  {
    id: "047260868862",
    name: "jack-management",
    profile: "jack-admin",
    role: "AWS Organizations & Identity Center root",
  },
  {
    id: "714000190305",
    name: "jack-production",
    profile: "jack-prod",
    role: "Production canary (aws.harrhy.xyz Lambda)",
  },
  {
    id: "070786154596",
    name: "jack-sandbox",
    profile: "jack-sandbox",
    role: "Sandbox & ephemeral game servers",
  },
];

const awsStacks: AwsStackSpec[] = [
  {
    dir: "infra/aws/foundation",
    project: foundationYaml.name || "jack-foundation",
    stack: "management",
    accountId: "047260868862",
    description: foundationYaml.description,
    resources: parsePulumiResources(foundationTs),
  },
  {
    dir: "infra/aws/mail",
    project: mailYaml.name || "jack-mail",
    stack: "production",
    accountId: "714000190305",
    description: mailYaml.description,
    resources: parsePulumiResources(mailTs),
  },
];

const inventory = {
  cloudflare: {
    sourceDir: "infra/cloudflare",
    tool: "OpenTofu",
    zones: cfZones,
    dynamicRecords: ["home.jackharrhy.dev", "cheesetown.rocks"],
    records: cfRecords,
  },
  aws: {
    sourceDir: "infra/aws",
    tool: "Pulumi",
    region: "us-east-1",
    canaryUrl: "https://aws.harrhy.xyz/?format=json",
    accounts: awsAccounts,
    stacks: awsStacks,
  },
} as const;

const outPath = resolve(ROOT, "apps/infra/src/cloud-inventory.gen.ts");
const code = `// Generated by scripts/emit-cloud-inventory.ts from infra/cloudflare and infra/aws.
// Do not edit by hand; run \`mise run cloud\` to regenerate.

export interface CloudflareDnsRecordSpec {
  readonly key: string;
  readonly zone: string;
  readonly name: string;
  readonly type: string;
  readonly content: string;
  readonly priority?: number;
  readonly ttl: number;
  readonly proxied?: boolean;
}

export interface AwsAccountSpec {
  readonly id: string;
  readonly name: string;
  readonly profile: string;
  readonly role: string;
}

export interface AwsStackSpec {
  readonly dir: string;
  readonly project: string;
  readonly stack: string;
  readonly accountId: string;
  readonly description: string;
  readonly resources: ReadonlyArray<{
    readonly type: string;
    readonly name: string;
  }>;
}

export interface CloudInventorySpec {
  readonly cloudflare: {
    readonly sourceDir: string;
    readonly tool: string;
    readonly zones: readonly string[];
    readonly dynamicRecords: readonly string[];
    readonly records: readonly CloudflareDnsRecordSpec[];
  };
  readonly aws: {
    readonly sourceDir: string;
    readonly tool: string;
    readonly region: string;
    readonly canaryUrl: string;
    readonly accounts: readonly AwsAccountSpec[];
    readonly stacks: readonly AwsStackSpec[];
  };
}

export const CLOUD_INVENTORY: CloudInventorySpec = ${JSON.stringify(inventory, null, 2)};
`;

writeFileSync(outPath, code);
console.log(
  `emit-cloud-inventory: wrote ${cfZones.length} Cloudflare zones, ${cfRecords.length} DNS records, ${awsAccounts.length} AWS accounts, ${awsStacks.length} Pulumi stacks -> apps/infra/src/cloud-inventory.gen.ts`,
);
