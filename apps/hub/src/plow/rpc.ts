import {
  newHttpBatchRpcSession,
  RpcTarget,
  type RpcStub,
} from "@harrhy/orbit/rpc";

interface PlowCoverageQuery {
  since?: number;
  until?: number;
  hours?: number;
  bbox?: string;
  vehicle?: string;
  source?: string;
}

interface PlowRpcWireApi {
  coverage(params?: PlowCoverageQuery): Promise<unknown>;
  search(q: string): Promise<unknown>;
  cameras(): Promise<unknown>;
  cameraDetail(id: string, hours?: number): Promise<unknown>;
  roads(): Promise<unknown>;
  roadEvents(): Promise<unknown>;
  weather(): Promise<unknown>;
  weatherForecast(): Promise<unknown>;
  streets(): Promise<unknown>;
  streetPasses(): Promise<unknown>;
  streetHistory(id: string): Promise<unknown>;
  snowRemoval(): Promise<unknown>;
  power(): Promise<unknown>;
  powerArea(key: string): Promise<unknown>;
  closures(): Promise<unknown>;
  ferries(): Promise<unknown>;
  transit(): Promise<unknown>;
  transitRoutes(): Promise<unknown>;
}

/**
 * Canonical Cap'n Web HTTP batch RPC client for Where the Plow (`POST /rpc`).
 * Calls made across map layers in the same microtask tick automatically coalesce
 * into a single HTTP POST round-trip.
 */
export interface PlowRpcClient {
  coverage<T = unknown>(params?: PlowCoverageQuery): Promise<T>;
  search<T = unknown>(q: string): Promise<T>;
  cameras<T = unknown>(): Promise<T>;
  cameraDetail<T = unknown>(id: string, hours?: number): Promise<T>;
  roads<T = unknown>(): Promise<T>;
  roadEvents<T = unknown>(): Promise<T>;
  weather<T = unknown>(): Promise<T>;
  weatherForecast<T = unknown>(): Promise<T>;
  streets<T = unknown>(): Promise<T>;
  streetPasses<T = unknown>(): Promise<T>;
  streetHistory<T = unknown>(id: string): Promise<T>;
  snowRemoval<T = unknown>(): Promise<T>;
  power<T = unknown>(): Promise<T>;
  powerArea<T = unknown>(key: string): Promise<T>;
  closures<T = unknown>(): Promise<T>;
  ferries<T = unknown>(): Promise<T>;
  transit<T = unknown>(): Promise<T>;
  transitRoutes<T = unknown>(): Promise<T>;
}

export interface PlowRpcTargetDeps {
  callJson(path: string, params?: Record<string, string>): Promise<unknown>;
}

class PlowRpcTargetImpl extends RpcTarget implements PlowRpcWireApi {
  readonly #deps: PlowRpcTargetDeps;

  constructor(deps: PlowRpcTargetDeps) {
    super();
    this.#deps = deps;
  }

  coverage(params?: PlowCoverageQuery): Promise<unknown> {
    const qs = new URLSearchParams();
    if (params?.since !== undefined) qs.set("since", String(params.since));
    if (params?.until !== undefined) qs.set("until", String(params.until));
    if (params?.hours !== undefined) qs.set("hours", String(params.hours));
    if (params?.bbox) qs.set("bbox", params.bbox);
    if (params?.vehicle) qs.set("vehicle", params.vehicle);
    if (params?.source) qs.set("source", params.source);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.#deps.callJson(`/api/coverage${suffix}`);
  }

  search(q: string): Promise<unknown> {
    return this.#deps.callJson(`/api/search?q=${encodeURIComponent(q)}`);
  }

  cameras(): Promise<unknown> {
    return this.#deps.callJson("/api/cameras");
  }

