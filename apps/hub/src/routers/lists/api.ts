import { jsonResponse } from "@harrhy/orbit/http";
import { ListsError } from "../../orbs/lists/store.ts";
import { timingSafeEqualString } from "../fourm/helpers.tsx";
import type { ListsActions, ListsClient, ListsRouterOptions } from "./index.ts";

function verifyListsAdminBearer(
  request: Request,
  expectedPassword?: string,
): boolean {
  const expected = expectedPassword?.trim();
  if (!expected) return false;
  const auth = request.headers.get("Authorization") ?? "";
  const provided = auth.startsWith("Bearer ")
    ? auth.slice("Bearer ".length).trim()
    : "";
  return Boolean(provided && timingSafeEqualString(provided, expected));
}

export function createApiActions(
  client: ListsClient,
  options?: ListsRouterOptions,
): Pick<ListsActions, "adminSyncNightmail"> {
  return {
    async adminSyncNightmail({ request }) {
      if (!verifyListsAdminBearer(request, options?.adminPassword)) {
        return new Response("Unauthorized", { status: 401 });
      }
      let listId: string | null = null;
      try {
        const body = (await request.json().catch(() => null)) as {
          listId?: string;
        } | null;
        listId = body?.listId?.trim() || null;
      } catch {
        // Optional body
      }
      try {
        const result = await client.syncAllToNightmail(
          "system:admin-sync",
          listId,
        );
        return Response.json(result);
      } catch (err) {
        const status = err instanceof ListsError ? err.status : 500;
        const message =
          err instanceof Error ? err.message : "Nightmail sync failed";
        return jsonResponse({ error: message }, status, "no-store");
      }
    },
  };
}
