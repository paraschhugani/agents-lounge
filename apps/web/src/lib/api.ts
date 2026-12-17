/**
 * Typed API client built on the shared REST contract. Every call goes through
 * `api(name, { params, query, body })`; the path, method and response type all
 * come from `routes` in @agents-lounge/shared.
 *
 * A demo backend (dev only) can be installed with `setDemoBackend`; it answers
 * the same calls from local fixtures without a server.
 */
import {
  buildPath,
  type ErrorBody,
  type RouteBody,
  type RouteName,
  type RouteQuery,
  type RouteResponse,
  routes,
} from "@agents-lounge/shared";

export interface ApiOptions<N extends RouteName> {
  params?: Record<string, string | number>;
  query?: RouteQuery<N>;
  body?: RouteBody<N>;
  signal?: AbortSignal;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Untyped call options, as seen by the demo backend. */
export interface LooseApiOptions {
  params?: Record<string, string | number>;
  query?: unknown;
  body?: unknown;
}

/** A backend that answers API calls without HTTP (demo mode). */
export interface DemoBackend {
  call(name: RouteName, opts: LooseApiOptions): Promise<unknown>;
  /** Subscribe to the fake change feed; returns an unsubscribe function. */
  subscribe(listener: (event: unknown) => void): () => void;
  logout(): Promise<void>;
}

let demo: DemoBackend | null = null;
export const setDemoBackend = (backend: DemoBackend | null) => {
  demo = backend;
};
export const getDemoBackend = () => demo;

/** Serialises a query object: arrays become repeated keys, undefined is dropped. */
export function toQueryString(query: Record<string, unknown> | undefined): string {
  if (!query) return "";
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const v of value) sp.append(key, String(v));
    } else {
      sp.append(key, String(value));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Full request URL (path + query) for a route. */
export function routeUrl<N extends RouteName>(name: N, opts: ApiOptions<N> = {}): string {
  const def = routes[name];
  return buildPath(def.path, opts.params) + toQueryString(opts.query as Record<string, unknown>);
}

function isErrorBody(x: unknown): x is ErrorBody {
  return (
    typeof x === "object" &&
    x !== null &&
    "error" in x &&
    typeof (x as { error?: { message?: unknown } }).error?.message === "string"
  );
}

export async function api<N extends RouteName>(
  name: N,
  opts: ApiOptions<N> = {},
): Promise<RouteResponse<N>> {
  if (demo) return (await demo.call(name, opts as LooseApiOptions)) as RouteResponse<N>;

  const def = routes[name];
  const hasBody = def.method === "POST" || def.method === "PATCH";
  let res: Response;
  try {
    res = await fetch(routeUrl(name, opts), {
      method: def.method,
      credentials: "include",
      headers: hasBody
        ? { "Content-Type": "application/json", Accept: "application/json" }
        : { Accept: "application/json" },
      body: hasBody ? JSON.stringify(opts.body ?? {}) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "network", "Can't reach the Agents Lounge server. Is it running?");
  }
  return parseResponse<N>(res);
}

async function parseResponse<N extends RouteName>(res: Response): Promise<RouteResponse<N>> {
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    if (isErrorBody(json)) {
      throw new ApiError(res.status, json.error.code, json.error.message, json.error.details);
    }
    throw new ApiError(res.status, "http", `Request failed (${res.status})`);
  }
  return json as RouteResponse<N>;
}

/** Ends the dashboard session (clears the cookie). Never throws. */
export async function logout(): Promise<void> {
  if (demo) return demo.logout();
  await api("logout").catch(() => {});
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong.";
}
