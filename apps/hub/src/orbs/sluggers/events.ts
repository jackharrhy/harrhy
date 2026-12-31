import { z, type OrbDatabase } from "@harrhy/orbit";
import { sql } from "drizzle-orm";
import { sluggersEvents, type sluggersSchema } from "../sluggers-schema.gen.ts";

export const SLUGGERS_EVENT_TYPES = [
  "season_state_change",
  "draft",
  "match_state_change",
  "trade",
  "trade_preferences_update",
  "lineup_update",
  "roster_edit",
] as const;

export type SluggersEventType = (typeof SLUGGERS_EVENT_TYPES)[number];

export const sluggersSeasonStateChangePayloadSchema = z.object({
  from_state: z.string().nullable(),
  to_state: z.string(),
});

export const sluggersDraftPayloadSchema = z.object({
  player_id: z.number().int(),
  team_id: z.number().int(),
  pick_number: z.number().int(),
});

export const sluggersMatchStateChangePayloadSchema = z.object({
  match_id: z.number().int().nullable(),
  from_state: z.string().nullable(),
  to_state: z.string(),
});

export const sluggersTradePayloadSchema = z.object({
  trade_id: z.number().int(),
  action: z.enum(["proposed", "accepted", "denied", "cancelled", "rejected"]),
});

export const sluggersTradePreferencesPayloadSchema = z.object({
  team_id: z.number().int().nullable().optional(),
  looking_for: z.string().nullable().optional(),
  willing_to_trade: z.string().nullable().optional(),
});

export const sluggersLineupUpdatePayloadSchema = z.object({
  team_id: z.number().int(),
});

export const sluggersRosterEditPayloadSchema = z.object({
  player_id: z.number().int(),
  team_id: z.number().int().nullable(),
  summary: z.string().optional(),
});

export const sluggersEventSchema = z.discriminatedUnion("event_type", [
  z.object({
    event_type: z.literal("season_state_change"),
    payload: sluggersSeasonStateChangePayloadSchema,
  }),
  z.object({
    event_type: z.literal("draft"),
    payload: sluggersDraftPayloadSchema,
  }),
  z.object({
    event_type: z.literal("match_state_change"),
    payload: sluggersMatchStateChangePayloadSchema,
  }),
  z.object({
    event_type: z.literal("trade"),
    payload: sluggersTradePayloadSchema,
  }),
  z.object({
    event_type: z.literal("trade_preferences_update"),
    payload: sluggersTradePreferencesPayloadSchema,
  }),
  z.object({
    event_type: z.literal("lineup_update"),
    payload: sluggersLineupUpdatePayloadSchema,
  }),
  z.object({
    event_type: z.literal("roster_edit"),
    payload: sluggersRosterEditPayloadSchema,
  }),
]);

export type SluggersEventData = z.infer<typeof sluggersEventSchema>;

export type SluggersTypedEvent = SluggersEventData & {
  readonly id: number;
  readonly season_id: number;
  readonly actor_user_id: number | null;
  readonly created_at: string;
};

export interface SluggersEventRowLike {
  readonly id: number;
  readonly season_id: number;
  readonly event_type: string;
  readonly actor_user_id: number | null;
  readonly payload_json: string;
  readonly created_at: string;
}

export function parseSluggersEventRow(
  row: SluggersEventRowLike,
): SluggersTypedEvent | null {
  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(row.payload_json);
  } catch {
    return null;
  }
  const parsed = sluggersEventSchema.safeParse({
    event_type: row.event_type,
    payload: rawPayload,
  });
  if (!parsed.success) return null;
  return {
    id: row.id,
    season_id: row.season_id,
    actor_user_id: row.actor_user_id,
    created_at: row.created_at,
    ...parsed.data,
  };
}

export function nextSluggersEventId(
  db: OrbDatabase<typeof sluggersSchema>,
): number {
  const row = db
    .select({ maxId: sql<number>`coalesce(max(${sluggersEvents.id}), 0)` })
    .from(sluggersEvents)
    .get();
  return (row?.maxId ?? 0) + 1;
}

export function appendSluggersEvent(
  db: OrbDatabase<typeof sluggersSchema>,
  input: {
    readonly id?: number;
    readonly season_id: number;
    readonly actor_user_id?: number | null;
    readonly created_at?: string;
    readonly event: SluggersEventData;
  },
): number {
  const validated = sluggersEventSchema.parse(input.event);
  const id = input.id ?? nextSluggersEventId(db);
  const created_at = input.created_at ?? new Date().toISOString();
  db.insert(sluggersEvents)
    .values({
      id,
      season_id: input.season_id,
      event_type: validated.event_type,
      actor_user_id: input.actor_user_id ?? null,
      payload_json: JSON.stringify(validated.payload),
      created_at,
    })
    .run();
  return id;
}
