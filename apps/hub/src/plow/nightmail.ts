import type { FeedFetch } from "../shared/feed-fetch.ts";
import {
  campaignBodyToBlockHtml,
  createListsNightmailMailer,
  createListsOutboxMailer,
  NightmailError,
  type ListsMailer,
  type ListsOutboxMessage,
} from "../shared/nightmail.ts";

export { campaignBodyToBlockHtml, NightmailError };
export type PlowOutboxMessage = ListsOutboxMessage;

/**
 * List-bound Nightmail adapter for Where the Plow mail, delegating all HTTP
 * transport and dev-outbox recording to `orbs/lists/nightmail.ts`.
 */

interface PlowConfirmationEmail {
  readonly to: string;
  readonly name: string | null;
  readonly confirmUrl: string;
  readonly unsubscribeUrl: string;
  /** Stable per subscriber+token so a retried request never double-sends. */
  readonly idempotencyKey: string;
}

interface PlowListContact {
  readonly email: string;
  readonly name: string | null;
  readonly source: string;
  readonly evidence: string;
  readonly occurredAt: number;
  readonly properties: Record<string, string | boolean>;
}

interface PlowCampaignSend {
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

export interface NightmailConfig {
  readonly apiKey: string;
  readonly listId: string;
  readonly from: string;
  readonly fromName: string;
  readonly baseUrl?: string;
  readonly fetchFn?: FeedFetch;
}

const PLOW_LIST_NAME = "Where the Plow";
const PLOW_UNSUBSCRIBE_SOURCE = "Where the Plow unsubscribe link";

function renderConfirmationText(email: PlowConfirmationEmail): string {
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

function bindPlowMailer(
  inner: ListsMailer,
  defaults: { listId: string; from: string; fromName: string },
): PlowMailer {
  return {
    kind: inner.kind,
    sendConfirmation(email) {
      return inner.sendConfirmation({
        ...email,
        listName: PLOW_LIST_NAME,
        from: defaults.from,
        fromName: defaults.fromName,
        text: renderConfirmationText(email),
      });
    },
    addToList(contact) {
      return inner.addToList({
        ...contact,
        nightmailListId: defaults.listId,
      });
    },
    removeFromList(contactId, occurredAt) {
      return inner.removeFromList({
        nightmailListId: defaults.listId,
        contactId,
        occurredAt,
        unsubscribeSource: PLOW_UNSUBSCRIBE_SOURCE,
      });
    },
    sendCampaign(campaign) {
      return inner.sendCampaign({
        ...campaign,
        nightmailListId: defaults.listId,
        from: defaults.from,
        fromName: defaults.fromName,
      });
    },
  };
}

export function createNightmailMailer(config: NightmailConfig): PlowMailer {
  return bindPlowMailer(createListsNightmailMailer(config), config);
}

/** Local development / test mailer: records everything, sends nothing. */
export function createOutboxMailer(now: () => number = Date.now) {
  const inner = createListsOutboxMailer(now);
  const bound = bindPlowMailer(inner, {
    listId: "plow",
    from: "plow@harrhy.xyz",
    fromName: PLOW_LIST_NAME,
  });
  const mailer: PlowMailer & {
    readonly messages: readonly PlowOutboxMessage[];
  } = {
    ...bound,
    messages: inner.messages,
  };
  return mailer;
}
