import type { AsyncKvAdapter } from "@harrhy/atproto";
import {
  createOperatorAuthorize,
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { adminUpdatePdsPassword } from "../shared/legacy-password.ts";
import {
  adminCreatePdsAccount,
  adminListPdsAccounts,
  consumePasswordResetToken,
  createPasswordResetToken,
  lookupPasswordResetToken,
  type PasswordResetRecord,
  type PdsAdminAccountInfo,
} from "../shared/pds-admin.ts";

export interface AuthAdminOrbOptions {
  readonly kv: AsyncKvAdapter;
  readonly operatorDid: string | null;
  readonly pdsUrl?: string;
  readonly pdsAdminPassword?: string;
  readonly isDevLocalPds?: boolean;
  readonly listDevAccounts?: () => PdsAdminAccountInfo[];
  readonly createDevAccount?: (input: { handle: string; email: string }) => {
    did: string;
    handle: string;
  };
  readonly updateDevPassword?: (did: string, newPassword: string) => void;
  readonly listPdsAccounts?: () => Promise<PdsAdminAccountInfo[]>;
  readonly createPdsAccount?: (input: {
    handle: string;
    email: string;
  }) => Promise<{ did: string; handle: string }>;
  readonly updatePdsPassword?: (
    did: string,
    newPassword: string,
  ) => Promise<void>;
  readonly now?: () => number;
}

export interface ProvisionedAccountResult {
  readonly did: string;
  readonly handle: string;
  readonly resetToken: string;
  readonly expiresAt: number;
}

export interface PasswordResetLinkResult {
  readonly did: string;
  readonly handle: string;
  readonly resetToken: string;
  readonly expiresAt: number;
}

const provisionAccountInputSchema = z.object({
  handle: z.string().min(1).max(120),
  email: z.string().email().max(200),
});

const createPasswordResetLinkInputSchema = z.object({
  did: z.string().min(1).max(200),
  handle: z.string().min(1).max(120),
});

/**
 * Typed Orb runtime for operator account management & one-time password setup
 * links on `AuthStoreOrbObject`. Exposed via `describeOrb()` / `invokeOrb()`
 * on `api.harrhy.xyz` (strictly operator-gated) and called via DO RPC from
 * `auth.harrhy.xyz/manage` and `auth.harrhy.xyz/reset/:token`.
 */
export async function createAuthAdminOrb(
  storage: OrbStorageInput,
  options: AuthAdminOrbOptions,
) {
  const clock = options.now ?? Date.now;

  async function listAccounts(): Promise<PdsAdminAccountInfo[]> {
    if (options.listPdsAccounts) {
      return options.listPdsAccounts();
    }
    if (options.isDevLocalPds && options.listDevAccounts) {
      return options.listDevAccounts();
    }
    if (!options.pdsUrl || !options.pdsAdminPassword) {
      throw new Error("PDS admin credentials are not configured.");
    }
    return adminListPdsAccounts(options.pdsUrl, options.pdsAdminPassword);
  }

  async function provisionAccount(
    input: { handle: string; email: string },
    createdByDid: string,
  ): Promise<ProvisionedAccountResult> {
    let created: { did: string; handle: string };
    if (options.createPdsAccount) {
      created = await options.createPdsAccount(input);
    } else if (options.isDevLocalPds && options.createDevAccount) {
      created = options.createDevAccount(input);
    } else {
      if (!options.pdsUrl || !options.pdsAdminPassword) {
        throw new Error("PDS admin credentials are not configured.");
      }
      created = await adminCreatePdsAccount(
        options.pdsUrl,
        options.pdsAdminPassword,
        input,
      );
    }

    const { token, expiresAt } = await createPasswordResetToken(options.kv, {
      did: created.did,
      handle: created.handle,
      createdByDid,
      nowMs: clock(),
    });
    return {
      did: created.did,
      handle: created.handle,
      resetToken: token,
      expiresAt,
    };
  }

  async function createPasswordResetLink(
    input: { did: string; handle: string },
    createdByDid: string,
  ): Promise<PasswordResetLinkResult> {
    const { token, expiresAt } = await createPasswordResetToken(options.kv, {
      did: input.did,
      handle: input.handle,
      createdByDid,
      nowMs: clock(),
    });
    return {
      did: input.did,
      handle: input.handle,
      resetToken: token,
      expiresAt,
    };
  }

  async function lookupPasswordReset(
    token: string,
  ): Promise<PasswordResetRecord | null> {
    return lookupPasswordResetToken(options.kv, token, clock());
  }

  async function completePasswordReset(input: {
    token: string;
    password: string;
  }): Promise<{ did: string; handle: string } | null> {
    const consumed = await consumePasswordResetToken(
      options.kv,
      input.token,
      clock(),
    );
    if (!consumed) return null;

    if (options.updatePdsPassword) {
      await options.updatePdsPassword(consumed.did, input.password);
    } else if (options.isDevLocalPds && options.updateDevPassword) {
      options.updateDevPassword(consumed.did, input.password);
    } else {
      if (!options.pdsUrl || !options.pdsAdminPassword) {
        throw new Error("PDS admin credentials are not configured.");
      }
      await adminUpdatePdsPassword(
        options.pdsUrl,
        options.pdsAdminPassword,
        consumed.did,
        input.password,
      );
    }

    return { did: consumed.did, handle: consumed.handle };
  }

  const authOrb = defineOrb({
    id: "harrhy.auth",
    schema: {},
    views: {},
    queries: {
      listAccounts: orbQuery(z.object({}), () => listAccounts(), {
        description:
          "Operator-only: list all user accounts hosted on the Harrhy PDS",
      }),
    },
    methods: {
      provisionAccount: orbMethod(
        provisionAccountInputSchema,
        (ctx, input) =>
          provisionAccount(
            input,
            ctx.principal?.did ?? options.operatorDid ?? "did:plc:operator",
          ),
        {
          description:
            "Operator-only: provision a locked PDS account and return a one-time setup token",
        },
      ),
      createPasswordResetLink: orbMethod(
        createPasswordResetLinkInputSchema,
        (ctx, input) =>
          createPasswordResetLink(
            input,
            ctx.principal?.did ?? options.operatorDid ?? "did:plc:operator",
          ),
        {
          description:
            "Operator-only: mint a single-use password setup/reset token for an account",
        },
      ),
    },
  });

  const runtime = new OrbRuntime(storage, authOrb, {
    pollIntervalMs: 0,
    authorize: createOperatorAuthorize(options.operatorDid),
  });
  await runtime.ensureMigrated();

  return {
    runtime,
    listAccounts,
    provisionAccount,
    createPasswordResetLink,
    lookupPasswordReset,
    completePasswordReset,
    describe: () => runtime.describe(),
    invoke: (
      op: string,
      params: unknown,
      principal: OrbInvokePrincipal | null,
    ) => runtime.invoke(op, params, principal),
  };
}

export type AuthAdminOrb = Awaited<ReturnType<typeof createAuthAdminOrb>>;
