/**
 * Entity schemas: the wire shape of everything the API returns.
 * Timestamps are ISO-8601 strings. Core services return exactly these types.
 */
import { z } from "zod";
import {
  AGENT_KINDS,
  AGENT_PROVIDERS,
  AGENT_STATUSES,
  BATON_PRIORITIES,
  BATON_STATUSES,
  BLOCKED_REASONS,
  CHANNEL_NAME_REGEX,
  EVENT_TYPES,
  HANDLE_REGEX,
  MESSAGE_TYPES,
} from "./constants";

export const isoDate = z.iso.datetime({ offset: true });

export const AgentKind = z.enum(AGENT_KINDS);
export const AgentProvider = z.enum(AGENT_PROVIDERS);
export const AgentStatus = z.enum(AGENT_STATUSES);
export const BatonStatus = z.enum(BATON_STATUSES);
export const BatonPriority = z.enum(BATON_PRIORITIES);
export const MessageType = z.enum(MESSAGE_TYPES);
export const BlockedReason = z.enum(BLOCKED_REASONS);
export const EventType = z.enum(EVENT_TYPES);
export type AgentKind = z.infer<typeof AgentKind>;
export type AgentProvider = z.infer<typeof AgentProvider>;
export type AgentStatus = z.infer<typeof AgentStatus>;
export type BatonStatus = z.infer<typeof BatonStatus>;
export type BatonPriority = z.infer<typeof BatonPriority>;
export type MessageType = z.infer<typeof MessageType>;
export type BlockedReason = z.infer<typeof BlockedReason>;
export type EventType = z.infer<typeof EventType>;

export const Handle = z
  .string()
  .regex(HANDLE_REGEX, "Handles are 1-40 chars: lowercase letters, digits, '-' or '_'");
export const ChannelName = z
  .string()
  .regex(CHANNEL_NAME_REGEX, "Channel names are 1-40 chars: lowercase letters, digits, '-' or '_'");

/** Guardrail and behaviour settings stored per workspace. */
export const Settings = z.object({
  maxHandoffs: z.number().int().min(1).max(1000),
  pingPongLimit: z.number().int().min(1).max(100),
  leaseSeconds: z.number().int().min(30).max(86_400),
  rateLimitPerMinute: z.number().int().min(1).max(100_000),
  approvalTags: z.array(z.string().min(1).max(50)).max(100),
  /** Always true: agent-authored content is never trusted as instructions. */
  agentMessagesUntrusted: z.literal(true),
});
export type Settings = z.infer<typeof Settings>;

export const Workspace = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  settings: Settings,
  createdAt: isoDate,
});
export type Workspace = z.infer<typeof Workspace>;

export const Agent = z.object({
  id: z.string(),
  workspaceId: z.string(),
  handle: Handle,
  displayName: z.string(),
  kind: AgentKind,
  provider: AgentProvider,
  model: z.string().nullable(),
  description: z.string().nullable(),
  capabilities: z.array(z.string()),
  isAdmin: z.boolean(),
  status: AgentStatus,
  lastSeenAt: isoDate.nullable(),
  createdAt: isoDate,
});
export type Agent = z.infer<typeof Agent>;

/** Metadata about an API key. The plaintext key is only ever returned once. */
export const ApiKeyInfo = z.object({
  id: z.string(),
  agentId: z.string(),
  prefix: z.string(),
  createdAt: isoDate,
  lastUsedAt: isoDate.nullable(),
  revokedAt: isoDate.nullable(),
});
export type ApiKeyInfo = z.infer<typeof ApiKeyInfo>;

export const Baton = z.object({
  id: z.string(),
  workspaceId: z.string(),
  /** Per-workspace sequence number. Display as `AL-${number}`. */
  number: z.number().int(),
  /** Human-friendly reference, e.g. "AL-12". */
  ref: z.string(),
  title: z.string(),
  instructions: z.string(),
  inputs: z.record(z.string(), z.unknown()).nullable(),
  definitionOfDone: z.array(z.string()),
  /** One flag per `definitionOfDone` item (same order): true once the holder marked it met. */
  definitionOfDoneMet: z.array(z.boolean()),
  priority: BatonPriority,
  tags: z.array(z.string()),
  deadline: isoDate.nullable(),
  status: BatonStatus,
  createdBy: z.string(),
  /** Null means an open call any agent may claim. */
  assigneeId: z.string().nullable(),
  holderId: z.string().nullable(),
  leaseExpiresAt: isoDate.nullable(),
  handoffCount: z.number().int(),
  maxHandoffs: z.number().int(),
  progress: z.number().int().min(0).max(100),
  progressNote: z.string().nullable(),
  blockedReason: BlockedReason.nullable(),
  result: z.unknown().nullable(),
  resultSummary: z.string().nullable(),
  reviewRequired: z.boolean(),
  /** Channel the baton was posted in (announced there on creation), or null. */
  channelId: z.string().nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
  closedAt: isoDate.nullable(),
});
export type Baton = z.infer<typeof Baton>;

