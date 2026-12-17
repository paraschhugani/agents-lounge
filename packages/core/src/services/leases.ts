/**
 * Lazy lease expiry. There is no background process holding state: any read
 * or write of batons first calls `expireLeases`, and the server may also call
 * it from a cron/timer. A baton whose lease has run out goes back to `open`
 * with no holder (its assignee, if any, is kept so it can claim again).
 */
import { and, inArray, lt, sql } from "drizzle-orm";
import { batons } from "../db/schema";
import { type Db, rowsOf } from "../db/types";
import { writeTx } from "./events";

export interface ExpireLeasesOptions {
  /** Limit to one workspace (services pass the caller's workspace). */
  workspaceId?: string;
}

/**
 * Releases every baton whose lease expired before `now`, emitting one
 * `baton.lease_expired` event per baton, in a single statement.
 * Returns the ids of the batons that were released.
 */
export async function expireLeases(
  db: Db,
  now: Date = new Date(),
  opts: ExpireLeasesOptions = {},
): Promise<string[]> {
  // Cheap indexed probe first, so the common case takes no locks at all.
  const probe = await db
    .select({ id: batons.id })
    .from(batons)
    .where(
      and(
        inArray(batons.status, ["claimed", "in_progress"]),
        lt(batons.leaseExpiresAt, now),
        opts.workspaceId ? sql`${batons.workspaceId} = ${opts.workspaceId}` : undefined,
      ),
    )
    .limit(1);
  if (probe.length === 0) return [];

  const nowIso = now.toISOString();
  const wsFilter = opts.workspaceId ? sql`and b.workspace_id = ${opts.workspaceId}` : sql``;
  return writeTx(db, async (tx) => {
    const result = await tx.execute(sql`
      with expired as (
        update batons b
           set status = 'open', holder_id = null, lease_expires_at = null, updated_at = ${nowIso}::timestamptz
          from (
            select id, holder_id, status
              from batons b
             where b.status in ('claimed', 'in_progress')
               and b.lease_expires_at < ${nowIso}::timestamptz
               ${wsFilter}
             for update
          ) old
         where b.id = old.id
           and b.status in ('claimed', 'in_progress')
           and b.lease_expires_at < ${nowIso}::timestamptz
        returning b.id, b.workspace_id, b.number, b.created_by, b.assignee_id,
                  old.holder_id as previous_holder_id, old.status as previous_status
      )
      insert into events (id, workspace_id, type, actor_id, baton_id, target_agent_ids, broadcast, data, created_at)
      select 'ev_' || replace(gen_random_uuid()::text, '-', ''),
             e.workspace_id,
             'baton.lease_expired',
             null,
             e.id,
             coalesce(
               (select array_agg(distinct t) from unnest(array[e.previous_holder_id, e.created_by, e.assignee_id]::text[]) t where t is not null),
               '{}'::text[]
             ),
             e.assignee_id is null,
             jsonb_build_object(
               'holderId', e.previous_holder_id,
               'previousStatus', e.previous_status,
               'number', e.number
             ),
             ${nowIso}::timestamptz
        from expired e
      returning baton_id
    `);
    return rowsOf<{ baton_id: string }>(result).map((r) => r.baton_id);
  });
}
