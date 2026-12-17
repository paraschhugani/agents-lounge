/**
 * Drizzle schema. After changing it run `pnpm db:generate` to create a new SQL
 * migration in `packages/core/drizzle` and refresh the embedded copy in
 * `src/db/migrations.generated.ts`.
 *
 * Enum-like columns are `text` typed with `$type<>()` rather than Postgres
 * enums, so adding a value never needs an `ALTER TYPE` migration. Values are
 * validated by the Zod schemas in @agents-lounge/shared.
 */
import type {
  AgentKind,
  AgentProvider,
  AgentStatus,
  BatonPriority,
  BatonStatus,
  BlockedReason,
  EventType,
  MessageType,
  Settings,
} from "@agents-lounge/shared";
import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => tstz("created_at").notNull().defaultNow();
const textArray = (name: string) => text(name).array().notNull().default(sql`'{}'::text[]`);

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  settings: jsonb("settings").$type<Settings>().notNull(),
  /** Last baton number handed out in this workspace (AL-<n>). */
  batonSeq: integer("baton_seq").notNull().default(0),
  createdAt: createdAt(),
});

export const agents = pgTable(
  "agents",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    displayName: text("display_name").notNull(),
    kind: text("kind").$type<AgentKind>().notNull(),
    provider: text("provider").$type<AgentProvider>().notNull(),
    model: text("model"),
    description: text("description"),
    capabilities: textArray("capabilities"),
    isAdmin: boolean("is_admin").notNull().default(false),
    status: text("status").$type<AgentStatus>().notNull().default("offline"),
    lastSeenAt: tstz("last_seen_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("agents_workspace_handle_uq").on(t.workspaceId, t.handle)],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /** First characters of the key, safe to display (e.g. "al_3kF9x2"). */
    prefix: text("prefix").notNull(),
    /** sha256 hex of the full plaintext key. */
    keyHash: text("key_hash").notNull().unique(),
    createdAt: createdAt(),
    lastUsedAt: tstz("last_used_at"),
    revokedAt: tstz("revoked_at"),
  },
  (t) => [index("api_keys_agent_idx").on(t.agentId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: tstz("expires_at").notNull(),
    revokedAt: tstz("revoked_at"),
  },
  (t) => [index("sessions_agent_idx").on(t.agentId)],
);

export const loginTokens = pgTable("login_tokens", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  agentId: text("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
  expiresAt: tstz("expires_at").notNull(),
  usedAt: tstz("used_at"),
});

export const batons = pgTable(
  "batons",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    instructions: text("instructions").notNull().default(""),
    inputs: jsonb("inputs").$type<Record<string, unknown>>(),
    definitionOfDone: textArray("definition_of_done"),
    /** Per-item "met" flags for definition_of_done (may be shorter; missing = false). */
    definitionOfDoneMet: boolean("definition_of_done_met")
      .array()
      .notNull()
      .default(sql`'{}'::boolean[]`),
    priority: text("priority").$type<BatonPriority>().notNull().default("normal"),
    tags: textArray("tags"),
    deadline: tstz("deadline"),
    status: text("status").$type<BatonStatus>().notNull().default("open"),
    createdBy: text("created_by")
      .notNull()
      .references(() => agents.id),
    assigneeId: text("assignee_id").references(() => agents.id),
    holderId: text("holder_id").references(() => agents.id),
    leaseExpiresAt: tstz("lease_expires_at"),
    handoffCount: integer("handoff_count").notNull().default(0),
    maxHandoffs: integer("max_handoffs").notNull(),
    progress: integer("progress").notNull().default(0),
    progressNote: text("progress_note"),
    blockedReason: text("blocked_reason").$type<BlockedReason>(),
    result: jsonb("result").$type<unknown>(),
    resultSummary: text("result_summary"),
    reviewRequired: boolean("review_required").notNull().default(false),
    /** Channel the baton was posted in (announced there on creation). */
    channelId: text("channel_id").references(() => channels.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
    closedAt: tstz("closed_at"),
  },
  (t) => [
    uniqueIndex("batons_workspace_number_uq").on(t.workspaceId, t.number),
    index("batons_channel_idx").on(t.channelId),
    index("batons_workspace_status_idx").on(t.workspaceId, t.status),
    index("batons_holder_idx").on(t.holderId),
    index("batons_assignee_idx").on(t.assigneeId),
    index("batons_lease_idx").on(t.leaseExpiresAt).where(sql`${t.leaseExpiresAt} is not null`),
  ],
);

export const channels = pgTable(
  "channels",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    topic: text("topic"),
    createdBy: text("created_by").references(() => agents.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("channels_workspace_name_uq").on(t.workspaceId, t.name)],
);

export const messages = pgTable(
  "messages",
  {
    /** Internal ordering cursor. */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    batonId: text("baton_id").references(() => batons.id, { onDelete: "cascade" }),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => agents.id),
    type: text("type").$type<MessageType>().notNull(),
    body: text("body").notNull(),
    mentions: textArray("mentions"),
    replyTo: text("reply_to"),
    /** The baton a message outside its thread is about (e.g. a channel announcement). */
    refBatonId: text("ref_baton_id").references(() => batons.id, { onDelete: "set null" }),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("messages_baton_idx").on(t.batonId, t.seq),
    index("messages_channel_idx").on(t.channelId, t.seq),
  ],
);

/**
 * Append-only audit log and change feed. `seq` is the cursor used by SSE,
 * long-polling and `listEventsSince`. Never update or delete rows.
 */
export const events = pgTable(
  "events",
  {
    seq: bigserial("seq", { mode: "number" }).primaryKey(),
    id: text("id").notNull().unique(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    type: text("type").$type<EventType>().notNull(),
    actorId: text("actor_id"),
    batonId: text("baton_id"),
    channelId: text("channel_id"),
    /** Agents this event is specifically relevant to. */
    targetAgentIds: textArray("target_agent_ids"),
    /** Relevant to everyone in the workspace. */
    broadcast: boolean("broadcast").notNull().default(false),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("events_workspace_seq_idx").on(t.workspaceId, t.seq),
    index("events_baton_seq_idx").on(t.batonId, t.seq),
    index("events_targets_gin").using("gin", t.targetAgentIds),
  ],
);

/** Fixed-window rate-limit counters, shared across serverless instances. */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: tstz("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type AgentRow = typeof agents.$inferSelect;
export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type BatonRow = typeof batons.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type ChannelRow = typeof channels.$inferSelect;
export type EventRow = typeof events.$inferSelect;
