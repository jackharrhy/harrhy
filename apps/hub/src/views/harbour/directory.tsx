import { formatCompactAge, formatRelativeAge } from "@harrhy/orbit/std";
import { Button, Input } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import {
  formatTechEvidenceTooltip,
  getBundledTechIconSrc,
  isTechEvidenceStale,
  type HarbourTechEvidence,
} from "../../shared/harbour-tech-icons.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
} from "../../orbs/harbour/store/index.ts";
import { EventTile } from "./events.tsx";
import {
  buildEntityLookup,
  cleanWikiText,
  DIRECTORY_CATEGORIES,
  entityDetailHref,
  formatShortDate,
  formatTechCategory,
  KIND_TO_DIRECTORY_CATEGORY,
  lookupEntityRef,
  normalizeExternalHref,
  resolveImageSrc,
  TECH_CATEGORY_META,
} from "./helpers.ts";
import {
  ExternalLinkIcon,
  HarbourPaginationBar,
  HarbourRichText,
  HarbourShell,
  OrgLogo,
  WorkplaceBadge,
  type HarbourPaginationInfo,
} from "./shell.tsx";
import {
  avatarImgStyles,
  cardStrongStyles,
  chipLinkStyles,
  clampTwoLinesStyles,
  directoryCardStyles,
  directoryGridStyles,
  directoryLogoBoxStyles,
  directoryTabActiveStyles,
  directoryTabBarStyles,
  directoryTabStyles,
  eventCardLinkStyles,
  footerLinkStyles,
  fourUpLogosStyles,
  jobRowLinkStyles,
  logoFallbackStyles,
  logoImgStyles,
  logoTileLinkStyles,
  pageTitleStyles,
  personCardStyles,
  primaryCtaButtonStyles,
  searchBarStyles,
  secondaryCtaButtonStyles,
  sectionHeadingStyles,
  techCardStyles,
  techChipCompactStyles,
  techChipMainLinkStyles,
  techChipSourceBtnStyles,
  techChipSplitWrapStyles,
  techGridStyles,
  techMiniLogoStyles,
  techMonogramStyles,
  truncateLineStyles,
  twoUpCardsStyles,
  videoCoverWrapStyles,
} from "./styles.ts";

export interface HarbourDirectoryPageProps {
  entities: readonly EnrichedHarbourEntity[];
  allEntities?: readonly EnrichedHarbourEntity[];
  techCompanies?: Record<string, readonly EnrichedHarbourEntity[]>;
  pagination?: HarbourPaginationInfo;
  filters: {
    kind?: string;
    affiliation?: string;
    q?: string;
  };
}

