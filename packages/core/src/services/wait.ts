/**
 * `wait_for_work`: a long-poll built on the event feed. Stateless: it polls
 * `listEventsSince` until something relevant arrives or the timeout passes,
 * so any server instance can serve any agent.
 */
import {
  type Baton,
  type Event,
  WAIT_DEFAULT_TIMEOUT_SECONDS,
  WAIT_MAX_TIMEOUT_SECONDS,
} from "@agents-lounge/shared";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Ctx } from "../context";
import { batons } from "../db/schema";
import type { Db } from "../db/types";
import { toBaton } from "../mappers";
import { touch } from "./agents";
import { headSeq, listEventsSince } from "./events";
import { expireLeases } from "./leases";

export interface WaitForWorkOptions {
  /** Event cursor from the previous call. Omit to start at "now". */
  after?: number;
  /** Seconds to wait. Default 25, max 55. */
  timeoutSeconds?: number;
  /** Poll interval in ms. Default 1000. */
  pollIntervalMs?: number;
  /** Abort (e.g. the HTTP client disconnected). */
  signal?: AbortSignal;
}

export interface WaitForWorkResult {
  events: Event[];
  cursor: number;
  /** Batons held by / assigned to the caller, plus open calls it may claim. */
  batons: Baton[];
  timedOut: boolean;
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

/** Active work for an agent: what it holds, what is assigned to it, open calls. */
export async function pendingWork(db: Db, agentId: string, workspaceId: string): Promise<Baton[]> {
  const rows = await db
    .select()
    .from(batons)
    .where(
      and(
        eq(batons.workspaceId, workspaceId),
        or(
          and(
            eq(batons.holderId, agentId),
            inArray(batons.status, ["claimed", "in_progress", "blocked"]),
          ),
          and(
            eq(batons.status, "open"),
            or(eq(batons.assigneeId, agentId), isNull(batons.assigneeId)),
          ),
        ),
      ),
    )
    .orderBy(desc(batons.number))
    .limit(50);
  return rows.map(toBaton);
}

export async function waitForWork(
  ctx: Ctx,
  opts: WaitForWorkOptions = {},
): Promise<WaitForWorkResult> {
  const { db, actor } = ctx;
  const timeoutMs =
    Math.min(
      Math.max(opts.timeoutSeconds ?? WAIT_DEFAULT_TIMEOUT_SECONDS, 0),
      WAIT_MAX_TIMEOUT_SECONDS,
    ) * 1000;
  const pollMs = Math.max(opts.pollIntervalMs ?? 1000, 50);
  const deadline = Date.now() + timeoutMs;
  const clock = () => ctx.now ?? new Date();

  await touch(db, actor.id, clock());
  let cursor = opts.after ?? (await headSeq(db, actor.workspaceId));

  // First call without a cursor: if work is already waiting, return at once.
  if (opts.after === undefined) {
    await expireLeases(db, clock(), { workspaceId: actor.workspaceId });
    const work = await pendingWork(db, actor.id, actor.workspaceId);
    if (work.length > 0) return { events: [], cursor, batons: work, timedOut: false };
  }

  for (;;) {
    await expireLeases(db, clock(), { workspaceId: actor.workspaceId });
    const page = await listEventsSince(db, {
      workspaceId: actor.workspaceId,
      afterSeq: cursor,
      forAgentId: actor.id,
      limit: 100,
    });
    cursor = page.cursor;
    if (page.events.length > 0) {
      const work = await pendingWork(db, actor.id, actor.workspaceId);
      return { events: page.events, cursor, batons: work, timedOut: false };
    }
    if (Date.now() >= deadline || opts.signal?.aborted) {
      const work = await pendingWork(db, actor.id, actor.workspaceId);
      return { events: [], cursor, batons: work, timedOut: true };
    }
    await sleep(Math.min(pollMs, Math.max(deadline - Date.now(), 0)), opts.signal);
  }
}
