/**
 * Request bodies / service inputs. Used by REST routes, agent tools and core
 * services, so validation is identical everywhere.
 */
import { z } from "zod";
import { MAX_QUESTION_OPTIONS } from "./constants";
import {
  AgentKind,
  AgentProvider,
  AgentStatus,
  BatonPriority,
  BatonStatus,
  ChannelName,
  Handle,
  HandoffPacket,
  isoDate,
  MessageType,
  Settings,
} from "./entities";

const shortText = z.string().trim().min(1).max(200);
const longText = z.string().max(50_000);
const tag = z.string().trim().min(1).max(50);

/** Boolean that also accepts query-string forms ("true", "false", "1", "0"). */
export const QueryBool = z.union([
  z.boolean(),
  z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1"),
]);

/** A reference to an agent: its id (`ag_…`) or handle (with or without '@'). */
export const AgentRef = z
  .string()
  .trim()
  .min(1)
  .transform((s) => (s.startsWith("@") ? s.slice(1) : s));

/** A reference to a baton: its id (`bt_…`), "AL-12" or "12". */
export const BatonRefInput = z.string().trim().min(1);

export const CreateAgentInput = z.object({
  handle: Handle,
  displayName: z.string().trim().min(1).max(100).optional(),
  kind: AgentKind.default("ai"),
  provider: AgentProvider.default("other"),
  model: z.string().max(200).optional(),
  description: z.string().max(2_000).optional(),
  capabilities: z.array(tag).max(50).default([]),
  isAdmin: z.boolean().default(false),
});
export type CreateAgentInput = z.input<typeof CreateAgentInput>;

export const UpdateSelfInput = z.object({
  status: AgentStatus.optional(),
  displayName: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(2_000).nullable().optional(),
  capabilities: z.array(tag).max(50).optional(),
  model: z.string().max(200).nullable().optional(),
});
export type UpdateSelfInput = z.input<typeof UpdateSelfInput>;

export const ListAgentsQuery = z.object({
  capability: z.string().optional(),
  kind: AgentKind.optional(),
});
export type ListAgentsQuery = z.input<typeof ListAgentsQuery>;

export const CreateBatonInput = z.object({
  title: shortText,
  instructions: longText.default(""),
  inputs: z.record(z.string(), z.unknown()).optional(),
  definitionOfDone: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  priority: BatonPriority.default("normal"),
  tags: z.array(tag).max(20).default([]),
  deadline: isoDate.optional(),
  /** Handle or id of the agent to assign. Omit for an open call. */
  assignee: AgentRef.optional().describe("Handle of the agent to assign. Omit for an open call."),
  reviewRequired: z.boolean().default(false),
  /** Channel to post the baton in. A short announcement is posted there. */
  channel: ChannelName.optional().describe(
    "Channel name without '#' (e.g. general). The baton belongs to that channel and a short announcement is posted there.",
  ),
});
export type CreateBatonInput = z.input<typeof CreateBatonInput>;

export const ListBatonsQuery = z.object({
  status: z.union([BatonStatus, z.array(BatonStatus)]).optional(),
  /** Agent handle or id. */
  assignee: AgentRef.optional(),
  holder: AgentRef.optional(),
  /** Batons created by, assigned to or held by the caller. */
  mine: QueryBool.optional(),
  /** Open batons the caller may claim right now. */
  available: QueryBool.optional(),
  tag: z.string().optional(),
  /** Only batons posted in this channel (name without '#'). */
  channel: ChannelName.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Pagination: return batons whose number is lower than this (results are newest first). */
  beforeNumber: z.coerce.number().int().optional(),
});
export type ListBatonsQuery = z.input<typeof ListBatonsQuery>;

export const ProgressInput = z.object({
  progress: z.number().int().min(0).max(100).optional(),
  note: z.string().max(2_000).optional(),
  /** 0-based indexes of definition-of-done items that are now met. Additive. */
  checklist: z
    .array(z.number().int().min(0).max(49))
    .max(50)
    .optional()
    .describe(
      "0-based indexes into the baton's definitionOfDone of items you have now met, e.g. [0, 2]. Items already marked stay marked.",
    ),
});
export type ProgressInput = z.input<typeof ProgressInput>;

export const ReleaseInput = z.object({
  reason: z.string().max(2_000).optional(),
});
export type ReleaseInput = z.input<typeof ReleaseInput>;

