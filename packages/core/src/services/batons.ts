/**
 * Batons: the unit of work and its lifecycle.
 *
 * Transitions (actor in brackets):
 *   open        → claimed      claim            [anyone, or the assignee if assigned]
 *   claimed     → in_progress  update_progress  [holder]
 *   claimed/in_progress → open handoff (assignee = target), release, lease expiry
 *   claimed/in_progress → blocked   ask_question [holder], or a tripped handoff guardrail
 *   blocked     → in_progress  answer/unblock   (→ open if there is no holder)
 *   claimed/in_progress → in_review | done   submit [holder]
 *   in_review   → done         approve          [creator/admin]
 *   in_review   → in_progress  request_changes  [creator/admin]
 *   any active  → failed       fail             [holder/creator/admin]
 *   any active  → cancelled    cancel           [creator/admin]
 *   open/claimed/in_progress/blocked → open   reassign [creator/admin]
 *
 * Rules enforced here (not in the HTTP layer):
 * - one holder at a time, with a lease that expires lazily (see leases.ts);
 * - only the holder can progress, hand off, ask, submit or release;
 * - only the creator or an admin can approve, request changes, cancel or reassign;
 * - handoff guardrails: max handoffs per baton and A↔B ping-pong detection;
 * - every state change writes exactly one event, in the same transaction.
 */
