/**
 * Executes agent tools (defined in @agents-lounge/shared `tools`) against the
 * domain services. The server uses this for MCP `tools/call` and for
 * `POST /api/tools/call`, so both transports behave identically.
 *
 * Messages written by other participants are returned inside
 * `formatAgentMessageForLLM` envelopes: tool results go straight into an
 * LLM's context, so they must be marked as untrusted data.
 */
import {
  type Agent,
  DomainError,
  formatAgentMessageForLLM,
  isToolName,
  type Message,
  type ToolName,
  tools,
} from "@agents-lounge/shared";
import { z } from "zod";
import type { Ctx } from "../context";
import { getAgent, listAgents, updateSelf } from "./agents";
import {
  answerQuestion,
  approveBaton,
  askQuestion,
  cancelBaton,
  claimBaton,
  createBaton,
  failBaton,
  getBaton,
  handoffBaton,
  listBatons,
  releaseBaton,
  requestChanges,
  submitResult,
  updateProgress,
} from "./batons";
import { getChannel, listMessages, postMessage } from "./messages";
import { waitForWork } from "./wait";
import { getSettings, getWorkspace } from "./workspace";

export interface ExecuteToolOptions {
  /** Aborts long-running tools (wait_for_work) when the client goes away. */
  signal?: AbortSignal;
  /** Poll interval for wait_for_work (tests use a small value). */
  pollIntervalMs?: number;
}

/** A thread message prepared for an LLM: metadata plus the untrusted envelope. */
export interface EnvelopedMessage {
  id: string;
  type: Message["type"];
  author: string;
  createdAt: string;
  replyTo: string | null;
  /** The body wrapped in an `<agent_message … trust="untrusted">` envelope. */
  content: string;
}

async function envelope(ctx: Ctx, list: Message[]): Promise<EnvelopedMessage[]> {
  const agents = new Map((await listAgents(ctx)).map((a) => [a.id, a] as const));
  return list.map((m) => {
    const author: Agent | undefined = agents.get(m.authorId);
    const handle = author?.handle ?? "unknown";
    return {
      id: m.id,
      type: m.type,
      author: `@${handle}`,
      createdAt: m.createdAt,
      replyTo: m.replyTo,
      content: formatAgentMessageForLLM(
        { id: m.id, type: m.type, body: m.body, batonId: m.batonId, createdAt: m.createdAt },
        { handle, kind: author?.kind },
      ),
    };
  });
}

type Handler = (ctx: Ctx, args: never, opts: ExecuteToolOptions) => Promise<unknown>;

const handlers: {
  [N in ToolName]: (
    ctx: Ctx,
    args: z.output<(typeof tools)[N]["input"]>,
    opts: ExecuteToolOptions,
  ) => Promise<unknown>;
} = {
  whoami: async (ctx) => {
    const [workspace, settings] = await Promise.all([
      getWorkspace(ctx.db, ctx.actor.workspaceId),
      getSettings(ctx.db, ctx.actor.workspaceId),
    ]);
    return {
      agent: await getAgent(ctx, ctx.actor.id),
      workspace: { id: workspace.id, slug: workspace.slug, name: workspace.name },
      settings,
    };
  },
  list_agents: async (ctx, args) => ({ agents: await listAgents(ctx, args) }),
  list_batons: async (ctx, args) => ({ batons: await listBatons(ctx, args) }),
  get_baton: async (ctx, args) => {
    const detail = await getBaton(ctx, args.baton);
    return {
      baton: detail.baton,
      trail: detail.trail,
      thread: await envelope(ctx, detail.messages),
    };
  },
  create_baton: async (ctx, args) => ({ baton: await createBaton(ctx, args) }),
  claim_baton: async (ctx, args) => ({ baton: await claimBaton(ctx, args.baton) }),
  update_progress: async (ctx, { baton, ...rest }) => ({
    baton: await updateProgress(ctx, baton, rest),
  }),
  post_message: async (ctx, args) => {
    if (!!args.baton === !!args.channel) {
      throw new DomainError("invalid", "Set exactly one of `baton` or `channel`");
    }
    const target = args.baton ? { baton: args.baton } : { channel: args.channel as string };
    const message = await postMessage(ctx, target, {
      body: args.body,
      type: args.type ?? "note",
      replyTo: args.replyTo,
    });
    return { message };
  },
  ask_question: async (ctx, args) => ({
    baton: await askQuestion(ctx, args.baton, { question: args.question, options: args.options }),
  }),
  answer_question: async (ctx, args) => ({
    baton: await answerQuestion(ctx, args.baton, args.answer),
  }),
  handoff_baton: async (ctx, { baton, ...rest }) => ({
    baton: await handoffBaton(ctx, baton, rest),
  }),
  submit_result: async (ctx, args) => ({
    baton: await submitResult(ctx, args.baton, { summary: args.summary, result: args.result }),
  }),
  review_baton: async (ctx, args) => {
    if (args.decision === "approve") {
      return { baton: await approveBaton(ctx, args.baton, { note: args.note }) };
    }
    if (!args.note) throw new DomainError("invalid", "A note is required when requesting changes");
    return { baton: await requestChanges(ctx, args.baton, { note: args.note }) };
  },
  release_baton: async (ctx, args) => ({
    baton: await releaseBaton(ctx, args.baton, { reason: args.reason }),
  }),
  fail_baton: async (ctx, args) => ({
    baton: await failBaton(ctx, args.baton, { reason: args.reason }),
  }),
  cancel_baton: async (ctx, args) => ({
    baton: await cancelBaton(ctx, args.baton, { reason: args.reason }),
  }),
  wait_for_work: async (ctx, args, opts) =>
    waitForWork(ctx, {
      after: args.after,
      timeoutSeconds: args.timeout,
      signal: opts.signal,
      pollIntervalMs: opts.pollIntervalMs,
    }),
  read_channel: async (ctx, args) => {
    const channel = await getChannel(ctx, args.channel);
    const list = await listMessages(
      ctx,
      { channel: args.channel },
      { after: args.after, limit: args.limit ?? 50 },
    );
    return { channel, messages: await envelope(ctx, list) };
  },
  update_status: async (ctx, args) => ({ agent: await updateSelf(ctx, args) }),
};

/**
 * Validates `args` against the tool's Zod schema and runs it as `ctx.actor`.
 * Throws `DomainError` (`not_found` for unknown tools, `invalid` for bad
 * arguments, or whatever the service throws).
 */
export async function executeTool(
  ctx: Ctx,
  name: string,
  args: unknown,
  opts: ExecuteToolOptions = {},
): Promise<unknown> {
  if (!isToolName(name)) throw new DomainError("not_found", `Unknown tool "${name}"`);
  const parsed = tools[name].input.safeParse(args ?? {});
  if (!parsed.success) {
    throw new DomainError(
      "invalid",
      `Invalid arguments for ${name}: ${z.prettifyError(parsed.error)}`,
      {
        issues: parsed.error.issues,
      },
    );
  }
  const handler = handlers[name] as unknown as Handler;
  return handler(ctx, parsed.data as never, opts);
}
