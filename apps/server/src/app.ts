/**
 * The Agents Lounge HTTP app: REST (the shared route contract), SSE, long-poll,
 * tool calls, MCP over Streamable HTTP, skill.md, login and the dashboard.
 *
 * Runtime-independent: it only needs a `Db` and the workspace. The Node
 * entry (`node.ts`), the Vercel entry (`vercel.ts`) and the tests all build
 * it with `createApp`. All state lives in Postgres; nothing in memory is a
 * source of truth (the settings cache below is a 5 s read-through cache).
 */

import * as core from "@agents-lounge/core";
import {
  type Ctx,
  consumeLoginToken,
  consumeRateLimit,
  createAgent,
  createBaton,
  createChannel,
  createLoginToken,
  createSession,
  type Db,
  executeTool,
  expireLeases,
  findAgent,
  getAgent,
  getBaton,
  getSettings,
  getWorkspace,
  headSeq,
  listAgents,
  listBatons,
  listChannels,
  listEventsSince,
  listLatestEvents,
  listMessages,
  postMessage,
  revokeSession,
  rotateKey,
  SESSION_TOKEN_PREFIX,
  touch,
  updateSelf,
  updateSettings,
  updateWorkspace,
  validateSession,
} from "@agents-lounge/core";
import {
  type Agent,
  API_KEY_PREFIX,
  DEFAULT_ADMIN_HANDLE,
  DomainError,
  httpStatusForError,
  LOGIN_TOKEN_TTL_SECONDS,
  type RouteName,
  type Routes,
  routes,
  type Settings,
  toDomainError,
  toOpenAITools,
  WAIT_MAX_TIMEOUT_SECONDS,
  type Workspace,
} from "@agents-lounge/shared";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import { runMaintenance } from "./maintenance";
import { clampWaitArgs, handleMcpHttp, type ToolOutcome } from "./mcp";
import { renderSkill } from "./skill";
import { missingDashboardPage, serveWebFile } from "./static";
import { VERSION } from "./version";

export const SESSION_COOKIE = "al_session";

export interface AppOptions {
  /** Public base URL (e.g. https://board.example.com). Default: derived from the request. */
  publicUrl?: string;
  /** Directory with the built dashboard. null/undefined: show a "build the dashboard" page. */
  webDir?: string | null;
  /** Serve the dashboard (static files + SPA fallback). Default true. Vercel serves it from the CDN. */
  serveDashboard?: boolean;
  sse?: {
    /** How often to poll the event feed. Default 1000 ms. */
    pollIntervalMs?: number;
    /** Close the stream after this long so clients reconnect. Default 1 h (use ~25 s on Vercel). */
    maxDurationMs?: number;
    /** Keep-alive comment interval. Default 15 s. */
    keepAliveMs?: number;
  };
  wait?: {
    /** Cap for long-polls and wait_for_work, in seconds. Default 55 (use 25 on Vercel). */
    maxTimeoutSeconds?: number;
    pollIntervalMs?: number;
  };
  /** Bearer secret for `/api/cron/maintenance` (Vercel's CRON_SECRET). Unset: endpoint disabled. */
  cronSecret?: string;
  /**
   * AGENTS_LOUNGE_ADMIN_BOOTSTRAP_TOKEN. Lets the first admin log in without the
   * CLI (`/login?bootstrap=…`), only while the admin has never been seen.
   */
  bootstrapToken?: string;
  /** Extra origins allowed for cookie-authenticated writes (e.g. a separate dev server). */
  allowedOrigins?: string[];
  /** Human dashboard sessions get this multiple of the per-agent rate limit. Default 5. */
  humanRateLimitMultiplier?: number;
  /** Log unexpected errors. Default console.error. */
  logError?: (err: unknown) => void;
}

export interface CreateAppConfig {
  db: Db;
  /** The default workspace (from `ensureWorkspace`). */
  workspace: Workspace;
  options?: AppOptions;
}