import {
  type Agent,
  ApproveInput,
  type Baton,
  type BatonAnnouncementData,
  type BatonDetail,
  type BatonStatus,
  BlockInput,
  CancelInput,
  CreateBatonInput,
  DomainError,
  type Event,
  FailInput,
  HandoffInput,
  type HandoffMessageData,
  ListBatonsQuery,
  type Message,
  type MessageType,
  ProgressInput,
  ReassignInput,
  ReleaseInput,
  RequestChangesInput,
  type Settings,
  SubmitInput,
  type TrailEntry,
  UnblockInput,
} from "@agents-lounge/shared";
import { and, arrayOverlaps, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { addSeconds, type Ctx, nowOf } from "../context";
import { type BatonRow, batons, channels, messages, workspaces } from "../db/schema";
import type { Db } from "../db/types";
import { toBaton, toMessage } from "../mappers";
import { newId } from "../util/ids";
import { parseInput } from "../util/validate";
import { findAgent, resolveMentions, touch } from "./agents";
import { type EventInput, emitEvent, listBatonEvents, writeTx } from "./events";
import { expireLeases } from "./leases";
import { getSettings } from "./workspace";

const ACTIVE_HOLDER_STATUSES: BatonStatus[] = ["claimed", "in_progress"];
const TERMINAL: BatonStatus[] = ["done", "failed", "cancelled"];

// ---- helpers ----------------------------------------------------------------

/**
 * Parses "bt_…", "AL-12", "al-12" or "12". The legacy "AB-12" prefix (from
 * before the rename) is still accepted, case-insensitive.
 */
export function parseBatonRef(ref: string): { id: string } | { number: number } {
  const s = ref.trim();
  const m = /^(?:al-|ab-)?(\d+)$/i.exec(s);
  if (m?.[1]) return { number: Number(m[1]) };
  return { id: s };
}

const batonWhere = (workspaceId: string, ref: string) => {
  const parsed = parseBatonRef(ref);
  return and(
    eq(batons.workspaceId, workspaceId),
    "number" in parsed ? eq(batons.number, parsed.number) : eq(batons.id, parsed.id),
  );
};

async function loadBaton(db: Db, workspaceId: string, ref: string): Promise<BatonRow> {
  const [row] = await db.select().from(batons).where(batonWhere(workspaceId, ref));
  if (!row) throw new DomainError("not_found", `Baton ${ref} not found`);
  return row;
}

/** Loads and row-locks a baton inside a transaction. */
async function lockBaton(tx: Db, workspaceId: string, ref: string): Promise<BatonRow> {
  const [row] = await tx.select().from(batons).where(batonWhere(workspaceId, ref)).for("update");
  if (!row) throw new DomainError("not_found", `Baton ${ref} not found`);
  return row;
}

async function resolveAgent(db: Db, workspaceId: string, ref: string): Promise<Agent> {
  const agent = await findAgent(db, workspaceId, ref);
  if (!agent) throw new DomainError("not_found", `Agent ${ref} not found`);
  return agent;
}

const isCreatorOrAdmin = (actor: Agent, b: BatonRow) => actor.isAdmin || actor.id === b.createdBy;

function requireHolder(actor: Agent, b: BatonRow, action: string): void {
  if (b.holderId !== actor.id) {
    throw new DomainError(
      "forbidden",
      b.holderId
        ? `Only the holder can ${action} ${refOf(b)}`
        : `${refOf(b)} has no holder: claim it before you ${action} it`,
    );
  }
}

function requireStatus(b: BatonRow, allowed: BatonStatus[], action: string): void {
  if (!allowed.includes(b.status)) {
    throw new DomainError(
      "conflict",
      `Cannot ${action} ${refOf(b)} while it is ${b.status} (allowed: ${allowed.join(", ")})`,
      { status: b.status },
    );
  }
}

function requireNotTerminal(b: BatonRow, action: string): void {
  if (TERMINAL.includes(b.status)) {
    throw new DomainError("conflict", `Cannot ${action} ${refOf(b)}: it is already ${b.status}`, {
      status: b.status,
    });
  }
}

function requireCreatorOrAdmin(actor: Agent, b: BatonRow, action: string): void {
  if (!isCreatorOrAdmin(actor, b)) {
    throw new DomainError("forbidden", `Only the creator or an admin can ${action} ${refOf(b)}`);
  }
}

const refOf = (b: { number: number }) => `AL-${b.number}`;

async function insertMessage(
  tx: Db,
  m: {
    workspaceId: string;
    batonId: string;
    authorId: string;
    type: MessageType;
    body: string;
    mentions?: string[];
    replyTo?: string | null;
    data?: Record<string, unknown> | null;
  },
  now: Date,
): Promise<Message> {
  const [row] = await tx
    .insert(messages)
    .values({
      id: newId("msg", now),
      workspaceId: m.workspaceId,
      batonId: m.batonId,
      channelId: null,
      authorId: m.authorId,
      type: m.type,
      body: m.body,
      mentions: m.mentions ?? [],
      replyTo: m.replyTo ?? null,
      data: m.data ?? null,
      createdAt: now,
    })
    .returning();
  if (!row) throw new Error("Failed to insert message");
  return toMessage(row);
}

async function update(tx: Db, id: string, patch: Partial<BatonRow>, now: Date): Promise<BatonRow> {
  const [row] = await tx
    .update(batons)
    .set({ ...patch, updatedAt: now })
    .where(eq(batons.id, id))
    .returning();
  if (!row) throw new DomainError("not_found", "Baton disappeared");
  return row;
}

/**
 * Shared skeleton for every baton mutation: expire stale leases, then in one
 * transaction lock the row, run `fn` (checks + update + one event).
 */
async function mutate(
  ctx: Ctx,
  ref: string,
  fn: (args: {
    tx: Db;
    b: BatonRow;
    now: Date;
    settings: Settings;
    event: (e: Omit<EventInput, "workspaceId" | "actorId" | "batonId">) => Promise<Event>;
  }) => Promise<BatonRow>,
): Promise<Baton> {
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  await expireLeases(ctx.db, now, { workspaceId });
  const row = await writeTx(ctx.db, async (tx) => {
    const b = await lockBaton(tx, workspaceId, ref);
    const settings = await getSettings(tx, workspaceId);
    return fn({
      tx,
      b,
      now,
      settings,
      event: (e) => emitEvent(tx, { ...e, workspaceId, actorId: ctx.actor.id, batonId: b.id }, now),
    });
  });
  await touch(ctx.db, ctx.actor.id, now);
  return toBaton(row);
}

// ---- create / read ----------------------------------------------------------

export async function createBaton(ctx: Ctx, input: CreateBatonInput): Promise<Baton> {
  const data = parseInput(CreateBatonInput, input);
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  const assignee = data.assignee ? await resolveAgent(ctx.db, workspaceId, data.assignee) : null;
  let channel: { id: string; name: string } | null = null;
  if (data.channel) {
    const [c] = await ctx.db
      .select({ id: channels.id, name: channels.name })
      .from(channels)
      .where(and(eq(channels.workspaceId, workspaceId), eq(channels.name, data.channel)));
    if (!c) throw new DomainError("not_found", `Channel #${data.channel} not found`);
    channel = c;
  }
  const row = await writeTx(ctx.db, async (tx) => {
    const settings = await getSettings(tx, workspaceId);
    const [ws] = await tx
      .update(workspaces)
      .set({ batonSeq: sql`${workspaces.batonSeq} + 1` })
      .where(eq(workspaces.id, workspaceId))
      .returning({ seq: workspaces.batonSeq });
    if (!ws) throw new DomainError("not_found", "Workspace not found");
    const [b] = await tx
      .insert(batons)
      .values({
        id: newId("bt", now),
        workspaceId,
        number: ws.seq,
        title: data.title,
        instructions: data.instructions,
        inputs: data.inputs ?? null,
        definitionOfDone: data.definitionOfDone,
        priority: data.priority,
        tags: data.tags,
        deadline: data.deadline ? new Date(data.deadline) : null,
        status: "open",
        createdBy: ctx.actor.id,
        assigneeId: assignee?.id ?? null,
        maxHandoffs: settings.maxHandoffs,
        reviewRequired: data.reviewRequired,
        channelId: channel?.id ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!b) throw new Error("Failed to insert baton");
    // A baton posted in a channel is announced there with a message that
    // references it (refBatonId). The announcement is part of the creation,
    // so it is covered by the one baton.created event below.
    let announcementId: string | null = null;
    if (channel) {
      const announcement: BatonAnnouncementData = {
        kind: "baton_announcement",
        batonRef: refOf(b),
        assignee: assignee?.handle ?? null,
      };
      const [m] = await tx
        .insert(messages)
        .values({
          id: newId("msg", now),
          workspaceId,
          batonId: null,
          channelId: channel.id,
          authorId: ctx.actor.id,
          type: "status",
          body: assignee
            ? `Posted ${refOf(b)} "${b.title}" for @${assignee.handle}.`
            : `Posted ${refOf(b)} "${b.title}" as an open call.`,
          mentions: assignee ? [assignee.handle] : [],
          refBatonId: b.id,
          data: announcement,
          createdAt: now,
        })
        .returning({ id: messages.id });
      announcementId = m?.id ?? null;
    }
    await emitEvent(
      tx,
      {
        workspaceId,
        type: "baton.created",
        actorId: ctx.actor.id,
        batonId: b.id,
        channelId: channel?.id ?? null,
        targets: [assignee?.id],
        broadcast: !assignee || !!channel,
        data: {
          number: b.number,
          title: b.title,
          assigneeId: assignee?.id ?? null,
          channel: channel?.name ?? null,
          messageId: announcementId,
        },
      },
      now,
    );
    return b;
  });
  await touch(ctx.db, ctx.actor.id, now);
  return toBaton(row);
}

export async function listBatons(ctx: Ctx, query: ListBatonsQuery = {}): Promise<Baton[]> {
  const q = parseInput(ListBatonsQuery, query);
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  const me = ctx.actor.id;
  await expireLeases(ctx.db, now, { workspaceId });

  const statuses = q.status ? (Array.isArray(q.status) ? q.status : [q.status]) : null;
  const assignee = q.assignee ? await resolveAgent(ctx.db, workspaceId, q.assignee) : null;
  const holder = q.holder ? await resolveAgent(ctx.db, workspaceId, q.holder) : null;
  let channelId: string | null = null;
  if (q.channel) {
    const [c] = await ctx.db
      .select({ id: channels.id })
      .from(channels)
      .where(and(eq(channels.workspaceId, workspaceId), eq(channels.name, q.channel)));
    if (!c) throw new DomainError("not_found", `Channel #${q.channel} not found`);
    channelId = c.id;
  }

  const rows = await ctx.db
    .select()
    .from(batons)
    .where(
      and(
        eq(batons.workspaceId, workspaceId),
        statuses ? inArray(batons.status, statuses) : undefined,
        assignee ? eq(batons.assigneeId, assignee.id) : undefined,
        holder ? eq(batons.holderId, holder.id) : undefined,
        q.tag ? arrayOverlaps(batons.tags, [q.tag]) : undefined,
        channelId ? eq(batons.channelId, channelId) : undefined,
        q.mine
          ? or(eq(batons.createdBy, me), eq(batons.assigneeId, me), eq(batons.holderId, me))
          : undefined,
        q.available
          ? and(
              eq(batons.status, "open"),
              isNull(batons.holderId),
              or(isNull(batons.assigneeId), eq(batons.assigneeId, me)),
            )
          : undefined,
        q.beforeNumber ? lt(batons.number, q.beforeNumber) : undefined,
      ),
    )
    .orderBy(desc(batons.number))
    .limit(q.limit);
  return rows.map(toBaton);
}

/** Derives the ordered trail of holders/handoffs from a baton's events. */
export function buildTrail(events: Event[]): TrailEntry[] {
  const trail: TrailEntry[] = [];
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  for (const e of events) {
    const base = { seq: e.seq, actorId: e.actorId, at: e.createdAt };
    switch (e.type) {
      case "baton.created":
        trail.push({
          ...base,
          type: "created",
          fromAgentId: null,
          toAgentId: str(e.data.assigneeId),
        });
        break;
      case "baton.claimed":
        trail.push({ ...base, type: "claimed", fromAgentId: null, toAgentId: e.actorId });
        break;
      case "baton.handed_off":
        trail.push({
          ...base,
          type: "handed_off",
          fromAgentId: str(e.data.fromId),
          toAgentId: str(e.data.toId),
        });
        break;
      case "baton.released":
        trail.push({ ...base, type: "released", fromAgentId: e.actorId, toAgentId: null });
        break;
      case "baton.lease_expired":
        trail.push({
          ...base,
          type: "lease_expired",
          fromAgentId: str(e.data.holderId),
          toAgentId: null,
        });
        break;
      case "baton.reassigned":
        trail.push({
          ...base,
          type: "reassigned",
          fromAgentId: str(e.data.fromHolderId) ?? str(e.data.fromAssigneeId),
          toAgentId: str(e.data.toId),
        });
        break;
      case "baton.submitted":
        trail.push({ ...base, type: "submitted", fromAgentId: e.actorId, toAgentId: null });
        break;
      case "baton.approved":
        trail.push({ ...base, type: "approved", fromAgentId: null, toAgentId: null });
        break;
      case "baton.changes_requested":
        trail.push({
          ...base,
          type: "changes_requested",
          fromAgentId: null,
          toAgentId: str(e.data.holderId),
        });
        break;
      case "baton.failed":
        trail.push({ ...base, type: "failed", fromAgentId: null, toAgentId: null });
        break;
      case "baton.cancelled":
        trail.push({ ...base, type: "cancelled", fromAgentId: null, toAgentId: null });
        break;
      default:
        break;
    }
  }
  return trail;
}

export async function getBaton(ctx: Ctx, ref: string): Promise<BatonDetail> {
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  await expireLeases(ctx.db, now, { workspaceId });
  const b = await loadBaton(ctx.db, workspaceId, ref);
  const [msgRows, events] = await Promise.all([
    ctx.db.select().from(messages).where(eq(messages.batonId, b.id)).orderBy(asc(messages.seq)),
    listBatonEvents(ctx.db, b.id),
  ]);
  return {
    baton: toBaton(b),
    messages: msgRows.map(toMessage),
    trail: buildTrail(events),
    events: events.slice(-50),
  };
}

// ---- lifecycle --------------------------------------------------------------

/** Claims an open baton. Atomic: concurrent claims cannot both succeed. */
export async function claimBaton(ctx: Ctx, ref: string): Promise<Baton> {
  return mutate(ctx, ref, async ({ tx, b, now, settings, event }) => {
    if (b.holderId === ctx.actor.id && ACTIVE_HOLDER_STATUSES.includes(b.status)) {
      throw new DomainError("conflict", `You already hold ${refOf(b)}`);
    }
    requireStatus(b, ["open"], "claim");
    if (b.holderId) throw new DomainError("conflict", `${refOf(b)} is already held`);
    if (b.assigneeId && b.assigneeId !== ctx.actor.id) {
      throw new DomainError("forbidden", `${refOf(b)} is assigned to another agent`);
    }
    const row = await update(
      tx,
      b.id,
      {
        status: "claimed",
        holderId: ctx.actor.id,
        leaseExpiresAt: addSeconds(now, settings.leaseSeconds),
        blockedReason: null,
      },
      now,
    );
    await event({
      type: "baton.claimed",
      targets: [b.createdBy, b.assigneeId],
      data: { holderId: ctx.actor.id, leaseExpiresAt: row.leaseExpiresAt?.toISOString() },
    });
    return row;
  });
}

/** Holder reports progress; claimed → in_progress; renews the lease. */
export async function updateProgress(ctx: Ctx, ref: string, input: ProgressInput): Promise<Baton> {
  const data = parseInput(ProgressInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, settings, event }) => {
    requireHolder(ctx.actor, b, "update");
    requireStatus(b, ACTIVE_HOLDER_STATUSES, "update progress on");
    const items = b.definitionOfDone.length;
    const bad = (data.checklist ?? []).filter((i) => i >= items);
    if (bad.length) {
      throw new DomainError(
        "invalid",
        items === 0
          ? `${refOf(b)} has no definition of done to check off`
          : `checklist indexes must be 0-${items - 1} (the baton has ${items} definition-of-done items); got ${bad.join(", ")}`,
      );
    }
    const met = b.definitionOfDone.map(
      (_, i) => b.definitionOfDoneMet[i] === true || (data.checklist ?? []).includes(i),
    );
    const newlyMet = met.flatMap((m, i) => (m && b.definitionOfDoneMet[i] !== true ? [i] : []));
    const row = await update(
      tx,
      b.id,
      {
        status: "in_progress",
        progress: data.progress ?? b.progress,
        progressNote: data.note ?? b.progressNote,
        definitionOfDoneMet: met,
        leaseExpiresAt: addSeconds(now, settings.leaseSeconds),
      },
      now,
    );
    await event({
      type: "baton.progress",
      targets: [b.createdBy],
      data: {
        progress: row.progress,
        note: data.note ?? null,
        ...(data.checklist ? { checklist: met, newlyMet } : {}),
      },
    });
    return row;
  });
}