  cameraDetail(id: string, hours = 24): Promise<unknown> {
    return this.#deps.callJson(
      `/api/cameras/${encodeURIComponent(id)}?hours=${encodeURIComponent(String(hours))}`,
      { id },
    );
  }

  roads(): Promise<unknown> {
    return this.#deps.callJson("/api/roads");
  }

  roadEvents(): Promise<unknown> {
    return this.#deps.callJson("/api/road-events");
  }

  weather(): Promise<unknown> {
    return this.#deps.callJson("/api/weather");
  }

  weatherForecast(): Promise<unknown> {
    return this.#deps.callJson("/api/weather/forecast");
  }

  streets(): Promise<unknown> {
    return this.#deps.callJson("/api/streets");
  }

  streetPasses(): Promise<unknown> {
    return this.#deps.callJson("/api/streets/passes");
  }

  streetHistory(id: string): Promise<unknown> {
    return this.#deps.callJson(
      `/api/streets/${encodeURIComponent(id)}/passes`,
      { id },
    );
  }

  snowRemoval(): Promise<unknown> {
    return this.#deps.callJson("/api/snow-removal");
  }

  power(): Promise<unknown> {
    return this.#deps.callJson("/api/power");
  }

  powerArea(key: string): Promise<unknown> {
    return this.#deps.callJson(`/api/power/areas/${encodeURIComponent(key)}`, {
      key,
    });
  }

  closures(): Promise<unknown> {
    return this.#deps.callJson("/api/closures");
  }

  ferries(): Promise<unknown> {
    return this.#deps.callJson("/api/ferries");
  }

  transit(): Promise<unknown> {
    return this.#deps.callJson("/api/transit");
  }

  transitRoutes(): Promise<unknown> {
    return this.#deps.callJson("/api/transit/routes");
  }
}

export function createPlowRpcTarget(deps: PlowRpcTargetDeps): RpcTarget {
  return new PlowRpcTargetImpl(deps);
}

function wrapStub(stub: RpcStub<PlowRpcWireApi>): PlowRpcClient {
  return {
    coverage: <T = unknown>(params?: PlowCoverageQuery) =>
      Promise.resolve(stub.coverage(params)) as Promise<T>,
    search: <T = unknown>(q: string) =>
      Promise.resolve(stub.search(q)) as Promise<T>,
    cameras: <T = unknown>() => Promise.resolve(stub.cameras()) as Promise<T>,
    cameraDetail: <T = unknown>(id: string, hours?: number) =>
      Promise.resolve(stub.cameraDetail(id, hours)) as Promise<T>,
    roads: <T = unknown>() => Promise.resolve(stub.roads()) as Promise<T>,
    roadEvents: <T = unknown>() =>
      Promise.resolve(stub.roadEvents()) as Promise<T>,
    weather: <T = unknown>() => Promise.resolve(stub.weather()) as Promise<T>,
    weatherForecast: <T = unknown>() =>
      Promise.resolve(stub.weatherForecast()) as Promise<T>,
    streets: <T = unknown>() => Promise.resolve(stub.streets()) as Promise<T>,
    streetPasses: <T = unknown>() =>
      Promise.resolve(stub.streetPasses()) as Promise<T>,
    streetHistory: <T = unknown>(id: string) =>
      Promise.resolve(stub.streetHistory(id)) as Promise<T>,
    snowRemoval: <T = unknown>() =>
      Promise.resolve(stub.snowRemoval()) as Promise<T>,
    power: <T = unknown>() => Promise.resolve(stub.power()) as Promise<T>,
    powerArea: <T = unknown>(key: string) =>
      Promise.resolve(stub.powerArea(key)) as Promise<T>,
    closures: <T = unknown>() => Promise.resolve(stub.closures()) as Promise<T>,
    ferries: <T = unknown>() => Promise.resolve(stub.ferries()) as Promise<T>,
    transit: <T = unknown>() => Promise.resolve(stub.transit()) as Promise<T>,
    transitRoutes: <T = unknown>() =>
      Promise.resolve(stub.transitRoutes()) as Promise<T>,
  };
}

let pendingBatch: PlowRpcClient | null = null;

/**
 * Returns a microtask-scoped Cap'n Web HTTP batch session against `POST /rpc`.
 * Every map layer calling `getPlowRpc()` during the same frame shares one HTTP POST.
 */
export function getPlowRpc(urlOrRequest?: string | Request): PlowRpcClient {
  if (urlOrRequest) {
    return wrapStub(newHttpBatchRpcSession<PlowRpcWireApi>(urlOrRequest));
  }
  if (!pendingBatch) {
    pendingBatch = wrapStub(newHttpBatchRpcSession<PlowRpcWireApi>("/rpc"));
    queueMicrotask(() => {
      pendingBatch = null;
    });
  }
  return pendingBatch;
}