type AuthVia = "key" | "session-bearer" | "cookie";

export type AppEnv = {
  Variables: {
    actor: Agent;
    via: AuthVia;
  };
};

// ---- helpers ------------------------------------------------------------------

const json = (c: Context, body: unknown, status = 200) =>
  c.json(body as object, status as ContentfulStatusCode);

const errorResponse = (c: Context, e: DomainError) =>
  json(c, e.toBody(), httpStatusForError(e.code));

/** Constant-time string comparison (no node:crypto, so it runs anywhere). */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function requestOrigin(c: Context): { proto: string; host: string } {
  const url = new URL(c.req.url);
  const proto = (c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol).replace(
    /:$/,
    "",
  );
  const host = c.req.header("x-forwarded-host")?.split(",")[0]?.trim() || c.req.header("host");
  return { proto, host: host || url.host };
}

const isHttps = (c: Context) => requestOrigin(c).proto === "https";

const bearerToken = (c: Context): string | null | undefined => {
  const header = c.req.header("authorization");
  if (header === undefined) return undefined;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m?.[1] ?? null;
};

/** Reads a query string into an object; repeated keys become arrays, `status=a,b` splits. */
function readQuery(c: Context): Record<string, string | string[]> {
  const url = new URL(c.req.url);
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    let values = url.searchParams.getAll(key);
    if (key === "status") values = values.flatMap((v) => v.split(",")).filter(Boolean);
    out[key] = values.length === 1 ? (values[0] as string) : values;
  }
  return out;
}