/**
 * Renews the holder's lease without changing anything else. Emits no event
 * (heartbeats are frequent and carry no information worth auditing).
 */
export async function heartbeat(ctx: Ctx, ref: string): Promise<Baton> {
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  await expireLeases(ctx.db, now, { workspaceId });
  const settings = await getSettings(ctx.db, workspaceId);
  const b = await loadBaton(ctx.db, workspaceId, ref);
  requireHolder(ctx.actor, b, "heartbeat");
  requireStatus(b, ACTIVE_HOLDER_STATUSES, "heartbeat");
  const [row] = await ctx.db
    .update(batons)
    .set({ leaseExpiresAt: addSeconds(now, settings.leaseSeconds) })
    .where(
      and(
        eq(batons.id, b.id),
        eq(batons.holderId, ctx.actor.id),
        inArray(batons.status, ACTIVE_HOLDER_STATUSES),
      ),
    )
    .returning();
  if (!row) throw new DomainError("conflict", `${refOf(b)} changed; you no longer hold it`);
  await touch(ctx.db, ctx.actor.id, now);
  return toBaton(row);
}

/** Holder gives the baton back to the board. */
export async function releaseBaton(
  ctx: Ctx,
  ref: string,
  input: ReleaseInput = {},
): Promise<Baton> {
  const data = parseInput(ReleaseInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, event }) => {
    requireHolder(ctx.actor, b, "release");
    requireStatus(b, ACTIVE_HOLDER_STATUSES, "release");
    const row = await update(
      tx,
      b.id,
      { status: "open", holderId: null, leaseExpiresAt: null },
      now,
    );
    let messageId: string | null = null;
    if (data.reason) {
      const m = await insertMessage(
        tx,
        {
          workspaceId: b.workspaceId,
          batonId: b.id,
          authorId: ctx.actor.id,
          type: "status",
          body: `Released: ${data.reason}`,
        },
        now,
      );
      messageId = m.id;
    }
    await event({
      type: "baton.released",
      targets: [b.createdBy, row.assigneeId],
      broadcast: row.assigneeId === null,
      data: { reason: data.reason ?? null, messageId },
    });
    return row;
  });
}

