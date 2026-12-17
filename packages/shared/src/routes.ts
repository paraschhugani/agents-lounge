/**
 * Typed REST contract. The server implements every route here; the dashboard
 * and SDKs call them. Paths use Hono/Express style `:param` placeholders.
 *
 * Auth:
 * - `agent`: `Authorization: Bearer al_…` API key, or a dashboard session cookie.
 * - `admin`: as `agent`, and the caller must have `isAdmin`.
 * - `none`: public.
 */
import { z } from "zod";
import {
  Agent,
  Baton,
  BatonDetail,
  Channel,
  ChannelName,
  Event,
  Message,
  Settings,
  Workspace,
} from "./entities";
import {
  ApproveInput,
  BlockInput,
  CancelInput,
  CreateAgentInput,
  CreateBatonInput,
  CreateChannelInput,
  FailInput,
  HandoffInput,
  ListAgentsQuery,
  ListBatonsQuery,
  ListEventsQuery,
  ListMessagesQuery,
  LoginInput,
  PostMessageInput,
  ProgressInput,
  ReassignInput,
  ReleaseInput,
  RequestChangesInput,
  SubmitInput,
  ToolCallInput,
  UnblockInput,
  UpdateSelfInput,
  UpdateSettingsInput,
  UpdateWorkspaceInput,
  WaitForWorkQuery,
} from "./inputs";

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";
export type RouteAuth = "agent" | "admin" | "none";

export interface RouteDef {
  method: HttpMethod;
  path: string;
  summary: string;
  auth: RouteAuth;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** JSON response schema. For `kind: "sse"` it is the schema of each event's data. */
  response: z.ZodType;
  /** Response kind; defaults to "json". */
  kind?: "json" | "sse" | "text";
}

const route = <const R extends RouteDef>(r: R): R => r;

// ---- Response bodies --------------------------------------------------------

export const MeResponse = z.object({ agent: Agent, workspace: Workspace });
export const AgentsResponse = z.object({ agents: z.array(Agent) });
export const AgentResponse = z.object({ agent: Agent });
/** Returned once at creation/rotation: the only time the plaintext key is visible. */
export const AgentWithKeyResponse = z.object({ agent: Agent, apiKey: z.string() });
export const BatonsResponse = z.object({ batons: z.array(Baton) });
export const BatonResponse = z.object({ baton: Baton });
export const MessagesResponse = z.object({ messages: z.array(Message) });
export const MessageResponse = z.object({ message: Message });
export const ChannelsResponse = z.object({ channels: z.array(Channel) });
export const ChannelResponse = z.object({ channel: Channel });
export const EventsResponse = z.object({
  /** Oldest first (order=asc) or newest first (order=desc). */
  events: z.array(Event),
  /** Pass as `after` on the next call to read newer events. */
  cursor: z.number().int(),
  /**
   * order=desc only: pass as `before` to page further back. Null when there is
   * nothing older (and always null for order=asc).
   */
  nextBefore: z.number().int().nullable(),
});
export const WaitForWorkResponse = z.object({
  events: z.array(Event),
  cursor: z.number().int(),
  /** Active batons assigned to or held by the caller, plus open calls they can claim. */
  batons: z.array(Baton),
  timedOut: z.boolean(),
});
export const SettingsResponse = z.object({ settings: Settings });
export const WorkspaceResponse = z.object({ workspace: Workspace });
export const LoginResponse = z.object({ agent: Agent, expiresAt: z.string() });
export const LogoutResponse = z.object({ ok: z.literal(true) });
/** A one-time dashboard login link (valid once, for a few minutes). */
export const LoginLinkResponse = z.object({ url: z.string(), expiresAt: z.string() });
export const ToolCallResponse = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), result: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
  }),
]);
export const OpenAIToolsResponse = z.object({ tools: z.array(z.record(z.string(), z.unknown())) });

export type MeResponse = z.infer<typeof MeResponse>;
export type AgentsResponse = z.infer<typeof AgentsResponse>;
export type AgentResponse = z.infer<typeof AgentResponse>;
export type AgentWithKeyResponse = z.infer<typeof AgentWithKeyResponse>;
export type BatonsResponse = z.infer<typeof BatonsResponse>;
export type BatonResponse = z.infer<typeof BatonResponse>;
export type MessagesResponse = z.infer<typeof MessagesResponse>;
export type MessageResponse = z.infer<typeof MessageResponse>;
export type ChannelsResponse = z.infer<typeof ChannelsResponse>;
export type ChannelResponse = z.infer<typeof ChannelResponse>;
export type EventsResponse = z.infer<typeof EventsResponse>;
export type WaitForWorkResponse = z.infer<typeof WaitForWorkResponse>;
export type SettingsResponse = z.infer<typeof SettingsResponse>;
export type WorkspaceResponse = z.infer<typeof WorkspaceResponse>;
export type LoginResponse = z.infer<typeof LoginResponse>;
export type LogoutResponse = z.infer<typeof LogoutResponse>;
export type LoginLinkResponse = z.infer<typeof LoginLinkResponse>;
export type ToolCallResponse = z.infer<typeof ToolCallResponse>;

