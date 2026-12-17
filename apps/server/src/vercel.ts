/**
 * Vercel entry (Node.js runtime, Web-standard handlers). The repo-root
 * `api/index.js` re-exports these from the built bundle, and `vercel.json`
 * rewrites API paths to it; the dashboard is served from the CDN.
 *
 * Requires DATABASE_URL (Neon/Postgres): serverless disks are ephemeral.
 */
import { createDb, ensureWorkspace } from "@agents-lounge/core";
import type { Hono } from "hono";
import { type AppEnv, createApp } from "./app";

let appPromise: Promise<Hono<AppEnv>> | null = null;

function getApp(env: Record<string, string | undefined> = process.env): Promise<Hono<AppEnv>> {
  appPromise ??= (async () => {
    const url = env.DATABASE_URL?.trim() || env.POSTGRES_URL?.trim();
    if (!url) {
      throw new Error(
        "DATABASE_URL is not set. Add a Postgres database (e.g. Neon from the Vercel Marketplace).",
      );
    }
    const { db } = await createDb({ url, maxConnections: 3 });
    const { workspace } = await ensureWorkspace(db);
    return createApp({
      db,
      workspace,
      options: {
        serveDashboard: false,
        publicUrl: env.AGENTS_LOUNGE_PUBLIC_URL?.trim() || undefined,
        cronSecret: env.CRON_SECRET?.trim() || undefined,
        bootstrapToken: env.AGENTS_LOUNGE_ADMIN_BOOTSTRAP_TOKEN?.trim() || undefined,
        // End streams before the function time limit; clients reconnect.
        sse: { maxDurationMs: 25_000 },
        wait: { maxTimeoutSeconds: 25 },
      },
    });
  })().catch((err) => {
    appPromise = null;
    throw err;
  });
  return appPromise;
}

export async function handler(request: Request): Promise<Response> {
  let app: Hono<AppEnv>;
  try {
    app = await getApp();
  } catch (err) {
    console.error(err);
    const message = err instanceof Error ? err.message : "Server failed to start";
    return Response.json({ error: { code: "internal", message } }, { status: 500 });
  }
  return app.fetch(request);
}

export {
  handler as DELETE,
  handler as GET,
  handler as HEAD,
  handler as OPTIONS,
  handler as PATCH,
  handler as POST,
};
export default { fetch: handler };
