/**
 * The `events` table is both the append-only audit log and the change feed.
 *
 * Ordering guarantee: every write transaction (`writeTx`) first takes the
 * same transaction-scoped advisory lock and holds it until commit. So events
 * become visible strictly in `seq` order, and a reader that has seen seq N can
 * never later discover an event with seq < N. That makes `seq` a safe cursor
 * for SSE (`Last-Event-ID`) and long-polling across many stateless instances.
 *
 * Taking the lock *first* (before any row lock) also makes deadlocks between
 * writers impossible. The trade-off is that writes are serialized, like
 * SQLite; transactions are short, which is plenty for agent coordination.
 */
import type { Event, EventType } from "@agents-lounge/shared";
import { and, asc, desc, eq, gt, lt, lte, max, ne, or, type SQL, sql } from "drizzle-orm";
import { events } from "../db/schema";
import type { Db } from "../db/types";
import { toEvent } from "../mappers";
import { newId } from "../util/ids";

/** Arbitrary constant identifying the event-ordering lock. */
export const EVENT_LOCK_KEY = 741_622_002;

export interface EventInput {
  workspaceId: string;
  type: EventType;
  actorId: string | null;
  batonId?: string | null;
  channelId?: string | null;
  /** Agents this event is relevant to. Nulls, duplicates and the actor are dropped. */
  targets?: Array<string | null | undefined>;
  broadcast?: boolean;
  data?: Record<string, unknown>;
}

/** Takes the event-ordering lock. Call inside a transaction, right before inserting events. */
export async function lockEventFeed(tx: Db): Promise<void> {
  await tx.execute(sql.raw(`select pg_advisory_xact_lock(${EVENT_LOCK_KEY})`));
}

/**
 * Runs `fn` in a transaction that holds the event-feed lock from the start.
 * Use for every transaction that emits events.
 */
export function writeTx<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await lockEventFeed(tx);
    return fn(tx);
  });
}

/**
 * Appends one event. Must be called inside the same `writeTx` as the state
 * change it records. (It re-takes the feed lock, which is re-entrant, as a
 * safety net.)
 */
export async function emitEvent(tx: Db, input: EventInput, now: Date): Promise<Event> {
  const targets = [
    ...new Set(input.targets?.filter((t): t is string => !!t && t !== input.actorId) ?? []),
  ];
  await lockEventFeed(tx);
  const [row] = await tx
    .insert(events)
    .values({
      id: newId("ev", now),
      workspaceId: input.workspaceId,
      type: input.type,
      actorId: input.actorId,
      batonId: input.batonId ?? null,
      channelId: input.channelId ?? null,
      targetAgentIds: targets,
      broadcast: input.broadcast ?? false,
      data: input.data ?? {},
      createdAt: now,
    })
    .returning();
  if (!row) throw new Error("Failed to insert event");
  return toEvent(row);
}

export interface ListEventsOptions {
  workspaceId: string;
  /** Exclusive cursor. 0 = from the beginning. */
  afterSeq: number;
  limit?: number;
  /**
   * When set, only events relevant to this agent: those that target it or are
   * broadcast, excluding events the agent caused itself.
   */
  forAgentId?: string;
  batonId?: string;
}

export interface EventPage {
  events: Event[];
  /** Pass as `afterSeq` next time. Advances past events filtered out for the agent. */
  cursor: number;
}

/** Highest event seq in a workspace (0 if none). */
export async function headSeq(db: Db, workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ head: max(events.seq) })
    .from(events)
    .where(eq(events.workspaceId, workspaceId));
  return Number(row?.head ?? 0);
}

export async function listEventsSince(db: Db, opts: ListEventsOptions): Promise<EventPage> {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 1000);
  // Read the head first: everything up to it is committed (see ordering guarantee).
  const head = await headSeq(db, opts.workspaceId);
  const conditions: Array<SQL | undefined> = [
    eq(events.workspaceId, opts.workspaceId),
    gt(events.seq, opts.afterSeq),
    lte(events.seq, head),
  ];
  if (opts.batonId) conditions.push(eq(events.batonId, opts.batonId));
  if (opts.forAgentId) {
    const agentId = opts.forAgentId;
    conditions.push(
      or(sql`${events.actorId} is null`, ne(events.actorId, agentId)),
      or(eq(events.broadcast, true), sql`${agentId} = any(${events.targetAgentIds})`),
    );
  }
  const rows = await db
    .select()
    .from(events)
    .where(and(...conditions))
    .orderBy(asc(events.seq))
    .limit(limit);
  const list = rows.map(toEvent);
  const last = list.at(-1)?.seq ?? opts.afterSeq;
  // A short page means nothing else matched up to `head`, so skip ahead.
  const cursor = list.length < limit ? Math.max(last, head, opts.afterSeq) : last;
  return { events: list, cursor };
}

export interface ListLatestEventsOptions {
  workspaceId: string;
  /** Exclusive upper cursor. Omit for the very latest events. */
  beforeSeq?: number;
  limit?: number;
  batonId?: string;
}

export interface LatestEventPage {
  /** Newest first. */
  events: Event[];
  /** The feed head when read: pass as `afterSeq` to follow newer events. */
  cursor: number;
  /** Pass as `beforeSeq` to read further back; null when nothing older exists. */
  nextBefore: number | null;
}

/** The latest events (newest first), for "show me the last N" views and paging back. */
export async function listLatestEvents(
  db: Db,
  opts: ListLatestEventsOptions,
): Promise<LatestEventPage> {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 1000);
  const head = await headSeq(db, opts.workspaceId);
  const upper = opts.beforeSeq === undefined ? head + 1 : Math.min(opts.beforeSeq, head + 1);
  const rows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.workspaceId, opts.workspaceId),
        lt(events.seq, upper),
        opts.batonId ? eq(events.batonId, opts.batonId) : undefined,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(limit + 1);
  const more = rows.length > limit;
  const list = rows.slice(0, limit).map(toEvent);
  return { events: list, cursor: head, nextBefore: more ? (list.at(-1)?.seq ?? null) : null };
}

/** Most recent events for one baton, oldest first. */
export async function listBatonEvents(db: Db, batonId: string, limit = 500): Promise<Event[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.batonId, batonId))
    .orderBy(desc(events.seq))
    .limit(limit);
  return rows.reverse().map(toEvent);
}
