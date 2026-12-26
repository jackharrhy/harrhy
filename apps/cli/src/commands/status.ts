import { BASE_DOMAIN, BRANDS } from "@harrhy/orbit/brand";
import { printJson, printTable, wantsJson } from "../format.ts";

interface ServiceCheck {
  name: string;
  url: string;
  ok: boolean;
  status: number;
  ms: number;
  detail?: string;
}

const ENDPOINTS: ReadonlyArray<{ name: string; url: string }> = Object.entries(
  BRANDS,
)
  .filter(([, brand]) => Boolean(brand.healthPath))
  .map(([id, brand]) => {
    const host = brand.customDomain
      ? brand.customDomain
      : brand.subdomain
        ? `${brand.subdomain}.${BASE_DOMAIN}`
        : BASE_DOMAIN;
    const shortName = id.includes(":") ? id.split(":")[1]! : id;
    return {
      name: shortName === "jack" ? "garden" : shortName,
      url: `https://${host}${brand.healthPath}`,
    };
  });

async function probe(ep: { name: string; url: string }): Promise<ServiceCheck> {
  const start = performance.now();
  try {
    const res = await fetch(ep.url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    const ms = Math.round(performance.now() - start);
    const ok = res.status >= 200 && res.status < 400;
    let detail = "";
    if (ep.url.endsWith("/_health") && res.ok) {
      const body = (await res.json().catch(() => null)) as {
        version?: string;
      } | null;
      if (body?.version) detail = `v${body.version}`;
    } else if (ep.url.endsWith("/healthz") && res.ok) {
      const body = (await res.json().catch(() => null)) as {
        mode?: string;
      } | null;
      if (body?.mode) detail = `mode=${body.mode}`;
    }
    return { name: ep.name, url: ep.url, ok, status: res.status, ms, detail };
  } catch (err) {
    return {
      name: ep.name,
      url: ep.url,
      ok: false,
      status: 0,
      ms: Math.round(performance.now() - start),
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runStatus(opts: { json?: boolean }): Promise<number> {
  const results = await Promise.all(ENDPOINTS.map(probe));
  const allOk = results.every((r) => r.ok);
  if (wantsJson(opts.json)) {
    printJson({ ok: allOk, services: results });
  } else {
    printTable(
      ["SERVICE", "STATUS", "MS", "DETAIL", "URL"],
      results.map((r) => [
        r.name,
        r.ok ? `OK (${r.status})` : `ERR (${r.status})`,
        `${r.ms}ms`,
        r.detail ?? "",
        r.url,
      ]),
    );
  }
  return allOk ? 0 : 1;
}
