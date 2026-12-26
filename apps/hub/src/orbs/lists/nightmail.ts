import { escapeHtml } from "@harrhy/orbit/std";

/**
 * Generalized per-list Nightmail (nightmail.dev) v1 client for `ListsOrb` and `PlowOrb`.
 *
 * Double opt-in is owned by `ListsOrb`: transactional confirmation emails go
 * out on signup, and only confirmed subscriptions join the target Nightmail
 * list (with explicit consent evidence recorded on the Nightmail contact).
 * When `NIGHTMAIL_API_KEY` is absent, `ListsOrb` falls back to an in-memory
 * dev outbox (`createListsOutboxMailer`).
 */

type ListsFetch = (input: string, init?: RequestInit) => Promise<Response>;

interface ListsConfirmationEmail {
  readonly to: string;
  readonly name: string | null;
  readonly listName: string;
  readonly from: string;
  readonly fromName: string;
  readonly confirmUrl: string;
  readonly unsubscribeUrl: string;
  /** Stable per subscription+token so a retried request never double-sends. */
  readonly idempotencyKey: string;
  /** Optional custom plain-text confirmation body override. */
  readonly text?: string;
}

interface ListsListContact {
  readonly nightmailListId: string;
  readonly email: string;
  readonly name: string | null;
  readonly source: string;
  readonly evidence: string;
  readonly occurredAt: number;
  readonly properties?: Record<string, string | boolean>;
}

interface ListsRemoveFromListInput {
  readonly nightmailListId: string;
  readonly contactId: string;
  readonly occurredAt: number;
  /** When set, records an explicit `unsubscribed` consent event on the contact before removing list membership. */
  readonly unsubscribeSource?: string;
}

interface ListsCampaignSend {
  readonly nightmailListId: string;
  readonly from: string;
  readonly fromName: string;
  readonly name: string;
  readonly subject: string;
  readonly html: string;
  /** Where this list's consent comes from (passed to Nightmail campaign send). */
  readonly consentSource: string | null;
}

export interface ListsMailer {
  readonly kind: "nightmail" | "outbox";
  ensureRemoteList(input: {
    readonly name: string;
    readonly description?: string;
  }): Promise<{ listId: string; created: boolean }>;
  sendConfirmation(email: ListsConfirmationEmail): Promise<{ id: string }>;
  addToList(contact: ListsListContact): Promise<{ contactId: string }>;
  removeFromList(input: ListsRemoveFromListInput): Promise<void>;
  sendCampaign(campaign: ListsCampaignSend): Promise<{ campaignId: string }>;
}

export class NightmailError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "NightmailError";
    this.status = status;
    this.code = code;
  }
}

export interface ListsNightmailConfig {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly fetchFn?: ListsFetch;
}

function renderConfirmationText(email: ListsConfirmationEmail): string {
  return [
    `Hi${email.name ? ` ${email.name}` : ""},`,
    "",
    `Someone (hopefully you) asked to subscribe to ${email.listName}.`,
    "",
    `Confirm your email: ${email.confirmUrl}`,
    "",
    "If this wasn't you, ignore this email and you won't hear from us again.",
    `Unsubscribe at any time: ${email.unsubscribeUrl}`,
  ].join("\n");
}

/** Plain-text campaign body -> Nightmail block HTML (paragraphs only, escaped). */
export function campaignBodyToBlockHtml(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return "<p></p>";
  return trimmed
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para.trim()).replaceAll("\n", "<br>")}</p>`)
    .join("\n");
}

export function createListsNightmailMailer(
  config: ListsNightmailConfig,
): ListsMailer {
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

    async ensureRemoteList(input) {
      const targetName = input.name.trim().toLowerCase();
      const existing = await call<{
        data: Array<{ id: string; name: string }>;
      }>("GET", "/v1/lists?limit=100");
      const matched = existing.data.find(
        (l) => l.name.trim().toLowerCase() === targetName,
      );
      if (matched) {
        return { listId: matched.id, created: false };
      }
      const created = await call<{ id: string }>("POST", "/v1/lists", {
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
      });
      return { listId: created.id, created: true };
    },

    async sendConfirmation(email) {
      const queued = await call<{ id: string }>(
        "POST",
        "/v1/emails/send",
        {
          from: email.from,
          fromName: email.fromName,
          to: email.to,
          subject: `Confirm your ${email.listName} signup`,
          text: email.text ?? renderConfirmationText(email),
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
          ...(contact.properties ? { properties: contact.properties } : {}),
          listIds: [contact.nightmailListId],
        });
        contactId = created.id;
      } catch (err) {
        if (!(err instanceof NightmailError) || err.status !== 409) throw err;
        const existing = await findContactId(contact.email);
        if (!existing) throw err;
        contactId = existing;
        await call(
          "POST",
          `/v1/lists/${encodeURIComponent(contact.nightmailListId)}/members`,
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
      ).catch((err: unknown) => {
        if (
          err instanceof NightmailError &&
          /newer than the prior consent/i.test(err.message)
        ) {
          return;
        }
        throw err;
      });
      return { contactId };
    },

    async removeFromList(input) {
      if (input.unsubscribeSource) {
        await call(
          "POST",
          `/v1/contacts/${encodeURIComponent(input.contactId)}/consent`,
          {
            status: "unsubscribed",
            source: input.unsubscribeSource,
            occurredAt: new Date(input.occurredAt).toISOString(),
          },
        );
      }
      await call(
        "DELETE",
        `/v1/lists/${encodeURIComponent(input.nightmailListId)}/members/${encodeURIComponent(input.contactId)}`,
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
          from: campaign.from,
          fromName: campaign.fromName,
          subject: campaign.subject,
          html: campaign.html,
          audience: { listId: campaign.nightmailListId },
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

export interface ListsOutboxMessage {
  readonly kind: "confirmation" | "list_add" | "list_remove" | "campaign";
  readonly listId?: string;
  readonly from?: string;
  readonly to?: string;
  readonly subject?: string;
  readonly body: string;
  readonly at: number;
}

/** Local development / test mailer: records everything, sends nothing. */
export function createListsOutboxMailer(now: () => number = Date.now) {
  const messages: ListsOutboxMessage[] = [];
  let seq = 0;
  const mailer: ListsMailer & {
    readonly messages: readonly ListsOutboxMessage[];
  } = {
    kind: "outbox",
    messages,
    async ensureRemoteList() {
      return { listId: `outbox-list-${++seq}`, created: true };
    },
    async sendConfirmation(email) {
      messages.push({
        kind: "confirmation",
        from: `${email.fromName} <${email.from}>`,
        to: email.to,
        subject: `Confirm your ${email.listName} signup`,
        body: email.text ?? renderConfirmationText(email),
        at: now(),
      });
      return { id: `outbox-${++seq}` };
    },
    async addToList(contact) {
      messages.push({
        kind: "list_add",
        listId: contact.nightmailListId,
        to: contact.email,
        body: contact.evidence,
        at: contact.occurredAt || now(),
      });
      return { contactId: `outbox-contact-${++seq}` };
    },
    async removeFromList(input) {
      messages.push({
        kind: "list_remove",
        listId: input.nightmailListId,
        body: input.contactId,
        at: input.occurredAt || now(),
      });
    },
    async sendCampaign(campaign) {
      messages.push({
        kind: "campaign",
        listId: campaign.nightmailListId,
        from: `${campaign.fromName} <${campaign.from}>`,
        subject: campaign.subject,
        body: campaign.html,
        at: now(),
      });
      return { campaignId: `outbox-campaign-${++seq}` };
    },
  };
  return mailer;
}
