import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import type { HarbourJobState } from "../orbs/harbour-job.machine.gen.ts";
import { renderHtml } from "../views/html.ts";
import {
  buildCatalogJson,
  buildUiLlmsTxt,
  HarbourManagePrototype,
  LEGACY_GROUP_TO_COMPONENT,
  LEGACY_PRIMITIVE_TO_COMPONENT,
  SHOWCASE_COMPONENTS,
  SHOWCASE_THEMES,
  StudioChromeEmbed,
  TeaCmsPrototype,
  TelemetryPrototype,
  UiComponentPage,
  UiOverviewPage,
  UiPrototypeFramePage,
  UiTokensPage,
  type ComponentGroupId,
  type HarbourProtoRole,
  type PrimitiveStoryId,
  type ShowcaseComponentSlug,
  type ShowcaseDensity,
  type ShowcaseThemeId,
} from "../views/ui-showcase/index.tsx";

const VALID_COMPONENTS = new Set<ShowcaseComponentSlug>(
  SHOWCASE_COMPONENTS.map((c) => c.slug),
);

const VALID_HARBOUR_ROLES = new Set<HarbourProtoRole>([
  "superadmin",
  "org-admin",
  "org-coadmin",
  "org-mod",
]);

const VALID_JOB_STATUSES = new Set<string>([
  "pending",
  "published",
  "hidden",
  "rejected",
  "blocked",
  "archived",
]);

function parseThemeId(raw: string | null): ShowcaseThemeId {
  if (raw && Object.hasOwn(SHOWCASE_THEMES, raw)) {
    return raw as ShowcaseThemeId;
  }
  return "clean";
}

function parseDensity(raw: string | null): ShowcaseDensity {
  return raw === "standard" ? "standard" : "compact";
}

function preserveWorkbenchParams(url: URL, targetPath: string): string {
  const dest = new URL(targetPath, url.origin);
  const theme = url.searchParams.get("theme");
  const density = url.searchParams.get("density");
  if (theme) dest.searchParams.set("theme", theme);
  if (density) dest.searchParams.set("density", density);
  return dest.toString();
}

const uiShowcaseRoutes = route({
  home: get("/"),
  tokens: get("/tokens"),
  components: get("/components/:slug"),
  primitive: get("/primitives/:story"),
  llms: get("/llms.txt"),
  catalogJson: get("/catalog.json"),
  embedStudio: get("/embed/studio"),
  embedHarbourManage: get("/embed/prototypes/harbour-manage"),
  embedTeacms: get("/embed/prototypes/teacms"),
  embedTelemetry: get("/embed/prototypes/telemetry"),
  harbourManage: get("/prototypes/harbour-manage"),
  teacms: get("/prototypes/teacms"),
  telemetry: get("/prototypes/telemetry"),
});

