import { parseArgs } from "node:util";
import { getAuthUrl, getSessionToken, loadConfig } from "../config.ts";
import { printJson, printTable, truncate, wantsJson } from "../format.ts";

async function fireFetch(
  path: string,
  body?: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const cfg = loadConfig();
  const token = getSessionToken(cfg);
  if (!token) {
    process.stderr.write("Not signed in. Run `harrhy login`.\n");
    process.exit(3);
  }
  const res = await fetch(`${getAuthUrl(cfg)}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // keep raw text
  }
  return { ok: res.ok, status: res.status, data };
}

const ago = (ms: number | null) => {
  if (!ms) return "never";
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 0) {
    const f = -s;
    return f < 3600
      ? `in ${Math.round(f / 60)}m`
      : f < 172_800
        ? `in ${Math.round(f / 3600)}h`
        : `in ${Math.round(f / 86_400)}d`;
  }
  return s < 120
    ? `${s}s ago`
    : s < 7200
      ? `${Math.round(s / 60)}m ago`
      : s < 172_800
        ? `${Math.round(s / 3600)}h ago`
        : `${Math.round(s / 86_400)}d ago`;
};

interface FireStatus {
  version: number;
  modes: Record<string, string>;
  feeds: {
    id: string;
    label: string;
    entries: number;
    fetched_at: number | null;
    ok_at: number | null;
    error: string | null;
  }[];
  active_bans: number;
  allow: { cidr: string; note: string | null }[];
  hits: { day: string; rule: string; action: string; count: number }[];
}

interface FireBan {
  ip: string;
  reason: string;
  path: string | null;
  user_agent: string | null;
  hits: number;
  created_at: number;
  expires_at: number;
}

const out = (t: string) => process.stdout.write(t);

function need(v: string | undefined, what: string): v is string {
  if (v) return true;
  process.stderr.write(`Missing ${what}.\n\n${USAGE}`);
  return false;
}

function renderStatus(s: FireStatus): void {
  out(
    `Modes: feeds=${s.modes.feeds}  tripwire=${s.modes.tripwire}   Active bans: ${s.active_bans}   Rules v${s.version}\n\n`,
  );
  printTable(
    ["FEED", "ENTRIES", "LAST OK", "ERROR"],
    s.feeds.map((f) => [
      f.label,
      String(f.entries),
      ago(f.ok_at),
      truncate(f.error ?? "", 50),
    ]),
  );
  out("\n");
  const totals = new Map<string, number>();
  for (const h of s.hits) {
    const k = `${h.rule}\t${h.action}`;
    totals.set(k, (totals.get(k) ?? 0) + h.count);
  }
  const today = s.hits[0]?.day;
  if (totals.size === 0) out("No matches in this window.\n");
  else
    printTable(
      ["RULE", "ACTION", "TODAY", "WINDOW"],
      [...totals]
        .toSorted((a, b) => b[1] - a[1])
        .map(([k, n]) => {
          const [rule, action] = k.split("\t") as [string, string];
          const t = s.hits.find(
            (h) => h.day === today && h.rule === rule && h.action === action,
          );
          return [rule, action, String(t?.count ?? 0), String(n)];
        }),
    );
  if (s.allow.length) {
    out("\nAllow list:\n");
    for (const a of s.allow)
      out(`  ${a.cidr}${a.note ? `  (${a.note})` : ""}\n`);
  }
}

const USAGE = `Usage: harrhy fire <command> [options]

Commands:
  status   [--days 7] [--json]                Modes, feeds, ban count and matches
  bans     [--limit 50] [--json]              Active bans, newest first
  check    <ip> [--json]                      Every rule an address matches
  ban      <ip> [--days 1] [--reason R]       Ban an address (IPv6 bans its /64)
  unban    <ip>
  allow    <cidr> [--note N]                  Never block this range
  disallow <cidr>
  mode     <feeds|tripwire> <off|log|block>   log counts matches but lets them through
  refresh                                     Re-fetch the blocklist feeds now
`;

export async function runFire(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === "--help" || sub === "-h") {
    process.stdout.write(USAGE);
    return 0;
  }
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      days: { type: "string" },
      limit: { type: "string" },
      reason: { type: "string" },
      note: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  const [a1, a2] = positionals;

  let res: Awaited<ReturnType<typeof fireFetch>>;
  switch (sub) {
    case "status":
      res = await fireFetch(
        `/api/fire?days=${encodeURIComponent(values.days ?? "7")}`,
      );
      break;
    case "bans":
      res = await fireFetch(
        `/api/fire/bans?limit=${encodeURIComponent(values.limit ?? "50")}`,
      );
      break;
    case "check":
      if (!need(a1, "address")) return 2;
      res = await fireFetch(`/api/fire/check?ip=${encodeURIComponent(a1)}`);
      break;
    case "ban":
      if (!need(a1, "address")) return 2;
      res = await fireFetch("/api/fire/ban", {
        ip: a1,
        days: Number(values.days ?? 1),
        ...(values.reason ? { reason: values.reason } : {}),
      });
      break;
    case "unban":
      if (!need(a1, "address")) return 2;
      res = await fireFetch("/api/fire/unban", { ip: a1 });
      break;
    case "allow":
      if (!need(a1, "CIDR")) return 2;
      res = await fireFetch("/api/fire/allow", {
        cidr: a1,
        ...(values.note ? { note: values.note } : {}),
      });
      break;
    case "disallow":
      if (!need(a1, "CIDR")) return 2;
      res = await fireFetch("/api/fire/disallow", { cidr: a1 });
      break;
    case "mode":
      if (!need(a1, "layer") || !need(a2, "mode")) return 2;
      res = await fireFetch("/api/fire/mode", { layer: a1, mode: a2 });
      break;
    case "refresh":
      res = await fireFetch("/api/fire/refresh", {});
      break;
    default:
      process.stderr.write(`Unknown fire command: ${sub}\n\n${USAGE}`);
      return 2;
  }

  if (!res.ok) {
    const msg =
      (res.data as { error?: string })?.error ?? String(res.data).slice(0, 200);
    process.stderr.write(`Fire API error (${res.status}): ${msg}\n`);
    return 1;
  }
  if (wantsJson(values.json)) {
    printJson(res.data);
    return 0;
  }

  if (sub === "status") renderStatus(res.data as FireStatus);
  else if (sub === "bans") {
    const bans = res.data as FireBan[];
    if (!bans.length) process.stdout.write("No active bans.\n");
    else
      printTable(
        ["IP", "REASON", "HITS", "BANNED", "EXPIRES", "PATH", "USER AGENT"],
        bans.map((b) => [
          b.ip,
          b.reason,
          String(b.hits),
          ago(b.created_at),
          ago(b.expires_at),
          truncate(b.path ?? "", 28),
          truncate(b.user_agent ?? "", 40),
        ]),
      );
  } else if (sub === "check") {
    const c = res.data as {
      ip: string;
      allowed: boolean;
      banned: FireBan | null;
      feeds: string[];
    };
    const lines = [
      c.allowed ? "allowed (never blocked)" : null,
      c.banned
        ? `banned: ${c.banned.reason}, expires ${ago(c.banned.expires_at)}`
        : null,
      c.feeds.length ? `listed by: ${c.feeds.join(", ")}` : null,
    ].filter(Boolean);
    process.stdout.write(
      `${c.ip}: ${lines.length ? lines.join("; ") : "no rules match"}\n`,
    );
  } else if (sub === "refresh")
    renderStatus({ ...((await fireFetch("/api/fire")).data as FireStatus) });
  else if (sub === "unban" || sub === "disallow")
    process.stdout.write(
      (res.data as { removed: boolean }).removed
        ? "Removed.\n"
        : "Nothing to remove.\n",
    );
  else if (sub === "ban")
    process.stdout.write(
      (res.data as { banned: boolean }).banned
        ? "Banned.\n"
        : "Already banned; expiry extended.\n",
    );
  else process.stdout.write("Done.\n");
  return 0;
}
