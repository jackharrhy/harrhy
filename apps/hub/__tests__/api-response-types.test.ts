import assert from "node:assert/strict";
import test from "node:test";
import { PUBLIC_API_GROUPS } from "../src/api/docs.ts";
import type {
  ApiResponseFormat,
  TypedResponse,
} from "../src/api/http-cache.ts";
import {
  PUBLIC_API_RESPONSE_TYPES,
  type PublicApiGeneratedResponses,
} from "../src/api/response-types.gen.ts";
import {
  PUBLIC_API_ENDPOINT_ROUTE_KEYS,
  publicApiRoutePath,
  type PublicApiEndpointRouteKey,
} from "../src/api/routes.ts";
import type { PublicApiActions } from "../src/routers/api.tsx";

type WireJson<T> = T extends string
  ? string extends T
    ? string
    : T extends { readonly __orbitStorageDbValueRule: string }
      ? string
      : T
  : T extends number | boolean | bigint | null | undefined
    ? T
  : T extends ArrayBuffer
    ? ArrayBuffer
    : T extends readonly unknown[]
      ? number extends T["length"]
        ? Array<WireJson<T[number]>>
        : { -readonly [K in keyof T]: WireJson<T[K]> }
      : T extends (...args: never[]) => unknown
        ? T
        : T extends object
          ? {
              -readonly [K in keyof T]: K extends "credit"
                ? T[K] extends string
                  ? string
                  : WireJson<T[K]>
                : WireJson<T[K]>;
            }
          : T;

type RouterActionPayload<K extends PublicApiEndpointRouteKey> =
  Extract<
    Awaited<ReturnType<PublicApiActions[K]>>,
    TypedResponse<unknown, ApiResponseFormat>
  > extends TypedResponse<infer T, ApiResponseFormat>
    ? T extends unknown
      ? WireJson<T>
      : never
    : never;

type ActualPayloads = {
  readonly [K in PublicApiEndpointRouteKey]: RouterActionPayload<K>;
};

// Compile-time drift guard: fails `typecheck:tsrs` if any action in `routers/api.tsx`
// changes its returned shape without regenerating `src/api/response-types.gen.ts`.
function assertGeneratedResponsesMatchRouter<A extends B, B>(
  ..._exact: [B] extends [A] ? [] : [never]
) {}

assertGeneratedResponsesMatchRouter<
  PublicApiGeneratedResponses,
  ActualPayloads
>();

test("every public API route is documented with its real generated TypeScript response shape", () => {
  const documentedByPath = new Map(
    PUBLIC_API_GROUPS.flatMap((g) => g.endpoints).map((e) => [e.path, e]),
  );

  assert.equal(
    documentedByPath.size,
    PUBLIC_API_ENDPOINT_ROUTE_KEYS.length,
    "documented endpoint count must match PUBLIC_API_ENDPOINT_ROUTE_KEYS",
  );

  for (const key of PUBLIC_API_ENDPOINT_ROUTE_KEYS) {
    const path = publicApiRoutePath(key);
    const endpoint = documentedByPath.get(path);
    assert.ok(
      endpoint,
      `Missing PUBLIC_API_GROUPS entry for route "${key}" (${path})`,
    );
    assert.equal(
      endpoint.responseType,
      PUBLIC_API_RESPONSE_TYPES[key],
      `Endpoint "${endpoint.id}" (${path}) must use PUBLIC_API_RESPONSE_TYPES.${key}`,
    );
    assert.ok(
      endpoint.responseType.includes("interface ") ||
        endpoint.responseType.includes("type "),
      `Expected TypeScript declaration in responseType for "${key}"`,
    );
    assert.doesNotMatch(endpoint.responseType, /\bimport\s*\(/);
    assert.doesNotMatch(endpoint.responseType, /\bany\b/);
    assert.doesNotMatch(
      endpoint.responseType,
      /\b(Awaited|ReturnType|Parameters|Extract|Pick|Omit)\b/,
    );
  }
});
