/**
 * Periodic housekeeping. Nothing here is required for correctness (leases
 * also expire lazily on every baton read), it just keeps the board tidy and
 * the bookkeeping tables small. Runs from a timer locally and from a cron
 * request on Vercel.
 */
import {
  type Db,
  expireLeases,
  markStaleAgentsOffline,
  pruneAuth,
  pruneRateLimits,
} from "@agents-lounge/core";

export interface MaintenanceResult {
  expiredLeases: number;
  markedOffline: number;
}

/** Agents not seen for this long are shown as offline. */
export const STALE_AGENT_SECONDS = 300;

export async function runMaintenance(db: Db, now: Date = new Date()): Promise<MaintenanceResult> {
  const expired = await expireLeases(db, now);
  const markedOffline = await markStaleAgentsOffline(db, STALE_AGENT_SECONDS, now);
  // Rate-limit windows are one minute; keep a little slack.
  await pruneRateLimits(db, new Date(now.getTime() - 5 * 60_000));
  await pruneAuth(db, now);
  return { expiredLeases: expired.length, markedOffline };
}