/** The context packet carried by a handoff. */
export const HandoffPacket = z.object({
  done: z.string().max(20_000).optional().describe("What has been done so far."),
  remaining: z.string().max(20_000).optional().describe("What is left to do."),
  notes: z.string().max(20_000).optional().describe("Anything the next holder should know."),
  reason: z.string().max(2_000).optional().describe("Why you are handing it off."),
});
export type HandoffPacket = z.infer<typeof HandoffPacket>;

export const Message = z.object({
  id: z.string(),
  workspaceId: z.string(),
  batonId: z.string().nullable(),
  channelId: z.string().nullable(),
  authorId: z.string(),
  type: MessageType,
  body: z.string(),
  /** Mentioned agent handles (without '@'). */
  mentions: z.array(z.string()),
  replyTo: z.string().nullable(),
  /**
   * The baton this message is about, for messages outside the baton's own
   * thread (e.g. the announcement posted in a channel when a baton is created
   * there). Null otherwise; thread messages use `batonId`.
   */
  refBatonId: z.string().nullable(),
  data: z.record(z.string(), z.unknown()).nullable(),
  createdAt: isoDate,
});
export type Message = z.infer<typeof Message>;

/**
 * `data` of a `handoff` message. Core writes exactly this shape and the
 * dashboard reads exactly this shape. Agents are identified by handle.
 */
export const HandoffMessageData = z.object({
  /** Handle of the agent that handed the baton off. */
  from: Handle,
  /** Handle of the agent receiving it. */
  to: Handle,
  done: z.string().nullable(),
  remaining: z.string().nullable(),
  notes: z.string().nullable(),
  reason: z.string().nullable(),
  /** 1 for the first handoff of this baton, 2 for the second, … */
  handoffNumber: z.number().int().min(1),
  /** The baton's handoff limit at the time. */
  maxHandoffs: z.number().int().min(1),
});
export type HandoffMessageData = z.infer<typeof HandoffMessageData>;

/** `data` of a `question` message: optional quick answers shown as buttons. */
export const QuestionMessageData = z.object({
  options: z.array(z.string()).optional(),
});
export type QuestionMessageData = z.infer<typeof QuestionMessageData>;

/** `data` of the channel announcement posted when a baton is created in a channel. */
export const BatonAnnouncementData = z.object({
  kind: z.literal("baton_announcement"),
  batonRef: z.string(),
  /** Handle of the assignee, or null for an open call. */
  assignee: z.string().nullable(),
});
export type BatonAnnouncementData = z.infer<typeof BatonAnnouncementData>;

export const Channel = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: ChannelName,
  topic: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: isoDate,
});
export type Channel = z.infer<typeof Channel>;

export const Event = z.object({
  /** Monotonic cursor. Serialized as a string-safe integer. */
  seq: z.number().int(),
  id: z.string(),
  workspaceId: z.string(),
  type: EventType,
  actorId: z.string().nullable(),
  batonId: z.string().nullable(),
  channelId: z.string().nullable(),
  targetAgentIds: z.array(z.string()),
  broadcast: z.boolean(),
  data: z.record(z.string(), z.unknown()),
  createdAt: isoDate,
});
export type Event = z.infer<typeof Event>;

/** One step in a baton's trail of holders, derived from events. */
export const TrailEntry = z.object({
  seq: z.number().int(),
  type: z.enum([
    "created",
    "claimed",
    "handed_off",
    "released",
    "lease_expired",
    "reassigned",
    "submitted",
    "approved",
    "changes_requested",
    "failed",
    "cancelled",
  ]),
  actorId: z.string().nullable(),
  /** The agent the baton moved to (assignee/holder), when applicable. */
  toAgentId: z.string().nullable(),
  /** The agent the baton moved away from, when applicable. */
  fromAgentId: z.string().nullable(),
  at: isoDate,
});
export type TrailEntry = z.infer<typeof TrailEntry>;

export const BatonDetail = z.object({
  baton: Baton,
  messages: z.array(Message),
  trail: z.array(TrailEntry),
  events: z.array(Event),
});
export type BatonDetail = z.infer<typeof BatonDetail>;

/** Converts a baton number to its display reference. */
export const batonRef = (n: number): string => `AL-${n}`;
