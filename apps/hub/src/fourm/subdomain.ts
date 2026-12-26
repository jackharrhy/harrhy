const FOURM_USER_SUBDOMAIN_RE =
  /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.4orm\.(?:harrhy\.xyz|harrhy\.localhost|localhost)$/i;

const FOURM_BASE_RE =
  /(?:^|\.)4orm\.(harrhy\.xyz|harrhy\.localhost|localhost)$/i;

export function toFourmSubdomain(username: string): string {
  return username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function extractFourmUserSubdomain(hostname: string): string | null {
  const match = FOURM_USER_SUBDOMAIN_RE.exec(hostname.trim());
  return match ? match[1]!.toLowerCase() : null;
}

export function buildFourmMainOrigin(url: URL): string {
  const match = FOURM_BASE_RE.exec(url.hostname);
  const port = url.port ? `:${url.port}` : "";
  if (match) {
    const base = match[1]!.toLowerCase();
    return `${url.protocol}//4orm.${base}${port}`;
  }
  return "https://4orm.harrhy.xyz";
}

export function buildFourmUserOrigin(url: URL, username: string): string {
  const mainOrigin = new URL(buildFourmMainOrigin(url));
  const sub = toFourmSubdomain(username);
  return `${mainOrigin.protocol}//${sub}.${mainOrigin.host}`;
}