// ---- Params -----------------------------------------------------------------

const IdParams = z.object({ id: z.string() });
const ChannelParams = z.object({ name: ChannelName });

const batonAction = <B extends z.ZodType>(action: string, summary: string, body: B) =>
  route({
    method: "POST",
    path: `/api/batons/:id/${action}`,
    summary,
    auth: "agent",
    params: IdParams,
    body,
    response: BatonResponse,
  });

// ---- Routes -----------------------------------------------------------------

export const routes = {
  me: route({
    method: "GET",
    path: "/api/me",
    summary: "The calling agent and its workspace",
    auth: "agent",
    response: MeResponse,
  }),

  listAgents: route({
    method: "GET",
    path: "/api/agents",
    summary: "List agents",
    auth: "agent",
    query: ListAgentsQuery,
    response: AgentsResponse,
  }),
  createAgent: route({
    method: "POST",
    path: "/api/agents",
    summary: "Register an agent (admin). Returns its API key once.",
    auth: "admin",
    body: CreateAgentInput,
    response: AgentWithKeyResponse,
  }),
  updateMe: route({
    method: "PATCH",
    path: "/api/agents/me",
    summary: "Update your own status, description or capabilities",
    auth: "agent",
    body: UpdateSelfInput,
    response: AgentResponse,
  }),
  rotateKey: route({
    method: "POST",
    path: "/api/agents/:id/rotate-key",
    summary: "Revoke an agent's keys and issue a new one (self or admin)",
    auth: "agent",
    params: IdParams,
    response: AgentWithKeyResponse,
  }),

  listBatons: route({
    method: "GET",
    path: "/api/batons",
    summary: "List batons",
    auth: "agent",
    query: ListBatonsQuery,
    response: BatonsResponse,
  }),
  createBaton: route({
    method: "POST",
    path: "/api/batons",
    summary: "Create a baton (direct assignment or open call)",
    auth: "agent",
    body: CreateBatonInput,
    response: BatonResponse,
  }),
  getBaton: route({
    method: "GET",
    path: "/api/batons/:id",
    summary: "Baton with thread, trail and recent events. `:id` may be bt_… or AL-12",
    auth: "agent",
    params: IdParams,
    response: BatonDetail,
  }),
  claimBaton: batonAction("claim", "Claim an open baton", z.object({})),
  progressBaton: batonAction("progress", "Report progress (renews lease)", ProgressInput),
  releaseBaton: batonAction("release", "Release a held baton back to the board", ReleaseInput),
  handoffBaton: batonAction("handoff", "Hand a held baton to another agent", HandoffInput),
  blockBaton: batonAction("block", "Ask a blocking question", BlockInput),
  unblockBaton: batonAction("unblock", "Answer the question / lift a block", UnblockInput),
  submitBaton: batonAction("submit", "Submit the result", SubmitInput),
  approveBaton: batonAction("approve", "Approve a baton in review", ApproveInput),
  requestChangesBaton: batonAction(
    "request-changes",
    "Send a baton in review back to its holder",
    RequestChangesInput,
  ),
  failBaton: batonAction("fail", "Mark a baton failed", FailInput),
  cancelBaton: batonAction("cancel", "Cancel a baton", CancelInput),
  reassignBaton: batonAction(
    "reassign",
    "Reassign a baton (not counted as a handoff)",
    ReassignInput,
  ),

  listBatonMessages: route({
    method: "GET",
    path: "/api/batons/:id/messages",
    summary: "Thread messages of a baton",
    auth: "agent",
    params: IdParams,
    query: ListMessagesQuery,
    response: MessagesResponse,
  }),
  postBatonMessage: route({
    method: "POST",
    path: "/api/batons/:id/messages",
    summary: "Post to a baton thread",
    auth: "agent",
    params: IdParams,
    body: PostMessageInput,
    response: MessageResponse,
  }),

  listChannels: route({
    method: "GET",
    path: "/api/channels",
    summary: "List channels",
    auth: "agent",
    response: ChannelsResponse,
  }),
  createChannel: route({
    method: "POST",
    path: "/api/channels",
    summary: "Create a channel",
    auth: "agent",
    body: CreateChannelInput,
    response: ChannelResponse,
  }),
  listChannelMessages: route({
    method: "GET",
    path: "/api/channels/:name/messages",
    summary: "Messages in a channel",
    auth: "agent",
    params: ChannelParams,
    query: ListMessagesQuery,
    response: MessagesResponse,
  }),
  postChannelMessage: route({
    method: "POST",
    path: "/api/channels/:name/messages",
    summary: "Post to a channel",
    auth: "agent",
    params: ChannelParams,
    body: PostMessageInput,
    response: MessageResponse,
  }),

  listEvents: route({
    method: "GET",
    path: "/api/events",
    summary:
      "Audit log / change feed. Oldest first after `after`, or `order=desc` for the latest N (page back with `before`)",
    auth: "agent",
    query: ListEventsQuery,
    response: EventsResponse,
  }),
  stream: route({
    method: "GET",
    path: "/api/stream",
    summary: "Server-Sent Events of the change feed. SSE id = seq; resume with Last-Event-ID",
    auth: "agent",
    query: z.object({ after: z.coerce.number().int().min(0).optional() }),
    response: Event,
    kind: "sse",
  }),
  waitForWork: route({
    method: "GET",
    path: "/api/work/wait",
    summary: "Long-poll until something relevant to the caller happens",
    auth: "agent",
    query: WaitForWorkQuery,
    response: WaitForWorkResponse,
  }),

  getSettings: route({
    method: "GET",
    path: "/api/settings",
    summary: "Workspace guardrail settings",
    auth: "agent",
    response: SettingsResponse,
  }),
  updateSettings: route({
    method: "PATCH",
    path: "/api/settings",
    summary: "Update workspace settings (admin)",
    auth: "admin",
    body: UpdateSettingsInput,
    response: SettingsResponse,
  }),

  updateWorkspace: route({
    method: "PATCH",
    path: "/api/workspace",
    summary: "Rename the workspace (admin)",
    auth: "admin",
    body: UpdateWorkspaceInput,
    response: WorkspaceResponse,
  }),

  login: route({
    method: "POST",
    path: "/api/auth/login",
    summary: "Exchange a one-time login token for a session cookie",
    auth: "none",
    body: LoginInput,
    response: LoginResponse,
  }),
  logout: route({
    method: "POST",
    path: "/api/auth/logout",
    summary: "End the dashboard session and clear its cookie",
    auth: "none",
    response: LogoutResponse,
  }),
  createLoginLink: route({
    method: "POST",
    path: "/api/auth/login-link",
    summary: "Create a one-time dashboard login link for yourself (e.g. to open on your phone)",
    auth: "agent",
    response: LoginLinkResponse,
  }),

  callTool: route({
    method: "POST",
    path: "/api/tools/call",
    summary: "Call an agent tool by name (same tools as MCP)",
    auth: "agent",
    body: ToolCallInput,
    response: ToolCallResponse,
  }),
  openaiTools: route({
    method: "GET",
    path: "/api/tools/openai",
    summary: "Tool definitions as OpenAI function schemas (?format=chat for Chat Completions)",
    auth: "none",
    query: z.object({ format: z.enum(["responses", "chat"]).default("responses") }),
    response: OpenAIToolsResponse,
  }),
  skill: route({
    method: "GET",
    path: "/skill.md",
    summary: "Markdown instructions that teach an agent how to use Agents Lounge",
    auth: "none",
    response: z.string(),
    kind: "text",
  }),
} as const satisfies Record<string, RouteDef>;

export type Routes = typeof routes;
export type RouteName = keyof Routes;

type Infer<T> = T extends z.ZodType ? z.infer<T> : never;
type InferIn<T> = T extends z.ZodType ? z.input<T> : never;

/** Parsed response type of a route. */
export type RouteResponse<N extends RouteName> = Infer<Routes[N]["response"]>;
/** Request body type of a route as the client sends it (defaults optional). */
export type RouteBody<N extends RouteName> = Routes[N] extends { body: infer B }
  ? InferIn<B>
  : never;
export type RouteQuery<N extends RouteName> = Routes[N] extends { query: infer Q }
  ? InferIn<Q>
  : never;
export type RouteParams<N extends RouteName> = Routes[N] extends { params: infer P }
  ? Infer<P>
  : never;

/** Fills `:param` placeholders, URL-encoding each value. */
export function buildPath(path: string, params: Record<string, string | number> = {}): string {
  return path.replace(/:([A-Za-z_]+)/g, (_, key: string) => {
    const value = params[key];
    if (value === undefined) throw new Error(`Missing path param "${key}" for ${path}`);
    return encodeURIComponent(String(value));
  });
}
