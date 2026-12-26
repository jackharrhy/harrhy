import { and, asc, desc, eq } from "drizzle-orm";
import {
  createOrbMethod,
  defineOrb,
  OrbAuthError,
  orbQuery,
  OrbRuntime,
  z,
  type OrbAroundCallInfo,
  type OrbContext,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbOperationHook,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { orbitTuples, PLOW_REBAC_MODEL } from "@harrhy/orbit/rebac";
import {
  campaignBodyToBlockHtml,
  type PlowMailer,
} from "../../plow/nightmail.ts";
import type { PlowReading } from "../../plow/sources.ts";
import {
  PLOWCAMPAIGN_INITIAL_STATE,
  transitionPlowCampaign,
  type PlowCampaignEvent,
  type PlowCampaignState,
} from "../plow-campaign.machine.gen.ts";
import { PLOW_OPERATIONS } from "../plow-ops.gen.ts";
import {
  plowCampaigns,
  plowLiveVehicles,
  plowSchema,
  plowSubscribers,
} from "../plow-schema.gen.ts";
import {
  PLOWSUBSCRIBER_INITIAL_STATE,
  transitionPlowSubscriber,
  type PlowSubscriberEvent,
  type PlowSubscriberState,
} from "../plow-subscriber.machine.gen.ts";

const PLOW_SYSTEM_ID = "plow";
/** Service principal granted `ingest_live` so source pollers can push live snapshots. */
export const PLOW_SOURCE_PRINCIPAL_DID = "did:web:plow-source";
/** Minimum gap between confirmation emails to the same address. */
const PLOW_CONFIRMATION_COOLDOWN_MS = 5 * 60_000;
const MAX_CONFIRMATION_LOG_ENTRIES = 10_000;

export type PlowLiveVehicleRow = typeof plowLiveVehicles.$inferSelect;
type PlowSubscriberRow = typeof plowSubscribers.$inferSelect;
type PlowPublicSubscriberRow = Omit<
  PlowSubscriberRow,
  "confirm_token_hash" | "unsubscribe_token_hash"
>;
type PlowCampaignRow = typeof plowCampaigns.$inferSelect;
type PlowAccessRow = typeof orbitTuples.$inferSelect;

export interface PlowPrincipal {
  /** `null` for anonymous public callers (signup, confirm, unsubscribe, live view). */
  readonly did: string | null;
  /** True for public WebSocket viewer peers that must not invoke mutations. */
  readonly readOnly?: boolean;
}

export interface PlowRequestContext {
  readonly origin: string;
  readonly ip?: string | null;
  readonly userAgent?: string | null;
}

export interface PlowOrbEnv {
  readonly mailer: PlowMailer;
  /** Public origin used to build confirmation/unsubscribe links. */
  readonly origin: string;
  readonly now: () => number;
  /** Request context stored as consent evidence (never logged). */
  readonly requestContext?: { ip?: string | null; userAgent?: string | null };
  /** Per-Orb record of recent confirmation emails (cooldown against resend spam). */
  readonly confirmationLog?: Map<string, number>;
}

type PlowViewName = "live" | "subscribers" | "campaigns" | "access";
type PlowCtx = OrbContext<
  PlowPrincipal,
  PlowViewName,
  PlowOrbEnv,
  typeof plowSchema
>;

const plowMethod = createOrbMethod<
  PlowPrincipal,
  PlowViewName,
  PlowOrbEnv,
  typeof plowSchema
>();

// ── Helpers ─────────────────────────────────────────────────────────────

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function hashPlowToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function subscriberStep(
  state: PlowSubscriberState,
  event: PlowSubscriberEvent,
) {
  return transitionPlowSubscriber(state, event);
}

function campaignStep(
  state: PlowCampaignState,
  event: PlowCampaignEvent,
): PlowCampaignState {
  const next = transitionPlowCampaign(state, event);
  if (!next) {
    throw new Error(`Campaign is ${state}; cannot ${event}`);
  }
  return next;
}

function requireEnv(ctx: PlowCtx): PlowOrbEnv {
  if (!ctx.env) throw new Error("PlowOrb method requires mail environment");
  return ctx.env;
}

function linkFor(origin: string, path: string, token: string): string {
  const url = new URL(path, origin);
  url.searchParams.set("token", token);
  return url.toString();
}

function recordConfirmationSent(
  log: Map<string, number> | undefined,
  email: string,
  now: number,
): void {
  if (!log) return;
  if (!log.has(email) && log.size >= MAX_CONFIRMATION_LOG_ENTRIES) {
    for (const [key, sentAt] of log) {
      if (now - sentAt >= PLOW_CONFIRMATION_COOLDOWN_MS) log.delete(key);
    }
    while (log.size >= MAX_CONFIRMATION_LOG_ENTRIES) {
      const oldest = log.keys().next().value;
      if (oldest === undefined) break;
      log.delete(oldest);
    }
  }
  log.set(email, now);
}

async function sendConfirmationFor(
  ctx: PlowCtx,
  row: Pick<PlowSubscriberRow, "subscriber_id" | "email" | "display_name">,
  confirmToken: string,
  unsubscribeToken: string,
): Promise<void> {
  const env = requireEnv(ctx);
  await env.mailer.sendConfirmation({
    to: row.email,
    name: row.display_name,
    confirmUrl: linkFor(env.origin, "/confirm", confirmToken),
    unsubscribeUrl: linkFor(env.origin, "/unsubscribe", unsubscribeToken),
    idempotencyKey: `plow-confirm-${row.subscriber_id}-${confirmToken.slice(0, 12)}`,
  });
  recordConfirmationSent(env.confirmationLog, row.email, env.now());
}

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

const importedSubscriberSchema = z.object({
  email: emailSchema,
  name: z.string().trim().max(120).nullish(),
  wantsProjects: z.boolean().optional(),
  wantsSiliconharbour: z.boolean().optional(),
  note: z.string().trim().max(2000).nullish(),
  signedUpAt: z.string().max(64).nullish(),
});

// ── Orb definition ──────────────────────────────────────────────────────

function auditHook(
  action: string,
): OrbOperationHook<
  PlowPrincipal,
  PlowViewName,
  PlowOrbEnv,
  typeof plowSchema
> {
  return {
    after(ctx, input, result) {
      if (!ctx.rebac) return;
      const entityId = String(
        input.subscriber_id ??
          input.campaign_id ??
          input.campaignId ??
          input.did ??
          PLOW_SYSTEM_ID,
      );
      ctx.rebac.appendAudit({
        actorDid: ctx.principal?.did ?? "public",
        action,
        entityKind: action.toLowerCase().includes("campaign")
          ? "campaign"
          : action.includes("Role")
            ? "access"
            : "subscriber",
        entityId,
        scopeType: "system",
        scopeId: PLOW_SYSTEM_ID,
        afterJson: JSON.stringify(result ?? null),
      });
    },
  };
}

const PLOW_HOOKS: Record<
  string,
  OrbOperationHook<PlowPrincipal, PlowViewName, PlowOrbEnv, typeof plowSchema>
> = {
  subscribe: auditHook("subscribe"),
  confirmSubscription: auditHook("confirmSubscription"),
  unsubscribe: auditHook("unsubscribe"),
  importSubscribers: auditHook("importSubscribers"),
  sendCampaign: auditHook("sendCampaign"),
  grantPlowRole: auditHook("grantPlowRole"),
  revokePlowRole: auditHook("revokePlowRole"),
  draftCampaign: {
    prepare(ctx, input) {
      const id =
        typeof input.campaign_id === "string" && input.campaign_id
          ? input.campaign_id
          : null;
      if (id) return input;
      return {
        ...input,
        campaign_id: crypto.randomUUID(),
        campaign_state: PLOWCAMPAIGN_INITIAL_STATE,
        created_at: ctx.env?.now() ?? Date.now(),
      };
    },
    before(_ctx, _input, existing) {
      if (existing && existing.campaign_state !== "draft") {
        throw new Error(
          `Campaign is ${String(existing.campaign_state)}; only drafts can be edited`,
        );
      }
    },
  },
  deleteSubscriber: {
    async before(ctx, _input, existing) {
      const contactId = existing?.nightmail_contact_id;
      if (typeof contactId === "string" && contactId && ctx.env) {
        await ctx.env.mailer.removeFromList(contactId, ctx.env.now());
      }
    },
  },
};

const PlowOrb = defineOrb({
  id: "harrhy.plow",
  schema: plowSchema,
  rebac: PLOW_REBAC_MODEL,
  systemId: PLOW_SYSTEM_ID,
  operations: PLOW_OPERATIONS,
  hooks: PLOW_HOOKS,
  views: {
    live: (db): PlowLiveVehicleRow[] =>
      db
        .select()
        .from(plowLiveVehicles)
        .orderBy(
          asc(plowLiveVehicles.source_id),
          asc(plowLiveVehicles.vehicle_id),
        )
        .all(),
    subscribers: (db): PlowPublicSubscriberRow[] =>
      db
        .select()
        .from(plowSubscribers)
        .orderBy(desc(plowSubscribers.created_at))
        .all()
        .map(
          ({ confirm_token_hash: _c, unsubscribe_token_hash: _u, ...rest }) =>
            rest,
        ),
    campaigns: (db): PlowCampaignRow[] =>
      db
        .select()
        .from(plowCampaigns)
        .orderBy(desc(plowCampaigns.created_at))
        .all(),
    access: (db): PlowAccessRow[] =>
      db
        .select()
        .from(orbitTuples)
        .where(
          and(
            eq(orbitTuples.object_type, "system"),
            eq(orbitTuples.object_id, PLOW_SYSTEM_ID),
          ),
        )
        .all(),
  },
  queries: {
    listLiveVehicles: orbQuery(
      z.object({
        sourceId: z
          .string()
          .optional()
          .describe("Optional upstream source ID filter"),
      }),
      (ctx, input) => {
        const rows = ctx.db
          .select()
          .from(plowLiveVehicles)
          .orderBy(
            asc(plowLiveVehicles.source_id),
            asc(plowLiveVehicles.vehicle_id),
          )
          .all();
        return input.sourceId
          ? rows.filter((r) => r.source_id === input.sourceId)
          : rows;
      },
      { public: true, description: "List live snowplow vehicle positions" },
    ),
    getCapabilities: orbQuery(
      z.object({
        did: z.string().optional().describe("Target DID (defaults to caller)"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as PlowPrincipal | null;
        const callerDid = principal?.did?.trim() || null;
        if (
          input.did &&
          input.did !== callerDid &&
          (!callerDid ||
            !ctx.rebac?.check(
              "did",
              callerDid,
              "superadmin",
              "system",
              PLOW_SYSTEM_ID,
            ))
        ) {
          throw new OrbAuthError(
            "Only superadmins can inspect another DID's capabilities",
          );
        }
        const did = input.did ?? callerDid;
        if (!did || !ctx.rebac) {
          return {
            isSuperadmin: false,
            manageSubscribers: false,
            sendCampaigns: false,
          };
        }
        const check = (rel: string) =>
          ctx.rebac!.check("did", did, rel, "system", PLOW_SYSTEM_ID);
        return {
          isSuperadmin: check("superadmin"),
          manageSubscribers: check("manage_subscribers"),
          sendCampaigns: check("send_campaigns"),
        };
      },
      { description: "Inspect Plow ReBAC capabilities for a DID" },
    ),
  },
  methods: {
    ingestLiveSnapshot: plowMethod(
      z.object({
        sourceId: z.string().min(1).max(64),
        vehicles: z
          .array(
            z.object({
              vehicleId: z.string().min(1).max(128),
              description: z.string().max(200),
              vehicleType: z.string().max(64),
              lng: z.number().min(-180).max(180),
              lat: z.number().min(-90).max(90),
              bearing: z.number().nullable(),
              speed: z.number().nullable(),
              observedAt: z.number().int(),
            }),
          )
          .max(2000),
        receivedAt: z.number().int(),
      }),
      (ctx, input) => {
        ctx.db
          .delete(plowLiveVehicles)
          .where(eq(plowLiveVehicles.source_id, input.sourceId))
          .run();
        for (const v of input.vehicles) {
          ctx.db
            .insert(plowLiveVehicles)
            .values({
              source_id: input.sourceId,
              vehicle_id: v.vehicleId,
              description: v.description,
              vehicle_type: v.vehicleType,
              lng: v.lng,
              lat: v.lat,
              bearing: v.bearing === null ? null : Math.trunc(v.bearing),
              speed: v.speed,
              observed_at: v.observedAt,
              received_at: input.receivedAt,
            })
            .onConflictDoNothing()
            .run();
        }
        return { sourceId: input.sourceId, vehicles: input.vehicles.length };
      },
    ),

    subscribe: plowMethod(
      z.object({
        email: emailSchema,
        name: z.string().trim().max(120).nullish(),
        wantsProjects: z.boolean().default(false),
        wantsSiliconharbour: z.boolean().default(false),
        note: z.string().trim().max(2000).nullish(),
      }),
      async (ctx, input) => {
        const env = requireEnv(ctx);
        const now = env.now();
        const existing = ctx.db
          .select()
          .from(plowSubscribers)
          .where(eq(plowSubscribers.email, input.email))
          .get();
        // Same response for every case so signups can't probe who is subscribed.
        const accepted = { status: "check_email" as const };

        if (existing?.subscriber_state === "confirmed") return accepted;
        const lastSent = env.confirmationLog?.get(input.email);
        if (
          lastSent !== undefined &&
          now - lastSent < PLOW_CONFIRMATION_COOLDOWN_MS
        ) {
          return accepted;
        }

        const confirmToken = randomToken();
        const unsubscribeToken = randomToken();
        const evidence = JSON.stringify({
          form: "plow signup",
          requestedAt: new Date(now).toISOString(),
          ip: env.requestContext?.ip ?? null,
          userAgent: env.requestContext?.userAgent?.slice(0, 300) ?? null,
        });

        if (existing) {
          const next = subscriberStep(existing.subscriber_state, "resubscribe");
          if (!next) return accepted;
          ctx.db
            .update(plowSubscribers)
            .set({
              subscriber_state: next,
              display_name: input.name ?? existing.display_name,
              wants_projects: input.wantsProjects ? 1 : existing.wants_projects,
              wants_siliconharbour: input.wantsSiliconharbour
                ? 1
                : existing.wants_siliconharbour,
              note: input.note ?? existing.note,
              confirm_token_hash: await hashPlowToken(confirmToken),
              unsubscribe_token_hash: await hashPlowToken(unsubscribeToken),
              consent_evidence: evidence,
              unsubscribed_at: null,
            })
            .where(eq(plowSubscribers.subscriber_id, existing.subscriber_id))
            .run();
          await sendConfirmationFor(
            ctx,
            existing,
            confirmToken,
            unsubscribeToken,
          );
          return { ...accepted, subscriber_id: existing.subscriber_id };
        }

        const row = {
          subscriber_id: crypto.randomUUID(),
          email: input.email,
          display_name: input.name ?? null,
          subscriber_state: PLOWSUBSCRIBER_INITIAL_STATE,
          wants_plow_alerts: 1,
          wants_projects: input.wantsProjects ? 1 : 0,
          wants_siliconharbour: input.wantsSiliconharbour ? 1 : 0,
          note: input.note ?? null,
          signup_source: "plow signup form",
          confirm_token_hash: await hashPlowToken(confirmToken),
          unsubscribe_token_hash: await hashPlowToken(unsubscribeToken),
          consent_evidence: evidence,
          nightmail_contact_id: null,
          created_at: now,
          confirmed_at: null,
          unsubscribed_at: null,
        } satisfies PlowSubscriberRow;
        ctx.db.insert(plowSubscribers).values(row).run();
        await sendConfirmationFor(ctx, row, confirmToken, unsubscribeToken);
        return { ...accepted, subscriber_id: row.subscriber_id };
      },
      {
        public: true,
        description: "Request a double opt-in confirmation email",
      },
    ),

    confirmSubscription: plowMethod(
      z.object({ token: z.string().min(16).max(128) }),
      async (ctx, input) => {
        const env = requireEnv(ctx);
        const hash = await hashPlowToken(input.token);
        const row = ctx.db
          .select()
          .from(plowSubscribers)
          .where(eq(plowSubscribers.confirm_token_hash, hash))
          .get();
        if (!row) return { status: "invalid" as const };
        const next = subscriberStep(row.subscriber_state, "confirm");
        if (!next) return { status: "invalid" as const };
        if (row.subscriber_state === "confirmed") {
          return {
            status: "confirmed" as const,
            subscriber_id: row.subscriber_id,
          };
        }
        const now = env.now();
        const { contactId } = await env.mailer.addToList({
          email: row.email,
          name: row.display_name,
          source: "Where the Plow double opt-in",
          evidence: `Confirmed via emailed link at ${new Date(now).toISOString()}. Signup: ${row.consent_evidence ?? "n/a"}`,
          occurredAt: now,
          properties: {
            plow_alerts: row.wants_plow_alerts === 1,
            other_projects: row.wants_projects === 1,
            siliconharbour: row.wants_siliconharbour === 1,
          },
        });
        ctx.db
          .update(plowSubscribers)
          .set({
            subscriber_state: next,
            confirmed_at: now,
            nightmail_contact_id: contactId,
          })
          .where(eq(plowSubscribers.subscriber_id, row.subscriber_id))
          .run();
        return {
          status: "confirmed" as const,
          subscriber_id: row.subscriber_id,
        };
      },
      {
        public: true,
        description: "Confirm a subscription from the emailed link",
      },
    ),

    unsubscribe: plowMethod(
      z.object({ token: z.string().min(16).max(128) }),
      async (ctx, input) => {
        const env = requireEnv(ctx);
        const hash = await hashPlowToken(input.token);
        const row = ctx.db
          .select()
          .from(plowSubscribers)
          .where(eq(plowSubscribers.unsubscribe_token_hash, hash))
          .get();
        if (!row) return { status: "invalid" as const };
        const next = subscriberStep(row.subscriber_state, "unsubscribe");
        if (!next) return { status: "invalid" as const };
        const now = env.now();
        if (
          row.subscriber_state !== "unsubscribed" &&
          row.nightmail_contact_id
        ) {
          await env.mailer.removeFromList(row.nightmail_contact_id, now);
        }
        ctx.db
          .update(plowSubscribers)
          .set({
            subscriber_state: next,
            unsubscribed_at: row.unsubscribed_at ?? now,
            confirm_token_hash: null,
          })
          .where(eq(plowSubscribers.subscriber_id, row.subscriber_id))
          .run();
        return {
          status: "unsubscribed" as const,
          subscriber_id: row.subscriber_id,
        };
      },
      { public: true, description: "Unsubscribe from the emailed link" },
    ),

    importSubscribers: plowMethod(
      z.object({
        source: z.string().trim().min(10).max(200),
        subscribers: z.array(importedSubscriberSchema).min(1).max(5000),
      }),
      async (ctx, input) => {
        const env = requireEnv(ctx);
        let imported = 0;
        let skipped = 0;
        const seen = new Set<string>();
        for (const s of input.subscribers) {
          if (seen.has(s.email)) {
            skipped += 1;
            continue;
          }
          seen.add(s.email);
          const existing = ctx.db
            .select({ id: plowSubscribers.subscriber_id })
            .from(plowSubscribers)
            .where(eq(plowSubscribers.email, s.email))
            .get();
          // Existing rows (including anyone who unsubscribed) are never overridden by an import.
          if (existing) {
            skipped += 1;
            continue;
          }
          const state = subscriberStep(
            PLOWSUBSCRIBER_INITIAL_STATE,
            "import_consent",
          )!;
          const now = env.now();
          const evidence = `${input.source}${s.signedUpAt ? ` (signed up ${s.signedUpAt})` : ""}`;
          const { contactId } = await env.mailer.addToList({
            email: s.email,
            name: s.name ?? null,
            source: input.source,
            evidence,
            occurredAt: now,
            properties: {
              plow_alerts: true,
              other_projects: s.wantsProjects === true,
              siliconharbour: s.wantsSiliconharbour === true,
            },
          });
          ctx.db
            .insert(plowSubscribers)
            .values({
              subscriber_id: crypto.randomUUID(),
              email: s.email,
              display_name: s.name ?? null,
              subscriber_state: state,
              wants_plow_alerts: 1,
              wants_projects: s.wantsProjects ? 1 : 0,
              wants_siliconharbour: s.wantsSiliconharbour ? 1 : 0,
              note: s.note ?? null,
              signup_source: "legacy import",
              confirm_token_hash: null,
              unsubscribe_token_hash: await hashPlowToken(randomToken()),
              consent_evidence: evidence,
              nightmail_contact_id: contactId,
              created_at: now,
              confirmed_at: now,
              unsubscribed_at: null,
            })
            .run();
          imported += 1;
        }
        return { imported, skipped };
      },
    ),

    sendCampaign: plowMethod(
      z.object({
        campaignId: z.string().min(1),
        consentSource: z.string().trim().min(10).max(500).nullish(),
      }),
      async (ctx, input) => {
        const env = requireEnv(ctx);
        const row = ctx.db
          .select()
          .from(plowCampaigns)
          .where(eq(plowCampaigns.campaign_id, input.campaignId))
          .get();
        if (!row) throw new Error("Campaign not found");
        const sending = campaignStep(row.campaign_state, "send");
        const recipients = ctx.db
          .select({ id: plowSubscribers.subscriber_id })
          .from(plowSubscribers)
          .where(eq(plowSubscribers.subscriber_state, "confirmed"))
          .all().length;
        ctx.db
          .update(plowCampaigns)
          .set({
            campaign_state: sending,
            recipient_count: recipients,
            last_error: null,
          })
          .where(eq(plowCampaigns.campaign_id, row.campaign_id))
          .run();
        try {
          const { campaignId } = await env.mailer.sendCampaign({
            name: `Where the Plow: ${row.campaign_subject}`.slice(0, 200),
            subject: row.campaign_subject,
            html: campaignBodyToBlockHtml(row.campaign_body),
            consentSource: input.consentSource ?? null,
          });
          const sent = campaignStep(sending, "delivered");
          ctx.db
            .update(plowCampaigns)
            .set({
              campaign_state: sent,
              nightmail_campaign_id: campaignId,
              sent_at: env.now(),
            })
            .where(eq(plowCampaigns.campaign_id, row.campaign_id))
            .run();
          return { campaign_id: row.campaign_id, state: sent, recipients };
        } catch (err) {
          const failed = campaignStep(sending, "fail");
          const message = err instanceof Error ? err.message : String(err);
          ctx.db
            .update(plowCampaigns)
            .set({ campaign_state: failed, last_error: message.slice(0, 500) })
            .where(eq(plowCampaigns.campaign_id, row.campaign_id))
            .run();
          return {
            campaign_id: row.campaign_id,
            state: failed,
            error: message,
          };
        }
      },
    ),

    grantPlowRole: plowMethod(
      z.object({
        did: z.string().regex(/^did:[a-z0-9]+:[a-zA-Z0-9._:%-]+$/),
        relation: z.enum(["manage_subscribers", "send_campaigns"]),
      }),
      (ctx, input) => {
        ctx.rebac!.grant(
          {
            objectType: "system",
            objectId: PLOW_SYSTEM_ID,
            relation: input.relation,
            subjectType: "did",
            subjectId: input.did,
          },
          ctx.principal.did ?? "system",
        );
        return { did: input.did, relation: input.relation };
      },
    ),

    revokePlowRole: plowMethod(
      z.object({
        did: z.string().trim().min(1),
        relation: z.enum(["manage_subscribers", "send_campaigns"]),
      }),
      (ctx, input) => {
        if (input.did === ctx.principal.did?.trim()) {
          throw new OrbAuthError("You cannot revoke your own access");
        }
        ctx.rebac!.revoke({
          objectType: "system",
          objectId: PLOW_SYSTEM_ID,
          relation: input.relation,
          subjectType: "did",
          subjectId: input.did,
        });
        return { did: input.did, relation: input.relation };
      },
    ),
  },
});

// ── Store (used by the Durable Object and tests) ────────────────────────

export interface PlowCapabilities {
  readonly isSuperadmin: boolean;
  readonly manageSubscribers: boolean;
  readonly sendCampaigns: boolean;
}

export interface PlowStoreOptions {
  readonly bootstrapSuperadminDids?: readonly string[];
  readonly aroundCall?: <T>(
    info: OrbAroundCallInfo<PlowPrincipal>,
    next: () => Promise<T>,
  ) => Promise<T>;
  readonly waitUntil?: (p: Promise<unknown>) => void;
}

export async function createPlowStore(
  storage: OrbStorageInput,
  options: PlowStoreOptions = {},
) {
  const runtime = new OrbRuntime(storage, PlowOrb, {
    aroundCall: options.aroundCall,
    waitUntil: options.waitUntil,
    authorize: (principal: PlowPrincipal, action) => {
      if (action.kind === "connect") return true;
      const did = principal?.did?.trim() || null;
      const hasDid = Boolean(did);
      if (action.kind === "view") {
        if (action.name === "live") return true;
        if (!did) return false;
        const caps = capabilities(did);
        if (action.name === "subscribers") return caps.manageSubscribers;
        if (action.name === "campaigns")
          return caps.sendCampaigns || caps.manageSubscribers;
        if (action.name === "access") return caps.isSuperadmin;
        return false;
      }
      if (action.kind === "query") return action.isPublic || hasDid;
      if (action.kind === "method") {
        if (principal?.readOnly) return false;
        return action.isPublic || hasDid;
      }
      return false;
    },
  });
  await runtime.ensureMigrated();
  const rebac = runtime.rebac!;
  const system = { objectType: "system", objectId: PLOW_SYSTEM_ID };
  for (const did of options.bootstrapSuperadminDids ?? []) {
    if (did.trim()) {
      rebac.grant(
        {
          ...system,
          relation: "superadmin",
          subjectType: "did",
          subjectId: did.trim(),
        },
        "bootstrap",
      );
    }
  }
  rebac.grant(
    {
      ...system,
      relation: "ingest_live",
      subjectType: "did",
      subjectId: PLOW_SOURCE_PRINCIPAL_DID,
    },
    "bootstrap",
  );

  function capabilities(did: string | null): PlowCapabilities {
    if (!did)
      return {
        isSuperadmin: false,
        manageSubscribers: false,
        sendCampaigns: false,
      };
    const check = (rel: string) =>
      rebac.check("did", did, rel, "system", PLOW_SYSTEM_ID);
    return {
      isSuperadmin: check("superadmin"),
      manageSubscribers: check("manage_subscribers"),
      sendCampaigns: check("send_campaigns"),
    };
  }

  const confirmationLog = new Map<string, number>();

  function call<T>(
    did: string | null,
    method: string,
    input: unknown,
    env?: PlowOrbEnv,
  ): Promise<T> {
    return runtime.callMethod(
      { did },
      method,
      input,
      env ? { ...env, confirmationLog } : undefined,
    ) as Promise<T>;
  }

  async function manageSnapshot(did: string) {
    const caps = capabilities(did);
    if (!caps.isSuperadmin && !caps.manageSubscribers && !caps.sendCampaigns) {
      throw new OrbAuthError("Forbidden: no Where the Plow management access");
    }
    const subscribers = caps.manageSubscribers
      ? ((await runtime.readView("subscribers")) as PlowPublicSubscriberRow[])
      : [];
    return {
      capabilities: caps,
      subscribers,
      campaigns: (await runtime.readView("campaigns")) as PlowCampaignRow[],
      access: caps.isSuperadmin
        ? ((await runtime.readView("access")) as PlowAccessRow[])
        : [],
      audit: rebac.listAuditForDid({
        actorDid: did,
        scopeRelation: "manage_subscribers",
        superadminSystemId: PLOW_SYSTEM_ID,
        limit: 50,
      }),
    };
  }

  function describe(): OrbManifest {
    return runtime.describe();
  }

  function invoke(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
    env?: PlowOrbEnv,
  ): Promise<unknown> {
    return runtime.invoke(
      op,
      input,
      principal,
      env ? { ...env, confirmationLog } : undefined,
    );
  }

  return {
    runtime,
    describe,
    invoke,
    capabilities,
    manageSnapshot,
    readLive: () => runtime.readView("live") as Promise<PlowLiveVehicleRow[]>,
    ingestLive: (
      sourceId: string,
      readings: readonly PlowReading[],
      receivedAt: number,
    ) =>
      call(PLOW_SOURCE_PRINCIPAL_DID, "ingestLiveSnapshot", {
        sourceId,
        vehicles: readings,
        receivedAt,
      }),
    subscribe: (input: unknown, env: PlowOrbEnv) =>
      call<{ status: "check_email" }>(null, "subscribe", input, env),
    confirm: (token: string, env: PlowOrbEnv) =>
      call<{ status: "confirmed" | "invalid" }>(
        null,
        "confirmSubscription",
        { token },
        env,
      ),
    unsubscribe: (token: string, env: PlowOrbEnv) =>
      call<{ status: "unsubscribed" | "invalid" }>(
        null,
        "unsubscribe",
        { token },
        env,
      ),
    mutate: <T = unknown>(
      did: string,
      op: string,
      input: unknown,
      env: PlowOrbEnv,
    ) => call<T>(did, op, input, env),
  };
}

export type PlowStore = Awaited<ReturnType<typeof createPlowStore>>;
export type PlowManageSnapshot = Awaited<
  ReturnType<PlowStore["manageSnapshot"]>
>;
