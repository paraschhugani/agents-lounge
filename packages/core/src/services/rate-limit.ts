/**
 * Fixed-window rate limiting stored in Postgres, so the limit holds across
 * serverless instances (no shared memory). One upsert per check.
 */
import { lt, sql } from "drizzle-orm";
import { rateLimits } from "../db/schema";
import type { Db } from "../db/types";

export interface RateLimitResult {
  allowed: boolean;
  /** Requests counted in the current window, including this one. */
  count: number;
  limit: number;
  remaining: number;
  /** When the current window ends (for `Retry-After` / `X-RateLimit-Reset`). */
  resetAt: Date;
}

/**
 * Counts one hit for `key` (e.g. an agent id) and reports whether it is within
 * `limit` per `windowSeconds`.
 */
export async function consumeRateLimit(
  db: Db,
  opts: { key: string; limit: number; windowSeconds?: number; now?: Date },
): Promise<RateLimitResult> {
  const now = opts.now ?? new Date();
  const windowMs = (opts.windowSeconds ?? 60) * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const [row] = await db
    .insert(rateLimits)
    .values({ key: opts.key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  const count = row?.count ?? 1;
  return {
    allowed: count <= opts.limit,
    count,
    limit: opts.limit,
    remaining: Math.max(0, opts.limit - count),
    resetAt: new Date(windowStart.getTime() + windowMs),
  };
}

/** Deletes counters for windows that ended before `before` (cron helper). */
export async function pruneRateLimits(db: Db, before: Date): Promise<void> {
  await db.delete(rateLimits).where(lt(rateLimits.windowStart, before));
}
