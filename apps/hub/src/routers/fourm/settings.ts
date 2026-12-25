import { wantsJSON } from "../../fourm/http.ts";
import { settingsJSON } from "../../fourm/view-json.ts";
import { renderSettings } from "../../views/fourm.tsx";
import type { FourmActions, FourmRouterContext } from "./helpers.ts";

export function createSettingsActions(
  ctx: FourmRouterContext,
): Pick<
  FourmActions,
  | "settings"
  | "saveSettings"
  | "saveCard"
  | "saveStatus"
  | "saveWebring"
  | "createPage"
  | "deletePage"
> {
  const { callOrb, readSession, resolveViewer, redirectToLogin, renderDoc } =
    ctx;

  return {
    async settings({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const [viewer, snap] = await Promise.all([
        resolveViewer(request),
        callOrb("settingsSnapshot", [session.did], session.did),
      ]);
      if (!viewer) {
        return new Response("Your account is not a 4orm member yet.", {
          status: 403,
        });
      }
      if (wantsJSON(request)) {
        return Response.json(settingsJSON(snap));
      }
      return renderDoc(
        "settings · 4orm",
        viewer,
        renderSettings({
          profile: snap.profile,
          pages: snap.pages,
          card: snap.card,
          media: snap.media,
          tracks: snap.tracks,
          invites: snap.invites,
        }),
      );
    },

    async saveSettings({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            display_name: String(form.get("display_name") ?? "").slice(0, 80),
            content: String(form.get("content") ?? ""),
            content_format: String(form.get("content_format") ?? "html"),
            custom_css: String(form.get("custom_css") ?? ""),
            custom_html: String(form.get("custom_html") ?? ""),
            layout: String(form.get("layout") ?? "default"),
            forum_signature: String(form.get("forum_signature") ?? ""),
          },
        ],
        session.did,
      );
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async saveCard({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const form = await request.formData();
      await callOrb(
        "saveCard",
        [
          session.did,
          {
            headline: String(form.get("headline") ?? ""),
            content: String(form.get("content") ?? ""),
            content_format: String(form.get("content_format") ?? "html"),
            accent_color: String(form.get("accent_color") ?? "#00ffff"),
            border_style: String(form.get("border_style") ?? "outset"),
            card_css: String(form.get("card_css") ?? ""),
          },
        ],
        session.did,
      );
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async saveStatus({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            status_emoji: String(form.get("status_emoji") ?? "").slice(0, 10),
            status_text: String(form.get("status_text") ?? "").slice(0, 140),
            status_css: String(form.get("status_css") ?? ""),
            status_html: String(form.get("status_html") ?? ""),
          },
        ],
        session.did,
      );
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async saveWebring({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [session.did, { in_webring: form.get("in_webring") === "on" ? 1 : 0 }],
        session.did,
      );
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async createPage({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const form = await request.formData();
      await callOrb(
        "savePage",
        [
          session.did,
          {
            slug: String(form.get("slug") ?? ""),
            title: String(form.get("title") ?? ""),
            content: String(form.get("content") ?? ""),
            content_format: String(form.get("content_format") ?? "html"),
            layout: String(form.get("layout") ?? "default"),
            is_public: form.get("is_public") === "0" ? 0 : 1,
          },
        ],
        session.did,
      );
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async deletePage({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      await callOrb("deletePage", [session.did, params.slug], session.did);
      return Response.redirect(`${url.origin}/settings`, 303);
    },
  };
}