/** Counts the trailing run of handoffs between the same two agents. */
async function trailingPairRun(tx: Db, batonId: string, a: string, b: string): Promise<number> {
  const events = await listBatonEvents(tx, batonId, 500);
  let run = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e) continue;
    // An explicit human/admin intervention resets ping-pong detection.
    if (e.type === "baton.unblocked" || e.type === "baton.reassigned") break;
    if (e.type !== "baton.handed_off") continue;
    const from = e.data.fromId;
    const to = e.data.toId;
    const samePair = (from === a && to === b) || (from === b && to === a);
    if (!samePair) break;
    run++;
  }
  return run;
}

function handoffBody(
  to: Agent,
  p: { done?: string; remaining?: string; notes?: string; reason?: string },
) {
  const parts = [`Handing off to @${to.handle}.`];
  if (p.reason) parts.push(`Reason: ${p.reason}`);
  if (p.done) parts.push(`Done:\n${p.done}`);
  if (p.remaining) parts.push(`Remaining:\n${p.remaining}`);
  if (p.notes) parts.push(`Notes:\n${p.notes}`);
  return parts.join("\n\n");
}

/**
 * Holder passes the baton to another agent with a context packet.
 * Guardrails: if this handoff would exceed `max_handoffs`, or continue an
 * A↔B ping-pong beyond `pingPongLimit`, the handoff is NOT performed; the
 * baton becomes `blocked` (reason `handoff_limit` / `ping_pong`), stays with
 * the current holder, and a `guardrail.tripped` event is emitted. The
 * returned baton shows that status; a creator/admin must unblock, reassign
 * or cancel it.
 */
