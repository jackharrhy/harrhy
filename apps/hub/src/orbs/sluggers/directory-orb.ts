import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  createSluggersDirectoryStore,
  type InvitePreview,
  type LeagueWithRole,
  type SluggersDirectoryStore,
  type SluggersInviteRow,
  type SluggersLeagueRow,
  type SluggersMembershipRow,
  type SluggersRole,
  type SluggersVisibility,
} from "./directory-store.ts";

/**
 * Singleton Directory Orb for `sluggers.harrhy.xyz`:
 * manages the league registry (operator-only creation), per-user league
 * memberships, and league-scoped invite codes that commissioners can mint
 * for their own league without granting access to other leagues or services.
 */
export class SluggersDirectoryOrbObject extends DurableObject<HubEnv> {
  private storePromise: Promise<SluggersDirectoryStore> | null = null;

  private getStore(): Promise<SluggersDirectoryStore> {
    if (!this.storePromise) {
      const sql = (this.ctx.storage as unknown as { sql: DurableSqlStorage })
        .sql;
      this.storePromise = createSluggersDirectoryStore(sql, {
        operatorDid: getOperatorDid(this.env),
      });
    }
    return this.storePromise;
  }

  async getLeague(slug: string): Promise<SluggersLeagueRow | null> {
    return (await this.getStore()).getLeague(slug);
  }

  async listPublicLeagues(): Promise<SluggersLeagueRow[]> {
    return (await this.getStore()).listPublicLeagues();
  }

  async listAllLeagues(): Promise<SluggersLeagueRow[]> {
    return (await this.getStore()).listAllLeagues();
  }

  async listLeaguesForDid(did: string): Promise<LeagueWithRole[]> {
    return (await this.getStore()).listLeaguesForDid(did);
  }

  async listLeagueMembers(slug: string): Promise<SluggersMembershipRow[]> {
    return (await this.getStore()).listLeagueMembers(slug);
  }

  async listLeagueInvites(slug: string): Promise<SluggersInviteRow[]> {
    return (await this.getStore()).listLeagueInvites(slug);
  }

  async getRole(
    slug: string,
    actorDid: string | null,
  ): Promise<SluggersRole | null> {
    return (await this.getStore()).getRole(slug, actorDid);
  }

  async canViewLeague(slug: string, actorDid: string | null): Promise<boolean> {
    return (await this.getStore()).canViewLeague(slug, actorDid);
  }

  async createLeague(
    input: {
      slug: string;
      name: string;
      description?: string;
      visibility?: SluggersVisibility;
      emoji?: string | null;
      theme?: string | null;
      latestSeasonNumber?: number | null;
      latestSeasonState?: string | null;
      latestSeasonStartedAt?: string | null;
      latestSeasonEndedAt?: string | null;
      commissionerDid?: string;
      commissionerHandle?: string;
      teamsCount?: number;
      matchesCount?: number;
    },
    actorDid: string | null,
  ): Promise<SluggersLeagueRow> {
    return (await this.getStore()).createLeague(input, actorDid);
  }

  async updateLeagueSettings(
    slug: string,
    input: {
      name: string;
      description?: string;
      visibility?: SluggersVisibility;
      emoji?: string | null;
      theme?: string | null;
    },
    actorDid: string | null,
  ): Promise<SluggersLeagueRow> {
    return (await this.getStore()).updateLeagueSettings(slug, input, actorDid);
  }

  async updateLeagueStats(
    slug: string,
    counts: { teamsCount: number; matchesCount: number },
  ): Promise<void> {
    (await this.getStore()).updateLeagueStats(slug, counts);
  }

  async syncLeagueSeasonSummary(
    slug: string,
    summary: {
      latestSeasonNumber?: number | null;
      latestSeasonState?: string | null;
      latestSeasonStartedAt?: string | null;
      latestSeasonEndedAt?: string | null;
      teamsCount?: number;
      matchesCount?: number;
    },
  ): Promise<void> {
    (await this.getStore()).syncLeagueSeasonSummary(slug, summary);
  }

  async isAppAdmin(did: string | null): Promise<boolean> {
    return (await this.getStore()).isAppAdmin(did);
  }

  async listSluggersAppAdmins(): Promise<string[]> {
    return (await this.getStore()).listSluggersAppAdmins();
  }

  async grantSluggersAppAdmin(
    targetDid: string,
    actorDid: string | null,
  ): Promise<{ granted: true; did: string }> {
    return (await this.getStore()).grantSluggersAppAdmin(targetDid, actorDid);
  }

  async revokeSluggersAppAdmin(
    targetDid: string,
    actorDid: string | null,
  ): Promise<{ revoked: true; did: string }> {
    return (await this.getStore()).revokeSluggersAppAdmin(targetDid, actorDid);
  }

  async createInvite(
    input: {
      leagueSlug: string;
      role?: SluggersRole;
    },
    actorDid: string | null,
  ): Promise<SluggersInviteRow> {
    return (await this.getStore()).createInvite(input, actorDid);
  }

  async inspectInvite(code: string): Promise<InvitePreview | null> {
    return (await this.getStore()).inspectInvite(code);
  }

  async claimInvite(
    code: string,
    actorDid: string | null,
    actorHandle?: string | null,
  ): Promise<{ membership: SluggersMembershipRow; league: SluggersLeagueRow }> {
    return (await this.getStore()).claimInvite(code, actorDid, actorHandle);
  }

  async describeOrb(): Promise<OrbManifest> {
    return (await this.getStore()).describe();
  }

  async invokeOrb(
    op: string,
    params: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    const store = await this.getStore();
    return runHubOrbOperationLog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      {
        orb: "do:SluggersDirectoryOrbObject",
        op,
        "orb.transport": "rpc",
      },
      () => store.invoke(op, params, principal),
    );
  }
}
