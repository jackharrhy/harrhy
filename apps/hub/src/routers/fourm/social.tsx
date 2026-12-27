import { chatMessageHTML } from "../../fourm/chat-html.ts";
import { counterDocument, counterJSON } from "../../fourm/counter-widget.ts";
import { wantsJSON } from "../../fourm/http.ts";
import { playerDocument, playerJSON } from "../../fourm/player-widget.ts";
import { statusDocument, statusJSON } from "../../fourm/status-widget.ts";
import {
  buildFourmUserOrigin,
  toFourmSubdomain,
} from "../../fourm/subdomain.ts";
import { guestbookJSON } from "../../fourm/view-json.ts";
import { webringDocument, webringJSON } from "../../fourm/webring-widget.ts";
import { FourmError } from "../../orbs/fourm/store/index.ts";
import {
  Chat,
  guestbookDocument,
  GuestbookUniverse,
  renderGuestbookEntriesHtml,
} from "../../views/fourm/index.ts";
import {
  htmlFragment,
  htmlResponse,
  type FourmActions,
  type FourmRouterContext,
} from "./helpers.tsx";

function redirectWidgetToUserOrigin(
  request: Request,
  url: URL,
  username: string,
  widget: "counter" | "status" | "player",
): Response | null {
  if (!wantsJSON(request) && toFourmSubdomain(username)) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${buildFourmUserOrigin(url, username)}/u/${encodeURIComponent(username)}/${widget}`,
      },
    });
  }
  return null;
}

export function createSocialActions(
  ctx: FourmRouterContext,
): Pick<
  FourmActions,
  | "guestbook"
  | "signGuestbook"
  | "deleteGuestbook"
  | "guestbooks"
  | "universe"
  | "counter"
  | "status"
  | "player"
  | "webring"
  | "userWebringRandom"
  | "webringRandom"
  | "chat"
  | "postChat"
  | "chatMessages"
  | "chatStream"
  | "chatPresence"
> {
  const { callOrb, readSession, resolveViewer, redirectToLogin, renderDoc } =
    ctx;

  async function renderUniverse(request: Request) {
    const [members, viewer] = await Promise.all([
      callOrb("members", []),
      resolveViewer(request),
    ]);
    return renderDoc(
      "Guestbooks",
      viewer,
      <GuestbookUniverse members={members} />,
    );
  }

  async function handleWebringRandom(url: URL) {
    const ring = await callOrb("webring", [""]);
    if (!ring.members.length) {
      return Response.redirect(`${url.origin}/`, 303);
    }
    const pick = ring.members[Math.floor(Math.random() * ring.members.length)]!;
    const dest = toFourmSubdomain(pick.username)
      ? `${buildFourmUserOrigin(url, pick.username)}/`
      : `${url.origin}/u/${encodeURIComponent(pick.username)}`;
    return Response.redirect(dest, 303);
  }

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
      const gbUrl = `${url.origin}/u/${encodeURIComponent(params.username)}/guestbook`;
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url, gbUrl, request);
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
        return htmlFragment(
          await renderGuestbookEntriesHtml({
            owner: data.owner,
            entries: data.entries,
            member: viewer,
          }),
        );
      }
      return Response.redirect(gbUrl, 303);
    },

    async deleteGuestbook({ request, url, params }) {
      const entryId = Number.parseInt(params.id, 10);
      if (!Number.isFinite(entryId) || entryId < 1) {
        throw new FourmError(404, "Entry not found");
      }
      const gbUrl = `${url.origin}/u/${encodeURIComponent(params.username)}/guestbook`;
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url, gbUrl, request);
      await callOrb(
        "deleteGuestbook",
        [session.did, params.username, entryId],
        session.did,
      );
      if (request.headers.get("HX-Request") === "true") {
        const [data, viewer] = await Promise.all([
          callOrb("guestbook", [params.username]),
          resolveViewer(request),
        ]);
        return htmlFragment(
          await renderGuestbookEntriesHtml({
            owner: data.owner,
            entries: data.entries,
            member: viewer,
          }),
        );
      }
      return Response.redirect(gbUrl, 303);
    },

    async guestbooks({ request }) {
      return renderUniverse(request);
    },

    async universe({ request }) {
      return renderUniverse(request);
    },

    async counter({ request, url, params }) {
      const redir = redirectWidgetToUserOrigin(
        request,
        url,
        params.username,
        "counter",
      );
      if (redir) return redir;
      const data = await callOrb("counter", [params.username, true]);
      if (wantsJSON(request)) {
        return Response.json(counterJSON(data.owner, data.total_views));
      }
      return htmlResponse(counterDocument(data.owner, data.total_views));
    },

    async status({ request, url, params }) {
      const redir = redirectWidgetToUserOrigin(
        request,
        url,
        params.username,
        "status",
      );
      if (redir) return redir;
      const owner = await callOrb("status", [params.username]);
      if (wantsJSON(request)) return Response.json(statusJSON(owner));
      return htmlResponse(statusDocument(owner));
    },

    async player({ request, url, params }) {
      const redir = redirectWidgetToUserOrigin(
        request,
        url,
        params.username,
        "player",
      );
      if (redir) return redir;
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

    async userWebringRandom({ url }) {
      return handleWebringRandom(url);
    },

    async webringRandom({ url }) {
      return handleWebringRandom(url);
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
      if (!session?.did) {
        return redirectToLogin(url, `${url.origin}/chat`, request);
      }
      const form = await request.formData();
      const created = await callOrb(
        "postChatMessage",
        [session.did, String(form.get("message") ?? "")],
        session.did,
      );
      if (request.headers.get("HX-Request") === "true") {
        return htmlFragment(chatMessageHTML(created));
      }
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
            encoder.encode(
              ": connected\nretry: 30000\n\nevent: presence\ndata: \n\n",
            ),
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
