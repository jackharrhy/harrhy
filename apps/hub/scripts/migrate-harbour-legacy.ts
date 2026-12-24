/**
 * Reusable legacy Silicon Harbour -> `HarbourOrb` migration script.
 *
 * Supports two sources:
 *   1. `--api https://siliconharbour.dev` (default): paginates the live public API.
 *   2. `--sqlite /path/to/siliconharbour.db`: reads a local SQLite snapshot pulled from prod.
 *
 * Usage:
 *   node --import remix/node-tsx apps/hub/scripts/migrate-harbour-legacy.ts \
 *     --target /path/to/HarbourOrbObject.sqlite \
 *     [--api https://siliconharbour.dev | --sqlite ./siliconharbour.db] \
 *     [--actor did:plc:jack]
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createHarbourStore } from "../src/orbs/harbour-store.ts";

interface CliArgs {
  apiBase: string | null;
  sqlitePath: string | null;
  targetPath: string;
  actorDid: string;
}

interface LegacyCompany {
  id: number;
  slug: string;
  name: string;
  description?: string | null;
  website?: string | null;
  logo?: string | null;
  technl?: boolean | number | null;
  genesis?: boolean | number | null;
  bounce?: boolean | number | null;
}

interface LegacyGroup {
  slug: string;
  name: string;
  description?: string | null;
  website?: string | null;
  logo?: string | null;
}

interface LegacyEducation {
  slug: string;
  name: string;
  description?: string | null;
  website?: string | null;
  logo?: string | null;
}

interface LegacyPerson {
  slug: string;
  name: string;
  bio?: string | null;
  website?: string | null;
  avatar?: string | null;
}

interface LegacyProject {
  slug: string;
  name: string;
  description?: string | null;
  website?: string | null;
  url?: string | null;
  companySlug?: string | null;
}

interface LegacyTechnology {
  slug: string;
  name: string;
  category?: string | null;
  description?: string | null;
  website?: string | null;
  icon?: string | null;
  companySlugs?: string[];
}

interface LegacyJob {
  id?: number;
  slug?: string;
  title: string;
  companyName?: string | null;
  companySlug?: string | null;
  url?: string | null;
  workplaceType?: string | null;
  department?: string | null;
  isTechnical?: boolean | number | null;
  postedAt?: string | number | null;
  createdAt?: string | number | null;
}

interface LegacyEvent {
  slug: string;
  title: string;
  description?: string | null;
  organizer?: string | null;
  location?: string | null;
  link?: string | null;
  coverImage?: string | null;
  iconImage?: string | null;
  recurrenceRule?: string | null;
  recurrence?: {
    rule?: string | null;
    start?: string | number | null;
    defaultStartTime?: string | null;
    defaultEndTime?: string | null;
  } | null;
  dates?: Array<{
    startDate: string | number;
    endDate?: string | number | null;
  }>;
  createdAt?: string | number | null;
}

interface LegacyNews {
  slug: string;
  title: string;
  excerpt?: string | null;
  content?: string | null;
  coverImage?: string | null;
  type?: string | null;
  externalUrl?: string | null;
  url?: string | null;
  publishedAt?: string | number | null;
  createdAt?: string | number | null;
}

function findDefaultTargetSqlite(): string {
  const doDir = resolve(
    process.cwd(),
    ".wrangler/state/v3/do/harrhy-hub-HarbourOrbObject",
  );
  if (existsSync(doDir)) {
    const files = readdirSync(doDir).filter(
      (f) => f.endsWith(".sqlite") && f !== "metadata.sqlite",
    );
    if (files[0]) return join(doDir, files[0]);
  }
  throw new Error(
    "Could not auto-detect HarbourOrbObject .sqlite file. Pass --target <path>.",
  );
}

function parseArgs(argv: string[]): CliArgs {
  let apiBase: string | null = "https://siliconharbour.dev";
  let sqlitePath: string | null = null;
  let targetPath = "";
  let actorDid = process.env.ORBIT_HUB_OWNER_DID || "did:plc:jack";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--api" && next) {
      apiBase = next.replace(/\/+$/, "");
      sqlitePath = null;
      i += 1;
    } else if (arg === "--sqlite" && next) {
      sqlitePath = resolve(next);
      apiBase = null;
      i += 1;
    } else if (arg === "--target" && next) {
      targetPath = resolve(next);
      i += 1;
    } else if (arg === "--actor" && next) {
      actorDid = next;
      i += 1;
    }
  }

  return {
    apiBase,
    sqlitePath,
    targetPath: targetPath || findDefaultTargetSqlite(),
    actorDid,
  };
}

function toTimestampMs(val: string | number | null | undefined): number {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val < 10_000_000_000 ? val * 1000 : val;
  }
  if (typeof val === "string" && val.trim()) {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function resolveStJohnsClockMs(baseMs: number, hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return baseMs;
  const wantHour = Number(m[1]);
  const wantMinute = Number(m[2]);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/St_Johns",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(baseMs));
  const year = Number(parts.find((p) => p.type === "year")?.value ?? 2026);
  const month = Number(parts.find((p) => p.type === "month")?.value ?? 1) - 1;
  const day = Number(parts.find((p) => p.type === "day")?.value ?? 1);
  let guess = Date.UTC(year, month, day, wantHour + 3, wantMinute, 0, 0);
  for (let i = 0; i < 2; i += 1) {
    const check = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/St_Johns",
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(guess));
    const cy = Number(check.find((p) => p.type === "year")?.value ?? year);
    const cm =
      Number(check.find((p) => p.type === "month")?.value ?? month + 1) - 1;
    const cd = Number(check.find((p) => p.type === "day")?.value ?? day);
    const ch = Number(check.find((p) => p.type === "hour")?.value ?? 0) % 24;
    const cmin = Number(check.find((p) => p.type === "minute")?.value ?? 0);
    const actualWallUtc = Date.UTC(cy, cm, cd, ch, cmin, 0, 0);
    const targetWallUtc = Date.UTC(
      year,
      month,
      day,
      wantHour,
      wantMinute,
      0,
      0,
    );
    guess += targetWallUtc - actualWallUtc;
  }
  return guess;
}

function normalizeOrgKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019\u2032`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ");
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function normalizeImageUrl(
  raw: string | null | undefined,
  apiBase: string,
): string | null {
  if (!raw) return null;
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
  return `${apiBase}/images/${raw.replace(/^\/+/, "")}`;
}

async function fetchPaginated<T>(baseUrl: string, path: string): Promise<T[]> {
  const all: T[] = [];
  const limit = 100;
  let offset = 0;
  while (true) {
    const url = `${baseUrl}${path}?limit=${limit}&offset=${offset}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${url}: ${res.status}`);
    }
    const body = (await res.json()) as {
      data?: T[];
      pagination?: { hasMore?: boolean; total?: number };
    };
    const batch = body.data ?? [];
    all.push(...batch);
    if (!body.pagination?.hasMore || batch.length === 0) break;
    offset += batch.length;
  }
  return all;
}

function loadFromLegacySqlite(dbPath: string, imageBase: string) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const companies = db
      .prepare(
        `SELECT id, slug, name, description, website, logo, technl, genesis, bounce FROM companies WHERE visible = 1`,
      )
      .all() as unknown as LegacyCompany[];

    const groups = db
      .prepare(
        `SELECT slug, name, description, website, logo FROM groups WHERE visible = 1`,
      )
      .all() as unknown as LegacyGroup[];

    const education = db
      .prepare(
        `SELECT slug, name, description, website, logo FROM education WHERE visible = 1`,
      )
      .all() as unknown as LegacyEducation[];

    const people = db
      .prepare(
        `SELECT slug, name, bio, website, avatar FROM people WHERE visible = 1`,
      )
      .all() as unknown as LegacyPerson[];

    const projects = db
      .prepare(
        `SELECT p.slug, p.name, p.description, p.url, c.slug as companySlug
         FROM projects p LEFT JOIN companies c ON c.id = p.company_id`,
      )
      .all() as unknown as LegacyProject[];

    const jobs = db
      .prepare(
        `SELECT j.id, j.slug, j.title, c.name as companyName, c.slug as companySlug,
                j.url, j.workplace_type as workplaceType, j.department,
                j.is_technical as isTechnical,
                j.posted_at as postedAt, j.created_at as createdAt
         FROM jobs j LEFT JOIN companies c ON c.id = j.company_id
         WHERE j.status = 'active'`,
      )
      .all() as unknown as LegacyJob[];

    const rawEvents = db
      .prepare(
        `SELECT id, slug, title, description, organizer, location, link, cover_image as coverImage, icon_image as iconImage, recurrence_rule as recurrenceRule, created_at as createdAt
         FROM events`,
      )
      .all() as Array<{
      id: number;
      slug: string;
      title: string;
      description: string | null;
      organizer: string | null;
      location: string | null;
      link: string | null;
      coverImage: string | null;
      iconImage: string | null;
      recurrenceRule: string | null;
      createdAt: number | null;
    }>;

    const rawDates = db
      .prepare(
        `SELECT event_id as eventId, start_date as startDate, end_date as endDate
         FROM event_dates ORDER BY start_date ASC`,
      )
      .all() as Array<{
      eventId: number;
      startDate: number;
      endDate: number | null;
    }>;

    const datesByEvent = new Map<
      number,
      Array<{ startDate: number; endDate: number | null }>
    >();
    for (const d of rawDates) {
      const list = datesByEvent.get(d.eventId) ?? [];
      list.push({ startDate: d.startDate, endDate: d.endDate });
      datesByEvent.set(d.eventId, list);
    }

    const events: LegacyEvent[] = rawEvents.map((e) => ({
      slug: e.slug,
      title: e.title,
      description: e.description,
      organizer: e.organizer,
      location: e.location,
      link: e.link,
      coverImage: normalizeImageUrl(e.coverImage, imageBase),
      iconImage: normalizeImageUrl(e.iconImage, imageBase),
      recurrenceRule: e.recurrenceRule,
      dates: datesByEvent.get(e.id) ?? [],
      createdAt: e.createdAt,
    }));

    const news = db
      .prepare(
        `SELECT slug, title, excerpt, content, cover_image as coverImage, type, external_url as externalUrl, published_at as publishedAt, created_at as createdAt
         FROM news WHERE status = 'published'`,
      )
      .all() as unknown as LegacyNews[];

    let technologies: LegacyTechnology[] = [];
    try {
      technologies = db
        .prepare(
          `SELECT slug, name, category, description, website, icon FROM technologies`,
        )
        .all() as unknown as LegacyTechnology[];
    } catch {
      technologies = [];
    }

    return {
      companies: companies.map((c) => ({
        ...c,
        logo: normalizeImageUrl(c.logo, imageBase),
      })),
      groups: groups.map((g) => ({
        ...g,
        logo: normalizeImageUrl(g.logo, imageBase),
      })),
      education: education.map((e) => ({
        ...e,
        logo: normalizeImageUrl(e.logo, imageBase),
      })),
      people: people.map((p) => ({
        ...p,
        avatar: normalizeImageUrl(p.avatar, imageBase),
      })),
      projects,
      technologies: technologies.map((t) => ({
        ...t,
        icon: normalizeImageUrl(t.icon, imageBase),
      })),
      jobs,
      events,
      news,
    };
  } finally {
    db.close();
  }
}

async function loadFromApi(apiBase: string) {
  const [
    companies,
    groups,
    education,
    people,
    projects,
    technologies,
    jobs,
    events,
    news,
  ] = await Promise.all([
    fetchPaginated<LegacyCompany>(apiBase, "/api/companies"),
    fetchPaginated<LegacyGroup>(apiBase, "/api/groups"),
    fetchPaginated<LegacyEducation>(apiBase, "/api/education"),
    fetchPaginated<LegacyPerson>(apiBase, "/api/people"),
    fetchPaginated<LegacyProject>(apiBase, "/api/projects"),
    fetchPaginated<LegacyTechnology>(apiBase, "/api/technologies"),
    fetchPaginated<LegacyJob>(apiBase, "/api/jobs"),
    fetchPaginated<LegacyEvent>(apiBase, "/api/events"),
    fetchPaginated<LegacyNews>(apiBase, "/api/news"),
  ]);

  // Enrich each technology with its company slugs from /api/technologies/:slug
  const techQueue = [...technologies];
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      while (techQueue.length > 0) {
        const t = techQueue.pop()!;
        try {
          const res = await fetch(
            `${apiBase}/api/technologies/${encodeURIComponent(t.slug)}`,
            { headers: { "User-Agent": "harrhy-harbour-migrate" } },
          );
          if (res.ok) {
            const detail = (await res.json()) as {
              companies?: Array<{ slug?: string }>;
            };
            t.companySlugs = (detail.companies ?? [])
              .map((c) => c.slug?.trim().toLowerCase())
              .filter((s): s is string => Boolean(s));
          }
        } catch {
          // Non-fatal; leave empty
        }
      }
    }),
  );

  // Determine technical vs non-technical jobs from /jobs HTML (API omits isTechnical)
  try {
    const techRes = await fetch(`${apiBase}/jobs`, {
      headers: { "User-Agent": "harrhy-harbour-migrate" },
    });
    if (techRes.ok) {
      const html = await techRes.text();
      const technicalHrefs = new Set(
        Array.from(
          html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>[\s\S]*?<h3[^>]*>/g),
        ).map((m) => m[1]!.replaceAll("&amp;", "&")),
      );
      if (technicalHrefs.size > 0) {
        for (const j of jobs) {
          if (j.isTechnical === undefined || j.isTechnical === null) {
            const href = j.url || (j.slug ? `/jobs/${j.slug}` : "");
            j.isTechnical = Boolean(href && technicalHrefs.has(href));
          }
        }
      }
    }
  } catch {
    // Non-fatal: keep default technical=true if /jobs HTML is unreachable
  }

  return {
    companies,
    groups,
    education,
    people,
    projects,
    technologies,
    jobs,
    events,
    news,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const imageBase = args.apiBase ?? "https://siliconharbour.dev";

  console.log(
    args.sqlitePath
      ? `Loading legacy Silicon Harbour data from SQLite: ${args.sqlitePath}`
      : `Loading legacy Silicon Harbour data from live API: ${args.apiBase}`,
  );
  const data = args.sqlitePath
    ? loadFromLegacySqlite(args.sqlitePath, imageBase)
    : await loadFromApi(args.apiBase!);

  console.log(
    `Fetched: ${data.companies.length} companies, ${data.groups.length} groups, ${data.education.length} education, ${data.people.length} people, ${data.projects.length} projects, ${data.technologies.length} technologies, ${data.jobs.length} jobs, ${data.events.length} events, ${data.news.length} news`,
  );

  const rawDb = new DatabaseSync(args.targetPath);
  const sql = createNodeSqlStorage(rawDb);
  const store = await createHarbourStore(sql, {
    bootstrapSuperadminDids: [args.actorDid],
  });

  // 1. Canonical partner entities (uniformly modeled as entity_kind='partner')
  const partners = [
    {
      entity_id: "technl",
      entity_slug: "technl",
      entity_name: "techNL",
      entity_website: "https://technl.ca",
      entity_description:
        "Industry association for Newfoundland and Labrador's technology sector.",
    },
    {
      entity_id: "genesis",
      entity_slug: "genesis",
      entity_name: "Genesis",
      entity_website: "https://www.genesiscentre.ca",
      entity_description:
        "Newfoundland and Labrador's innovation hub for technology startups.",
    },
    {
      entity_id: "bounce",
      entity_slug: "bounce",
      entity_name: "Bounce Health Innovation",
      entity_website: "https://www.bounceinnovation.ca",
      entity_description:
        "Health innovation hub accelerating medical technology in Newfoundland and Labrador.",
    },
  ];
  const entityIdBySlug = new Map<string, string>();
  const entityIdByNameLower = new Map<string, string>();
  const entityLogoByNameLower = new Map<string, string>();
  const partnerSlugs = new Set<string>();

  for (const partner of partners) {
    await store.mutate("upsertEntity", args.actorDid, {
      ...partner,
      entity_kind: "partner",
    });
    entityIdBySlug.set(partner.entity_slug, partner.entity_id);
    entityIdByNameLower.set(
      partner.entity_name.toLowerCase(),
      partner.entity_id,
    );
    partnerSlugs.add(partner.entity_slug);
  }

  // 2. Companies + partner relations
  for (const c of data.companies) {
    const slug = c.slug.trim().toLowerCase();
    const entityId = entityIdBySlug.get(slug) ?? `company-${slug}`;
    await store.mutate("upsertEntity", args.actorDid, {
      entity_id: entityId,
      entity_slug: slug,
      entity_name: c.name,
      entity_kind: partnerSlugs.has(slug) ? "partner" : "company",
      entity_website: c.website ?? null,
      entity_description: c.description ?? null,
      entity_logo_r2_key: normalizeImageUrl(c.logo, imageBase),
    });
    const logoUrl = normalizeImageUrl(c.logo, imageBase);
    entityIdBySlug.set(slug, entityId);
    const companyKey = normalizeOrgKey(c.name);
    entityIdByNameLower.set(companyKey, entityId);
    if (logoUrl) entityLogoByNameLower.set(companyKey, logoUrl);

    if (c.technl) {
      await store.mutate("setEntityRelation", args.actorDid, {
        entity_id: entityId,
        related_entity_id: "technl",
        relation_kind: "member",
      });
    }
    if (c.genesis) {
      await store.mutate("setEntityRelation", args.actorDid, {
        entity_id: entityId,
        related_entity_id: "genesis",
        relation_kind: "member",
      });
    }
    if (c.bounce) {
      await store.mutate("setEntityRelation", args.actorDid, {
        entity_id: entityId,
        related_entity_id: "bounce",
        relation_kind: "member",
      });
    }
  }

  // 3. Groups
  for (const g of data.groups) {
    const slug = g.slug.trim().toLowerCase();
    const finalSlug = entityIdBySlug.has(slug) ? `${slug}-group` : slug;
    const entityId = `group-${slug}`;
    await store.mutate("upsertEntity", args.actorDid, {
      entity_id: entityId,
      entity_slug: finalSlug,
      entity_name: g.name,
      entity_kind: "group",
      entity_website: g.website ?? null,
      entity_description: g.description ?? null,
      entity_logo_r2_key: normalizeImageUrl(g.logo, imageBase),
    });
    const groupLogo = normalizeImageUrl(g.logo, imageBase);
    const groupKey = normalizeOrgKey(g.name);
    entityIdBySlug.set(finalSlug, entityId);
    entityIdByNameLower.set(groupKey, entityId);
    if (groupLogo) entityLogoByNameLower.set(groupKey, groupLogo);
  }

  // 4. Education
  for (const e of data.education) {
    const slug = e.slug.trim().toLowerCase();
    const finalSlug = entityIdBySlug.has(slug) ? `${slug}-edu` : slug;
    const entityId = `education-${slug}`;
    await store.mutate("upsertEntity", args.actorDid, {
      entity_id: entityId,
      entity_slug: finalSlug,
      entity_name: e.name,
      entity_kind: "education",
      entity_website: e.website ?? null,
      entity_description: e.description ?? null,
      entity_logo_r2_key: normalizeImageUrl(e.logo, imageBase),
    });
    const eduLogo = normalizeImageUrl(e.logo, imageBase);
    const eduKey = normalizeOrgKey(e.name);
    entityIdBySlug.set(finalSlug, entityId);
    entityIdByNameLower.set(eduKey, entityId);
    if (eduLogo) entityLogoByNameLower.set(eduKey, eduLogo);
  }

  // 5. People (unified as entity_kind='person')
  for (const p of data.people) {
    const slug = p.slug.trim().toLowerCase();
    const finalSlug = entityIdBySlug.has(slug) ? `${slug}-person` : slug;
    const entityId = `person-${slug}`;
    await store.mutate("upsertEntity", args.actorDid, {
      entity_id: entityId,
      entity_slug: finalSlug,
      entity_name: p.name,
      entity_kind: "person",
      entity_description: p.bio ?? null,
      entity_website: p.website ?? null,
      entity_logo_r2_key: normalizeImageUrl(p.avatar, imageBase),
    });
    entityIdBySlug.set(finalSlug, entityId);
  }

  // 6. Projects (unified as entity_kind='project' + built_by relation)
  for (const p of data.projects) {
    const slug = p.slug.trim().toLowerCase();
    const finalSlug = entityIdBySlug.has(slug) ? `${slug}-project` : slug;
    const entityId = `project-${slug}`;
    const ownerEntityId = p.companySlug
      ? (entityIdBySlug.get(p.companySlug.toLowerCase()) ?? null)
      : null;
    await store.mutate("upsertEntity", args.actorDid, {
      entity_id: entityId,
      entity_slug: finalSlug,
      entity_name: p.name,
      entity_kind: "project",
      entity_website: p.url ?? p.website ?? null,
      entity_description: p.description ?? null,
    });
    entityIdBySlug.set(finalSlug, entityId);
    if (ownerEntityId) {
      await store.mutate("setEntityRelation", args.actorDid, {
        entity_id: entityId,
        related_entity_id: ownerEntityId,
        relation_kind: "built_by",
      });
    }
  }

  // 6b. Technologies (unified as entity_kind='technology')
  for (const t of data.technologies) {
    const slug = t.slug.trim().toLowerCase();
    const finalSlug = entityIdBySlug.has(slug) ? `${slug}-tech` : slug;
    const entityId = `tech-${slug}`;
    await store.mutate("upsertEntity", args.actorDid, {
      entity_id: entityId,
      entity_slug: finalSlug,
      entity_name: t.name,
      entity_kind: "technology",
      entity_website: t.website ?? null,
      entity_description: t.description ?? null,
      entity_logo_r2_key: normalizeImageUrl(t.icon, imageBase),
    });
    if (t.category?.trim()) {
      await store.mutate("setEntityTags", args.actorDid, {
        entityKind: "entity",
        entityId,
        tagSlugs: [t.category.trim().toLowerCase()],
      });
    }
    for (const companySlug of t.companySlugs ?? []) {
      const companyEntityId = entityIdBySlug.get(companySlug);
      if (companyEntityId) {
        await store.mutate("setEntityRelation", args.actorDid, {
          entity_id: companyEntityId,
          related_entity_id: entityId,
          relation_kind: "uses_technology",
        });
      }
    }
    entityIdBySlug.set(finalSlug, entityId);
  }

  // 7. Jobs
  let jobsMigrated = 0;
  for (const j of data.jobs) {
    const companyName = j.companyName?.trim() || "Unknown Employer";
    let entityId =
      (j.companySlug
        ? entityIdBySlug.get(j.companySlug.toLowerCase())
        : undefined) ?? entityIdByNameLower.get(companyName.toLowerCase());
    if (!entityId) {
      const slug = slugify(companyName) || `employer-${jobsMigrated}`;
      entityId = `company-${slug}`;
      if (!entityIdBySlug.has(slug)) {
        await store.mutate("upsertEntity", args.actorDid, {
          entity_id: entityId,
          entity_slug: slug,
          entity_name: companyName,
          entity_kind: "company",
        });
        entityIdBySlug.set(slug, entityId);
        entityIdByNameLower.set(companyName.toLowerCase(), entityId);
      }
    }
    const jobId = j.slug
      ? `job-${j.slug.slice(0, 56)}`
      : `job-${j.id ?? jobsMigrated}`;
    await store.mutate("upsertJob", args.actorDid, {
      job_id: jobId,
      entity_id: entityId,
      job_title: j.title,
      job_url: j.url ?? null,
      workplace_type: j.workplaceType ?? null,
      department: j.department ?? null,
      job_status: "published",
      posted_at: toTimestampMs(j.postedAt ?? j.createdAt),
    });
    if (j.isTechnical === false || j.isTechnical === 0) {
      await store.mutate("setEntityTags", args.actorDid, {
        entityKind: "job",
        entityId: jobId,
        tagSlugs: ["non-technical"],
      });
    } else if (j.isTechnical === true || j.isTechnical === 1) {
      await store.mutate("setEntityTags", args.actorDid, {
        entityKind: "job",
        entityId: jobId,
        tagSlugs: [],
      });
    }
    jobsMigrated += 1;
  }

  // 8. Events
  for (const ev of data.events) {
    const slug = ev.slug.trim().toLowerCase();
    const orgKey = ev.organizer ? normalizeOrgKey(ev.organizer) : "";
    const organizerEntityId = orgKey
      ? (entityIdByNameLower.get(orgKey) ?? null)
      : null;
    const recurrenceRule = ev.recurrenceRule ?? ev.recurrence?.rule ?? null;
    const iconUrl =
      normalizeImageUrl(ev.iconImage, imageBase) ??
      (orgKey ? (entityLogoByNameLower.get(orgKey) ?? null) : null) ??
      entityLogoByNameLower.get(normalizeOrgKey(ev.title)) ??
      null;
    const firstDate = ev.dates?.[0];
    const anchorBaseMs = toTimestampMs(
      firstDate?.startDate ?? ev.recurrence?.start ?? ev.createdAt,
    );
    const startsAt =
      !firstDate && ev.recurrence?.defaultStartTime
        ? resolveStJohnsClockMs(anchorBaseMs, ev.recurrence.defaultStartTime)
        : anchorBaseMs;
    const endsAt = firstDate?.endDate
      ? toTimestampMs(firstDate.endDate)
      : !firstDate && ev.recurrence?.defaultEndTime
        ? resolveStJohnsClockMs(anchorBaseMs, ev.recurrence.defaultEndTime)
        : null;
    await store.mutate("upsertEvent", args.actorDid, {
      event_id: `event-${slug}`,
      event_slug: slug,
      organizer_entity_id: organizerEntityId,
      organizer_name: ev.organizer ?? null,
      event_title: ev.title,
      event_description: ev.description ?? null,
      event_location: ev.location ?? null,
      event_url: ev.link ?? null,
      cover_r2_key: normalizeImageUrl(ev.coverImage, imageBase),
      icon_r2_key: iconUrl,
      recurrence_rule: recurrenceRule,
      starts_at: startsAt,
      ends_at: endsAt,
      event_status: "published",
    });
  }

  // 9. News
  for (const n of data.news) {
    const slug = n.slug.trim().toLowerCase();
    const excerpt =
      n.excerpt?.trim() ||
      (n.content ? n.content.replace(/\s+/g, " ").trim().slice(0, 220) : null);
    await store.mutate("upsertNewsItem", args.actorDid, {
      news_id: `news-${slug}`,
      news_slug: slug,
      news_title: n.title,
      news_excerpt: excerpt,
      news_url: n.externalUrl ?? n.url ?? null,
      cover_r2_key: normalizeImageUrl(n.coverImage, imageBase),
      news_kind: n.type ?? "announcement",
      published_at: toTimestampMs(n.publishedAt ?? n.createdAt),
      news_status: "published",
    });
  }

  rawDb.close();
  console.log(
    `Migration complete into ${args.targetPath} (${jobsMigrated} jobs, ${data.companies.length} companies, ${data.events.length} events, ${data.news.length} news, ${data.people.length} people).`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
