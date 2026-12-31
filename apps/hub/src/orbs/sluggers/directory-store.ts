import {
  defineOrb,
  OrbAuthError,
  orbMethod,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { orbitTuples } from "@harrhy/orbit/rebac";
import { SLUGGERS_REBAC_MODEL } from "@harrhy/spec/rebac";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  sluggersDirectorySchema,
  sluggersInvites,
  sluggersLeagues,
  sluggersMemberships,
} from "../sluggers-directory-schema.gen.ts";
import { SLUGGERS_SYSTEM_ID } from "./mutations.ts";

import {
  DEFAULT_LEAGUE_EMOJI,
  SLUGGERS_THEME_IDS,
  sanitizeLeagueEmoji,
} from "../../shared/sluggers-themes.ts";

export type SluggersVisibility = "public" | "unlisted" | "private";
export type SluggersRole = "commissioner" | "manager" | "viewer";

export type SluggersLeagueRow = typeof sluggersLeagues.$inferSelect;
export type SluggersMembershipRow = typeof sluggersMemberships.$inferSelect;
export type SluggersInviteRow = typeof sluggersInvites.$inferSelect;

export const RESERVED_LEAGUE_SLUGS = new Set([
  "login",
  "logout",
  "invite",
  "manage",
  "new",
  "api",
  "fonts",
  "fonts.css",
  "images",
  "assets",
  "_auth",
  "healthz",
]);

const ROLE_RANK: Record<SluggersRole, number> = {
  viewer: 1,
  manager: 2,
  commissioner: 3,
};

