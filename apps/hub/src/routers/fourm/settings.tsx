import { isActiveAssetType } from "@harrhy/orbit/http";
import { createStorageContract } from "@harrhy/orbit/storage";
import {
  BUCKET_PREFIX_SPECS,
  type BucketKeyInputByRule,
} from "@harrhy/spec/bucket-layout";
import { renderToString } from "remix/component/server";
import { ContentDisposition } from "remix/headers/content-disposition";
import { wantsJSON } from "../../fourm/http.ts";
import { settingsJSON } from "../../fourm/view-json.ts";
import { FourmError } from "../../orbs/fourm/store/index.ts";
import { MAX_USER_STORAGE_BYTES } from "../../orbs/fourm/store/settings.ts";
import {
  InvitesSettings,
  MediaLibrary,
  MediaPicker,
  PageEditor,
  PagesList,
  PlaylistSettings,
  Settings,
} from "../../views/fourm/index.ts";
import {
  escapeHtml,
  htmlFragment,
  notMemberResponse,
  type FourmActions,
  type FourmRouterContext,
} from "./helpers.tsx";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const MULTIPART_OVERHEAD_BYTES = 16 * 1024;
const PUSH_UNCONFIGURED_MSG = "push notifications not configured on this host";

function sanitizeFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? "file";
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return cleaned || "upload";
}

function settingsFeedback(
  request: Request,
  url: URL,
  message = "saved",
  isError = false,
): Response {
  if (request.headers.get("HX-Request") === "true") {
    const cls = isError ? "error" : "ok";
    return htmlFragment(`<span class="${cls}">${escapeHtml(message)}</span>`);
  }
  return Response.redirect(`${url.origin}/settings`, 303);
}

export function createSettingsActions(
  ctx: FourmRouterContext,
): Pick<
  FourmActions,
  | "settings"
  | "saveSettings"
  | "saveProfile"
  | "saveUsername"
  | "saveCss"
  | "saveHtml"
  | "saveCard"
  | "saveGuestbook"
  | "saveCounter"
  | "saveStatus"
  | "saveWebring"
  | "savePlayer"
  | "saveSignature"
  | "createPageDirect"
  | "createPage"
  | "editPage"
  | "deletePage"
  | "addPlaylistTrack"
  | "movePlaylistTrack"
  | "removePlaylistTrack"
  | "createInvite"
  | "updateInvite"
  | "mediaLibrary"
  | "uploadMedia"
  | "deleteMedia"
  | "quickUploadMedia"
  | "saveNotifications"
  | "testNotification"
  | "pushDevices"
  | "pushSubscribe"
  | "exportUser"