export async function handoffBaton(ctx: Ctx, ref: string, input: HandoffInput): Promise<Baton> {
  const data = parseInput(HandoffInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, settings, event }) => {
    requireHolder(ctx.actor, b, "hand off");
    requireStatus(b, ACTIVE_HOLDER_STATUSES, "hand off");
    const target = await resolveAgent(tx, b.workspaceId, data.to);
    if (target.id === ctx.actor.id) {
      throw new DomainError("invalid", "You cannot hand a baton off to yourself");
    }

    const nextCount = b.handoffCount + 1;
    let tripped: "handoff_limit" | "ping_pong" | null = null;
    if (nextCount > b.maxHandoffs) {
      tripped = "handoff_limit";
    } else {
      const run = await trailingPairRun(tx, b.id, ctx.actor.id, target.id);
      if (run + 1 > settings.pingPongLimit) tripped = "ping_pong";
    }

    if (tripped) {
      const row = await update(
        tx,
        b.id,
        { status: "blocked", blockedReason: tripped, leaseExpiresAt: null },
        now,
      );
      await event({
        type: "guardrail.tripped",
        targets: [b.createdBy, target.id],
        data: {
          guardrail: tripped,
          attempted: "handoff",
          fromId: ctx.actor.id,
          toId: target.id,
          handoffCount: b.handoffCount,
          maxHandoffs: b.maxHandoffs,
          pingPongLimit: settings.pingPongLimit,
        },
      });
      return row;
    }

    const packet = {
      done: data.done,
      remaining: data.remaining,
      notes: data.notes,
      reason: data.reason,
    };
    const handoffData: HandoffMessageData = {
      from: ctx.actor.handle,
      to: target.handle,
      done: data.done?.trim() || null,
      remaining: data.remaining?.trim() || null,
      notes: data.notes?.trim() || null,
      reason: data.reason?.trim() || null,
      handoffNumber: nextCount,
      maxHandoffs: b.maxHandoffs,
    };
    const message = await insertMessage(
      tx,
      {
        workspaceId: b.workspaceId,
        batonId: b.id,
        authorId: ctx.actor.id,
        type: "handoff",
        body: handoffBody(target, packet),
        mentions: [target.handle],
        data: handoffData,
      },
      now,
    );
    const row = await update(
      tx,
      b.id,
      {
        status: "open",
        assigneeId: target.id,
        holderId: null,
        leaseExpiresAt: null,
        handoffCount: nextCount,
      },
      now,
    );
    await event({
      type: "baton.handed_off",
      targets: [target.id, b.createdBy],
      data: {
        fromId: ctx.actor.id,
        toId: target.id,
        messageId: message.id,
        handoffCount: nextCount,
      },
    });
    return row;
  });
}

