import type { FourmImportSnapshot } from "../../orbs/fourm/store/index.ts";
import { AdminPage } from "../../views/fourm.tsx";
import type { FourmActions, FourmRouterContext } from "./helpers.tsx";

export function createAdminActions(
  ctx: FourmRouterContext,
): Pick<FourmActions, "admin" | "adminBanner" | "adminImport" | "adminMedia"> {
  const {
    callOrb,
    readSession,
    resolveViewer,
    redirectToLogin,
    renderDoc,
    verifyAdminBearer,
  } = ctx;

  return {
    async admin({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const [viewer, users, banner] = await Promise.all([
        resolveViewer(request),
        callOrb("adminUsers", [session.did], session.did),
        callOrb("getBanner", []),
      ]);
      if (!viewer) return redirectToLogin(url);
      return renderDoc(
        "admin · 4orm",
        viewer,
        <AdminPage banner={banner} users={users} storage={[]} />,
        undefined,
        banner,
      );
    },

    async adminBanner({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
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
      const key = params.path
        .split("/")
        .map((s) => decodeURIComponent(s))
        .join("/");
      if (!key || key.includes("..")) {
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
