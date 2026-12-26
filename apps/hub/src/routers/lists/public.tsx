import { jsonResponse } from "@harrhy/orbit/http";
import { warnCurrentLog } from "../../logging.ts";
import { ListsError } from "../../orbs/lists/store.ts";
import { clientAddress } from "../../telemetry-enrichment.ts";
import { renderHtml } from "../../views/html.ts";
import {
  ListsDirectoryPage,
  ListsMessagePage,
  ListSubscribePage,
  ListsUnsubscribePage,
  type ListMathChallenge,
} from "../../views/lists/index.ts";
import type { ListsActions, ListsAuthDeps, ListsClient } from "./index.ts";

const CHALLENGE_TTL_MS = 30 * 60 * 1000;
const FALLBACK_CHALLENGE_SECRET = "lists-math-challenge-dev-secret";
const LISTS_SIGNUP_WINDOW_MS = 5 * 60_000;
const LISTS_SIGNUP_MAX_PER_IP = 15;

const listsSignupRateWindows = new Map<
  string,
  { count: number; resetAt: number }
>();
const consumedChallengeNonces = new Map<string, number>();

function pruneConsumedChallengeNonces(nowMs: number): void {
  if (consumedChallengeNonces.size <= 2000) return;
  for (const [nonce, exp] of consumedChallengeNonces) {
    if (nowMs > exp) consumedChallengeNonces.delete(nonce);
  }
}

function checkListsSignupRateLimit(
  request: Request,
  nowMs = Date.now(),
): { limited: false } | { limited: true; retryAfterSeconds: number } {
  if (listsSignupRateWindows.size > 1000) {
    for (const [k, v] of listsSignupRateWindows) {
      if (nowMs >= v.resetAt) listsSignupRateWindows.delete(k);
    }
  }
  const ip = clientAddress(request) || "local";
  const entry = listsSignupRateWindows.get(ip);
  if (!entry || nowMs >= entry.resetAt) {
    listsSignupRateWindows.set(ip, {
      count: 1,
      resetAt: nowMs + LISTS_SIGNUP_WINDOW_MS,
    });
    return { limited: false };
  }
  entry.count += 1;
  if (entry.count > LISTS_SIGNUP_MAX_PER_IP) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((entry.resetAt - nowMs) / 1000),
    );
    return { limited: true, retryAfterSeconds };
  }
  return { limited: false };
}

export function resetListsSignupRateLimits(): void {
  listsSignupRateWindows.clear();
  consumedChallengeNonces.clear();
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded =
      input.replaceAll("-", "+").replaceAll("_", "/") +
      "=".repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function signChallengePayload(
  payloadB64: string,
  secret: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  return toBase64Url(new Uint8Array(sig));
}

async function createMathChallenge(
  secret: string,
  listId?: string,
): Promise<ListMathChallenge> {
  const rand = new Uint8Array(10);
  crypto.getRandomValues(rand);
  const a = 2 + (rand[0]! % 11);
  const b = 2 + (rand[1]! % 11);
  const nonce = toBase64Url(rand.subarray(2));
  const exp = Date.now() + CHALLENGE_TTL_MS;
  const payloadB64 = toBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        a,
        b,
        exp,
        nonce,
        ...(listId ? { list: listId } : {}),
      }),
    ),
  );
  const sig = await signChallengePayload(payloadB64, secret);
  return {
    prompt: `Quick check: what is ${a} + ${b}?`,
    token: `${payloadB64}.${sig}`,
  };
}

async function verifyMathChallenge(
  token: string,
  answerRaw: string,
  secret: string,
  expectedListId?: string,
): Promise<boolean> {
  const parts = token.trim().split(".");
  if (parts.length !== 2) return false;
  const [payloadB64, providedSig] = parts as [string, string];
  const expectedSig = await signChallengePayload(payloadB64, secret);
  if (providedSig.length !== expectedSig.length) return false;
  let diff = 0;
  for (let i = 0; i < expectedSig.length; i++) {
    diff |= providedSig.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  }
  if (diff !== 0) return false;
  const decoded = fromBase64Url(payloadB64);
  if (!decoded) return false;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(decoded)) as {
      a?: number;
      b?: number;
      exp?: number;
      nonce?: string;
      list?: string;
    };
    if (
      typeof parsed.a !== "number" ||
      typeof parsed.b !== "number" ||
      typeof parsed.exp !== "number"
    ) {
      return false;
    }
    const nowMs = Date.now();
    if (nowMs > parsed.exp) return false;
    if (
      expectedListId &&
      typeof parsed.list === "string" &&
      parsed.list !== expectedListId
    ) {
      return false;
    }
    const cleanAnswer = answerRaw.trim();
    if (!/^\d{1,3}$/.test(cleanAnswer)) return false;
    const answer = Number(cleanAnswer);
    if (!Number.isInteger(answer) || answer !== parsed.a + parsed.b) {
      return false;
    }
    if (typeof parsed.nonce === "string" && parsed.nonce.length > 0) {
      pruneConsumedChallengeNonces(nowMs);
      const existingExp = consumedChallengeNonces.get(parsed.nonce);
      if (existingExp !== undefined && nowMs <= existingExp) {
        return false;
      }
      consumedChallengeNonces.set(parsed.nonce, parsed.exp);
    }
    return true;
  } catch {
    return false;
  }
}

