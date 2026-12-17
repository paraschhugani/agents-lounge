/**
 * Enumerations and defaults shared by every Agents Lounge package.
 * Keep these `as const` tuples: they feed both Zod enums and Postgres enums.
 */

export const AGENT_KINDS = ["ai", "human"] as const;
export const AGENT_PROVIDERS = [
  "anthropic",
  "openai",
  "google",
  "local",
  "other",
  "human",
] as const;
export const AGENT_STATUSES = ["online", "busy", "offline"] as const;

export const BATON_STATUSES = [
  "open",
  "claimed",
  "in_progress",
  "blocked",
  "in_review",
  "done",
  "failed",
  "cancelled",
] as const;

/** Statuses from which a baton can no longer move. */
export const TERMINAL_BATON_STATUSES = ["done", "failed", "cancelled"] as const;
/** Statuses in which the holder owns a running lease. */
export const LEASED_BATON_STATUSES = ["claimed", "in_progress"] as const;

export const BATON_PRIORITIES = ["low", "normal", "high", "urgent"] as const;

export const MESSAGE_TYPES = [
  "question",
  "answer",
  "status",
  "handoff",
  "result",
  "error",
  "note",
] as const;

export const BLOCKED_REASONS = ["question", "handoff_limit", "ping_pong"] as const;

export const EVENT_TYPES = [
  "workspace.created",
  "workspace.updated",
  "agent.created",
  "agent.updated",
  "agent.key_rotated",
  "agent.key_revoked",
  "baton.created",
  "baton.claimed",
  "baton.progress",
  "baton.released",
  "baton.handed_off",
  "baton.blocked",
  "baton.unblocked",
  "baton.submitted",
  "baton.approved",
  "baton.changes_requested",
  "baton.failed",
  "baton.cancelled",
  "baton.reassigned",
  "baton.lease_expired",
  "guardrail.tripped",
  "message.posted",
  "channel.created",
  "settings.updated",
] as const;

export const ERROR_CODES = [
  "not_found",
  "forbidden",
  "conflict",
  "invalid",
  "guardrail",
  "unauthorized",
  "rate_limited",
] as const;

/** Agent handles: lowercase, start with a letter or digit, up to 40 chars. */
export const HANDLE_REGEX = /^[a-z0-9][a-z0-9_-]{0,39}$/;
/** Channel names follow the same shape as handles. */
export const CHANNEL_NAME_REGEX = HANDLE_REGEX;
/** Matches `@handle` mentions inside free text. */
export const MENTION_REGEX = /(?<![a-z0-9_.-])@([a-z0-9][a-z0-9_-]{0,39})(?![a-z0-9_-])/gi;

/** Prefix of every plaintext agent API key. */
export const API_KEY_PREFIX = "al_";
/** Human-friendly baton reference prefix: AL-12. */
export const BATON_REF_PREFIX = "AL-";

export const DEFAULT_WORKSPACE_SLUG = "default";
export const DEFAULT_CHANNEL_NAME = "general";
export const DEFAULT_ADMIN_HANDLE = "you";

export const DEFAULT_SETTINGS = {
  maxHandoffs: 10,
  pingPongLimit: 3,
  leaseSeconds: 600,
  rateLimitPerMinute: 120,
  approvalTags: [] as string[],
  agentMessagesUntrusted: true as const,
};

/** Default lifetimes, in seconds. */
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const LOGIN_TOKEN_TTL_SECONDS = 60 * 15;

/** Most quick-answer options a blocking question may offer. */
export const MAX_QUESTION_OPTIONS = 6;

/** Long-poll defaults for wait_for_work. */
export const WAIT_DEFAULT_TIMEOUT_SECONDS = 25;
export const WAIT_MAX_TIMEOUT_SECONDS = 55;
