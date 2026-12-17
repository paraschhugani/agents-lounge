/**
 * Database factory. One code path, two drivers:
 * - **PGlite** (embedded Postgres in WASM) for local runs and tests.
 * - **postgres.js** for any `postgres://` URL (Neon, Supabase, RDS, Docker…).
 *
 * Migrations run automatically unless `migrate: false`.
 */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { runMigrations } from "./migrate";
import * as schema from "./schema";
import type { Db } from "./types";

export const DEFAULT_DATA_DIR = join(homedir(), ".agents-lounge", "data");

export interface CreateDbOptions {
  /** A `postgres://` or `postgresql://` URL. When set, PGlite is not used. */
  url?: string;
  /** PGlite data directory. Default `~/.agents-lounge/data`. Ignored with `url` or `memory`. */
  dataDir?: string;
  /** Use an ephemeral in-memory PGlite database (tests). */
  memory?: boolean;
  /** Run migrations on startup. Default true. */
  migrate?: boolean;
  /** postgres.js pool size. Default 10 (use 1-3 on serverless). */
  maxConnections?: number;
}

export interface DbHandle {
  db: Db;
  driver: "pglite" | "postgres";
  /** Where the data lives: the data dir, "memory", or the URL host. */
  location: string;
  close(): Promise<void>;
}

const isPostgresUrl = (url: string) => /^postgres(ql)?:\/\//i.test(url);

export async function createDb(options: CreateDbOptions = {}): Promise<DbHandle> {
  let handle: DbHandle;

  if (options.url) {
    if (!isPostgresUrl(options.url)) {
      throw new Error("createDb: `url` must start with postgres:// or postgresql://");
    }
    const client = postgres(options.url, {
      max: options.maxConnections ?? 10,
      // Transaction-mode poolers (Neon "-pooler" hosts, PgBouncer) do not
      // support named prepared statements.
      prepare: false,
      onnotice: () => {},
    });
    handle = {
      db: drizzlePostgres(client, { schema }),
      driver: "postgres",
      location: new URL(options.url).host,
      close: () => client.end({ timeout: 5 }),
    };
  } else {
    let client: PGlite;
    let location: string;
    if (options.memory) {
      client = new PGlite();
      location = "memory";
    } else {
      location = options.dataDir ?? DEFAULT_DATA_DIR;
      mkdirSync(location, { recursive: true });
      client = new PGlite(location);
    }
    await client.waitReady;
    handle = {
      db: drizzlePglite(client, { schema }),
      driver: "pglite",
      location,
      close: () => client.close(),
    };
  }

  if (options.migrate !== false) {
    try {
      await runMigrations(handle.db);
    } catch (err) {
      await handle.close().catch(() => {});
      throw err;
    }
  }
  return handle;
}

/**
 * Reads `DATABASE_URL` (Postgres) or `AGENTS_LOUNGE_DATA_DIR` (PGlite) from the
 * environment. With neither set, uses PGlite in `~/.agents-lounge/data`.
 */
export function createDbFromEnv(
  env: Record<string, string | undefined> = process.env,
  overrides: Omit<CreateDbOptions, "url" | "dataDir"> = {},
): Promise<DbHandle> {
  const url = env.DATABASE_URL?.trim() || undefined;
  const dataDir = env.AGENTS_LOUNGE_DATA_DIR?.trim() || undefined;
  return createDb({ ...overrides, url, dataDir });
}