function wantsJson(request: Request): boolean {
  const accept = (request.headers.get("Accept") ?? "").toLowerCase();
  return accept.includes("application/json") && !accept.includes("text/html");
}

async function resolvePublicViewer(
  client: ListsClient,
  auth: ListsAuthDeps | undefined,
  request: Request,
): Promise<{ actorHandle: string | null; canManage: boolean }> {
  if (!auth) return { actorHandle: null, canManage: false };
  const session = await auth.getSession(request).catch(() => null);
  if (!session?.did) return { actorHandle: null, canManage: false };
  const caps = await Promise.resolve(client.capabilities(session.did)).catch(
    () => null,
  );
  return {
    actorHandle: session.handle ?? null,
    canManage: Boolean(caps?.canManageAny),
  };
}

export function createPublicActions(
  client: ListsClient,
  auth?: ListsAuthDeps,
): Pick<
  ListsActions,
  | "home"
  | "listPage"
  | "listSubscribe"
  | "confirm"
  | "unsubscribe"
  | "unsubscribeAction"
> {
  return {
    async home({ request }) {
      const [lists, viewer] = await Promise.all([
        client.listLists({ publicOnly: true }),
        resolvePublicViewer(client, auth, request),
      ]);
      return renderHtml(
        <ListsDirectoryPage
          lists={lists}
          actorHandle={viewer.actorHandle}
          canManage={viewer.canManage}
        />,
      );
    },

    async listPage({ request, url, params }) {
      const challengeSecret =
        auth?.getSessionSecret() || FALLBACK_CHALLENGE_SECRET;
      const [list, viewer] = await Promise.all([
        client.getList(params.slug),
        resolvePublicViewer(client, auth, request),
      ]);
      if (!list || list.public_signup === 0) {
        return renderHtml(
          <ListsMessagePage
            title="List not found"
            body="That mailing list does not exist or is not open for public signups."
            backHref="/"
            backLabel="All lists"
          />,
          404,
        );
      }
      const challenge = await createMathChallenge(
        challengeSecret,
        list.list_id,
      );
      return renderHtml(
        <ListSubscribePage
          list={list}
          challenge={challenge}
          subscribed={url.searchParams.get("subscribed") === "1"}
          error={url.searchParams.get("error")}
          actorHandle={viewer.actorHandle}
          canManage={viewer.canManage}
        />,
      );
    },

    async listSubscribe({ request, url, params }) {
      const challengeSecret =
        auth?.getSessionSecret() || FALLBACK_CHALLENGE_SECRET;
      const list = await client.getList(params.slug);
      if (!list || list.public_signup === 0) {
        if (wantsJson(request)) {
          return jsonResponse({ error: "List not found" }, 404, "no-store");
        }
        return renderHtml(
          <ListsMessagePage
            title="List not found"
            body="That mailing list does not exist or is not open for public signups."
          />,
          404,
        );
      }

      const rateCheck = checkListsSignupRateLimit(request);
      if (rateCheck.limited) {
        warnCurrentLog("lists.signup_blocked", undefined, {
          reason: "rate_limit",
          list_id: list.list_id,
        });
        const message =
          "Too many signup attempts. Please wait a few minutes and try again.";
        if (wantsJson(request)) {
          const res = jsonResponse({ error: message }, 429, "no-store");
          res.headers.set("Retry-After", String(rateCheck.retryAfterSeconds));
          return res;
        }
        const [viewer, challenge] = await Promise.all([
          resolvePublicViewer(client, auth, request),
          createMathChallenge(challengeSecret, list.list_id),
        ]);
        const res = await renderHtml(
          <ListSubscribePage
            list={list}
            challenge={challenge}
            error={message}
            actorHandle={viewer.actorHandle}
            canManage={viewer.canManage}
          />,
          429,
        );
        res.headers.set("Retry-After", String(rateCheck.retryAfterSeconds));
        return res;
      }

      const form = await request.formData().catch(() => null);
      if (!form) {
        if (wantsJson(request)) {
          return jsonResponse({ error: "Invalid form data" }, 400, "no-store");
        }
        return renderHtml(
          <ListSubscribePage
            list={list}
            challenge={await createMathChallenge(challengeSecret, list.list_id)}
            error="Could not read form submission. Try again."
          />,
          400,
        );
      }

      // Honeypot field: silently drop automated submissions without sending mail.
      if (String(form.get("website") ?? "").trim()) {
        warnCurrentLog("lists.signup_blocked", undefined, {
          reason: "honeypot",
          list_id: list.list_id,
        });
        if (wantsJson(request)) {
          return jsonResponse({ status: "check_email" }, 200, "no-store");
        }
        return renderHtml(
          <ListSubscribePage
            list={list}
            challenge={await createMathChallenge(challengeSecret, list.list_id)}
            subscribed
          />,
        );
      }

      const email = String(form.get("email") ?? "").trim();
      const name = String(form.get("name") ?? "").trim() || null;

      // Signed math check to block automated signup spam.
      const challengeToken = String(form.get("challenge_token") ?? "");
      const challengeAnswer = String(form.get("challenge_answer") ?? "");
      const challengeOk = await verifyMathChallenge(
        challengeToken,
        challengeAnswer,
        challengeSecret,
        list.list_id,
      );
      if (!challengeOk) {
        warnCurrentLog("lists.signup_blocked", undefined, {
          reason: "math_challenge",
          list_id: list.list_id,
        });
        const message = "Please answer the quick math check to subscribe.";
        if (wantsJson(request)) {
          return jsonResponse({ error: message }, 400, "no-store");
        }
        const [viewer, challenge] = await Promise.all([
          resolvePublicViewer(client, auth, request),
          createMathChallenge(challengeSecret, list.list_id),
        ]);
        return renderHtml(
          <ListSubscribePage
            list={list}
            challenge={challenge}
            email={email}
            name={name ?? ""}
            error={message}
            actorHandle={viewer.actorHandle}
            canManage={viewer.canManage}
          />,
          400,
        );
      }

      try {
        await client.subscribe(list.list_id, {
          email,
          name,
          confirmBaseUrl: url.origin,
        });
        if (wantsJson(request)) {
          return jsonResponse({ status: "check_email" }, 200, "no-store");
        }
        const [viewer, challenge] = await Promise.all([
          resolvePublicViewer(client, auth, request),
          createMathChallenge(challengeSecret, list.list_id),
        ]);
        return renderHtml(
          <ListSubscribePage
            list={list}
            challenge={challenge}
            subscribed
            actorHandle={viewer.actorHandle}
            canManage={viewer.canManage}
          />,
        );
      } catch (err) {
        const status = err instanceof ListsError ? err.status : 400;
        const message =
          err instanceof ListsError
            ? err.message
            : "Enter a valid email address and try again.";
        if (wantsJson(request)) {
          return jsonResponse({ error: message }, status, "no-store");
        }
        const [viewer, challenge] = await Promise.all([
          resolvePublicViewer(client, auth, request),
          createMathChallenge(challengeSecret, list.list_id),
        ]);
        return renderHtml(
          <ListSubscribePage
            list={list}
            challenge={challenge}
            email={email}
            name={name ?? ""}
            error={message}
            actorHandle={viewer.actorHandle}
            canManage={viewer.canManage}
          />,
          status,
        );
      }
    },

    async confirm({ url }) {
      const token = (url.searchParams.get("token") ?? "").trim();
      const result = token
        ? await client.confirm(token)
        : { status: "invalid" as const };
      if (result.status === "confirmed") {
        return renderHtml(
          <ListsMessagePage
            title="Subscription confirmed"
            body={`You are now subscribed to ${result.listName}.`}
            backHref={`/${result.listId}`}
            backLabel={`Back to ${result.listName}`}
          />,
        );
      }
      return renderHtml(
        <ListsMessagePage
          title="Invalid or expired link"
          body="That confirmation link is no longer valid. Submit your email again to receive a fresh link."
          backHref="/"
          backLabel="All mailing lists"
        />,
        400,
      );
    },

    async unsubscribe({ url }) {
      const token = (url.searchParams.get("token") ?? "").trim();
      const preview = token ? await client.getUnsubscribePreview(token) : null;
      return renderHtml(
        <ListsUnsubscribePage
          token={token}
          listName={preview?.listName ?? null}
        />,
      );
    },

    async unsubscribeAction({ request, url }) {
      const form = await request.formData().catch(() => null);
      const rawFormToken = form?.get("token");
      const formToken =
        typeof rawFormToken === "string" ? rawFormToken.trim() : "";
      const token = formToken || (url.searchParams.get("token") ?? "").trim();
      const result = token
        ? await client.unsubscribe(token)
        : { status: "invalid" as const };
      if (result.status === "unsubscribed") {
        return renderHtml(
          <ListsMessagePage
            title="Unsubscribed"
            body={`You have been unsubscribed from ${result.listName} and will not receive further mail from this list.`}
            backHref="/"
            backLabel="All mailing lists"
          />,
        );
      }
      return renderHtml(
        <ListsMessagePage
          title="Invalid unsubscribe link"
          body="That unsubscribe link is no longer valid. Reply to any email if you need manual removal."
          backHref="/"
          backLabel="All mailing lists"
        />,
        400,
      );
    },
  };
}
