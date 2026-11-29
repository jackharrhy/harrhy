import type { MediaRange } from "../shared/radio/media-range.ts";

export type RadioSqlValue = ArrayBuffer | string | number | null;

export interface RadioSqlCursor<T> extends Iterable<T> {
  toArray(): T[];
  one(): T;
}

interface RadioSqlStorage {
  exec<T extends Record<string, RadioSqlValue>>(
    query: string,
    ...bindings: RadioSqlValue[]
  ): RadioSqlCursor<T>;
}

export interface RadioCellStorage {
  sql: RadioSqlStorage;
  setAlarm(scheduledTime: number | Date): Promise<void>;
}

export interface RadioCellWebSocket {
  readonly readyState?: number;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

export interface RadioCellContext {
  storage: RadioCellStorage;
  acceptWebSocket(ws: RadioCellWebSocket): void;
  getWebSockets(): RadioCellWebSocket[];
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  createWebSocketPair(): {
    client: unknown;
    server: RadioCellWebSocket;
  };
  createUpgradeResponse(client: unknown): Response;
}

interface RadioR2Object {
  size: number;
  httpEtag: string;
  range?: MediaRange;
  body?: ReadableStream<Uint8Array> | null;
  writeHttpMetadata(headers: Headers): void;
}

export interface RadioR2Bucket {
  put(
    key: string,
    value:
      | ReadableStream<Uint8Array>
      | ArrayBuffer
      | ArrayBufferView
      | string
      | null,
    options?: {
      httpMetadata?: {
        contentType?: string;
      };
    },
  ): Promise<{ size: number } | null>;
  get(
    key: string,
    options?: { range?: Headers },
  ): Promise<RadioR2Object | null>;
  delete(keys: string | string[]): Promise<void>;
}

export interface RadioCellStub {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

interface RadioCellNamespace {
  getByName(name: string): RadioCellStub;
}

export interface RadioRuntimeEnv {
  RADIO_ROOMS: RadioCellNamespace;
  ROOM_DIRECTORY: RadioCellNamespace;
  TRACKS: RadioR2Bucket;
}
