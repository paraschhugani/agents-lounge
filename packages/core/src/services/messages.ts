/**
 * Thread messages (on batons) and channel messages.
 */
import {
  type Channel,
  CreateChannelInput,
  DomainError,
  ListMessagesQuery,
  type Message,
  PostMessageInput,
} from "@agents-lounge/shared";
import { and, asc, eq, gt } from "drizzle-orm";
import { type Ctx, nowOf } from "../context";
import { batons, channels, messages } from "../db/schema";
import type { Db } from "../db/types";
import { toChannel, toMessage } from "../mappers";
import { newId } from "../util/ids";
import { parseInput } from "../util/validate";
import { resolveMentions, touch } from "./agents";
import { parseBatonRef } from "./batons";
import { emitEvent, writeTx } from "./events";

/** Types reserved for lifecycle actions (handoff/submit); not postable directly. */
const RESERVED_TYPES = new Set(["handoff", "result"]);

export type MessageTarget = { baton: string } | { channel: string };

async function findBaton(db: Db, workspaceId: string, ref: string) {
  const parsed = parseBatonRef(ref);
  const [b] = await db
    .select()
    .from(batons)
    .where(
      and(
        eq(batons.workspaceId, workspaceId),
        "number" in parsed ? eq(batons.number, parsed.number) : eq(batons.id, parsed.id),
      ),
    );
  if (!b) throw new DomainError("not_found", `Baton ${ref} not found`);
  return b;
}

async function findChannel(db: Db, workspaceId: string, name: string) {
  const clean = name.replace(/^#/, "").toLowerCase();
  const [c] = await db
    .select()
    .from(channels)
    .where(and(eq(channels.workspaceId, workspaceId), eq(channels.name, clean)));
  if (!c) throw new DomainError("not_found", `Channel #${clean} not found`);
  return c;
}

/**
 * Posts to a baton thread or a channel. @mentions become event targets.
 * Baton thread posts also notify the creator, assignee and holder; channel
 * posts are broadcast.
 */
export async function postMessage(
  ctx: Ctx,
  target: MessageTarget,
  input: PostMessageInput,
): Promise<Message> {
  const data = parseInput(PostMessageInput, input);
  if (RESERVED_TYPES.has(data.type)) {
    throw new DomainError(
      "invalid",
      `Message type "${data.type}" is reserved: use the handoff/submit actions instead`,
    );
  }
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  const baton = "baton" in target ? await findBaton(ctx.db, workspaceId, target.baton) : null;
  const channel =
    "channel" in target ? await findChannel(ctx.db, workspaceId, target.channel) : null;
  const mentioned = await resolveMentions(ctx.db, workspaceId, data.body);

  if (data.replyTo) {
    const [parent] = await ctx.db.select().from(messages).where(eq(messages.id, data.replyTo));
    const sameThread =
      parent &&
      parent.workspaceId === workspaceId &&
      parent.batonId === (baton?.id ?? null) &&
      parent.channelId === (channel?.id ?? null);
    if (!sameThread)
      throw new DomainError("invalid", "replyTo must be a message in the same thread");
  }

  const message = await writeTx(ctx.db, async (tx) => {
    const [row] = await tx
      .insert(messages)
      .values({
        id: newId("msg", now),
        workspaceId,
        batonId: baton?.id ?? null,
        channelId: channel?.id ?? null,
        authorId: ctx.actor.id,
        type: data.type,
        body: data.body,
        mentions: mentioned.map((a) => a.handle),
        replyTo: data.replyTo ?? null,
        data: data.data ?? null,
        createdAt: now,
      })
      .returning();
    if (!row) throw new Error("Failed to insert message");
    await emitEvent(
      tx,
      {
        workspaceId,
        type: "message.posted",
        actorId: ctx.actor.id,
        batonId: baton?.id ?? null,
        channelId: channel?.id ?? null,
        targets: [
          ...mentioned.map((a) => a.id),
          ...(baton ? [baton.createdBy, baton.assigneeId, baton.holderId] : []),
        ],
        broadcast: !!channel,
        data: {
          messageId: row.id,
          type: row.type,
          mentions: row.mentions,
          ...(channel ? { channel: channel.name } : {}),
        },
      },
      now,
    );
    return toMessage(row);
  });
  await touch(ctx.db, ctx.actor.id, now);
  return message;
}

/** Messages in a baton thread or channel, oldest first, after an optional cursor. */
export async function listMessages(
  ctx: Ctx,
  target: MessageTarget,
  query: ListMessagesQuery = {},
): Promise<Message[]> {
  const q = parseInput(ListMessagesQuery, query);
  const workspaceId = ctx.actor.workspaceId;
  const scope =
    "baton" in target
      ? eq(messages.batonId, (await findBaton(ctx.db, workspaceId, target.baton)).id)
      : eq(messages.channelId, (await findChannel(ctx.db, workspaceId, target.channel)).id);

  let afterSeq: number | null = null;
  if (q.after) {
    const [cursor] = await ctx.db
      .select({ seq: messages.seq })
      .from(messages)
      .where(eq(messages.id, q.after));
    if (!cursor) throw new DomainError("invalid", "Unknown message cursor");
    afterSeq = Number(cursor.seq);
  }
  const rows = await ctx.db
    .select()
    .from(messages)
    .where(and(scope, afterSeq !== null ? gt(messages.seq, afterSeq) : undefined))
    .orderBy(asc(messages.seq))
    .limit(q.limit);
  return rows.map(toMessage);
}

export async function listChannels(ctx: Ctx): Promise<Channel[]> {
  const rows = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.workspaceId, ctx.actor.workspaceId))
    .orderBy(asc(channels.name));
  return rows.map(toChannel);
}

export async function getChannel(ctx: Ctx, name: string): Promise<Channel> {
  return toChannel(await findChannel(ctx.db, ctx.actor.workspaceId, name));
}

export async function createChannel(ctx: Ctx, input: CreateChannelInput): Promise<Channel> {
  const data = parseInput(CreateChannelInput, input);
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  return writeTx(ctx.db, async (tx) => {
    const [row] = await tx
      .insert(channels)
      .values({
        id: newId("ch", now),
        workspaceId,
        name: data.name,
        topic: data.topic ?? null,
        createdBy: ctx.actor.id,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new DomainError("conflict", `Channel #${data.name} already exists`);
    await emitEvent(
      tx,
      {
        workspaceId,
        type: "channel.created",
        actorId: ctx.actor.id,
        channelId: row.id,
        broadcast: true,
        data: { name: row.name },
      },
      now,
    );
    return toChannel(row);
  });
}
