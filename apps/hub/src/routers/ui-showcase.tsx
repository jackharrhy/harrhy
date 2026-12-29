import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import type { HarbourJobState } from "../orbs/harbour-job.machine.gen.ts";
import { renderHtml } from "../views/html.ts";
import {
  buildCatalogJson,
  buildUiLlmsTxt,
  COMPONENT_GROUPS,
  HarbourManagePrototype,
  LEGACY_PRIMITIVE_TO_GROUP,
  SHOWCASE_THEMES,
  TeaCmsPrototype,
  TelemetryPrototype,
  UiComponentGroupPage,
  UiOverviewPage,
  UiTokensPage,
  type ComponentGroupId,
  type HarbourProtoRole,
  type PrimitiveStoryId,
  type ShowcaseDensity,
  type ShowcaseThemeId,
} from "../views/ui-showcase/index.tsx";

const VALID_GROUPS = new Set<ComponentGroupId>(
  COMPONENT_GROUPS.map((g) => g.id),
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
  components: get("/components/:group"),
  primitive: get("/primitives/:story"),
  llms: get("/llms.txt"),
  catalogJson: get("/catalog.json"),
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
        const raw = (params.group ?? "").toLowerCase();
        if (raw === "tokens") {
          return Response.redirect(
            preserveWorkbenchParams(url, "/tokens"),
            302,
          );
        }
        if (!VALID_GROUPS.has(raw as ComponentGroupId)) {
          return new Response("Not found", { status: 404 });
        }
        const group = raw as ComponentGroupId;
        const themeId = parseThemeId(url.searchParams.get("theme"));
        const density = parseDensity(url.searchParams.get("density"));
        return renderHtml(
          <UiComponentGroupPage
            group={group}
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
        const mappedGroup = Object.hasOwn(LEGACY_PRIMITIVE_TO_GROUP, raw)
          ? LEGACY_PRIMITIVE_TO_GROUP[raw as PrimitiveStoryId]
          : "actions";
        return Response.redirect(
          preserveWorkbenchParams(url, `/components/${mappedGroup}`),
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

      harbourManage({ url }) {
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

      teacms({ url }) {
        return renderHtml(
          <TeaCmsPrototype isOperator={isOperator} requestUrl={url.href} />,
        );
      },

      telemetry({ url }) {
        return renderHtml(
          <TelemetryPrototype isOperator={isOperator} requestUrl={url.href} />,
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
