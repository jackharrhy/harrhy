import { counterDocument, counterJSON } from "../../fourm/counter-widget.ts";
import { wantsJSON } from "../../fourm/http.ts";
import { playerDocument, playerJSON } from "../../fourm/player-widget.ts";
import { statusDocument, statusJSON } from "../../fourm/status-widget.ts";
import { guestbookJSON } from "../../fourm/view-json.ts";
import { webringDocument, webringJSON } from "../../fourm/webring-widget.ts";
import {
  Chat,
  guestbookDocument,
  GuestbookUniverse,
  renderGuestbookEntriesHtml,
} from "../../views/fourm.tsx";
import {
  htmlResponse,
  type FourmActions,
  type FourmRouterContext,
} from "./helpers.tsx";

export function createSocialActions(
  ctx: FourmRouterContext,
): Pick<
  FourmActions,
  | "guestbook"
  | "signGuestbook"
  | "deleteGuestbook"
  | "universe"
  | "counter"
  | "status"
  | "player"
  | "webring"
  | "webringRandom"
  | "chat"
  | "postChat"
  | "chatMessages"
  | "chatStream"
  | "chatPresence"
> {
  const { callOrb, readSession, resolveViewer, redirectToLogin, renderDoc } =
    ctx;

  return {
    async guestbook({ request, params }) {
      const [data, viewer] = await Promise.all([
        callOrb("guestbook", [params.username]),
        resolveViewer(request),
      ]);
      if (wantsJSON(request)) {
        return Response.json(guestbookJSON(data, Boolean(viewer)));
      }
      return htmlResponse(
        await guestbookDocument({
          owner: data.owner,
          entries: data.entries,
          member: viewer,
        }),
      );
    },

    async signGuestbook({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const form = await request.formData();
      await callOrb(
        "signGuestbook",
        [session.did, params.username, String(form.get("message") ?? "")],
        session.did,
      );
      if (request.headers.get("HX-Request") === "true") {
        const [data, viewer] = await Promise.all([
          callOrb("guestbook", [params.username]),
          resolveViewer(request),
        ]);
        return htmlResponse(
          await renderGuestbookEntriesHtml({
            owner: data.owner,
            entries: data.entries,
            member: viewer,
          }),
        );
      }
      return Response.redirect(
        `${url.origin}/u/${encodeURIComponent(params.username)}/guestbook`,
        303,
      );
    },

    async deleteGuestbook({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      await callOrb(
        "deleteGuestbook",
        [session.did, params.username, Number(params.id)],
        session.did,
      );
      return Response.redirect(
        `${url.origin}/u/${encodeURIComponent(params.username)}/guestbook`,
        303,
      );
    },

    async universe({ request }) {
      const [members, viewer] = await Promise.all([
        callOrb("members", []),
        resolveViewer(request),
      ]);
      return renderDoc(
        "Guestbooks",
        viewer,
        <GuestbookUniverse members={members} />,
      );
    },

    async counter({ request, params }) {
      const data = await callOrb("counter", [params.username, true]);
      if (wantsJSON(request)) {
        return Response.json(counterJSON(data.owner, data.total_views));
      }
      return htmlResponse(counterDocument(data.owner, data.total_views));
    },

    async status({ request, params }) {
      const owner = await callOrb("status", [params.username]);
      if (wantsJSON(request)) return Response.json(statusJSON(owner));
      return htmlResponse(statusDocument(owner));
    },

    async player({ request, params }) {
      const [owner, tracks] = await Promise.all([
        callOrb("status", [params.username]),
        callOrb("playlist", [params.username]),
      ]);
      if (wantsJSON(request)) {
        return Response.json(playerJSON(params.username, tracks));
      }
      return htmlResponse(playerDocument(owner, tracks));
    },

    async webring({ request, params }) {
      const ring = await callOrb("webring", [params.username]);
      if (wantsJSON(request)) {
        return Response.json(webringJSON(params.username, ring));
      }
      return htmlResponse(webringDocument(ring));
    },

    async webringRandom({ url }) {
      const ring = await callOrb("webring", [""]);
      if (!ring.members.length) {
        return Response.redirect(`${url.origin}/`, 303);
      }
      const pick =
        ring.members[Math.floor(Math.random() * ring.members.length)]!;
      return Response.redirect(
        `${url.origin}/u/${encodeURIComponent(pick.username)}`,
        303,
      );
    },

    async chat({ request }) {
      const [messages, viewer] = await Promise.all([
        callOrb("listChatMessages", [0, 80]),
        resolveViewer(request),
      ]);
      return renderDoc(
        "chat · 4orm",
        viewer,
        <Chat messages={messages} member={viewer} />,
      );
    },

    async postChat({ request, url }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const form = await request.formData();
      await callOrb(
        "postChatMessage",
        [session.did, String(form.get("message") ?? "")],
        session.did,
      );
      return Response.redirect(`${url.origin}/chat`, 303);
    },

    async chatMessages({ url }) {
      const after = Number.parseInt(url.searchParams.get("after") ?? "0", 10);
      const messages = await callOrb("listChatMessages", [
        Number.isFinite(after) && after > 0 ? after : 0,
        80,
      ]);
      return Response.json({ messages });
    },

    chatStream() {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(": connected\n\nevent: presence\ndata: \n\n"),
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        },
      });
    },

    chatPresence() {
      return Response.json({ ok: true });
    },
  };
}
