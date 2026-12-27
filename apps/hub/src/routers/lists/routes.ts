import { get, post, route } from "remix/routes";

export const listsRoutes = route({
  home: get("/"),
  authCallback: get("/_auth/callback"),
  logout: post("/logout"),
  manage: get("/manage"),
  manageAction: post("/manage/action"),
  adminSyncNightmail: post("/api/admin/sync-nightmail"),
  confirm: get("/confirm"),
  unsubscribe: get("/unsubscribe"),
  unsubscribeAction: post("/unsubscribe"),
  listPage: get("/:slug"),
  listSubscribe: post("/:slug/subscribe"),
});