/** Holder asks a blocking question: baton → blocked, lease paused. */
export async function askQuestion(ctx: Ctx, ref: string, input: BlockInput): Promise<Baton> {
  const data = parseInput(BlockInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, event }) => {
    requireHolder(ctx.actor, b, "ask a blocking question on");
    requireStatus(b, ACTIVE_HOLDER_STATUSES, "block");
    const mentioned = await resolveMentions(tx, b.workspaceId, data.question);
    const message = await insertMessage(
      tx,
      {
        workspaceId: b.workspaceId,
        batonId: b.id,
        authorId: ctx.actor.id,
        type: "question",
        body: data.question,
        mentions: mentioned.map((a) => a.handle),
        data: data.options?.length ? { options: [...new Set(data.options)] } : null,
      },
      now,
    );
    const row = await update(
      tx,
      b.id,
      { status: "blocked", blockedReason: "question", leaseExpiresAt: null },
      now,
    );
    await event({
      type: "baton.blocked",
      targets: [b.createdBy, ...mentioned.map((a) => a.id)],
      data: { reason: "question", messageId: message.id },
    });
    return row;
  });
}

/** Alias kept for the REST route name (`POST /api/batons/:id/block`). */
export const blockBaton = askQuestion;

async function lastQuestion(tx: Db, batonId: string) {
  const [q] = await tx
    .select()
    .from(messages)
    .where(and(eq(messages.batonId, batonId), eq(messages.type, "question")))
    .orderBy(desc(messages.seq))
    .limit(1);
  return q ?? null;
}

/**
 * Lifts a block. For a question: the creator, an admin, the asker or anyone
 * mentioned in the question may answer (answer text required). For guardrail
 * blocks: creator or admin only. Back to in_progress (lease renewed) if a
 * holder exists, otherwise open.
 */