export function createUiShowcaseRouter(options?: { isOperator?: boolean }) {
  const isOperator = Boolean(options?.isOperator);
  const router = createRouter({
    defaultHandler: () => new Response("Not found", { status: 404 }),
  });

  router.map(uiShowcaseRoutes, {
    actions: {
      home({ url }) {
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        return renderHtml(
          <UiOverviewPage
            themeId={themeId}
            density={density}
            origin={url.origin}
            isOperator={isOperator}
            requestUrl={url.href}
          />,
        );
      },

      tokens({ url }) {
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        return renderHtml(
          <UiTokensPage
            themeId={themeId}
            density={density}
            origin={url.origin}
            isOperator={isOperator}
            requestUrl={url.href}
          />,
        );
      },

      components({ params, url }) {
        const raw = (params.slug ?? "").toLowerCase();
        if (raw === "tokens") {
          return Response.redirect(
            preserveWorkbenchParams(url, "/tokens"),
            302,
          );
        }
        if (Object.hasOwn(LEGACY_GROUP_TO_COMPONENT, raw)) {
          const mapped = LEGACY_GROUP_TO_COMPONENT[raw as ComponentGroupId];
          return Response.redirect(
            preserveWorkbenchParams(url, `/components/${mapped}`),
            302,
          );
        }
        if (!VALID_COMPONENTS.has(raw as ShowcaseComponentSlug)) {
          return new Response("Not found", { status: 404 });
        }
        const slug = raw as ShowcaseComponentSlug;
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        return renderHtml(
          <UiComponentPage
            slug={slug}
            themeId={themeId}
            density={density}
            origin={url.origin}
            isOperator={isOperator}
            requestUrl={url.href}
          />,
        );
      },

      primitive({ params, url }) {
        const raw = (params.story ?? "buttons").toLowerCase();
        const mapped = Object.hasOwn(LEGACY_PRIMITIVE_TO_COMPONENT, raw)
          ? LEGACY_PRIMITIVE_TO_COMPONENT[raw as PrimitiveStoryId]
          : "button";
        return Response.redirect(
          preserveWorkbenchParams(url, `/components/${mapped}`),
          302,
        );
      },

      llms({ url }) {
        return new Response(buildUiLlmsTxt(url.origin), {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=300",
          },
        });
      },

      catalogJson({ url }) {
        return Response.json(buildCatalogJson(url.origin), {
          status: 200,
          headers: {
            "Cache-Control": "public, max-age=300",
          },
        });
      },

      embedStudio({ url }) {
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        return renderHtml(
          <StudioChromeEmbed themeId={themeId} density={density} />,
        );
      },

      embedHarbourManage({ url }) {
        const sp = url.searchParams;
        const rawRole = sp.get("role") ?? "superadmin";
        const role: HarbourProtoRole = VALID_HARBOUR_ROLES.has(
          rawRole as HarbourProtoRole,
        )
          ? (rawRole as HarbourProtoRole)
          : "superadmin";
        const rawStatus = sp.get("status")?.trim().toLowerCase() ?? "pending";
        const jobStatusFilter = (
          VALID_JOB_STATUSES.has(rawStatus) ? rawStatus : "pending"
        ) as HarbourJobState;
        const rawFilter = sp.get("filter")?.trim().toLowerCase();
        const memberFilter: "members" | "non-members" | "all" =
          rawFilter === "non-members" || rawFilter === "all"
            ? rawFilter
            : "members";
        return renderHtml(
          <HarbourManagePrototype
            role={role}
            tab={sp.get("tab") ?? undefined}
            jobStatusFilter={jobStatusFilter}
            memberFilter={memberFilter}
            q={sp.get("q")?.trim() || undefined}
            kind={sp.get("kind")?.trim() || undefined}
            editId={sp.get("edit")?.trim() || undefined}
            isNew={sp.get("new") === "1"}
            entityId={sp.get("entity")?.trim() || undefined}
          />,
        );
      },

      embedTeacms({ url }) {
        return renderHtml(
          <TeaCmsPrototype isOperator={isOperator} requestUrl={url.href} />,
        );
      },

      embedTelemetry({ url }) {
        return renderHtml(
          <TelemetryPrototype isOperator={isOperator} requestUrl={url.href} />,
        );
      },

      harbourManage({ url }) {
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        const embedSrc = `/embed/prototypes/harbour-manage${url.search}`;
        return renderHtml(
          <UiPrototypeFramePage
            activeId="proto-harbour"
            title="Silicon Harbour /manage"
            description="Encapsulated full-app prototype of the Silicon Harbour moderation and partner portal."
            embedSrc={embedSrc}
            themeId={themeId}
            density={density}
            origin={url.origin}
            isOperator={isOperator}
            requestUrl={url.href}
          />,
        );
      },

      teacms({ url }) {
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        return renderHtml(
          <UiPrototypeFramePage
            activeId="proto-teacms"
            title="TeaCMS Studio"
            description="Encapsulated full-app prototype of the TeaCMS page editor and publishing studio."
            embedSrc="/embed/prototypes/teacms"
            themeId={themeId}
            density={density}
            origin={url.origin}
            isOperator={isOperator}
            requestUrl={url.href}
          />,
        );
      },

      telemetry({ url }) {
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        return renderHtml(
          <UiPrototypeFramePage
            activeId="proto-telemetry"
            title="Telemetry Studio"
            description="Encapsulated full-app prototype of the Infra OTLP analytics and topology studio."
            embedSrc="/embed/prototypes/telemetry"
            themeId={themeId}
            density={density}
            origin={url.origin}
            isOperator={isOperator}
            requestUrl={url.href}
          />,
        );
      },
    },
  });

  return router;
}

export function handleUiShowcaseRequest(
  request: Request,
  options?: { isOperator?: boolean },
): Promise<Response> {
  return createUiShowcaseRouter(options).fetch(request);
}
