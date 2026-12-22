/**
 * Nightmail (nightmail.dev) client for Where the Plow mail.
 *
 * Double opt-in is owned here: Nightmail sends our transactional confirmation
 * email, and only confirmed subscribers become members of the Nightmail list
 * that campaigns target (with consent evidence recorded on the contact).
 */

import type { PlowFetch } from "./sources.ts";

export interface PlowConfirmationEmail {
  readonly to: string;
  readonly name: string | null;
  readonly confirmUrl: string;
  readonly unsubscribeUrl: string;
  /** Stable per subscriber+token so a retried request never double-sends. */
  readonly idempotencyKey: string;
}

export interface PlowListContact {
  readonly email: string;
  readonly name: string | null;
  readonly source: string;
  readonly evidence: string;
  readonly occurredAt: number;
  readonly properties: Record<string, string | boolean>;
}

export interface PlowCampaignSend {
  readonly name: string;
  readonly subject: string;
  readonly html: string;
  /** Required by Nightmail to skip the ramp plan: where this list's consent comes from. */
  readonly consentSource: string | null;
}

export interface PlowMailer {
  readonly kind: "nightmail" | "outbox";
  sendConfirmation(email: PlowConfirmationEmail): Promise<{ id: string }>;
  addToList(contact: PlowListContact): Promise<{ contactId: string }>;
  removeFromList(contactId: string, occurredAt: number): Promise<void>;
  sendCampaign(campaign: PlowCampaignSend): Promise<{ campaignId: string }>;
}

export class NightmailError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "NightmailError";
  }
}

export interface NightmailConfig {
  readonly apiKey: string;
  readonly listId: string;
  readonly from: string;
  readonly fromName: string;
  readonly baseUrl?: string;
  readonly fetchFn?: PlowFetch;
}

export function renderConfirmationText(email: PlowConfirmationEmail): string {
  return [
    `Hi${email.name ? ` ${email.name}` : ""},`,
    "",
    "Someone (hopefully you) asked to hear from Where the Plow about plow alerts and new features.",
    "",
    `Confirm your email: ${email.confirmUrl}`,
    "",
    "If this wasn't you, ignore this email and you won't hear from us again.",
    `Unsubscribe at any time: ${email.unsubscribeUrl}`,
  ].join("\n");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Plain-text campaign body → Nightmail block HTML (paragraphs only, escaped). */
export function campaignBodyToBlockHtml(body: string): string {
  return body
    .trim()
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para.trim()).replaceAll("\n", "<br>")}</p>`)
    .join("\n");
}

export function createNightmailMailer(config: NightmailConfig): PlowMailer {
  const baseUrl = config.baseUrl ?? "https://nightmail.dev";
  const fetchFn = config.fetchFn ?? fetch;

  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const res = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 204) return undefined as T;
    const payload = (await res.json().catch(() => null)) as
      | (T & { error?: { code?: string; message?: string } })
      | null;
    if (!res.ok) {
      throw new NightmailError(
        payload?.error?.message ??
          `Nightmail ${method} ${path} failed (${res.status})`,
        res.status,
        payload?.error?.code ?? null,
      );
    }
    return payload as T;
  }

  async function findContactId(email: string): Promise<string | null> {
    const found = await call<{ data: { id: string }[] }>(
      "GET",
      `/v1/contacts?email=${encodeURIComponent(email)}&limit=1`,
    );
    return found.data[0]?.id ?? null;
  }

  return {
    kind: "nightmail",

    async sendConfirmation(email) {
      const queued = await call<{ id: string }>(
        "POST",
        "/v1/emails/send",
        {
          from: config.from,
          fromName: config.fromName,
          to: email.to,
          subject: "Confirm your Where the Plow signup",
          text: renderConfirmationText(email),
          kind: "transactional",
          unsubscribe: { url: email.unsubscribeUrl },
        },
        { "Idempotency-Key": email.idempotencyKey },
      );
      return { id: queued.id };
    },

    async addToList(contact) {
      let contactId: string;
      try {
        const created = await call<{ id: string }>("POST", "/v1/contacts", {
          email: contact.email,
          ...(contact.name ? { name: contact.name } : {}),
          properties: contact.properties,
          listIds: [config.listId],
        });
        contactId = created.id;
      } catch (err) {
        if (!(err instanceof NightmailError) || err.status !== 409) throw err;
        const existing = await findContactId(contact.email);
        if (!existing) throw err;
        contactId = existing;
        await call(
          "POST",
          `/v1/lists/${encodeURIComponent(config.listId)}/members`,
          {
            contactIds: [contactId],
          },
        );
      }
      await call(
        "POST",
        `/v1/contacts/${encodeURIComponent(contactId)}/consent`,
        {
          status: "subscribed",
          source: contact.source.slice(0, 200),
          evidence: contact.evidence.slice(0, 2000),
          occurredAt: new Date(contact.occurredAt).toISOString(),
          confirmResubscribe: true,
        },
      );
      return { contactId };
    },

    async removeFromList(contactId, occurredAt) {
      await call(
        "POST",
        `/v1/contacts/${encodeURIComponent(contactId)}/consent`,
        {
          status: "unsubscribed",
          source: "Where the Plow unsubscribe link",
          occurredAt: new Date(occurredAt).toISOString(),
        },
      );
      await call(
        "DELETE",
        `/v1/lists/${encodeURIComponent(config.listId)}/members/${encodeURIComponent(contactId)}`,
      ).catch((err: unknown) => {
        if (!(err instanceof NightmailError) || err.status !== 404) throw err;
      });
    },

    async sendCampaign(campaign) {
      const created = await call<{ id: string; revision: number }>(
        "POST",
        "/v1/campaigns",
        {
          name: campaign.name,
          from: config.from,
          fromName: config.fromName,
          subject: campaign.subject,
          html: campaign.html,
          audience: { listId: config.listId },
        },
      );
      await call(
        "POST",
        `/v1/campaigns/${encodeURIComponent(created.id)}/send`,
        {
          revision: created.revision,
          ...(campaign.consentSource
            ? { consent: { confirmed: true, source: campaign.consentSource } }
            : {}),
        },
      );
      return { campaignId: created.id };
    },
  };
}

export interface PlowOutboxMessage {
  readonly kind: "confirmation" | "list_add" | "list_remove" | "campaign";
  readonly to?: string;
  readonly subject?: string;
  readonly body: string;
  readonly at: number;
}

/** Local development / test mailer: records everything, sends nothing. */
export function createOutboxMailer(now: () => number = Date.now) {
  const messages: PlowOutboxMessage[] = [];
  let seq = 0;
  const mailer: PlowMailer & {
    readonly messages: readonly PlowOutboxMessage[];
  } = {
    kind: "outbox",
    messages,
    async sendConfirmation(email) {
      messages.push({
        kind: "confirmation",
        to: email.to,
        subject: "Confirm your Where the Plow signup",
        body: renderConfirmationText(email),
        at: now(),
      });
      return { id: `outbox-${++seq}` };
    },
    async addToList(contact) {
      messages.push({
        kind: "list_add",
        to: contact.email,
        body: contact.evidence,
        at: now(),
      });
      return { contactId: `outbox-contact-${++seq}` };
    },
    async removeFromList(contactId) {
      messages.push({ kind: "list_remove", body: contactId, at: now() });
    },
    async sendCampaign(campaign) {
      messages.push({
        kind: "campaign",
        subject: campaign.subject,
        body: campaign.html,
        at: now(),
      });
      return { campaignId: `outbox-campaign-${++seq}` };
    },
  };
  return mailer;
}
