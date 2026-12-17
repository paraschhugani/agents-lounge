/**
 * Runs Agents Lounge as one long-lived Node process (`agents-lounge serve`, Docker).
 */
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  createDb,
  createLoginToken,
  createSession,
  type DbHandle,
  DEFAULT_DATA_DIR,
  type EnsureWorkspaceResult,
  ensureWorkspace,
  revokeSession,
} from "@agents-lounge/core";
import { serve } from "@hono/node-server";
import { type AppOptions, createApp } from "./app";
import { runMaintenance } from "./maintenance";
import { claimDataDir, removeRuntimeInfo, writeRuntimeInfo } from "./runtime-file";
import { findWebDir } from "./static";

export interface StartOptions {
  port?: number;
  host?: string;
  /** PGlite data directory (ignored with databaseUrl). */
  dataDir?: string;
  /** Postgres URL; when set PGlite is not used. */
  databaseUrl?: string;
  /** Public base URL used in links (default http://<host>:<port>). */
  publicUrl?: string;
  /** Maintenance interval. Default 60 s. 0 disables. */
  maintenanceIntervalMs?: number;
  /** How long to wait for another process that holds the data dir lock. Default 15 s. */
  lockWaitMs?: number;
  /** Extra app options (tests). */
  app?: AppOptions;
  env?: Record<string, string | undefined>;
}

export interface RunningServer {
  /** Base URL for humans (http://localhost:4747). */
  url: string;
  /** Base URL for local tools (http://127.0.0.1:4747). */
  localUrl: string;
  port: number;
  /** One-time dashboard login link for the admin. */
  loginUrl: string;
  loginExpiresAt: Date;
  db: DbHandle;
  bootstrap: EnsureWorkspaceResult;
  webDir: string | null;
  close(): Promise<void>;
}

export class AlreadyRunningError extends Error {
  constructor(readonly url: string) {
    super(`Agents Lounge is already running on this data directory at ${url}`);
    this.name = "AlreadyRunningError";
  }
}

export const DEFAULT_PORT = 4747;
export const DEFAULT_HOST = "127.0.0.1";

/** Resolves where the database lives from flags and the environment. */
export function resolveDbTarget(
  opts: { dataDir?: string; databaseUrl?: string },
  env: Record<string, string | undefined> = process.env,
): { url: string } | { dataDir: string } {
  const url = opts.databaseUrl ?? (env.DATABASE_URL?.trim() || undefined);
  if (url) return { url };
  return { dataDir: opts.dataDir ?? (env.AGENTS_LOUNGE_DATA_DIR?.trim() || DEFAULT_DATA_DIR) };
}

const displayHost = (host: string) =>
  host === "0.0.0.0" || host === "::" || host === "127.0.0.1" || host === "::1"
    ? "localhost"
    : host;
const loopbackHost = (host: string) =>
  host === "0.0.0.0" || host === "::" || host === "localhost" ? "127.0.0.1" : host;

export async function startServer(opts: StartOptions = {}): Promise<RunningServer> {
  const env = opts.env ?? process.env;
  const host = opts.host ?? DEFAULT_HOST;
  const target = resolveDbTarget(opts, env);

  // Only one process may open a PGlite directory: take its lock first, so two
  // commands started at the same moment cannot both open it.
  let releaseLock = () => {};
  if ("dataDir" in target) {
    const claim = await claimDataDir(target.dataDir, opts.lockWaitMs);
    if (claim.kind === "running") throw new AlreadyRunningError(claim.info.url);
    releaseLock = claim.release;
  }

  let db: DbHandle;
  try {
    db = await createDb("url" in target ? { url: target.url } : { dataDir: target.dataDir });
  } catch (err) {
    releaseLock();
    throw err;
  }
  let server: Server | undefined;
  let timer: NodeJS.Timeout | undefined;
  let cliSession: string | undefined;
  try {
    const bootstrap = await ensureWorkspace(db.db);
    const webDir = findWebDir();
    const app = createApp({
      db: db.db,
      workspace: bootstrap.workspace,
      options: {
        publicUrl: opts.publicUrl ?? (env.AGENTS_LOUNGE_PUBLIC_URL?.trim() || undefined),
        webDir,
        cronSecret: env.CRON_SECRET?.trim() || undefined,
        bootstrapToken: env.AGENTS_LOUNGE_ADMIN_BOOTSTRAP_TOKEN?.trim() || undefined,
        allowedOrigins: env.AGENTS_LOUNGE_ALLOWED_ORIGINS?.split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        ...opts.app,
      },
    });

    const port = await new Promise<number>((resolve, reject) => {
      const s = serve(
        { fetch: app.fetch, port: opts.port ?? DEFAULT_PORT, hostname: host },
        (info: AddressInfo) => resolve(info.port),
      ) as Server;
      s.once("error", (err: NodeJS.ErrnoException) => {
        reject(
          err.code === "EADDRINUSE"
            ? new Error(`Port ${opts.port ?? DEFAULT_PORT} is already in use. Try --port <other>.`)
            : err,
        );
      });
      server = s;
    });

    const url = (opts.publicUrl ?? `http://${displayHost(host)}:${port}`).replace(/\/+$/, "");
    const localUrl = `http://${loopbackHost(host)}:${port}`;

    if (!bootstrap.admin) throw new Error("The admin account (@you) is missing");
    const login = await createLoginToken(db.db, bootstrap.admin.id);

    if ("dataDir" in target) {
      cliSession = (await createSession(db.db, bootstrap.admin.id)).token;
      writeRuntimeInfo({
        pid: process.pid,
        url: localUrl,
        dataDir: target.dataDir,
        sessionToken: cliSession,
        startedAt: new Date().toISOString(),
      });
    }

    const interval = opts.maintenanceIntervalMs ?? 60_000;
    if (interval > 0) {
      const tick = () => {
        runMaintenance(db.db).catch((err) => console.error("maintenance failed:", err));
      };
      tick();
      timer = setInterval(tick, interval);
      timer.unref();
    }

    let closing: Promise<void> | undefined;
    const close = () => {
      closing ??= (async () => {
        if (timer) clearInterval(timer);
        if ("dataDir" in target) removeRuntimeInfo(target.dataDir);
        await new Promise<void>((resolve) => {
          if (!server) return resolve();
          server.close(() => resolve());
          // SSE streams and long-polls would otherwise hold the server open.
          server.closeAllConnections?.();
        });
        if (cliSession) await revokeSession(db.db, cliSession).catch(() => {});
        await db.close();
        releaseLock();
      })();
      return closing;
    };

    return {
      url,
      localUrl,
      port,
      loginUrl: `${url}/login?token=${encodeURIComponent(login.token)}`,
      loginExpiresAt: login.expiresAt,
      db,
      bootstrap,
      webDir,
      close,
    };
  } catch (err) {
    if (timer) clearInterval(timer);
    if ("dataDir" in target) removeRuntimeInfo(target.dataDir);
    server?.close();
    await db.close().catch(() => {});
    releaseLock();
    throw err;
  }
}