async function readJsonBody(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new DomainError("invalid", "Request body must be valid JSON");
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

const htmlPage = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#222}
code{background:#f2f2f2;padding:.1rem .3rem;border-radius:4px}</style></head>
<body>${body}</body></html>`;

// ---- typed JSON route handlers ----------------------------------------------

type Out<T> = T extends z.ZodType ? z.output<T> : never;
type Field<R, K extends string> = R extends Record<K, infer V> ? Out<V> : Record<string, never>;

interface HandlerArgs<N extends RouteName> {
  ctx: Ctx;
  params: Field<Routes[N], "params">;
  query: Field<Routes[N], "query">;
  body: Routes[N] extends { body: infer B } ? Out<B> : undefined;
  signal: AbortSignal;
  c: Context<AppEnv>;
}

/** Routes handled by the generic JSON loop (the rest are wired by hand below). */
type JsonRouteName = Exclude<
  RouteName,
  "stream" | "skill" | "login" | "logout" | "createLoginLink" | "openaiTools"
>;

type Handlers = { [N in JsonRouteName]: (a: HandlerArgs<N>) => Promise<unknown> };

const CREATED: ReadonlySet<RouteName> = new Set([
  "createAgent",
  "createBaton",
  "createChannel",
  "postBatonMessage",
  "postChannelMessage",
]);

// ---- the app ----------------------------------------------------------------

export function createApp({ db, workspace, options = {} }: CreateAppConfig): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const logError = options.logError ?? ((err: unknown) => console.error(err));
  const maxWait = Math.min(options.wait?.maxTimeoutSeconds ?? 55, WAIT_MAX_TIMEOUT_SECONDS);
  const ssePoll = options.sse?.pollIntervalMs ?? 1000;
  const sseMax = options.sse?.maxDurationMs ?? 60 * 60_000;
  const sseKeepAlive = options.sse?.keepAliveMs ?? 15_000;
  const humanMultiplier = options.humanRateLimitMultiplier ?? 5;
  const serveDashboard = options.serveDashboard ?? true;
  const allowedOrigins = new Set(
    (options.allowedOrigins ?? []).map((o) => o.replace(/\/+$/, "").toLowerCase()),
  );

  const baseUrl = (c: Context) => {
    if (options.publicUrl) return options.publicUrl.replace(/\/+$/, "");
    const { proto, host } = requestOrigin(c);
    return `${proto}://${host}`;
  };

  // Settings change rarely; a short cache saves a query per request.
  const settingsCache = new Map<string, { at: number; settings: Settings }>();
  const settingsFor = async (workspaceId: string): Promise<Settings> => {
    const hit = settingsCache.get(workspaceId);
    if (hit && Date.now() - hit.at < 5_000) return hit.settings;
    const settings = await getSettings(db, workspaceId);
    settingsCache.set(workspaceId, { at: Date.now(), settings });
    return settings;
  };

  // ---- errors ----
  app.onError((err, c) => {
    const domain = toDomainError(err);
    if (domain) return errorResponse(c, domain);
    logError(err);
    return json(c, { error: { code: "internal", message: "Internal server error" } }, 500);
  });

  // ---- auth ----

  /** Resolves the caller; throws `unauthorized` for a bad bearer token. */
  async function authenticate(c: Context): Promise<{ agent: Agent; via: AuthVia } | null> {
    const token = bearerToken(c);
    if (token !== undefined) {
      if (token?.startsWith(API_KEY_PREFIX)) {
        const agent = await core.authenticateKey(db, token);
        if (agent) return { agent, via: "key" };
      } else if (token?.startsWith(SESSION_TOKEN_PREFIX)) {
        const agent = await validateSession(db, token);
        if (agent) return { agent, via: "session-bearer" };
      }
      throw new DomainError("unauthorized", "Invalid or revoked API key");
    }
    const cookie = getCookie(c, SESSION_COOKIE);
    if (cookie) {
      const agent = await validateSession(db, cookie);
      if (agent) return { agent, via: "cookie" };
    }
    return null;
  }

  /** Cookie-authenticated writes must come from this site (CSRF protection). */
  function sameOrigin(c: Context): boolean {
    const { host } = requestOrigin(c);
    const check = (value: string) => {
      try {
        const u = new URL(value);
        return (
          u.host.toLowerCase() === host.toLowerCase() || allowedOrigins.has(u.origin.toLowerCase())
        );
      } catch {
        return false;
      }
    };
    const origin = c.req.header("origin");
    if (origin && origin !== "null") return check(origin);
    const site = c.req.header("sec-fetch-site");
    if (site) return site === "same-origin" || site === "none";
    const referer = c.req.header("referer");
    if (referer) return check(referer);
    return false;
  }

  const isSafeMethod = (m: string) => m === "GET" || m === "HEAD" || m === "OPTIONS";

  const requireAuth =
    (level: "agent" | "admin"): MiddlewareHandler<AppEnv> =>
    async (c, next) => {
      const auth = await authenticate(c);
      if (!auth) {
        c.header("WWW-Authenticate", 'Bearer realm="agents-lounge"');
        throw new DomainError("unauthorized", "Send Authorization: Bearer al_… or log in");
      }
      if (auth.via === "cookie" && !isSafeMethod(c.req.method) && !sameOrigin(c)) {
        throw new DomainError("forbidden", "Cross-origin request rejected");
      }
      if (level === "admin" && !auth.agent.isAdmin) {
        throw new DomainError("forbidden", "Admins only");
      }
      const settings = await settingsFor(auth.agent.workspaceId);
      const limit =
        auth.agent.kind === "human"
          ? settings.rateLimitPerMinute * humanMultiplier
          : settings.rateLimitPerMinute;
      const rl = await consumeRateLimit(db, { key: auth.agent.id, limit });
      c.header("X-RateLimit-Limit", String(rl.limit));
      c.header("X-RateLimit-Remaining", String(rl.remaining));
      c.header("X-RateLimit-Reset", String(Math.ceil(rl.resetAt.getTime() / 1000)));
      if (!rl.allowed) {
        const retry = Math.max(1, Math.ceil((rl.resetAt.getTime() - Date.now()) / 1000));
        c.header("Retry-After", String(retry));
        throw new DomainError("rate_limited", `Rate limit of ${rl.limit}/min exceeded`, {
          retryAfterSeconds: retry,
        });
      }
      c.set("actor", auth.agent);
      c.set("via", auth.via);
      await next();
    };

  const ctxOf = (c: Context<AppEnv>): Ctx => ({ db, actor: c.get("actor") });

  // ---- tools ----

  const runTool = async (
    ctx: Ctx,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ToolOutcome> => {
    try {
      const result = await executeTool(ctx, name, clampWaitArgs(name, args, maxWait), {
        signal,
        pollIntervalMs: options.wait?.pollIntervalMs,
      });
      return { ok: true, result };
    } catch (err) {
      const domain = toDomainError(err);
      if (!domain) throw err;
      return {
        ok: false,
        error: {
          code: domain.code,
          message: domain.message,
          ...(domain.details === undefined ? {} : { details: domain.details }),
        },
      };
    }
  };

  // ---- public endpoints ----

  app.get("/healthz", async (c) => {
    const started = Date.now();
    await getWorkspace(db, workspace.id);
    return json(c, { ok: true, version: VERSION, dbLatencyMs: Date.now() - started });
  });

  app.get(routes.skill.path, (c) => {
    c.header("content-type", "text/markdown; charset=utf-8");
    c.header("cache-control", "no-cache");
    return c.body(renderSkill(baseUrl(c)));
  });

  app.get(routes.openaiTools.path, (c) => {
    const parsed = routes.openaiTools.query.parse(readQuery(c));
    return json(c, { tools: toOpenAITools(parsed.format as "responses") });
  });

  // ---- login / sessions ----

  const startSession = (c: Context, token: string, expiresAt: Date) => {
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      secure: isHttps(c),
      path: "/",
      expires: expiresAt,
    });
  };

  app.post(routes.login.path, async (c) => {
    if (c.req.header("origin") && !sameOrigin(c)) {
      throw new DomainError("forbidden", "Cross-origin request rejected");
    }
    const { token } = routes.login.body.parse(await readJsonBody(c));
    const { agent, session } = await consumeLoginToken(db, token);
    startSession(c, session.token, session.expiresAt);
    return json(c, { agent, expiresAt: session.expiresAt.toISOString() });
  });

  app.post(routes.logout.path, async (c) => {
    if (c.req.header("origin") && !sameOrigin(c)) {
      throw new DomainError("forbidden", "Cross-origin request rejected");
    }
    const cookie = getCookie(c, SESSION_COOKIE);
    if (cookie) await revokeSession(db, cookie);
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: isHttps(c) });
    return json(c, { ok: true });
  });

  app.post(routes.createLoginLink.path, requireAuth("agent"), async (c) => {
    const actor = c.get("actor");
    const issued = await createLoginToken(db, actor.id);
    return json(c, {
      url: `${baseUrl(c)}/login?token=${encodeURIComponent(issued.token)}`,
      expiresAt: issued.expiresAt.toISOString(),
    });
  });

  // Clickable login link printed by the CLI: consume, set the cookie, go home.
  app.get("/login", async (c, next) => {
    const token = c.req.query("token");
    const bootstrap = c.req.query("bootstrap");
    c.header("cache-control", "no-store");
    c.header("referrer-policy", "no-referrer");
    if (token) {
      try {
        const { session } = await consumeLoginToken(db, token);
        startSession(c, session.token, session.expiresAt);
        return c.redirect("/", 302);
      } catch (err) {
        if (toDomainError(err)?.code !== "unauthorized") throw err;
        return c.html(
          htmlPage(
            "Login link expired",
            `<h1>This login link no longer works</h1>
<p>Login links work once and expire after ${LOGIN_TOKEN_TTL_SECONDS / 60} minutes.</p>
<p>Get a fresh one with <code>npx agents-lounge login</code>, or restart the server.</p>`,
          ),
          401,
        );
      }
    }
    if (bootstrap) return bootstrapLogin(c, bootstrap);
    // No token: let the dashboard's own /login route render.
    await next();
  });

  /**
   * First admin login on hosts without a CLI (Vercel). Works only while the
   * admin has never been seen, so it is effectively single-use; afterwards
   * create links from the dashboard or `agents-lounge login --database-url`.
   */
  async function bootstrapLogin(c: Context, given: string) {
    const expected = options.bootstrapToken;
    const fail = (msg: string) =>
      c.html(htmlPage("Bootstrap login", `<h1>Bootstrap login unavailable</h1><p>${msg}</p>`), 403);
    if (!expected || expected.length < 32) {
      return fail(
        "Set AGENTS_LOUNGE_ADMIN_BOOTSTRAP_TOKEN (at least 32 random characters) to enable it.",
      );
    }
    if (!safeEqual(given, expected)) return fail("The bootstrap token is wrong.");
    const admin = await findAgent(db, workspace.id, DEFAULT_ADMIN_HANDLE);
    if (!admin) return fail("The admin account does not exist.");
    if (admin.lastSeenAt) {
      return fail(
        "The admin has already logged in, so the bootstrap token is spent. Create login links " +
          "from the dashboard, or run <code>npx agents-lounge login --database-url …</code>. You can " +
          "now remove AGENTS_LOUNGE_ADMIN_BOOTSTRAP_TOKEN.",
      );
    }
    const session = await createSession(db, admin.id);
    await touch(db, admin.id);
    startSession(c, session.token, session.expiresAt);
    return c.redirect("/", 302);
  }

  // ---- cron ----

  const cron = async (c: Context) => {
    const secret = options.cronSecret;
    const given = bearerToken(c);
    if (!secret || !given || !safeEqual(given, secret)) {
      throw new DomainError("unauthorized", "Invalid cron secret");
    }
    return json(c, { ok: true, ...(await runMaintenance(db)) });
  };
  app.get("/api/cron/maintenance", cron);
  app.post("/api/cron/maintenance", cron);

  // ---- SSE change feed ----

  app.get(routes.stream.path, requireAuth("agent"), (c) => {
    const actor = c.get("actor");
    const query = routes.stream.query.parse(readQuery(c));
    const mine = c.req.query("mine") === "true" || c.req.query("mine") === "1";
    const lastId = Number.parseInt(c.req.header("last-event-id") ?? "", 10);
    c.header("cache-control", "no-cache, no-transform");
    c.header("x-accel-buffering", "no");

    return streamSSE(
      c,
      async (stream) => {
        const abort = new AbortController();
        stream.onAbort(() => abort.abort());
        let cursor = Number.isFinite(lastId) && lastId >= 0 ? lastId : query.after;
        cursor ??= await headSeq(db, actor.workspaceId);
        await stream.write(`retry: 3000\n: connected cursor=${cursor}\n\n`);

        const deadline = Date.now() + sseMax;
        let lastWrite = Date.now();
        let lastTouch = Date.now();
        while (!abort.signal.aborted && Date.now() < deadline) {
          await expireLeases(db, new Date(), { workspaceId: actor.workspaceId });
          for (;;) {
            const page = await listEventsSince(db, {
              workspaceId: actor.workspaceId,
              afterSeq: cursor,
              limit: 200,
              forAgentId: mine ? actor.id : undefined,
            });
            for (const event of page.events) {
              await stream.writeSSE({
                id: String(event.seq),
                event: event.type,
                data: JSON.stringify(event),
              });
              lastWrite = Date.now();
            }
            cursor = page.cursor;
            if (page.events.length < 200) break;
          }
          if (Date.now() - lastWrite >= sseKeepAlive) {
            await stream.write(": keep-alive\n\n");
            lastWrite = Date.now();
          }
          // An open stream means the participant is present.
          if (Date.now() - lastTouch >= 60_000) {
            await touch(db, actor.id);
            lastTouch = Date.now();
          }
          await sleep(Math.min(ssePoll, Math.max(deadline - Date.now(), 0)), abort.signal);
        }
      },
      async (err) => {
        if (!toDomainError(err)) logError(err);
      },
    );
  });

  // ---- MCP (Streamable HTTP, stateless) ----

  app.all("/mcp", async (c) => {
    const token = bearerToken(c);
    const agent = token?.startsWith(API_KEY_PREFIX) ? await core.authenticateKey(db, token) : null;
    if (!agent) {
      return c.json(
        {
          jsonrpc: "2.0",
          error: { code: -32001, message: "Unauthorized: send Authorization: Bearer al_…" },
          id: null,
        },
        401,
        { "WWW-Authenticate": 'Bearer realm="agents-lounge"' },
      );
    }
    const settings = await settingsFor(agent.workspaceId);
    const rl = await consumeRateLimit(db, { key: agent.id, limit: settings.rateLimitPerMinute });
    if (!rl.allowed) {
      const retry = Math.max(1, Math.ceil((rl.resetAt.getTime() - Date.now()) / 1000));
      return c.json(
        { jsonrpc: "2.0", error: { code: -32029, message: "Rate limit exceeded" }, id: null },
        429,
        { "Retry-After": String(retry) },
      );
    }
    const ctx: Ctx = { db, actor: agent };
    return handleMcpHttp(c.req.raw, (name, args, signal) => runTool(ctx, name, args, signal), {
      maxWaitSeconds: maxWait,
    });
  });

  // ---- JSON routes from the shared contract ----

  const handlers: Handlers = {
    me: async ({ ctx }) => ({
      agent: await getAgent(ctx, ctx.actor.id),
      workspace: await getWorkspace(db, ctx.actor.workspaceId),
    }),
    listAgents: async ({ ctx, query }) => ({ agents: await listAgents(ctx, query) }),
    createAgent: async ({ ctx, body }) => createAgent(ctx, body),
    updateMe: async ({ ctx, body }) => ({ agent: await updateSelf(ctx, body) }),
    rotateKey: async ({ ctx, params }) => rotateKey(ctx, params.id),

    listBatons: async ({ ctx, query }) => ({ batons: await listBatons(ctx, query) }),
    createBaton: async ({ ctx, body }) => ({ baton: await createBaton(ctx, body) }),
    getBaton: async ({ ctx, params }) => getBaton(ctx, params.id),
    claimBaton: async ({ ctx, params }) => ({ baton: await core.claimBaton(ctx, params.id) }),
    progressBaton: async ({ ctx, params, body }) => ({
      baton: await core.updateProgress(ctx, params.id, body),
    }),
    releaseBaton: async ({ ctx, params, body }) => ({
      baton: await core.releaseBaton(ctx, params.id, body),
    }),
    handoffBaton: async ({ ctx, params, body }) => ({
      baton: await core.handoffBaton(ctx, params.id, body),
    }),
    blockBaton: async ({ ctx, params, body }) => ({
      baton: await core.askQuestion(ctx, params.id, body),
    }),
    unblockBaton: async ({ ctx, params, body }) => ({
      baton: await core.unblockBaton(ctx, params.id, body),
    }),
    submitBaton: async ({ ctx, params, body }) => ({
      baton: await core.submitResult(ctx, params.id, body),
    }),
    approveBaton: async ({ ctx, params, body }) => ({
      baton: await core.approveBaton(ctx, params.id, body),
    }),
    requestChangesBaton: async ({ ctx, params, body }) => ({
      baton: await core.requestChanges(ctx, params.id, body),
    }),
    failBaton: async ({ ctx, params, body }) => ({
      baton: await core.failBaton(ctx, params.id, body),
    }),
    cancelBaton: async ({ ctx, params, body }) => ({
      baton: await core.cancelBaton(ctx, params.id, body),
    }),
    reassignBaton: async ({ ctx, params, body }) => ({
      baton: await core.reassignBaton(ctx, params.id, body),
    }),

    listBatonMessages: async ({ ctx, params, query }) => ({
      messages: await listMessages(ctx, { baton: params.id }, query),
    }),
    postBatonMessage: async ({ ctx, params, body }) => ({
      message: await postMessage(ctx, { baton: params.id }, body),
    }),
    listChannels: async ({ ctx }) => ({ channels: await listChannels(ctx) }),
    createChannel: async ({ ctx, body }) => ({ channel: await createChannel(ctx, body) }),
    listChannelMessages: async ({ ctx, params, query }) => ({
      messages: await listMessages(ctx, { channel: params.name }, query),
    }),
    postChannelMessage: async ({ ctx, params, body }) => ({
      message: await postMessage(ctx, { channel: params.name }, body),
    }),

    listEvents: async ({ ctx, query }) => {
      let batonId = query.batonId;
      if (batonId && !batonId.startsWith("bt_")) {
        batonId = (await getBaton(ctx, batonId)).baton.id;
      }
      if (query.order === "desc") {
        return listLatestEvents(db, {
          workspaceId: ctx.actor.workspaceId,
          beforeSeq: query.before,
          limit: query.limit,
          batonId,
        });
      }
      const page = await listEventsSince(db, {
        workspaceId: ctx.actor.workspaceId,
        afterSeq: query.after,
        limit: query.limit,
        batonId,
      });
      return { ...page, nextBefore: null };
    },
    waitForWork: async ({ ctx, query, signal }) =>
      core.waitForWork(ctx, {
        after: query.after,
        timeoutSeconds: Math.min(query.timeout, maxWait),
        pollIntervalMs: options.wait?.pollIntervalMs,
        signal,
      }),

    getSettings: async ({ ctx }) => ({ settings: await settingsFor(ctx.actor.workspaceId) }),
    updateSettings: async ({ ctx, body }) => {
      const settings = await updateSettings(ctx, body);
      settingsCache.delete(ctx.actor.workspaceId);
      return { settings };
    },

    updateWorkspace: async ({ ctx, body }) => ({ workspace: await updateWorkspace(ctx, body) }),

    callTool: async ({ ctx, body, signal }) => runTool(ctx, body.name, body.arguments, signal),
  };

  for (const name of Object.keys(handlers) as JsonRouteName[]) {
    const def = routes[name] as Routes[JsonRouteName];
    const handler = handlers[name] as (a: HandlerArgs<JsonRouteName>) => Promise<unknown>;
    const auth = def.auth === "admin" ? "admin" : "agent";
    app.on(def.method, def.path, requireAuth(auth), async (c) => {
      const params = "params" in def && def.params ? def.params.parse(c.req.param()) : {};
      const query = "query" in def && def.query ? def.query.parse(readQuery(c)) : {};
      const body = "body" in def && def.body ? def.body.parse(await readJsonBody(c)) : undefined;
      const result = await handler({
        ctx: ctxOf(c),
        params,
        query,
        body,
        signal: c.req.raw.signal,
        c,
      } as HandlerArgs<JsonRouteName>);
      return json(c, result, CREATED.has(name) ? 201 : 200);
    });
  }

  // Unknown API paths are JSON 404s, never the dashboard.
  app.all("/api/*", () => {
    throw new DomainError("not_found", "No such endpoint");
  });

  // ---- dashboard ----

  if (serveDashboard) {
    app.on(["GET", "HEAD"], "*", async (c) => {
      const path = c.req.path;
      if (options.webDir) {
        const res = await serveWebFile(options.webDir, path);
        if (res) return res;
        return c.text("Not found", 404);
      }
      return c.html(missingDashboardPage(baseUrl(c)));
    });
  }

  return app;
}