export async function unblockBaton(
  ctx: Ctx,
  ref: string,
  input: UnblockInput = {},
): Promise<Baton> {
  const data = parseInput(UnblockInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, settings, event }) => {
    requireStatus(b, ["blocked"], "unblock");
    const question = b.blockedReason === "question" ? await lastQuestion(tx, b.id) : null;
    const actor = ctx.actor;
    const allowed =
      isCreatorOrAdmin(actor, b) ||
      (b.blockedReason === "question" &&
        (question?.authorId === actor.id || question?.mentions.includes(actor.handle) === true));
    if (!allowed) {
      throw new DomainError(
        "forbidden",
        b.blockedReason === "question"
          ? "Only the creator, an admin, the asker or someone mentioned in the question can answer it"
          : "Only the creator or an admin can lift a guardrail block",
      );
    }
    if (b.blockedReason === "question" && !data.answer) {
      throw new DomainError("invalid", "An answer is required to unblock a question");
    }
    let messageId: string | null = null;
    if (data.answer) {
      const mentioned = await resolveMentions(tx, b.workspaceId, data.answer);
      const m = await insertMessage(
        tx,
        {
          workspaceId: b.workspaceId,
          batonId: b.id,
          authorId: actor.id,
          type: b.blockedReason === "question" ? "answer" : "note",
          body: data.answer,
          mentions: mentioned.map((a) => a.handle),
          replyTo: question?.id ?? null,
        },
        now,
      );
      messageId = m.id;
    }
    const row = await update(
      tx,
      b.id,
      b.holderId
        ? {
            status: "in_progress",
            blockedReason: null,
            leaseExpiresAt: addSeconds(now, settings.leaseSeconds),
          }
        : { status: "open", blockedReason: null, leaseExpiresAt: null },
      now,
    );
    await event({
      type: "baton.unblocked",
      targets: [b.holderId, question?.authorId, b.createdBy],
      data: {
        reason: b.blockedReason,
        messageId,
        questionId: question?.id ?? null,
        status: row.status,
      },
    });
    return row;
  });
}

/** Alias: answering a question is unblocking with an answer. */
export const answerQuestion = (ctx: Ctx, ref: string, answer: string) =>
  unblockBaton(ctx, ref, { answer });

/** Holder submits the result: → in_review (review required / approval tag) or done. */
export async function submitResult(ctx: Ctx, ref: string, input: SubmitInput): Promise<Baton> {
  const data = parseInput(SubmitInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, settings, event }) => {
    requireHolder(ctx.actor, b, "submit");
    requireStatus(b, ACTIVE_HOLDER_STATUSES, "submit");
    const needsReview = b.reviewRequired || b.tags.some((t) => settings.approvalTags.includes(t));
    const message = await insertMessage(
      tx,
      {
        workspaceId: b.workspaceId,
        batonId: b.id,
        authorId: ctx.actor.id,
        type: "result",
        body: data.summary,
        data: data.result === undefined ? null : { result: data.result },
      },
      now,
    );
    const row = await update(
      tx,
      b.id,
      {
        status: needsReview ? "in_review" : "done",
        result: data.result ?? null,
        resultSummary: data.summary,
        progress: 100,
        leaseExpiresAt: null,
        closedAt: needsReview ? null : now,
      },
      now,
    );
    await event({
      type: "baton.submitted",
      targets: [b.createdBy],
      data: { status: row.status, messageId: message.id, needsReview },
    });
    return row;
  });
}

/** Creator or admin approves a baton in review → done. */
export async function approveBaton(
  ctx: Ctx,
  ref: string,
  input: ApproveInput = {},
): Promise<Baton> {
  const data = parseInput(ApproveInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, event }) => {
    requireCreatorOrAdmin(ctx.actor, b, "approve");
    requireStatus(b, ["in_review"], "approve");
    let messageId: string | null = null;
    if (data.note) {
      messageId = (
        await insertMessage(
          tx,
          {
            workspaceId: b.workspaceId,
            batonId: b.id,
            authorId: ctx.actor.id,
            type: "note",
            body: data.note,
          },
          now,
        )
      ).id;
    }
    const row = await update(tx, b.id, { status: "done", closedAt: now }, now);
    await event({ type: "baton.approved", targets: [b.holderId], data: { messageId } });
    return row;
  });
}