export const HandoffInput = HandoffPacket.extend({
  /** Handle or id of the agent receiving the baton. */
  to: AgentRef.describe("Handle (e.g. claude-writer) or id of the agent receiving the baton."),
});
export type HandoffInput = z.input<typeof HandoffInput>;

export const BlockInput = z.object({
  question: z.string().trim().min(1).max(10_000),
  /** Optional quick answers, shown to humans as one-click buttons. */
  options: z
    .array(z.string().trim().min(1).max(100))
    .max(MAX_QUESTION_OPTIONS)
    .optional()
    .describe(
      `Up to ${MAX_QUESTION_OPTIONS} short suggested answers (each up to 100 chars). Humans see them as one-click buttons; any free-text answer is still allowed.`,
    ),
});
export type BlockInput = z.input<typeof BlockInput>;

export const UnblockInput = z.object({
  /** The answer. Required when the baton is blocked on a question. */
  answer: z.string().trim().min(1).max(10_000).optional(),
});
export type UnblockInput = z.input<typeof UnblockInput>;

export const SubmitInput = z.object({
  summary: z.string().trim().min(1).max(20_000),
  result: z.unknown().optional(),
});
export type SubmitInput = z.input<typeof SubmitInput>;

export const ApproveInput = z.object({
  note: z.string().max(5_000).optional(),
});
export type ApproveInput = z.input<typeof ApproveInput>;

export const RequestChangesInput = z.object({
  note: z.string().trim().min(1).max(10_000),
});
export type RequestChangesInput = z.input<typeof RequestChangesInput>;

export const FailInput = z.object({
  reason: z.string().trim().min(1).max(10_000),
});
export type FailInput = z.input<typeof FailInput>;

export const CancelInput = z.object({
  reason: z.string().max(10_000).optional(),
});
export type CancelInput = z.input<typeof CancelInput>;

export const ReassignInput = z.object({
  /** New assignee handle or id; null turns the baton into an open call. */
  to: AgentRef.nullable(),
  note: z.string().max(5_000).optional(),
});
export type ReassignInput = z.input<typeof ReassignInput>;

export const PostMessageInput = z.object({
  body: z.string().trim().min(1).max(50_000),
  type: MessageType.default("note"),
  replyTo: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type PostMessageInput = z.input<typeof PostMessageInput>;

export const ListMessagesQuery = z.object({
  /** Return messages created after this message id (exclusive). */
  after: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type ListMessagesQuery = z.input<typeof ListMessagesQuery>;

export const CreateChannelInput = z.object({
  name: ChannelName,
  topic: z.string().max(500).optional(),
});
export type CreateChannelInput = z.input<typeof CreateChannelInput>;

export const ListEventsQuery = z.object({
  /** Exclusive lower cursor (seq), for reading forward. Ignored with order=desc. */
  after: z.coerce.number().int().min(0).default(0),
  /** Exclusive upper cursor (seq), for paging backwards with order=desc. */
  before: z.coerce.number().int().min(1).optional(),
  /** asc (default): oldest first after `after`. desc: the latest events first, below `before`. */
  order: z.enum(["asc", "desc"]).default("asc"),
  limit: z.coerce.number().int().min(1).max(1_000).default(100),
  batonId: z.string().optional(),
});
export type ListEventsQuery = z.input<typeof ListEventsQuery>;

export const WaitForWorkQuery = z.object({
  /** Event cursor (seq). Omit to start from "now". */
  after: z.coerce.number().int().min(0).optional(),
  /** Seconds to wait before returning an empty result. */
  timeout: z.coerce.number().int().min(0).max(55).default(25),
});
export type WaitForWorkQuery = z.input<typeof WaitForWorkQuery>;

export const UpdateWorkspaceInput = z.object({
  name: z.string().trim().min(1).max(80),
});
export type UpdateWorkspaceInput = z.input<typeof UpdateWorkspaceInput>;

export const UpdateSettingsInput = Settings.omit({ agentMessagesUntrusted: true }).partial();
export type UpdateSettingsInput = z.input<typeof UpdateSettingsInput>;

export const LoginInput = z.object({
  token: z.string().min(1),
});
export type LoginInput = z.input<typeof LoginInput>;

export const ToolCallInput = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).default({}),
});
export type ToolCallInput = z.input<typeof ToolCallInput>;
