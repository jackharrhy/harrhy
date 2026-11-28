import type { MiddlewareContext } from "remix/router";
import type { csp } from "remix/middleware/csp";
import type { render } from "remix/middleware/render";

export type AppContext = MiddlewareContext<
  [ReturnType<typeof csp>, ReturnType<typeof render>]
>;

declare module "remix/router" {
  interface RouterTypes {
    context: AppContext;
  }
}
