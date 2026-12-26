import { newHttpBatchRpcSession, type RpcStub } from "capnweb";
import {
  getAuthUrl,
  getSessionToken,
  type HarrhyAuthConfig,
} from "./config.ts";

interface HubOrbListItem {
  readonly nodeId: string;
  readonly key: string;
  readonly label: string;
  readonly telemetryId: string;
  readonly instancing: "singleton" | "keyed" | "custom";
  readonly instances: readonly string[];
  readonly callable: boolean;
}

export interface HubOrbEvalOptions {
  readonly allowWrite?: boolean;
  readonly input?: unknown;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
}

interface HubOrbEvalError {
  readonly kind: string;
  readonly message: string;
  readonly location?: string;
  readonly suggestions?: readonly string[];
}

export interface HubOrbEvalResult {
  readonly ok: boolean;
  readonly value?: unknown;
  readonly error?: HubOrbEvalError;
  readonly logs: readonly string[];
  readonly truncated?: boolean;
  readonly stats: {
    readonly durationMs: number;
    readonly orbCalls: number;
    readonly writeEnabled: boolean;
  };
}

export interface HubOrbsRpcApi {
  list(): Promise<HubOrbListItem[]>;
  describe(orbRef: string, instance?: string): Promise<unknown>;
  inspect(
    orbRef: string,
    instance: string | undefined,
    query: unknown,
  ): Promise<unknown>;
  call(
    orbRef: string,
    op: string,
    input?: unknown,
    instance?: string,
  ): Promise<unknown>;
  types(filterOrbs?: readonly string[]): Promise<string>;
  eval(code: string, options?: HubOrbEvalOptions): Promise<HubOrbEvalResult>;
}

/**
 * Runs a callback against a Cap'n Web HTTP batch RPC session on
 * `auth.harrhy.xyz/api/orbs/rpc`. All RPC calls issued before `await` inside
 * `fn` are pipelined into a single HTTP round-trip.
 */
export async function withHubOrbsRpc<T>(
  cfg: HarrhyAuthConfig,
  fn: (rpc: RpcStub<HubOrbsRpcApi>) => Promise<T>,
): Promise<T> {
  const token = getSessionToken(cfg);
  if (!token) {
    throw new Error("Not signed in. Run `harrhy login` first.");
  }
  const url = `${getAuthUrl(cfg)}/api/orbs/rpc`;
  const request = new Request(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });
  const rpc = newHttpBatchRpcSession<HubOrbsRpcApi>(request);
  try {
    return await fn(rpc);
  } finally {
    const disposable = rpc as unknown as { [Symbol.dispose]?: () => void };
    disposable[Symbol.dispose]?.();
  }
}
