import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import type { HarbourJobState } from "../orbs/harbour-job.machine.gen.ts";
import { renderHtml } from "../views/html.ts";
import {
  HarbourManagePrototype,
  SHOWCASE_THEMES,
  TeaCmsPrototype,
  TelemetryPrototype,
  UiPrimitivesPage,
  type HarbourProtoRole,
  type PrimitiveStoryId,
  type ShowcaseThemeId,
} from "../views/ui-showcase/index.tsx";

const VALID_STORIES = new Set<PrimitiveStoryId>([
  "buttons",
  "forms",
  "feedback",
  "tables",
  "analytics",
  "code",
]);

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

const uiShowcaseRoutes = route({
  home: get("/"),
  primitive: get("/primitives/:story"),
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
        return Response.redirect(
          new URL("/prototypes/harbour-manage", url.origin).toString(),
          302,
        );
      },

      primitive({ params, url }) {
        const raw = (params.story ?? "buttons").toLowerCase();
        const story: PrimitiveStoryId = VALID_STORIES.has(
          raw as PrimitiveStoryId,
        )
          ? (raw as PrimitiveStoryId)
          : "buttons";
        const themeId = parseThemeId(url.searchParams.get("theme"));
        return renderHtml(
          <UiPrimitivesPage
            story={story}
            themeId={themeId}
            isOperator={isOperator}
            requestUrl={url.href}
          />,
        );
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
