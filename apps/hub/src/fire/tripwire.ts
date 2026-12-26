/**
 * Paths no hub site serves but scanners always try: upstream OWASP CRS
 * `restricted-files.data` + CrowdSec `sensitive_data.txt` fetched on FireOrb's
 * feed schedule, with local additions and safe-path exclusions spliced on top.
 * One stray request is forgiven; a few in quick succession is a scanner,
 * banned for a day.
 */

/** Built-in baseline & local splices always active even before the first feed fetch. */
const TRIPWIRE_LOCAL_EXTRAS: readonly string[] = [
  ".env",
  ".dev.vars",
  ".git",
  ".svn",
  ".hg",
  ".aws",
  ".ssh",
  ".pypirc",
  ".netrc",
  ".docker",
  ".npmrc",
  ".kube",
  ".terraform",
  ".htaccess",
  ".htpasswd",
  ".ds_store",
  ".vscode",
  "wp-admin",
  "wp-login.php",
  "wp-content",
  "wp-includes",
  "xmlrpc.php",
  "phpmyadmin",
  "pma",
  "cgi-bin",
  "_ignition",
  "actuator",
  "boaform",
  "hnap1",
  "vendor/phpunit/",
  "config.json",
  "config.yml",
  "config.yaml",
  "secrets.json",
  "secrets.yml",
  "backup.sql",
  "backup.sql.gz",
  "dump.sql",
  "database.sql",
];

/** Extensions never served by any hub site. */
const TRIPWIRE_EXT_RE = /\.(?:php\d?|phtml|asp|aspx|jsp|cgi)(?:$|[/?])/i;

/** Legitimate hub paths that must NEVER trigger a tripwire, whatever an upstream feed lists. */
const TRIPWIRE_ALLOW_PREFIXES: readonly string[] = [
  "/.well-known/",
  "/robots.txt",
  "/humans.txt",
  "/sitemap.xml",
  "/llms.txt",
  "/favicon",
  "/og.png",
  "/manifest.json",
  "/sw.js",
  "/calendar.ics",
  "/mcp",
  "/healthz",
];

export interface TripwireMatcher {
  /** Exact path segments or filenames (e.g. `.env`, `wp-login.php`, `config.json`). */
  readonly segments: ReadonlySet<string>;
  /** Multi-segment prefixes (e.g. `vendor/phpunit/`, `.aws/`). */
  readonly prefixes: readonly string[];
  /** File suffixes from CrowdSec/OWASP (e.g. `.sql`, `.sql.gz`, `.bak`). */
  readonly suffixes: readonly string[];
}

export function compileTripwireMatcher(
  feedEntries: readonly string[] = [],
): TripwireMatcher {
  const segments = new Set<string>();
  const prefixSet = new Set<string>();
  const suffixSet = new Set<string>();

  for (const raw of [...TRIPWIRE_LOCAL_EXTRAS, ...feedEntries]) {
    const entry = raw.trim().toLowerCase().replace(/^\/+/, "");
    if (!entry || entry.length < 3) continue;
    // Skip overly broad single-word names or binary extensions that collide with normal content/ArtBin archives
    if (
      entry === "admin" ||
      entry === "login" ||
      entry === "about" ||
      entry === "contact" ||
      entry === "api" ||
      entry === "test" ||
      entry === "logs" ||
      entry === "backup" ||
      entry === "config" ||
      entry === "proc" ||
      entry === "sys" ||
      entry === "package.json" ||
      entry === "composer.json" ||
      entry === ".exe" ||
      entry === ".dll" ||
      entry === ".bat"
    ) {
      continue;
    }
    if (entry.endsWith("/")) {
      prefixSet.add(entry);
      const bare = entry.slice(0, -1);
      if (
        bare &&
        !bare.includes("/") &&
        bare !== "proc" &&
        bare !== "sys" &&
        !bare.startsWith("@")
      ) {
        segments.add(bare);
      }
    } else if (entry.includes("/")) {
      prefixSet.add(entry);
    } else if (
      /^\.[a-z0-9]+(?:\.[a-z0-9]+)?$/.test(entry) &&
      !entry.startsWith(".env") &&
      !entry.startsWith(".git") &&
      !entry.startsWith(".ht") &&
      !entry.startsWith(".aws") &&
      !entry.startsWith(".ssh") &&
      !entry.startsWith(".py") &&
      !entry.startsWith(".net") &&
      !entry.startsWith(".doc") &&
      !entry.startsWith(".dev") &&
      !entry.startsWith(".npm") &&
      !entry.startsWith(".bash") &&
      !entry.startsWith(".zsh") &&
      !entry.startsWith(".ds") &&
      !entry.startsWith(".vs") &&
      !entry.startsWith(".kube") &&
      !entry.startsWith(".pg") &&
      !entry.startsWith(".my") &&
      !entry.startsWith(".svn") &&
      !entry.startsWith(".hg")
    ) {
      // Pure extension suffix like `.sql`, `.sql.gz`, `.bak`, `.swp`
      suffixSet.add(entry);
    } else {
      segments.add(entry);
    }
  }

  return {
    segments,
    prefixes: [...prefixSet],
    suffixes: [...suffixSet],
  };
}

const DEFAULT_MATCHER = compileTripwireMatcher();

export function isTripwirePath(
  pathname: string,
  compiled: TripwireMatcher = DEFAULT_MATCHER,
): boolean {
  const lower = pathname.toLowerCase();
  for (const allow of TRIPWIRE_ALLOW_PREFIXES) {
    if (lower === allow || lower.startsWith(allow)) return false;
  }
  if (TRIPWIRE_EXT_RE.test(lower)) return true;

  const trimmed = lower.replace(/^\/+/, "");
  if (!trimmed) return false;

  for (const prefix of compiled.prefixes) {
    if (
      trimmed === prefix ||
      (prefix.endsWith("/")
        ? trimmed.startsWith(prefix)
        : trimmed.startsWith(`${prefix}/`))
    ) {
      return true;
    }
  }

  const parts = trimmed.split("/");
  for (const part of parts) {
    if (!part) continue;
    if (compiled.segments.has(part)) return true;
    // Match `.env.*` variants (e.g. `.env.production`, `.env.local`, `.env.old`)
    if (part.startsWith(".env.")) return true;
  }

  const last = parts[parts.length - 1] ?? "";
  for (const suffix of compiled.suffixes) {
    if (last.endsWith(suffix) && last.length > suffix.length) return true;
  }

  return false;
}

export const TRIPWIRE_BAN_MS = 24 * 60 * 60_000;
export const TRIPWIRE_STRIKES = 3;
export const TRIPWIRE_WINDOW_MS = 5 * 60_000;
export const PROBE_404_THRESHOLD = 12;
export const PROBE_404_WINDOW_MS = 60_000;
