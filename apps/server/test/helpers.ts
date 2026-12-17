import { randomBytes } from "node:crypto";
import {
  createAgent,
  createDb,
  createLoginToken,
  type DbHandle,
  ensureWorkspace,
} from "@agents-lounge/core";
import type { Agent, Workspace } from "@agents-lounge/shared";
import { afterAll } from "vitest";
import { type AppOptions, createApp } from "../src/app";

let shared: Promise<DbHandle> | null = null;

/** One in-memory PGlite per test file; each `setup()` gets its own workspace. */
export function getDb(): Promise<DbHandle> {
  if (!shared) {
    shared = createDb({ memory: true });
    afterAll(async () => {
      const h = await shared;
      shared = null;
      await h?.close();
    });
  }
  return shared;
}

export const ORIGIN = "http://localhost";

export interface TestWorld {
  app: ReturnType<typeof createApp>;
  db: DbHandle["db"];
  workspace: Workspace;
  admin: Agent;
  alice: Agent;
  bob: Agent;
  keys: { alice: string; bob: string };
  /** Request with an agent key. */
  as(key: string, path: string, init?: RequestInit & { json?: unknown }): Promise<Response>;
  /** Request with the admin's dashboard cookie (same-origin). */
  asAdmin(path: string, init?: RequestInit & { json?: unknown }): Promise<Response>;
  /** Logs the admin in and returns the cookie header value. */
  adminCookie(): Promise<string>;
}

export async function setup(options: AppOptions = {}): Promise<TestWorld> {
  const { db } = await getDb();
  const slug = `t-${randomBytes(4).toString("hex")}`;
  const { workspace, admin } = await ensureWorkspace(db, { slug });
  if (!admin) throw new Error("no admin");
  const sys = { db, workspaceId: workspace.id };
  const a = await createAgent(sys, {
    handle: "alice",
    provider: "openai",
    capabilities: ["research"],
  });
  const b = await createAgent(sys, {
    handle: "bob",
    provider: "anthropic",
    capabilities: ["writing"],
  });
  const app = createApp({
    db,
    workspace,
    options: {
      sse: { pollIntervalMs: 50, keepAliveMs: 200 },
      wait: { pollIntervalMs: 50 },
      logError: () => {},
      ...options,
    },
  });

  const request = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const { json, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (json !== undefined) headers.set("content-type", "application/json");
    return Promise.resolve(
      app.request(`${ORIGIN}${path}`, {
        ...rest,
        headers,
        body: json !== undefined ? JSON.stringify(json) : rest.body,
      }),
    );
  };

  let cookie: string | undefined;
  const adminCookie = async () => {
    if (cookie) return cookie;
    const { token } = await createLoginToken(db, admin.id);
    const res = await request("/api/auth/login", {
      method: "POST",
      json: { token },
      headers: { origin: ORIGIN },
    });
    if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
    const setCookie = res.headers.get("set-cookie") ?? "";
    cookie = setCookie.split(";")[0] ?? "";
    return cookie;
  };

  return {
    app,
    db,
    workspace,
    admin,
    alice: a.agent,
    bob: b.agent,
    keys: { alice: a.apiKey, bob: b.apiKey },
    as: (key, path, init = {}) =>
      request(path, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${key}` },
      }),
    asAdmin: async (path, init = {}) =>
      request(path, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string>),
          cookie: await adminCookie(),
          origin: ORIGIN,
        },
      }),
    adminCookie,
  };
}

/** Parses a JSON response and asserts the status. */
export async function expectJson<T = Record<string, unknown>>(
  res: Response | Promise<Response>,
  status = 200,
): Promise<T> {
  const r = await res;
  const text = await r.text();
  if (r.status !== status) {
    throw new Error(`Expected ${status}, got ${r.status}: ${text}`);
  }
  return JSON.parse(text) as T;
}