export function HarbourDirectoryPage(
  handle: Handle<HarbourDirectoryPageProps>,
) {
  return () => {
    const props = handle.props;
    const activeKind = props.filters.kind || "company";
    const activeCat =
      DIRECTORY_CATEGORIES.find((c) => c.kind === activeKind) ??
      DIRECTORY_CATEGORIES[0]!;
    const activeKindLabel = activeCat.label.toLowerCase();
    const activeBasePath = `/directory/${activeCat.slug}`;
    const lookup = buildEntityLookup(props.allEntities ?? props.entities);

    return (
      <HarbourShell
        title={`${activeCat.label} | Silicon Harbour Directory`}
        active="directory"
      >
        <div style="display:flex;flex-direction:column;gap:1.75rem">
          <div style="display:flex;flex-direction:column;gap:1rem">
            <div>
              <h1 mix={[pageTitleStyles]}>Directory</h1>
              <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
                Companies, groups, people, and projects in the tech community
              </p>
            </div>

            <nav
              aria-label="Directory categories"
              mix={[directoryTabBarStyles]}
            >
              {DIRECTORY_CATEGORIES.map((cat) => {
                const isActive = activeKind === cat.kind;
                return (
                  <a
                    key={cat.slug}
                    href={`/directory/${cat.slug}`}
                    aria-current={isActive ? "page" : undefined}
                    mix={[
                      directoryTabStyles,
                      isActive ? directoryTabActiveStyles : undefined,
                    ]}
                  >
                    {cat.label}
                  </a>
                );
              })}
            </nav>
          </div>

          {activeKind !== "technology" &&
          (props.entities.length > 0 || Boolean(props.filters.q)) ? (
            <div style="display:flex;flex-direction:column;gap:0.5rem">
              <form
                method="get"
                action={activeBasePath}
                mix={[searchBarStyles]}
              >
                {props.filters.affiliation ? (
                  <input
                    type="hidden"
                    name="affiliation"
                    value={props.filters.affiliation}
                  />
                ) : null}
                <Input
                  name="q"
                  value={props.filters.q ?? ""}
                  placeholder={`Search ${activeKindLabel}...`}
                  style="flex:1 1 16rem"
                />
                <Button type="submit" variant="primary">
                  Search
                </Button>
                {props.filters.q ? (
                  <a href={activeBasePath} mix={[chipLinkStyles]}>
                    Clear
                  </a>
                ) : null}
              </form>
              {props.filters.q ? (
                <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                  {props.entities.length} result
                  {props.entities.length === 1 ? "" : "s"} for &ldquo;
                  {props.filters.q}&rdquo;
                </p>
              ) : null}
            </div>
          ) : null}

          <HarbourPaginationBar info={props.pagination} placement="top" />

          {activeKind === "technology" ? (
            (() => {
              const techCompanies = props.techCompanies ?? {};
              const activeTechs = props.entities.filter(
                (entity) => (techCompanies[entity.entity_id]?.length ?? 0) > 0,
              );
              const displayTechs =
                activeTechs.length > 0 ? activeTechs : props.entities;
              const byCategory = new Map<string, EnrichedHarbourEntity[]>();
              for (const entity of displayTechs) {
                const cat = entity.tags[0] || "specialized";
                const list = byCategory.get(cat) ?? [];
                list.push(entity);
                byCategory.set(cat, list);
              }
              const categories = Array.from(byCategory.entries()).toSorted(
                ([a], [b]) => {
                  const oa = TECH_CATEGORY_META[a]?.order ?? 50;
                  const ob = TECH_CATEGORY_META[b]?.order ?? 50;
                  return oa !== ob ? oa - ob : a.localeCompare(b);
                },
              );
              return categories.length > 0 ? (
                <div style="display:flex;flex-direction:column;gap:2rem">
                  <div style="display:flex;flex-direction:column;gap:0.35rem">
                    <p style="margin:0;color:var(--hui-muted);font-size:0.95rem">
                      Technologies used by companies in the local tech
                      ecosystem. Click on a technology to see which companies
                      use it.
                    </p>
                    <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                      {displayTechs.length} technologies tracked across{" "}
                      {categories.length} categories
                    </p>
                  </div>
                  {categories.map(([cat, list]) => {
                    const sortedTech = list.toSorted((a, b) => {
                      const ca = techCompanies[a.entity_id]?.length ?? 0;
                      const cb = techCompanies[b.entity_id]?.length ?? 0;
                      return cb !== ca
                        ? cb - ca
                        : a.entity_name.localeCompare(b.entity_name);
                    });
                    const multiCompany = sortedTech.filter(
                      (t) => (techCompanies[t.entity_id]?.length ?? 0) > 1,
                    );
                    const singleOrZero = sortedTech.filter(
                      (t) => (techCompanies[t.entity_id]?.length ?? 0) <= 1,
                    );
                    return (
                      <section
                        key={cat}
                        style="display:flex;flex-direction:column;gap:1rem"
                      >
                        <h2 style="margin:0;font-size:1.125rem;font-weight:600;border-bottom:1px solid var(--hui-border);padding-bottom:0.5rem">
                          {formatTechCategory(cat)}
                          <span style="margin-left:0.5rem;font-size:0.875rem;font-weight:400;color:var(--hui-muted)">
                            ({list.length})
                          </span>
                        </h2>

                        {multiCompany.length > 0 ? (
                          <div mix={[techGridStyles]}>
                            {multiCompany.map((tech) => {
                              const users = techCompanies[tech.entity_id] ?? [];
                              const techIcon =
                                resolveImageSrc(tech.entity_logo_r2_key) ??
                                getBundledTechIconSrc(tech.entity_slug);
                              const logos = users
                                .map((u) => ({
                                  id: u.entity_id,
                                  src: resolveImageSrc(u.entity_logo_r2_key),
                                }))
                                .filter((x) => Boolean(x.src))
                                .slice(0, 3);
                              return (
                                <a
                                  key={tech.entity_id}
                                  href={entityDetailHref(tech)}
                                  mix={[techCardStyles]}
                                >
                                  <div style="display:flex;align-items:center;gap:0.5rem;min-width:0">
                                    {techIcon ? (
                                      <img
                                        src={techIcon}
                                        alt=""
                                        loading="lazy"
                                        style="width:1.5rem;height:1.5rem;object-fit:contain;flex-shrink:0"
                                      />
                                    ) : (
                                      <div mix={[techMonogramStyles]}>
                                        {tech.entity_name
                                          .charAt(0)
                                          .toUpperCase()}
                                      </div>
                                    )}
                                    <span
                                      mix={[truncateLineStyles]}
                                      style="font-weight:500;font-size:0.9375rem"
                                    >
                                      {tech.entity_name}
                                    </span>
                                  </div>
                                  <div style="display:flex;align-items:center;gap:0.5rem">
                                    {logos.length > 0 ? (
                                      <div style="display:flex;gap:0.25rem">
                                        {logos.map((l) => (
                                          <img
                                            key={l.id}
                                            src={l.src!}
                                            alt=""
                                            loading="lazy"
                                            mix={[techMiniLogoStyles]}
                                          />
                                        ))}
                                      </div>
                                    ) : null}
                                    <span style="font-size:0.75rem;color:var(--hui-muted)">
                                      {users.length} companies
                                    </span>
                                  </div>
                                </a>
                              );
                            })}
                          </div>
                        ) : null}

                        {singleOrZero.length > 0 ? (
                          <div style="display:flex;flex-wrap:wrap;gap:0.375rem;align-items:center">
                            {singleOrZero.map((tech) => {
                              const techIcon =
                                resolveImageSrc(tech.entity_logo_r2_key) ??
                                getBundledTechIconSrc(tech.entity_slug);
                              return (
                                <a
                                  key={tech.entity_id}
                                  href={entityDetailHref(tech)}
                                  mix={[techChipCompactStyles]}
                                >
                                  {techIcon ? (
                                    <img
                                      src={techIcon}
                                      alt=""
                                      loading="lazy"
                                      style="width:0.875rem;height:0.875rem;object-fit:contain;flex-shrink:0"
                                    />
                                  ) : (
                                    <span style="width:0.875rem;height:0.875rem;display:inline-flex;align-items:center;justify-content:center;background:var(--hui-elevated);color:var(--hui-muted);font-size:0.55rem;font-weight:600">
                                      {tech.entity_name.charAt(0).toUpperCase()}
                                    </span>
                                  )}
                                  <span>{tech.entity_name}</span>
                                </a>
                              );
                            })}
                          </div>
                        ) : null}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <p style="margin:0;color:var(--hui-muted)">
                  {activeCat.emptyLabel}
                </p>
              );
            })()
          ) : activeKind === "person" ? (
            props.entities.length > 0 ? (
              <div mix={[directoryGridStyles]}>
                {props.entities.map((person) => {
                  const avatarSrc = resolveImageSrc(person.entity_logo_r2_key);
                  const subtitle = person.entity_description
                    ? cleanWikiText(person.entity_description)
                    : "";
                  return (
                    <a
                      key={person.entity_id}
                      href={entityDetailHref(person)}
                      mix={[personCardStyles]}
                    >
                      <div mix={[directoryLogoBoxStyles]}>
                        {avatarSrc ? (
                          <img
                            src={avatarSrc}
                            alt=""
                            loading="lazy"
                            mix={[avatarImgStyles]}
                          />
                        ) : (
                          <div
                            mix={[logoFallbackStyles]}
                            style="font-size:1.5rem"
                          >
                            {person.entity_name.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>
                      <div style="display:flex;flex-direction:column;gap:0.2rem;min-width:0;flex:1">
                        <h2 style="margin:0;font-weight:600;font-size:1rem;line-height:1.3">
                          {person.entity_name}
                        </h2>
                        {subtitle ? (
                          <p
                            mix={[truncateLineStyles]}
                            style="margin:0;font-size:0.8125rem;color:var(--hui-muted)"
                          >
                            {subtitle}
                          </p>
                        ) : null}
                      </div>
                    </a>
                  );
                })}
              </div>
            ) : (
              <p style="margin:0;color:var(--hui-muted)">
                {props.filters.q
                  ? "No people match your search."
                  : activeCat.emptyLabel}
              </p>
            )
          ) : props.entities.length > 0 ? (
            <div mix={[directoryGridStyles]}>
              {props.entities.map((entity) => {
                const logoSrc = resolveImageSrc(entity.entity_logo_r2_key);
                const excerpt = entity.entity_description
                  ? cleanWikiText(entity.entity_description)
                  : "";
                const ownerSlug = entity.affiliations[0];
                const ownerEntity = ownerSlug
                  ? lookupEntityRef(ownerSlug, lookup)
                  : undefined;

                if (activeKind === "product" || activeKind === "project") {
                  return (
                    <a
                      key={entity.entity_id}
                      href={entityDetailHref(entity)}
                      mix={[eventCardLinkStyles]}
                    >
                      <div
                        mix={[videoCoverWrapStyles]}
                        style="display:flex;align-items:center;justify-content:center"
                      >
                        {logoSrc ? (
                          <img
                            src={logoSrc}
                            alt=""
                            loading="lazy"
                            style="width:5rem;height:5rem;object-fit:contain"
                          />
                        ) : (
                          <span style="font-size:2.25rem;font-weight:700;color:color-mix(in oklab, var(--hui-border) 90%, transparent)">
                            {entity.entity_name.charAt(0).toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div style="padding:1rem;display:flex;flex-direction:column;gap:0.35rem">
                        <h2 style="margin:0;font-weight:600;font-size:1rem;line-height:1.3">
                          {entity.entity_name}
                        </h2>
                        {ownerEntity && activeKind === "product" ? (
                          <div style="font-size:0.75rem;color:var(--hui-muted)">
                            by {ownerEntity.entity_name}
                          </div>
                        ) : null}
                        {excerpt ? (
                          <p
                            mix={[clampTwoLinesStyles]}
                            style="margin:0;font-size:0.8125rem;color:var(--hui-muted);line-height:1.4"
                          >
                            {excerpt}
                          </p>
                        ) : null}
                      </div>
                    </a>
                  );
                }

                return (
                  <a
                    key={entity.entity_id}
                    href={entityDetailHref(entity)}
                    mix={[directoryCardStyles]}
                  >
                    <div mix={[directoryLogoBoxStyles]}>
                      {logoSrc ? (
                        <img
                          src={logoSrc}
                          alt=""
                          loading="lazy"
                          mix={[logoImgStyles]}
                        />
                      ) : (
                        <div
                          mix={[logoFallbackStyles]}
                          style="font-size:1.5rem"
                        >
                          {entity.entity_name.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div style="display:flex;flex-direction:column;gap:0.25rem;min-width:0">
                      <h2 style="margin:0;font-weight:600;font-size:1rem;line-height:1.3">
                        {entity.entity_name}
                      </h2>
                      {excerpt ? (
                        <p
                          mix={[clampTwoLinesStyles]}
                          style="margin:0;font-size:0.8125rem;color:var(--hui-muted);line-height:1.4"
                        >
                          {excerpt}
                        </p>
                      ) : null}
                    </div>
                  </a>
                );
              })}
            </div>
          ) : (
            <p style="margin:0;color:var(--hui-muted)">
              {props.filters.q
                ? `No ${activeKindLabel} match your search.`
                : activeCat.emptyLabel}
            </p>
          )}
          <HarbourPaginationBar info={props.pagination} />
        </div>
      </HarbourShell>
    );
  };
}

export interface HarbourEntityDetailPageProps {
  entity: EnrichedHarbourEntity;
  allEntities?: readonly EnrichedHarbourEntity[];
  jobs: readonly EnrichedHarbourJob[];
  events: readonly EnrichedHarbourEvent[];
  relatedCompanies?: readonly EnrichedHarbourEntity[];
  relatedProjects?: readonly EnrichedHarbourEntity[];
  companyTechnologies?: readonly EnrichedHarbourEntity[];
  techEvidenceById?: Record<
    string,
    { verified_at: number | null; evidence: HarbourTechEvidence | null }
  >;
  relatedPeople?: ReadonlyArray<{
    person: EnrichedHarbourEntity;
    role: string | null;
  }>;
}

export function HarbourEntityDetailPage(
  handle: Handle<HarbourEntityDetailPageProps>,
) {
  return () => {
    const props = handle.props;
    const { entity } = props;
    const lookup = buildEntityLookup(props.allEntities);
    const websiteHref = normalizeExternalHref(entity.entity_website);
    const isPerson = entity.entity_kind === "person";
    const isTech = entity.entity_kind === "technology";
    const isGroup = entity.entity_kind === "group";
    const backCategory = KIND_TO_DIRECTORY_CATEGORY[entity.entity_kind];
    const backHref = backCategory ? `/directory/${backCategory}` : "/directory";
    const backLabel = isTech
      ? "← Back to Technologies"
      : backCategory
        ? `← Back to ${DIRECTORY_CATEGORIES.find((c) => c.slug === backCategory)?.label ?? "Directory"}`
        : "← Back to Directory";

    // Group company technologies by category in production order
    const techByCategory: Array<[string, EnrichedHarbourEntity[]]> = [];
    if (props.companyTechnologies && props.companyTechnologies.length > 0) {
      const grouped = new Map<string, EnrichedHarbourEntity[]>();
      for (const tech of props.companyTechnologies) {
        const cat = tech.tags[0] || "specialized";
        const list = grouped.get(cat) ?? [];
        list.push(tech);
        grouped.set(cat, list);
      }
      techByCategory.push(
        ...Array.from(grouped.entries())
          .map(
            ([cat, list]) =>
              [
                cat,
                list.toSorted((a, b) =>
                  a.entity_name.localeCompare(b.entity_name),
                ),
              ] as [string, EnrichedHarbourEntity[]],
          )
          .toSorted(([a], [b]) => {
            const oa = TECH_CATEGORY_META[a]?.order ?? 50;
            const ob = TECH_CATEGORY_META[b]?.order ?? 50;
            return oa !== ob ? oa - ob : a.localeCompare(b);
          }),
      );
    }

    const affiliationLinks: Array<{
      slug: string;
      label: string;
      href: string;
      external: boolean;
    }> = [];

    const relatedCompanies = props.relatedCompanies ?? [];
    const relatedProjects = props.relatedProjects ?? [];
    const relatedPeople = props.relatedPeople ?? [];

    const techEvidenceById = props.techEvidenceById ?? {};
    const nowMs = Date.now();

    if (isTech) {
      const techCat = entity.tags[0]
        ? formatTechCategory(entity.tags[0])
        : "Technology";
      const techIcon =
        resolveImageSrc(entity.entity_logo_r2_key) ??
        getBundledTechIconSrc(entity.entity_slug);
      const sortedCompanies = relatedCompanies.toSorted((a, b) => {
        const staleA = isTechEvidenceStale(
          techEvidenceById[a.entity_id]?.verified_at,
          nowMs,
        );
        const staleB = isTechEvidenceStale(
          techEvidenceById[b.entity_id]?.verified_at,
          nowMs,
        );
        if (staleA !== staleB) return staleA ? 1 : -1;
        return a.entity_name.localeCompare(b.entity_name);
      });
      const staleCompanies = sortedCompanies.filter((c) =>
        isTechEvidenceStale(techEvidenceById[c.entity_id]?.verified_at, nowMs),
      );
      const hasStaleCompany = staleCompanies.length > 0;
      const allCompaniesStale =
        sortedCompanies.length > 0 &&
        staleCompanies.length === sortedCompanies.length;
      const newestStaleCompanyTs = allCompaniesStale
        ? Math.max(
            ...sortedCompanies.map(
              (c) => techEvidenceById[c.entity_id]?.verified_at ?? 0,
            ),
          )
        : null;
      const allCompaniesAgeLabel = newestStaleCompanyTs
        ? formatRelativeAge(newestStaleCompanyTs, nowMs)
        : null;
      return (
        <HarbourShell
          title={`${entity.entity_name} | Silicon Harbour`}
          active="directory"
        >
          <div style="max-width:56rem;margin:0 auto;display:flex;flex-direction:column;gap:2rem">
            <div style="display:flex;align-items:flex-start;gap:1rem">
              {techIcon ? (
                <img
                  src={techIcon}
                  alt=""
                  style="width:4rem;height:4rem;object-fit:contain;flex-shrink:0"
                />
              ) : (
                <div style="width:4rem;height:4rem;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:var(--hui-selected-surface);color:var(--hui-muted);font-size:1.5rem;font-weight:600">
                  {entity.entity_name.charAt(0).toUpperCase()}
                </div>
              )}
              <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:0.2rem">
                <h1 mix={[pageTitleStyles]} style="font-size:1.625rem">
                  {entity.entity_name}
                </h1>
                <p style="margin:0;color:var(--hui-muted);font-size:0.95rem">
                  {techCat}
                </p>
                {websiteHref ? (
                  <a
                    href={websiteHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    mix={[footerLinkStyles]}
                    style="font-size:0.875rem;align-self:flex-start;margin-top:0.15rem"
                  >
                    Official Website →
                  </a>
                ) : null}
              </div>
            </div>

            {entity.entity_description ? (
              <HarbourRichText
                raw={entity.entity_description}
                lookup={lookup}
              />
            ) : null}

            {sortedCompanies.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:0.75rem">
                <div>
                  <h2 mix={[sectionHeadingStyles]}>
                    Companies using {entity.entity_name}
                    <span style="margin-left:0.5rem;font-size:0.875rem;font-weight:400;color:var(--hui-muted)">
                      ({sortedCompanies.length})
                    </span>
                  </h2>
                  {allCompaniesStale ? (
                    <p style="margin:0.25rem 0 0;font-size:0.8rem;color:var(--hui-muted)">
                      All of these were last verified{" "}
                      {allCompaniesAgeLabel ?? "over 2 years ago"} and may be
                      outdated. Hover any company for its source.
                    </p>
                  ) : hasStaleCompany ? (
                    <p style="margin:0.25rem 0 0;font-size:0.8rem;color:var(--hui-muted)">
                      Hover a company to see its source job and last verified
                      date. Faded entries were last verified over 2 years ago.
                    </p>
                  ) : null}
                </div>
                <div mix={[fourUpLogosStyles]}>
                  {sortedCompanies.map((company) => {
                    const ev = techEvidenceById[company.entity_id];
                    const stale =
                      !allCompaniesStale &&
                      isTechEvidenceStale(ev?.verified_at, nowMs);
                    const age = formatCompactAge(ev?.verified_at, nowMs);
                    const tooltip = formatTechEvidenceTooltip(
                      ev?.verified_at,
                      ev?.evidence,
                      nowMs,
                    );
                    return (
                      <a
                        key={company.entity_id}
                        href={entityDetailHref(company)}
                        title={tooltip}
                        mix={[logoTileLinkStyles]}
                        style={
                          stale
                            ? "opacity:0.52;filter:grayscale(0.8);border-style:dashed"
                            : undefined
                        }
                      >
                        <OrgLogo
                          name={company.entity_name}
                          logo={company.entity_logo_r2_key}
                        />
                        <span style="font-size:0.875rem;text-align:center;line-height:1.3">
                          {company.entity_name}
                        </span>
                        {age ? (
                          <span style="font-size:0.7rem;color:var(--hui-muted);line-height:1">
                            {ev?.evidence?.sourceType === "job_posting"
                              ? `Job - ${age} ago`
                              : `${age} ago`}
                          </span>
                        ) : null}
                      </a>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {relatedProjects.length > 0 ? (
              <section style="display:flex;flex-direction:column;gap:1rem">
                <h2 mix={[sectionHeadingStyles]}>
                  Projects using {entity.entity_name}
                  <span style="margin-left:0.5rem;font-size:0.875rem;font-weight:400;color:var(--hui-muted)">
                    ({relatedProjects.length})
                  </span>
                </h2>
                <div mix={[fourUpLogosStyles]}>
                  {relatedProjects.map((project) => (
                    <a
                      key={project.entity_id}
                      href={entityDetailHref(project)}
                      mix={[logoTileLinkStyles]}
                    >
                      <OrgLogo
                        name={project.entity_name}
                        logo={project.entity_logo_r2_key}
                      />
                      <span style="font-size:0.875rem;text-align:center;line-height:1.3">
                        {project.entity_name}
                      </span>
                    </a>
                  ))}
                </div>
              </section>
            ) : null}

            {relatedCompanies.length === 0 && relatedProjects.length === 0 ? (
              <p style="margin:0;color:var(--hui-muted)">
                No companies or projects are currently listed as using{" "}
                {entity.entity_name}.
              </p>
            ) : null}

            <div style="padding-top:1rem;border-top:1px solid var(--hui-border)">
              <a href={backHref} mix={[footerLinkStyles]}>
                {backLabel}
              </a>
            </div>
          </div>
        </HarbourShell>
      );
    }

    const hasBacklinks =
      props.events.length > 0 ||
      relatedProjects.length > 0 ||
      relatedPeople.length > 0 ||
      relatedCompanies.length > 0;

    return (
      <HarbourShell
        title={`${entity.entity_name} | Silicon Harbour`}
        active="directory"
      >
        <div style="max-width:56rem;margin:0 auto;display:flex;flex-direction:column;gap:1.75rem">
          <div>
            <a
              href={backHref}
              mix={[footerLinkStyles]}
              style="font-size:0.875rem"
            >
              {backLabel}
            </a>
          </div>

          <article style="display:flex;flex-direction:column;gap:1.5rem">
            <div style="display:flex;align-items:flex-start;gap:1.25rem;flex-wrap:wrap">
              <OrgLogo
                name={entity.entity_name}
                logo={entity.entity_logo_r2_key}
                size={isPerson ? "avatar-lg" : "lg"}
                cover={isPerson}
              />
              <div style="flex:1;min-width:14rem;display:flex;flex-direction:column;gap:0.4rem">
                <h1 mix={[pageTitleStyles]}>{entity.entity_name}</h1>
                {isPerson && websiteHref ? (
                  <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.875rem">
                    <a
                      href={websiteHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      mix={[footerLinkStyles]}
                    >
                      Website
                    </a>
                  </div>
                ) : null}
              </div>
            </div>

            {entity.entity_description ? (
              <HarbourRichText
                raw={entity.entity_description}
                lookup={lookup}
              />
            ) : null}

            {!isPerson && (websiteHref || affiliationLinks.length > 0) ? (
              <div style="display:flex;flex-wrap:wrap;gap:0.75rem">
                {websiteHref ? (
                  <a
                    href={websiteHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    mix={[primaryCtaButtonStyles]}
                  >
                    <span>{isGroup ? "Visit Group" : "Visit Website"}</span>
                    <ExternalLinkIcon />
                  </a>
                ) : null}
                {affiliationLinks.map((aff) => (
                  <a
                    key={aff.slug}
                    href={aff.href}
                    target={aff.external ? "_blank" : undefined}
                    rel={aff.external ? "noopener noreferrer" : undefined}
                    mix={[secondaryCtaButtonStyles]}
                  >
                    <span>{aff.label}</span>
                    {aff.external ? <ExternalLinkIcon /> : null}
                  </a>
                ))}
              </div>
            ) : null}

            {/* Company Technologies Chips */}
            {techByCategory.length > 0
              ? (() => {
                  const allCompanyTechs = techByCategory.flatMap(([, t]) => t);
                  const staleTechs = allCompanyTechs.filter((t) =>
                    isTechEvidenceStale(
                      techEvidenceById[t.entity_id]?.verified_at,
                      nowMs,
                    ),
                  );
                  const hasAnyStale = staleTechs.length > 0;
                  const allTechsStale =
                    allCompanyTechs.length > 0 &&
                    staleTechs.length === allCompanyTechs.length;
                  const newestStaleTs = allTechsStale
                    ? Math.max(
                        ...allCompanyTechs.map(
                          (t) =>
                            techEvidenceById[t.entity_id]?.verified_at ?? 0,
                        ),
                      )
                    : null;
                  const allTechsAgeLabel = newestStaleTs
                    ? formatRelativeAge(newestStaleTs, nowMs)
                    : null;
                  return (
                    <section style="border-top:1px solid var(--hui-border);padding-top:1.5rem;display:flex;flex-direction:column;gap:0.85rem">
                      <div>
                        <h2 mix={[sectionHeadingStyles]}>Technologies</h2>
                        {allTechsStale ? (
                          <p style="margin:0.25rem 0 0;font-size:0.82rem;color:var(--hui-muted)">
                            These were all last verified{" "}
                            {allTechsAgeLabel ?? "over 2 years ago"} and may be
                            outdated. Hover any technology for its source.
                          </p>
                        ) : (
                          <p style="margin:0.2rem 0 0;font-size:0.8rem;color:var(--hui-muted)">
                            Hover a technology to see which job or source it
                            came from.
                            {hasAnyStale
                              ? " Faded entries were last verified over 2 years ago."
                              : ""}
                          </p>
                        )}
                      </div>
                      <div style="display:flex;flex-direction:column;gap:0.65rem">
                        {techByCategory.map(([cat, techs]) => {
                          const ordered = techs.toSorted((a, b) => {
                            const sa = isTechEvidenceStale(
                              techEvidenceById[a.entity_id]?.verified_at,
                              nowMs,
                            );
                            const sb = isTechEvidenceStale(
                              techEvidenceById[b.entity_id]?.verified_at,
                              nowMs,
                            );
                            if (sa !== sb) return sa ? 1 : -1;
                            return a.entity_name.localeCompare(b.entity_name);
                          });
                          return (
                            <div
                              key={cat}
                              style="display:flex;flex-wrap:wrap;align-items:center;gap:0.375rem"
                            >
                              <span style="font-size:0.78rem;font-weight:600;color:var(--hui-muted);min-width:7.25rem">
                                {formatTechCategory(cat)}
                              </span>
                              {ordered.map((tech) => {
                                const ev = techEvidenceById[tech.entity_id];
                                const fadeChip =
                                  !allTechsStale &&
                                  isTechEvidenceStale(ev?.verified_at, nowMs);
                                const age = formatCompactAge(
                                  ev?.verified_at,
                                  nowMs,
                                );
                                const tooltip = formatTechEvidenceTooltip(
                                  ev?.verified_at,
                                  ev?.evidence,
                                  nowMs,
                                );
                                const techIcon =
                                  resolveImageSrc(tech.entity_logo_r2_key) ??
                                  getBundledTechIconSrc(tech.entity_slug);
                                const sourceJobHref = normalizeExternalHref(
                                  ev?.evidence?.jobUrl,
                                );
                                const sourceBtnTitle = ev?.evidence?.jobTitle
                                  ? `View source job: "${ev.evidence.jobTitle}"`
                                  : "View source job posting";
                                const iconEl = techIcon ? (
                                  <img
                                    src={techIcon}
                                    alt=""
                                    loading="lazy"
                                    style={
                                      fadeChip
                                        ? "width:0.875rem;height:0.875rem;object-fit:contain;flex-shrink:0;filter:grayscale(1)"
                                        : "width:0.875rem;height:0.875rem;object-fit:contain;flex-shrink:0"
                                    }
                                  />
                                ) : null;
                                const ageEl =
                                  !allTechsStale && age ? (
                                    <span style="font-size:0.68rem;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                                      {age}
                                    </span>
                                  ) : null;

                                if (sourceJobHref) {
                                  return (
                                    <span
                                      key={tech.entity_id}
                                      mix={[techChipSplitWrapStyles]}
                                      style={
                                        fadeChip
                                          ? "opacity:0.52;border-style:dashed"
                                          : undefined
                                      }
                                    >
                                      <a
                                        href={entityDetailHref(tech)}
                                        title={tooltip}
                                        mix={[techChipMainLinkStyles]}
                                        style={
                                          fadeChip
                                            ? "color:var(--hui-muted)"
                                            : undefined
                                        }
                                      >
                                        {iconEl}
                                        <span>{tech.entity_name}</span>
                                        {ageEl}
                                      </a>
                                      <a
                                        href={sourceJobHref}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title={sourceBtnTitle}
                                        aria-label={`${sourceBtnTitle} (${tech.entity_name})`}
                                        mix={[techChipSourceBtnStyles]}
                                      >
                                        <svg
                                          width="12"
                                          height="12"
                                          viewBox="0 0 24 24"
                                          fill="none"
                                          stroke="currentColor"
                                          stroke-width="2"
                                          stroke-linecap="round"
                                          stroke-linejoin="round"
                                          aria-hidden="true"
                                        >
                                          <circle cx="12" cy="12" r="10" />
                                          <path d="M12 16v-4" />
                                          <path d="M12 8h.01" />
                                        </svg>
                                      </a>
                                    </span>
                                  );
                                }

                                return (
                                  <a
                                    key={tech.entity_id}
                                    href={entityDetailHref(tech)}
                                    title={tooltip}
                                    mix={[techChipCompactStyles]}
                                    style={
                                      fadeChip
                                        ? "opacity:0.52;border-style:dashed;color:var(--hui-muted)"
                                        : undefined
                                    }
                                  >
                                    {iconEl}
                                    <span>{tech.entity_name}</span>
                                    {ageEl}
                                  </a>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })()
              : null}

            {/* Open Positions */}
            {props.jobs.length > 0 ? (
              <section style="border-top:1px solid var(--hui-border);padding-top:1.5rem;display:flex;flex-direction:column;gap:0.75rem">
                <h2 mix={[sectionHeadingStyles]}>
                  Open Positions ({props.jobs.length})
                </h2>
                <div style="display:flex;flex-direction:column;gap:0.5rem">
                  {props.jobs.map((job) => {
                    const jobHref = normalizeExternalHref(job.job_url);
                    return (
                      <a
                        key={job.job_id}
                        href={
                          jobHref || `/jobs/${encodeURIComponent(job.job_id)}`
                        }
                        target={jobHref ? "_blank" : undefined}
                        rel={jobHref ? "noopener noreferrer" : undefined}
                        mix={[cardStrongStyles, jobRowLinkStyles]}
                        style="padding:0.85rem 1rem"
                      >
                        <div style="display:flex;flex-direction:column;gap:0.15rem;min-width:0">
                          <span style="font-weight:500">{job.job_title}</span>
                          <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.8125rem;color:var(--hui-muted)">
                            {job.department ? (
                              <span>{job.department}</span>
                            ) : null}
                            <span>Posted {formatShortDate(job.posted_at)}</span>
                          </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:0.5rem">
                          <WorkplaceBadge workplaceType={job.workplace_type} />
                          <span style="color:var(--hui-muted);display:inline-flex">
                            <ExternalLinkIcon />
                          </span>
                        </div>
                      </a>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* Referenced By / Backlinks: Events, Projects, Companies, People */}
            {hasBacklinks ? (
              <div style="border-top:1px solid color-mix(in oklab, var(--hui-border) 55%, transparent);padding-top:1.5rem;display:flex;flex-direction:column;gap:1.5rem">
                {props.events.length > 0 ? (
                  <section style="display:flex;flex-direction:column;gap:0.75rem">
                    <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                      Events
                    </h3>
                    <div mix={[twoUpCardsStyles]}>
                      {props.events.map((ev) => (
                        <EventTile key={ev.event_id} event={ev} />
                      ))}
                    </div>
                  </section>
                ) : null}

                {relatedProjects.length > 0 ? (
                  <section style="display:flex;flex-direction:column;gap:0.75rem">
                    <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                      Projects
                    </h3>
                    <div mix={[twoUpCardsStyles]}>
                      {relatedProjects.map((proj) => (
                        <a
                          key={proj.entity_id}
                          href={entityDetailHref(proj)}
                          mix={[personCardStyles]}
                          style="padding:0.75rem"
                        >
                          <OrgLogo
                            name={proj.entity_name}
                            logo={proj.entity_logo_r2_key}
                            size="sm"
                          />
                          <span style="font-weight:500;font-size:0.9375rem">
                            {proj.entity_name}
                          </span>
                        </a>
                      ))}
                    </div>
                  </section>
                ) : null}

                {relatedCompanies.length > 0 ? (
                  <section style="display:flex;flex-direction:column;gap:0.75rem">
                    <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                      Companies ({relatedCompanies.length})
                    </h3>
                    <div mix={[directoryGridStyles]}>
                      {relatedCompanies.map((company) => (
                        <a
                          key={company.entity_id}
                          href={entityDetailHref(company)}
                          mix={[personCardStyles]}
                          style="padding:0.75rem"
                        >
                          <OrgLogo
                            name={company.entity_name}
                            logo={company.entity_logo_r2_key}
                            size="sm"
                          />
                          <span style="font-weight:500;font-size:0.9375rem">
                            {company.entity_name}
                          </span>
                        </a>
                      ))}
                    </div>
                  </section>
                ) : null}

                {relatedPeople.length > 0 ? (
                  <section style="display:flex;flex-direction:column;gap:0.75rem">
                    <h3 style="margin:0;font-size:0.875rem;font-weight:500;color:var(--hui-muted)">
                      People
                    </h3>
                    <div mix={[twoUpCardsStyles]}>
                      {relatedPeople.map(({ person, role }) => {
                        const avatarSrc = resolveImageSrc(
                          person.entity_logo_r2_key,
                        );
                        return (
                          <a
                            key={person.entity_id}
                            href={entityDetailHref(person)}
                            mix={[personCardStyles]}
                            style="padding:0.75rem"
                          >
                            <div style="width:2.5rem;height:2.5rem;flex-shrink:0;overflow:hidden;border-radius:9999px;background:var(--hui-selected-surface);display:flex;align-items:center;justify-content:center">
                              {avatarSrc ? (
                                <img
                                  src={avatarSrc}
                                  alt=""
                                  loading="lazy"
                                  mix={[avatarImgStyles]}
                                />
                              ) : (
                                <span style="font-size:1rem;font-weight:600;color:var(--hui-muted)">
                                  {person.entity_name.charAt(0).toUpperCase()}
                                </span>
                              )}
                            </div>
                            <div style="min-width:0;flex:1">
                              <div
                                mix={[truncateLineStyles]}
                                style="font-weight:500;font-size:0.9375rem"
                              >
                                {person.entity_name}
                              </div>
                              {role ? (
                                <div
                                  mix={[truncateLineStyles]}
                                  style="font-size:0.8125rem;color:var(--hui-muted)"
                                >
                                  {role}
                                </div>
                              ) : null}
                            </div>
                          </a>
                        );
                      })}
                    </div>
                  </section>
                ) : null}
              </div>
            ) : null}
          </article>
        </div>
      </HarbourShell>
    );
  };
}
