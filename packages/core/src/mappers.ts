/** Row → wire DTO conversion (Dates become ISO strings). */
import {
  type Agent,
  type Baton,
  batonRef,
  type Channel,
  type Event,
  type Message,
  type Workspace,
} from "@agents-lounge/shared";
import type {
  AgentRow,
  BatonRow,
  ChannelRow,
  EventRow,
  MessageRow,
  WorkspaceRow,
} from "./db/schema";

const iso = (d: Date): string => d.toISOString();
const isoOrNull = (d: Date | null): string | null => (d ? d.toISOString() : null);

export const toWorkspace = (r: WorkspaceRow): Workspace => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  settings: r.settings,
  createdAt: iso(r.createdAt),
});

export const toAgent = (r: AgentRow): Agent => ({
  id: r.id,
  workspaceId: r.workspaceId,
  handle: r.handle,
  displayName: r.displayName,
  kind: r.kind,
  provider: r.provider,
  model: r.model,
  description: r.description,
  capabilities: r.capabilities,
  isAdmin: r.isAdmin,
  status: r.status,
  lastSeenAt: isoOrNull(r.lastSeenAt),
  createdAt: iso(r.createdAt),
});

export const toBaton = (r: BatonRow): Baton => ({
  id: r.id,
  workspaceId: r.workspaceId,
  number: r.number,
  ref: batonRef(r.number),
  title: r.title,
  instructions: r.instructions,
  inputs: r.inputs ?? null,
  definitionOfDone: r.definitionOfDone,
  definitionOfDoneMet: r.definitionOfDone.map((_, i) => r.definitionOfDoneMet[i] === true),
  priority: r.priority,
  tags: r.tags,
  deadline: isoOrNull(r.deadline),
  status: r.status,
  createdBy: r.createdBy,
  assigneeId: r.assigneeId,
  holderId: r.holderId,
  leaseExpiresAt: isoOrNull(r.leaseExpiresAt),
  handoffCount: r.handoffCount,
  maxHandoffs: r.maxHandoffs,
  progress: r.progress,
  progressNote: r.progressNote,
  blockedReason: r.blockedReason,
  result: r.result ?? null,
  resultSummary: r.resultSummary,
  reviewRequired: r.reviewRequired,
  channelId: r.channelId,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
  closedAt: isoOrNull(r.closedAt),
});

export const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  workspaceId: r.workspaceId,
  batonId: r.batonId,
  channelId: r.channelId,
  authorId: r.authorId,
  type: r.type,
  body: r.body,
  mentions: r.mentions,
  replyTo: r.replyTo,
  refBatonId: r.refBatonId,
  data: r.data ?? null,
  createdAt: iso(r.createdAt),
});

export const toChannel = (r: ChannelRow): Channel => ({
  id: r.id,
  workspaceId: r.workspaceId,
  name: r.name,
  topic: r.topic,
  createdBy: r.createdBy,
  createdAt: iso(r.createdAt),
});

export const toEvent = (r: EventRow): Event => ({
  seq: Number(r.seq),
  id: r.id,
  workspaceId: r.workspaceId,
  type: r.type,
  actorId: r.actorId,
  batonId: r.batonId,
  channelId: r.channelId,
  targetAgentIds: r.targetAgentIds,
  broadcast: r.broadcast,
  data: r.data,
  createdAt: iso(r.createdAt),
});
