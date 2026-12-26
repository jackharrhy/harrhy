import { renderToString } from "remix/component/server";
import type { FourmImportSnapshot } from "../../orbs/fourm/store/index.ts";
import { FourmError } from "../../orbs/fourm/store/index.ts";
import { AdminPage, AdminUserRow } from "../../views/fourm.tsx";
import {
  htmlFragment,
  notMemberResponse,
  type FourmActions,
  type FourmRouterContext,
} from "./helpers.tsx";

function parseUserId(raw: string): number {
  const id = Number.parseInt(raw, 10);
  if (!Number.isFinite(id) || id < 1) {
    throw new FourmError(404, "Member not found");
  }
  return id;
}

async function renderUserRowOrRedirect(
  request: Request,
  url: URL,
  result: { user: Record<string, unknown>; stats: Record<string, unknown> },
  options: { open?: boolean; notice?: string } = {},
) {
  if (request.headers.get("HX-Request") === "true") {
    return htmlFragment(
      await renderToString(
        <AdminUserRow
          user={result.user}
          stats={result.stats}
          open={options.open}
          notice={options.notice}
        />,
      ),
    );
  }
  return Response.redirect(`${url.origin}/admin`, 303);
}

export function createAdminActions(
  ctx: FourmRouterContext,
): Pick<
  FourmActions,
  | "admin"
  | "adminBanner"
  | "adminSiteBanner"
  | "adminRandomizeCardColors"
  | "adminToggleWebring"
  | "adminRenameUser"
  | "adminUserIdentity"
  | "adminToggleDisabled"
  | "adminToggleAdmin"
  | "adminDeleteUser"
  | "adminImport"
  | "adminMedia"
> {
  const {
    callOrb,
    readSession,
    resolveViewer,
    redirectToLogin,
    renderDoc,
    verifyAdminBearer,
  } = ctx;

  function loginForAdmin(url: URL, request: Request) {
    return redirectToLogin(url, `${url.origin}/admin`, request);
  }

  async function saveBannerHandler(request: Request, url: URL) {
    const session = await readSession(request);
    if (!session?.did) return loginForAdmin(url, request);
    const form = await request.formData();
    await callOrb(
      "saveBanner",
      [
        session.did,
        {
          banner_enabled: form.get("banner_enabled") === "on" ? 1 : 0,
          banner_html: String(form.get("banner_html") ?? ""),
          banner_css: String(form.get("banner_css") ?? ""),
        },
      ],
      session.did,
    );
    return Response.redirect(`${url.origin}/admin`, 303);
  }

  return {
    async admin({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url, undefined, request);
      const viewer = await resolveViewer(request);
      if (!viewer) return notMemberResponse();
      const [users, storage, banner] = await Promise.all([
        callOrb("adminUsers", [session.did], session.did),
        callOrb("adminStorageStats", [session.did], session.did),
        callOrb("getBanner", []),
      ]);
      return renderDoc(
        "admin · 4orm",
        viewer,
        <AdminPage banner={banner} users={users} storage={storage} />,
        undefined,
        banner,
      );
    },

    async adminBanner({ request, url }) {
      return saveBannerHandler(request, url);
    },

    async adminSiteBanner({ request, url }) {
      return saveBannerHandler(request, url);
    },

    async adminRandomizeCardColors({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForAdmin(url, request);
      const res = await callOrb(
        "adminRandomizeDefaultCardColors",
        [session.did],
        session.did,
      );
      if (request.headers.get("HX-Request") === "true") {
        return htmlFragment(
          `<span class="ok">randomized ${res.updated} card(s)</span>`,
        );
      }
      return Response.redirect(`${url.origin}/admin`, 303);
    },

    async adminToggleWebring({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForAdmin(url, request);
      const userId = parseUserId(params.id);
      const form = await request.formData();
      const inWebring = form.get("in_webring") === "on";
      const result = await callOrb(
        "adminToggleWebring",
        [session.did, userId, inWebring],
        session.did,
      );
      return renderUserRowOrRedirect(request, url, result);
    },

    async adminRenameUser({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForAdmin(url, request);
      const userId = parseUserId(params.id);
      const form = await request.formData();
      const result = await callOrb(
        "adminRenameUser",
        [
          session.did,
          userId,
          {
            username: String(form.get("new_username") ?? ""),
            display_name:
              form.get("new_display_name") !== null
                ? String(form.get("new_display_name") ?? "")
                : undefined,
          },
        ],
        session.did,
      );
      return renderUserRowOrRedirect(request, url, result, { open: true });
    },

    async adminUserIdentity({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForAdmin(url, request);
      const userId = parseUserId(params.id);
      const result = await callOrb(
        "adminUserIdentity",
        [session.did, userId],
        session.did,
      );
      const did = result.user.did || "unlinked";
      return renderUserRowOrRedirect(request, url, result, {
        open: true,
        notice: `ATProto identity: ${did}`,
      });
    },

    async adminToggleDisabled({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForAdmin(url, request);
      const userId = parseUserId(params.id);
      const result = await callOrb(
        "adminToggleDisabled",
        [session.did, userId],
        session.did,
      );
      return renderUserRowOrRedirect(request, url, result, { open: true });
    },

    async adminToggleAdmin({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForAdmin(url, request);
      const userId = parseUserId(params.id);
      const result = await callOrb(
        "adminToggleAdmin",
        [session.did, userId],
        session.did,
      );
      return renderUserRowOrRedirect(request, url, result, { open: true });
    },

    async adminDeleteUser({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForAdmin(url, request);
      const userId = parseUserId(params.id);
      const form = await request.formData();
      const mode =
        String(form.get("mode") ?? "reparent") === "prune"
          ? "prune"
          : "reparent";
      const res = await callOrb(
        "adminDeleteUser",
        [session.did, userId, mode],
        session.did,
      );
      if (ctx.bucket && res.deletedMediaPaths.length > 0) {
        await Promise.all(
          res.deletedMediaPaths.map((p) =>
            ctx.bucket!.delete(p).catch(() => {}),
          ),
        );
      }
      if (request.headers.get("HX-Request") === "true") {
        return htmlFragment(
          "",
          200,
          res.deletedIds.length > 1 ? { "HX-Refresh": "true" } : undefined,
        );
      }
      return Response.redirect(`${url.origin}/admin`, 303);
    },

    async adminImport({ request }) {
      if (!verifyAdminBearer(request)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const body = (await request.json()) as {
        replace?: boolean;
        snapshot: FourmImportSnapshot;
      };
      const result = await callOrb("importSnapshot", [
        body.snapshot ?? {},
        Boolean(body.replace),
      ]);
      return Response.json(result);
    },

    async adminMedia({ request, params }) {
      if (!verifyAdminBearer(request)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const bucket = ctx.bucket;
      if (!bucket) return new Response("Media not configured", { status: 503 });
      const key = params.path;
      if (
        !key ||
        key.includes("\0") ||
        key.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
      ) {
        return new Response("Bad path", { status: 400 });
      }
      const contentType =
        request.headers.get("Content-Type") || "application/octet-stream";
      const bytes = await request.arrayBuffer();
      await bucket.put(key, bytes, { httpMetadata: { contentType } });
      return Response.json({ ok: true, key, bytes: bytes.byteLength });
    },
  };
}