> {
  const { callOrb, readSession, resolveViewer, redirectToLogin, renderDoc } =
    ctx;

  function loginForSettings(url: URL, request: Request, path = "/settings") {
    return redirectToLogin(url, `${url.origin}${path}`, request);
  }

  async function savePageHandler(request: Request, url: URL) {
    const session = await readSession(request);
    if (!session?.did) return loginForSettings(url, request);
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
  }

  async function assertUploadContentLength(
    request: Request,
    actorDid: string,
    userId: number,
  ): Promise<void> {
    const raw = request.headers.get("Content-Length");
    if (raw === null) return;
    const contentLength = Number(raw);
    if (!Number.isFinite(contentLength) || contentLength < 0) {
      throw new FourmError(400, "Invalid Content-Length header");
    }
    if (contentLength > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES) {
      throw new FourmError(413, "File exceeds 100 MB limit");
    }
    const stats = await callOrb("userStorageStats", [userId], actorDid);
    if (
      stats.total_bytes + contentLength >
      MAX_USER_STORAGE_BYTES + MULTIPART_OVERHEAD_BYTES
    ) {
      throw new FourmError(413, "Storage quota (500 MB) exceeded");
    }
  }

  async function uploadToBucketAndRegister(
    actorDid: string,
    userId: number,
    username: string,
    file: File,
    altText = "",
  ) {
    const bucket = ctx.bucket;
    if (!bucket) throw new FourmError(503, "Media storage is not configured");
    if (file.size <= 0) throw new FourmError(400, "File is empty");
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new FourmError(413, "File exceeds 100 MB limit");
    }
    const safeName = sanitizeFilename(file.name);
    if (
      isActiveAssetType({ filename: file.name, contentType: file.type }) ||
      isActiveAssetType({ filename: safeName, contentType: file.type })
    ) {
      throw new FourmError(415, "Unsupported file type");
    }
    const stats = await callOrb("userStorageStats", [userId], actorDid);
    if (stats.total_bytes + file.size > MAX_USER_STORAGE_BYTES) {
      throw new FourmError(413, "Storage quota (500 MB) exceeded");
    }
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength <= 0) throw new FourmError(400, "File is empty");
    if (bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new FourmError(413, "File exceeds 100 MB limit");
    }
    if (stats.total_bytes + bytes.byteLength > MAX_USER_STORAGE_BYTES) {
      throw new FourmError(413, "Storage quota (500 MB) exceeded");
    }
    const safeUser = sanitizeFilename(username);
    const contentType = file.type || "application/octet-stream";
    const storage = createStorageContract<
      { did: string; actorSegment: string },
      BucketKeyInputByRule
    >({
      specs: BUCKET_PREFIX_SPECS,
      resolveBucket: (name) => (name === "harrhy-fourm" ? bucket : null),
      resolveActorDid: (p) => p.did,
      resolveActorSegment: (p) => p.actorSegment,
    });
    const scope = storage.openScope("fourm-media", {
      did: actorDid,
      actorSegment: safeUser,
    });
    const { tracked } = await scope.putAndTrack(
      { segment: safeUser, path: safeName },
      bytes,
      {
        httpMetadata: { contentType },
        rawFilename: file.name,
      },
      async (receipt) =>
        await callOrb(
          "registerMedia",
          [
            actorDid,
            {
              storage_path: receipt.dbValue,
              mime_type: contentType,
              size_bytes: bytes.byteLength,
              alt_text: altText,
            },
          ],
          actorDid,
        ),
    );
    return tracked;
  }

  return {
    async settings({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url, undefined, request);
      const viewer = await resolveViewer(request);
      if (!viewer) return notMemberResponse();
      const snap = await callOrb(
        "settingsSnapshot",
        [session.did],
        session.did,
      );
      if (wantsJSON(request)) {
        return Response.json(settingsJSON(snap));
      }
      return renderDoc(
        "settings - 4orm",
        viewer,
        <Settings
          profile={snap.profile}
          pages={snap.pages}
          card={snap.card}
          media={snap.media}
          tracks={snap.tracks}
          invites={snap.invites}
          error={url.searchParams.get("error") ?? undefined}
        />,
      );
    },

    async saveSettings({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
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
      return settingsFeedback(request, url);
    },

    async saveProfile({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            display_name: String(form.get("display_name") ?? "").slice(0, 80),
            content: String(form.get("content") ?? ""),
            content_format: String(form.get("content_format") ?? "html"),
            layout: String(form.get("layout") ?? "default"),
          },
        ],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async saveUsername({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      try {
        await callOrb(
          "updateUsername",
          [session.did, String(form.get("username") ?? "")],
          session.did,
        );
      } catch (err) {
        if (
          err instanceof FourmError &&
          request.headers.get("HX-Request") === "true"
        ) {
          return settingsFeedback(request, url, err.message, true);
        }
        throw err;
      }
      return settingsFeedback(request, url, "username updated");
    },

    async saveCss({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [session.did, { custom_css: String(form.get("custom_css") ?? "") }],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async saveHtml({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [session.did, { custom_html: String(form.get("custom_html") ?? "") }],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async saveCard({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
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
      return settingsFeedback(request, url);
    },

    async saveGuestbook({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            guestbook_css: String(form.get("guestbook_css") ?? ""),
            guestbook_html: String(form.get("guestbook_html") ?? ""),
          },
        ],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async saveCounter({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            counter_css: String(form.get("counter_css") ?? ""),
            counter_html: String(form.get("counter_html") ?? ""),
          },
        ],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async saveStatus({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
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
      return settingsFeedback(request, url);
    },

    async saveWebring({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [session.did, { in_webring: form.get("in_webring") === "on" ? 1 : 0 }],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async savePlayer({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            player_css: String(form.get("player_css") ?? ""),
            player_html: String(form.get("player_html") ?? ""),
          },
        ],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async saveSignature({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            forum_signature: String(form.get("forum_signature") ?? "").slice(
              0,
              200,
            ),
          },
        ],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async createPageDirect({ request, url }) {
      return savePageHandler(request, url);
    },

    async createPage({ request, url }) {
      return savePageHandler(request, url);
    },

    async editPage({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url, undefined, request);
      const viewer = await resolveViewer(request);
      if (!viewer) return notMemberResponse();
      const [page, snap] = await Promise.all([
        callOrb("getOwnPage", [session.did, params.slug], session.did),
        callOrb("settingsSnapshot", [session.did], session.did),
      ]);
      return renderDoc(
        `edit ${page.slug} - 4orm`,
        viewer,
        <PageEditor
          page={page}
          media={snap.media}
          username={viewer.username}
        />,
      );
    },

    async deletePage({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      await callOrb("deletePage", [session.did, params.slug], session.did);
      if (request.headers.get("HX-Request") === "true") {
        const snap = await callOrb(
          "settingsSnapshot",
          [session.did],
          session.did,
        );
        return htmlFragment(
          await renderToString(
            <PagesList pages={snap.pages} username={snap.profile.username} />,
          ),
        );
      }
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async addPlaylistTrack({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      const mediaId = Number.parseInt(String(form.get("media_id") ?? ""), 10);
      if (!Number.isFinite(mediaId)) {
        throw new FourmError(400, "Invalid media_id");
      }
      await callOrb("addPlaylistTrack", [session.did, mediaId], session.did);
      if (request.headers.get("HX-Request") === "true") {
        const snap = await callOrb(
          "settingsSnapshot",
          [session.did],
          session.did,
        );
        return htmlFragment(
          await renderToString(
            <PlaylistSettings tracks={snap.tracks} media={snap.media} />,
          ),
        );
      }
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async movePlaylistTrack({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const trackId = Number.parseInt(params.trackId, 10);
      if (!Number.isFinite(trackId)) {
        throw new FourmError(400, "Invalid trackId");
      }
      const form = await request.formData();
      const direction =
        String(form.get("direction") ?? "up") === "down" ? "down" : "up";
      await callOrb(
        "movePlaylistTrack",
        [session.did, trackId, direction],
        session.did,
      );
      if (request.headers.get("HX-Request") === "true") {
        const snap = await callOrb(
          "settingsSnapshot",
          [session.did],
          session.did,
        );
        return htmlFragment(
          await renderToString(
            <PlaylistSettings tracks={snap.tracks} media={snap.media} />,
          ),
        );
      }
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async removePlaylistTrack({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const trackId = Number.parseInt(params.trackId, 10);
      if (!Number.isFinite(trackId)) {
        throw new FourmError(400, "Invalid trackId");
      }
      await callOrb("removePlaylistTrack", [session.did, trackId], session.did);
      if (request.headers.get("HX-Request") === "true") {
        const snap = await callOrb(
          "settingsSnapshot",
          [session.did],
          session.did,
        );
        return htmlFragment(
          await renderToString(
            <PlaylistSettings tracks={snap.tracks} media={snap.media} />,
          ),
        );
      }
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async createInvite({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      const maxUses = Number.parseInt(String(form.get("max_uses") ?? "1"), 10);
      await callOrb(
        "createInvite",
        [session.did, Number.isFinite(maxUses) ? maxUses : 1],
        session.did,
      );
      if (request.headers.get("HX-Request") === "true") {
        const snap = await callOrb(
          "settingsSnapshot",
          [session.did],
          session.did,
        );
        return htmlFragment(
          await renderToString(<InvitesSettings invites={snap.invites} />),
        );
      }
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async updateInvite({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const inviteId = Number.parseInt(params.inviteId, 10);
      if (!Number.isFinite(inviteId)) {
        throw new FourmError(400, "Invalid inviteId");
      }
      const action = params.action;
      if (action !== "delete" && action !== "disable") {
        throw new FourmError(400, "Invalid invite action");
      }
      await callOrb(
        "updateInvite",
        [session.did, inviteId, action],
        session.did,
      );
      if (request.headers.get("HX-Request") === "true") {
        const snap = await callOrb(
          "settingsSnapshot",
          [session.did],
          session.did,
        );
        return htmlFragment(
          await renderToString(<InvitesSettings invites={snap.invites} />),
        );
      }
      return Response.redirect(`${url.origin}/settings`, 303);
    },

    async mediaLibrary({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url, undefined, request);
      const viewer = await resolveViewer(request);
      if (!viewer) return notMemberResponse();
      const snap = await callOrb(
        "settingsSnapshot",
        [session.did],
        session.did,
      );
      return renderDoc(
        "media - 4orm",
        viewer,
        <MediaLibrary items={snap.media} />,
      );
    },

    async uploadMedia({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) {
        return loginForSettings(url, request, "/settings/media");
      }
      const viewer = await resolveViewer(request);
      if (!viewer) return notMemberResponse();
      await assertUploadContentLength(request, session.did, viewer.id);
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw new FourmError(400, "Missing file");
      }
      await uploadToBucketAndRegister(
        session.did,
        viewer.id,
        viewer.username,
        file,
        String(form.get("alt_text") ?? ""),
      );
      return Response.redirect(`${url.origin}/settings/media`, 303);
    },

    async deleteMedia({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) {
        return loginForSettings(url, request, "/settings/media");
      }
      const mediaId = Number.parseInt(params.id, 10);
      if (!Number.isFinite(mediaId)) {
        throw new FourmError(400, "Invalid media id");
      }
      const deleted = await callOrb(
        "deleteMedia",
        [session.did, mediaId],
        session.did,
      );
      if (ctx.bucket) {
        await ctx.bucket.delete(deleted.storage_path).catch(() => {});
      }
      if (request.headers.get("HX-Request") === "true") {
        return htmlFragment("");
      }
      return Response.redirect(`${url.origin}/settings/media`, 303);
    },

    async quickUploadMedia({ request }) {
      const session = await readSession(request);
      if (!session?.did) return new Response("Unauthorized", { status: 401 });
      const viewer = await resolveViewer(request);
      if (!viewer) return new Response("Forbidden", { status: 403 });
      await assertUploadContentLength(request, session.did, viewer.id);
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return new Response("Missing file", { status: 400 });
      }
      const textareaId = String(form.get("picker_textarea_id") ?? "content");
      const format = String(form.get("picker_format") ?? "html");
      const created = await uploadToBucketAndRegister(
        session.did,
        viewer.id,
        viewer.username,
        file,
      );
      const snap = await callOrb(
        "settingsSnapshot",
        [session.did],
        session.did,
      );
      return htmlFragment(
        await renderToString(
          <MediaPicker
            items={snap.media}
            editor={textareaId}
            format={format}
            selected={created.storage_path}
          />,
        ),
      );
    },

    async saveNotifications({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      const form = await request.formData();
      await callOrb(
        "updateProfile",
        [
          session.did,
          {
            notifications_enabled:
              form.get("notifications_enabled") === "on" ? 1 : 0,
            watch_all_threads: form.get("watch_all_threads") === "on" ? 1 : 0,
          },
        ],
        session.did,
      );
      return settingsFeedback(request, url);
    },

    async testNotification({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return loginForSettings(url, request);
      if (request.headers.get("HX-Request") === "true") {
        return htmlFragment(
          `<span class="muted">${PUSH_UNCONFIGURED_MSG}</span>`,
        );
      }
      return Response.json({
        ok: true,
        configured: false,
        message: PUSH_UNCONFIGURED_MSG,
      });
    },

    async pushDevices({ request }) {
      if (request.headers.get("HX-Request") === "true") {
        return htmlFragment(`<p class="muted">${PUSH_UNCONFIGURED_MSG}</p>`);
      }
      return Response.json({
        devices: [],
        configured: false,
        message: PUSH_UNCONFIGURED_MSG,
      });
    },

    async pushSubscribe() {
      return Response.json({
        ok: true,
        configured: false,
        message: PUSH_UNCONFIGURED_MSG,
      });
    },

    async exportUser({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url, undefined, request);
      const bundle = await callOrb(
        "exportUserBundle",
        [session.did, params.username],
        session.did,
      );
      const safeName = sanitizeFilename(bundle.profile.username);
      return new Response(JSON.stringify(bundle, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": new ContentDisposition({
            type: "attachment",
            filename: `${safeName}-4orm-export.json`,
          }).toString(),
        },
      });
    },
  };
}