const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function generateInviteCode(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function normalizeLeagueSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface SluggersDirectoryStoreOptions {
  readonly operatorDid?: string | null;
  readonly now?: () => number;
}

export interface InvitePreview {
  readonly code: string;
  readonly leagueSlug: string;
  readonly leagueName: string;
  readonly role: SluggersRole;
  readonly expired: boolean;
  readonly claimed: boolean;
}

export interface LeagueWithRole {
  readonly league: SluggersLeagueRow;
  readonly role: SluggersRole;
}

const createLeagueInputSchema = z.object({
  slug: z.string().min(2).max(48),
  name: z.string().min(1).max(80),
  description: z.string().max(400).default(""),
  visibility: z.enum(["public", "unlisted", "private"]).default("private"),
  emoji: z.string().max(16).nullable().optional(),
  theme: z.string().max(32).nullable().optional(),
  latestSeasonNumber: z.number().int().nullable().optional(),
  latestSeasonState: z.string().max(32).nullable().optional(),
  latestSeasonStartedAt: z.string().max(64).nullable().optional(),
  latestSeasonEndedAt: z.string().max(64).nullable().optional(),
  commissionerDid: z.string().optional(),
  commissionerHandle: z.string().optional(),
  teamsCount: z.number().int().min(0).default(0),
  matchesCount: z.number().int().min(0).default(0),
});

const createInviteInputSchema = z.object({
  leagueSlug: z.string().min(1),
  role: z.enum(["commissioner", "manager", "viewer"]).default("manager"),
  ttlMs: z
    .number()
    .int()
    .positive()
    .max(30 * 24 * 60 * 60 * 1000)
    .optional(),
});

export async function createSluggersDirectoryStore(
  storage: OrbStorageInput,
  options: SluggersDirectoryStoreOptions = {},
) {
  const clock = options.now ?? Date.now;
  const operatorDid = options.operatorDid?.trim() || null;

  const isOperator = (did: string | null | undefined): boolean =>
    Boolean(operatorDid && did && did.trim() === operatorDid);

  const directoryOrb = defineOrb({
    id: "harrhy.sluggers_directory",
    schema: sluggersDirectorySchema,
    rebac: SLUGGERS_REBAC_MODEL,
    systemId: SLUGGERS_SYSTEM_ID,
    views: {},
    queries: {
      listPublicLeagues: orbQuery(z.object({}), () => listPublicLeagues(), {
        public: true,
        description: "List public Sluggers leagues shown on the homepage",
      }),
      inspectInvite: orbQuery(
        z.object({ code: z.string().min(1) }),
        (_ctx, input) => inspectInvite(input.code),
        {
          public: true,
          description: "Inspect a league invite code before claiming",
        },
      ),
      listSluggersAppAdmins: orbQuery(
        z.object({}),
        (ctx) => {
          if (!isAppAdmin(ctx.principal?.did)) {
            throw new OrbAuthError("Sluggers app-admin privileges required");
          }
          return listSluggersAppAdmins();
        },
        {
          description: "List delegated Sluggers app-admin DIDs",
        },
      ),
    },
    methods: {
      createLeague: orbMethod(
        createLeagueInputSchema,
        (ctx, input) => createLeague(input, ctx.principal?.did ?? null),
        {
          description: "Operator or app-admin: register a new Sluggers league",
        },
      ),
      grantSluggersAppAdmin: orbMethod(
        z.object({ did: z.string().trim().min(1) }),
        (ctx, input) =>
          grantSluggersAppAdmin(input.did, ctx.principal?.did ?? null),
        {
          description:
            "Operator-only: delegate Sluggers app-admin privileges to a DID",
        },
      ),
      revokeSluggersAppAdmin: orbMethod(
        z.object({ did: z.string().trim().min(1) }),
        (ctx, input) =>
          revokeSluggersAppAdmin(input.did, ctx.principal?.did ?? null),
        {
          description:
            "Operator-only: revoke Sluggers app-admin privileges from a DID",
        },
      ),
    },
  });

  const runtime = new OrbRuntime(storage, directoryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const rebac = runtime.rebac!;

  if (operatorDid) {
    rebac.grant(
      {
        objectType: "system",
        objectId: SLUGGERS_SYSTEM_ID,
        relation: "operator",
        subjectType: "did",
        subjectId: operatorDid,
      },
      operatorDid,
    );
  }

  function isAppAdmin(did: string | null | undefined): boolean {
    if (!did) return false;
    const clean = did.trim();
    if (!clean) return false;
    if (isOperator(clean)) return true;
    return rebac.check("did", clean, "app_admin", "system", SLUGGERS_SYSTEM_ID);
  }

  function listSluggersAppAdmins(): string[] {
    return db
      .select({ subject_id: orbitTuples.subject_id })
      .from(orbitTuples)
      .where(
        and(
          eq(orbitTuples.object_type, "system"),
          eq(orbitTuples.object_id, SLUGGERS_SYSTEM_ID),
          eq(orbitTuples.relation, "app_admin"),
          eq(orbitTuples.subject_type, "did"),
        ),
      )
      .all()
      .map((t) => t.subject_id);
  }

  function grantSluggersAppAdmin(
    targetDid: string,
    actorDid: string | null | undefined,
  ): { granted: true; did: string } {
    if (!isOperator(actorDid)) {
      throw new OrbAuthError(
        "Only the platform operator can grant Sluggers app-admin privileges.",
      );
    }
    const clean = targetDid.trim();
    if (!clean) throw new Error("Target DID cannot be empty.");
    rebac.grant(
      {
        objectType: "system",
        objectId: SLUGGERS_SYSTEM_ID,
        relation: "app_admin",
        subjectType: "did",
        subjectId: clean,
      },
      actorDid!,
    );
    return { granted: true, did: clean };
  }

  function revokeSluggersAppAdmin(
    targetDid: string,
    actorDid: string | null | undefined,
  ): { revoked: true; did: string } {
    if (!isOperator(actorDid)) {
      throw new OrbAuthError(
        "Only the platform operator can revoke Sluggers app-admin privileges.",
      );
    }
    const clean = targetDid.trim();
    rebac.revoke({
      objectType: "system",
      objectId: SLUGGERS_SYSTEM_ID,
      relation: "app_admin",
      subjectType: "did",
      subjectId: clean,
    });
    return { revoked: true, did: clean };
  }

  function getLeague(slug: string): SluggersLeagueRow | null {
    return (
      db
        .select()
        .from(sluggersLeagues)
        .where(eq(sluggersLeagues.slug, slug))
        .limit(1)
        .get() ?? null
    );
  }

  function listPublicLeagues(): SluggersLeagueRow[] {
    return db
      .select()
      .from(sluggersLeagues)
      .where(eq(sluggersLeagues.visibility, "public"))
      .orderBy(desc(sluggersLeagues.updated_at), asc(sluggersLeagues.name))
      .all();
  }

  function listAllLeagues(): SluggersLeagueRow[] {
    return db
      .select()
      .from(sluggersLeagues)
      .orderBy(desc(sluggersLeagues.updated_at), asc(sluggersLeagues.name))
      .all();
  }

  function getMembership(
    did: string,
    leagueSlug: string,
  ): SluggersMembershipRow | null {
    return (
      db
        .select()
        .from(sluggersMemberships)
        .where(
          and(
            eq(sluggersMemberships.did, did),
            eq(sluggersMemberships.league_slug, leagueSlug),
          ),
        )
        .limit(1)
        .get() ?? null
    );
  }

  function getRole(
    leagueSlug: string,
    actorDid: string | null | undefined,
  ): SluggersRole | null {
    if (!actorDid) return null;
    if (isAppAdmin(actorDid)) return "commissioner";
    const row = getMembership(actorDid, leagueSlug);
    return (row?.role as SluggersRole | undefined) ?? null;
  }

  function canViewLeague(
    leagueSlug: string,
    actorDid: string | null | undefined,
  ): boolean {
    const league = getLeague(leagueSlug);
    if (!league) return false;
    if (league.visibility === "public" || league.visibility === "unlisted") {
      return true;
    }
    return getRole(leagueSlug, actorDid) !== null;
  }

  function listLeaguesForDid(did: string): LeagueWithRole[] {
    if (isAppAdmin(did)) {
      return listAllLeagues().map((league) => ({
        league,
        role: "commissioner" as const,
      }));
    }
    const rows = db
      .select()
      .from(sluggersMemberships)
      .where(eq(sluggersMemberships.did, did))
      .all();
    const out: LeagueWithRole[] = [];
    for (const m of rows) {
      const league = getLeague(m.league_slug);
      if (league) {
        out.push({ league, role: m.role as SluggersRole });
      }
    }
    return out.toSorted((a, b) => a.league.name.localeCompare(b.league.name));
  }

  function listLeagueMembers(leagueSlug: string): SluggersMembershipRow[] {
    return db
      .select()
      .from(sluggersMemberships)
      .where(eq(sluggersMemberships.league_slug, leagueSlug))
      .orderBy(asc(sluggersMemberships.joined_at))
      .all();
  }

  function listLeagueInvites(leagueSlug: string): SluggersInviteRow[] {
    return db
      .select()
      .from(sluggersInvites)
      .where(eq(sluggersInvites.league_slug, leagueSlug))
      .orderBy(desc(sluggersInvites.created_at))
      .all();
  }

  function upsertMembership(
    did: string,
    leagueSlug: string,
    role: SluggersRole,
    handle: string | null,
  ): SluggersMembershipRow {
    const now = clock();
    const existing = getMembership(did, leagueSlug);
    if (existing) {
      const existingRole = (existing.role as SluggersRole) ?? "viewer";
      const nextRole =
        ROLE_RANK[role] >= ROLE_RANK[existingRole] ? role : existingRole;
      db.update(sluggersMemberships)
        .set({
          role: nextRole,
          handle: handle ?? existing.handle,
        })
        .where(
          and(
            eq(sluggersMemberships.did, did),
            eq(sluggersMemberships.league_slug, leagueSlug),
          ),
        )
        .run();
      return getMembership(did, leagueSlug)!;
    }
    const row: SluggersMembershipRow = {
      did,
      league_slug: leagueSlug,
      role,
      handle,
      joined_at: now,
    };
    db.insert(sluggersMemberships).values(row).run();
    return row;
  }

  function createLeague(
    rawInput: z.input<typeof createLeagueInputSchema>,
    actorDid: string | null | undefined,
  ): SluggersLeagueRow {
    if (operatorDid && !isAppAdmin(actorDid)) {
      throw new OrbAuthError(
        "Only the platform operator or a Sluggers app-admin can create new leagues.",
      );
    }
    const input = createLeagueInputSchema.parse(rawInput);
    const slug = normalizeLeagueSlug(input.slug);
    if (!slug || RESERVED_LEAGUE_SLUGS.has(slug)) {
      throw new Error(`Invalid or reserved league slug: "${input.slug}"`);
    }
    const now = clock();
    const ownerDid = actorDid ?? operatorDid ?? "did:plc:operator";
    const existing = getLeague(slug);
    const emoji = sanitizeLeagueEmoji(
      input.emoji ?? existing?.emoji ?? DEFAULT_LEAGUE_EMOJI,
    );
    const rawTheme = input.theme ?? existing?.theme ?? "sky";
    const theme = SLUGGERS_THEME_IDS.has(rawTheme) ? rawTheme : "sky";
    if (existing) {
      db.update(sluggersLeagues)
        .set({
          name: input.name,
          description: input.description,
          visibility: input.visibility,
          emoji,
          theme,
          latest_season_number:
            input.latestSeasonNumber !== undefined
              ? input.latestSeasonNumber
              : existing.latest_season_number,
          latest_season_state:
            input.latestSeasonState !== undefined
              ? input.latestSeasonState
              : existing.latest_season_state,
          latest_season_started_at:
            input.latestSeasonStartedAt !== undefined
              ? input.latestSeasonStartedAt
              : existing.latest_season_started_at,
          latest_season_ended_at:
            input.latestSeasonEndedAt !== undefined
              ? input.latestSeasonEndedAt
              : existing.latest_season_ended_at,
          teams_count: input.teamsCount,
          matches_count: input.matchesCount,
          updated_at: now,
        })
        .where(eq(sluggersLeagues.slug, slug))
        .run();
    } else {
      db.insert(sluggersLeagues)
        .values({
          slug,
          name: input.name,
          description: input.description,
          visibility: input.visibility,
          emoji,
          theme,
          latest_season_number: input.latestSeasonNumber ?? null,
          latest_season_state: input.latestSeasonState ?? null,
          latest_season_started_at: input.latestSeasonStartedAt ?? null,
          latest_season_ended_at: input.latestSeasonEndedAt ?? null,
          owner_did: ownerDid,
          teams_count: input.teamsCount,
          matches_count: input.matchesCount,
          created_at: now,
          updated_at: now,
        })
        .run();
    }
    upsertMembership(ownerDid, slug, "commissioner", null);
    if (input.commissionerDid) {
      upsertMembership(
        input.commissionerDid,
        slug,
        "commissioner",
        input.commissionerHandle ?? null,
      );
    }
    return getLeague(slug)!;
  }

  function updateLeagueSettings(
    slug: string,
    input: {
      name: string;
      description?: string;
      visibility?: SluggersVisibility;
      emoji?: string | null;
      theme?: string | null;
    },
    actorDid: string | null | undefined,
  ): SluggersLeagueRow {
    const existing = getLeague(slug);
    if (!existing) {
      throw new Error(`League "${slug}" does not exist.`);
    }
    if (!actorDid || getRole(slug, actorDid) !== "commissioner") {
      throw new OrbAuthError(
        `Commissioner access on "${slug}" is required to update league settings.`,
      );
    }
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error("League name cannot be empty.");
    const nextEmoji =
      input.emoji !== undefined
        ? sanitizeLeagueEmoji(input.emoji)
        : existing.emoji;
    const nextTheme =
      input.theme !== undefined &&
      input.theme !== null &&
      SLUGGERS_THEME_IDS.has(input.theme)
        ? input.theme
        : existing.theme;
    db.update(sluggersLeagues)
      .set({
        name: cleanName,
        description: (input.description ?? existing.description).trim(),
        visibility: input.visibility ?? existing.visibility,
        emoji: nextEmoji,
        theme: nextTheme,
        updated_at: clock(),
      })
      .where(eq(sluggersLeagues.slug, slug))
      .run();
    return getLeague(slug)!;
  }

  function updateLeagueStats(
    slug: string,
    counts: { teamsCount: number; matchesCount: number },
  ): void {
    db.update(sluggersLeagues)
      .set({
        teams_count: counts.teamsCount,
        matches_count: counts.matchesCount,
        updated_at: clock(),
      })
      .where(eq(sluggersLeagues.slug, slug))
      .run();
  }

  function syncLeagueSeasonSummary(
    slug: string,
    summary: {
      latestSeasonNumber?: number | null;
      latestSeasonState?: string | null;
      latestSeasonStartedAt?: string | null;
      latestSeasonEndedAt?: string | null;
      teamsCount?: number;
      matchesCount?: number;
    },
  ): void {
    const updateSet: Partial<typeof sluggersLeagues.$inferInsert> = {
      updated_at: clock(),
    };
    if (summary.latestSeasonNumber !== undefined) {
      updateSet.latest_season_number = summary.latestSeasonNumber;
    }
    if (summary.latestSeasonState !== undefined) {
      updateSet.latest_season_state = summary.latestSeasonState;
    }
    if (summary.latestSeasonStartedAt !== undefined) {
      updateSet.latest_season_started_at = summary.latestSeasonStartedAt;
    }
    if (summary.latestSeasonEndedAt !== undefined) {
      updateSet.latest_season_ended_at = summary.latestSeasonEndedAt;
    }
    if (summary.teamsCount !== undefined) {
      updateSet.teams_count = summary.teamsCount;
    }
    if (summary.matchesCount !== undefined) {
      updateSet.matches_count = summary.matchesCount;
    }
    db.update(sluggersLeagues)
      .set(updateSet)
      .where(eq(sluggersLeagues.slug, slug))
      .run();
  }

  function createInvite(
    rawInput: z.input<typeof createInviteInputSchema>,
    actorDid: string | null | undefined,
  ): SluggersInviteRow {
    const input = createInviteInputSchema.parse(rawInput);
    const league = getLeague(input.leagueSlug);
    if (!league) {
      throw new Error(`League "${input.leagueSlug}" does not exist.`);
    }
    // Only the platform operator OR a commissioner of THIS specific league can mint invites.
    const actorRole = getRole(input.leagueSlug, actorDid);
    if (!actorDid || actorRole !== "commissioner") {
      throw new OrbAuthError(
        `Commissioner access on "${input.leagueSlug}" is required to create invites.`,
      );
    }
    const now = clock();
    const row: SluggersInviteRow = {
      code: generateInviteCode(),
      league_slug: input.leagueSlug,
      role: input.role,
      created_by_did: actorDid,
      created_at: now,
      expires_at: now + (input.ttlMs ?? DEFAULT_INVITE_TTL_MS),
      claimed_by_did: null,
      claimed_at: null,
    };
    db.insert(sluggersInvites).values(row).run();
    return row;
  }

  function inspectInvite(code: string): InvitePreview | null {
    const invite =
      db
        .select()
        .from(sluggersInvites)
        .where(eq(sluggersInvites.code, code))
        .limit(1)
        .get() ?? null;
    if (!invite) return null;
    const league = getLeague(invite.league_slug);
    if (!league) return null;
    return {
      code: invite.code,
      leagueSlug: invite.league_slug,
      leagueName: league.name,
      role: invite.role as SluggersRole,
      expired: clock() > invite.expires_at,
      claimed: invite.claimed_by_did !== null,
    };
  }

  function claimInvite(
    code: string,
    actorDid: string | null | undefined,
    actorHandle?: string | null,
  ): { membership: SluggersMembershipRow; league: SluggersLeagueRow } {
    if (!actorDid) {
      throw new OrbAuthError("Sign in to claim a league invite.");
    }
    const invite =
      db
        .select()
        .from(sluggersInvites)
        .where(eq(sluggersInvites.code, code))
        .limit(1)
        .get() ?? null;
    if (!invite) {
      throw new Error("Invite code not found.");
    }
    if (invite.claimed_by_did !== null) {
      if (invite.claimed_by_did === actorDid) {
        const league = getLeague(invite.league_slug)!;
        const membership = getMembership(actorDid, invite.league_slug)!;
        return { membership, league };
      }
      throw new Error("Invite code has already been claimed.");
    }
    const now = clock();
    if (now > invite.expires_at) {
      throw new Error("Invite code has expired.");
    }
    const league = getLeague(invite.league_slug);
    if (!league) {
      throw new Error("League no longer exists.");
    }

    db.update(sluggersInvites)
      .set({ claimed_by_did: actorDid, claimed_at: now })
      .where(eq(sluggersInvites.code, code))
      .run();

    const membership = upsertMembership(
      actorDid,
      invite.league_slug,
      invite.role as SluggersRole,
      actorHandle ?? null,
    );
    return { membership, league };
  }

  return {
    runtime,
    rebac,
    isAppAdmin,
    listSluggersAppAdmins,
    grantSluggersAppAdmin,
    revokeSluggersAppAdmin,
    getLeague,
    listPublicLeagues,
    listAllLeagues,
    listLeaguesForDid,
    listLeagueMembers,
    listLeagueInvites,
    getRole,
    canViewLeague,
    createLeague,
    updateLeagueSettings,
    updateLeagueStats,
    syncLeagueSeasonSummary,
    createInvite,
    inspectInvite,
    claimInvite,
    describe: () => runtime.describe(),
    invoke: (
      op: string,
      params: unknown,
      principal: OrbInvokePrincipal | null,
    ) => runtime.invoke(op, params, principal),
  };
}

export type SluggersDirectoryStore = Awaited<
  ReturnType<typeof createSluggersDirectoryStore>
>;
