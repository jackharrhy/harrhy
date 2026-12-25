import { jsonResponse } from "@harrhy/orbit/http";
import {
  ListsError,
  type ImportSubscriptionsInput,
} from "../../orbs/lists/store.ts";
import { timingSafeEqualString } from "../fourm/helpers.ts";
import type {
  ListsActions,
  ListsClient,
  ListsRouterOptions,
} from "./index.ts";

export function verifyListsAdminBearer(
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
): Pick<ListsActions, "adminImport"> {
  return {
    async adminImport({ request }) {
      if (!verifyListsAdminBearer(request, options?.adminPassword)) {
        return new Response("Unauthorized", { status: 401 });
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON payload" }, 400, "no-store");
      }

      if (
        !body ||
        typeof body !== "object" ||
        !Array.isArray((body as { subscriptions?: unknown }).subscriptions)
      ) {
        return jsonResponse(
          { error: "Payload must include a subscriptions array" },
          400,
          "no-store",
        );
      }

      try {
        const result = await client.importSubscriptions(
          "system:admin-import",
          body as ImportSubscriptionsInput,
        );
        return Response.json(result);
      } catch (err) {
        const status = err instanceof ListsError ? err.status : 400;
        const message =
          err instanceof Error ? err.message : "Import failed";
        return jsonResponse({ error: message }, status, "no-store");
      }
    },
  };
}
