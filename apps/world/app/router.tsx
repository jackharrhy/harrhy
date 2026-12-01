import { csp, getCspNonce } from "remix/middleware/csp";
import { render } from "remix/middleware/render";
import { createRouter, type MiddlewareContext } from "remix/router";
import { DEFAULT_ROOM_ID, resolveRoomId } from "../shared/rooms";
import { HomePage } from "./actions/home-page";
import { routes } from "./routes";

type Context = MiddlewareContext<
  [ReturnType<typeof csp>, ReturnType<typeof render>]
>;
const router = createRouter<Context>({
  middleware: [
    csp({
      policy: ({ nonce, context }) => {
        const reqUrl = new URL(context.request.url);
        const { host, protocol } = reqUrl;
        const connectSrc = [
          "data:",
          "'self'",
          (protocol === "https:" ? "wss://" : "ws://") + host,
        ];
        if (reqUrl.searchParams.get("renderer") === "wv") {
          const wsParam = reqUrl.searchParams.get("ws");
          if (wsParam) {
            try {
              const wsUrl = new URL(wsParam);
              if (wsUrl.protocol === "ws:" || wsUrl.protocol === "wss:") {
                connectSrc.push(wsUrl.origin);
              }
            } catch {
              // Ignore malformed ws override
            }
          }
        }
        return {
          defaultSrc: ["'none'"],
          scriptSrc: [
            "'self'",
            "'nonce-" + nonce + "'",
            "'wasm-unsafe-eval'",
            "'unsafe-eval'",
          ],
          styleSrc: ["'self'", "'nonce-" + nonce + "'"],
          styleSrcAttr: ["'unsafe-inline'"],
          connectSrc,
          imgSrc: ["'self'", "data:", "blob:"],
          mediaSrc: ["'self'", "data:", "blob:"],
          baseUri: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        };
      },
    }),
    render({
      assets: {
        async getScriptEntry(id) {
          if (id !== "file:///app/canvas.tsx")
            throw Error("Unknown World entry");
          return {
            href: "/assets/world.js",
            preloads: [],
            importMap: { imports: {} },
          };
        },
      },
    }),
  ],
});
router.map(routes.home, (context) =>
  context.render(
    <HomePage nonce={getCspNonce(context)} roomId={DEFAULT_ROOM_ID} />,
  ),
);
router.map(routes.room, (context) => {
  const roomId = resolveRoomId(context.params.roomId);
  if (!roomId) return new Response(null, { status: 404 });
  return context.render(
    <HomePage nonce={getCspNonce(context)} roomId={roomId} />,
  );
});
export { router };