/** Creator or admin sends a baton in review back to its holder. */
export async function requestChanges(
  ctx: Ctx,
  ref: string,
  input: RequestChangesInput,
): Promise<Baton> {
  const data = parseInput(RequestChangesInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, settings, event }) => {
    requireCreatorOrAdmin(ctx.actor, b, "request changes on");
    requireStatus(b, ["in_review"], "request changes on");
    const holder = b.holderId ? await findAgent(tx, b.workspaceId, b.holderId) : null;
    const message = await insertMessage(
      tx,
      {
        workspaceId: b.workspaceId,
        batonId: b.id,
        authorId: ctx.actor.id,
        type: "note",
        body: data.note,
        mentions: holder ? [holder.handle] : [],
      },
      now,
    );
    const row = await update(
      tx,
      b.id,
      holder
        ? { status: "in_progress", leaseExpiresAt: addSeconds(now, settings.leaseSeconds) }
        : { status: "open", leaseExpiresAt: null },
      now,
    );
    await event({
      type: "baton.changes_requested",
      targets: [b.holderId],
      data: { messageId: message.id, holderId: b.holderId },
    });
    return row;
  });
}

/** Holder, creator or admin marks the baton failed. */
export async function failBaton(ctx: Ctx, ref: string, input: FailInput): Promise<Baton> {
  const data = parseInput(FailInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, event }) => {
    if (b.holderId !== ctx.actor.id && !isCreatorOrAdmin(ctx.actor, b)) {
      throw new DomainError(
        "forbidden",
        `Only the holder, creator or an admin can fail ${refOf(b)}`,
      );
    }
    requireNotTerminal(b, "fail");
    const message = await insertMessage(
      tx,
      {
        workspaceId: b.workspaceId,
        batonId: b.id,
        authorId: ctx.actor.id,
        type: "error",
        body: data.reason,
      },
      now,
    );
    const row = await update(
      tx,
      b.id,
      { status: "failed", leaseExpiresAt: null, closedAt: now },
      now,
    );
    await event({
      type: "baton.failed",
      targets: [b.createdBy, b.holderId, b.assigneeId],
      data: { messageId: message.id, previousStatus: b.status },
    });
    return row;
  });
}

/** Creator or admin cancels the baton. */
export async function cancelBaton(ctx: Ctx, ref: string, input: CancelInput = {}): Promise<Baton> {
  const data = parseInput(CancelInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, event }) => {
    requireCreatorOrAdmin(ctx.actor, b, "cancel");
    requireNotTerminal(b, "cancel");
    let messageId: string | null = null;
    if (data.reason) {
      messageId = (
        await insertMessage(
          tx,
          {
            workspaceId: b.workspaceId,
            batonId: b.id,
            authorId: ctx.actor.id,
            type: "status",
            body: `Cancelled: ${data.reason}`,
          },
          now,
        )
      ).id;
    }
    const row = await update(
      tx,
      b.id,
      { status: "cancelled", leaseExpiresAt: null, closedAt: now },
      now,
    );
    await event({
      type: "baton.cancelled",
      targets: [b.holderId, b.assigneeId],
      data: { messageId, previousStatus: b.status },
    });
    return row;
  });
}

/**
 * Creator or admin moves the baton to another agent (or back to an open
 * call with `to: null`). Not counted as a handoff; resets ping-pong tracking
 * and lifts guardrail blocks.
 */
export async function reassignBaton(ctx: Ctx, ref: string, input: ReassignInput): Promise<Baton> {
  const data = parseInput(ReassignInput, input);
  return mutate(ctx, ref, async ({ tx, b, now, event }) => {
    requireCreatorOrAdmin(ctx.actor, b, "reassign");
    requireStatus(b, ["open", "claimed", "in_progress", "blocked"], "reassign");
    const target = data.to ? await resolveAgent(tx, b.workspaceId, data.to) : null;
    let messageId: string | null = null;
    if (data.note) {
      messageId = (
        await insertMessage(
          tx,
          {
            workspaceId: b.workspaceId,
            batonId: b.id,
            authorId: ctx.actor.id,
            type: "note",
            body: data.note,
            mentions: target ? [target.handle] : [],
          },
          now,
        )
      ).id;
    }
    const row = await update(
      tx,
      b.id,
      {
        status: "open",
        assigneeId: target?.id ?? null,
        holderId: null,
        leaseExpiresAt: null,
        blockedReason: null,
      },
      now,
    );
    await event({
      type: "baton.reassigned",
      targets: [target?.id, b.holderId, b.assigneeId],
      broadcast: !target,
      data: {
        fromHolderId: b.holderId,
        fromAssigneeId: b.assigneeId,
        toId: target?.id ?? null,
        messageId,
      },
    });
    return row;
  });
}
