import { get, route } from "remix/routes";

export const routes = route({
  home: get("/"),
  room: get("/rooms/:roomId"),
});
