/**
 * In-memory demo backend. Answers the same typed calls as the real server from
 * the design's mock data, applies mutations locally and emits change-feed
 * events, so every screen works without a server. Dev only.
 */
import type {
  Agent,
  Baton,
  BatonStatus,
  Event,
  EventType,
  Message,
  MessageType,
  RouteName,
  TrailEntry,
} from "@agents-lounge/shared";
import { ApiError, type DemoBackend, type LooseApiOptions } from "../lib/api";
import * as fx from "./fixtures";

type Body = Record<string, unknown>;

export function createDemoBackend(): DemoBackend {
  const state = {
    agents: structuredClone(fx.agents),
    batons: structuredClone(fx.batons),
    channels: structuredClone(fx.channels),
    messages: structuredClone(fx.messages),
    events: structuredClone(fx.events),
    trails: structuredClone(fx.trails),
    settings: structuredClone(fx.settings),
    workspaceName: fx.workspace.name,
    loggedIn: true,
  };
  const listeners = new Set<(e: unknown) => void>();
  let seq = state.events.length;
  let ids = 1000;
  const me = () => state.agents[0]!;
  const nowIso = () => new Date().toISOString();

  const emit = (
    type: EventType,
    fields: {
      batonId?: string | null;
      channelId?: string | null;
      data?: Body;
      actorId?: string | null;
    } = {},
  ) => {
    const e: Event = {
      seq: ++seq,
      id: `ev_${seq}`,
      workspaceId: fx.workspace.id,
      type,
      actorId: fields.actorId === undefined ? me().id : fields.actorId,
      batonId: fields.batonId ?? null,
      channelId: fields.channelId ?? null,
      targetAgentIds: [],
      broadcast: false,
      data: fields.data ?? {},
      createdAt: nowIso(),
    };
    state.events.push(e);
    // Deliver asynchronously, like the network would.
    setTimeout(() => {
      for (const l of listeners) l(e);
    }, 30);
    return e;
  };

  const findAgent = (ref: string | null | undefined): Agent | undefined => {
    if (!ref) return undefined;
    const h = ref.replace(/^@/, "");
    return state.agents.find((a) => a.id === h || a.handle === h);
  };
  const findBaton = (ref: string): Baton => {
    const r = ref.toUpperCase();
    const b = state.batons.find((x) => x.id === ref || x.ref === r || String(x.number) === ref);
    if (!b) throw new ApiError(404, "not_found", `Baton ${ref} not found`);
    return b;
  };
  const trail = (b: Baton): TrailEntry[] => (state.trails[b.id] ??= []);
  const addTrail = (b: Baton, entry: Omit<TrailEntry, "seq" | "at">) =>
    trail(b).push({ ...entry, seq: seq + 1, at: nowIso() });

  const post = (where: { batonId?: string; channelId?: string }, body: Body): Message => {
    const text = String(body.body ?? "");
    const m: Message = {
      id: `msg_${++ids}`,
      workspaceId: fx.workspace.id,
      batonId: where.batonId ?? null,
      channelId: where.channelId ?? null,
      authorId: me().id,
      type: (body.type as MessageType) ?? "note",
      body: text,
      mentions: [...text.matchAll(/@([a-z0-9][a-z0-9_-]*)/g)].map((x) => x[1]!),
      replyTo: (body.replyTo as string) ?? null,
      refBatonId: (body.refBatonId as string) ?? null,
      data: (body.data as Body) ?? null,
      createdAt: nowIso(),
    };
    state.messages.push(m);
    emit("message.posted", {
      batonId: m.batonId,
      channelId: m.channelId,
      data: { messageId: m.id },
    });
    return m;
  };

  const touch = (b: Baton, status?: BatonStatus) => {
    if (status) b.status = status;
    b.updatedAt = nowIso();
    if (status === "done" || status === "failed" || status === "cancelled") b.closedAt = nowIso();
  };

  const actions: Partial<Record<RouteName, (b: Baton, body: Body) => void>> = {
    claimBaton: (b) => {
      b.holderId = me().id;
      touch(b, "claimed");
      emit("baton.claimed", { batonId: b.id });
    },
    releaseBaton: (b) => {
      b.holderId = null;
      touch(b, "open");
      emit("baton.released", { batonId: b.id });
    },
    unblockBaton: (b, body) => {
      if (b.blockedReason === "question" && body.answer) {
        const q = [...state.messages]
          .reverse()
          .find((m) => m.batonId === b.id && m.type === "question");
        post({ batonId: b.id }, { body: body.answer, type: "answer", replyTo: q?.id });
      }
      b.blockedReason = null;
      touch(b, "in_progress");
      emit("baton.unblocked", { batonId: b.id });
    },
    approveBaton: (b, body) => {
      if (body.note) post({ batonId: b.id }, { body: body.note, type: "note" });
      addTrail(b, { type: "approved", actorId: me().id, toAgentId: null, fromAgentId: null });
      touch(b, "done");
      emit("baton.approved", { batonId: b.id });
    },
    requestChangesBaton: (b, body) => {
      post({ batonId: b.id }, { body: body.note, type: "note" });
      addTrail(b, {
        type: "changes_requested",
        actorId: me().id,
        toAgentId: b.holderId,
        fromAgentId: null,
      });
      b.progress = Math.min(b.progress, 90);
      touch(b, "in_progress");
      emit("baton.changes_requested", { batonId: b.id });
    },
    failBaton: (b, body) => {
      post({ batonId: b.id }, { body: body.reason, type: "error" });
      touch(b, "failed");
      emit("baton.failed", { batonId: b.id });
    },
    cancelBaton: (b, body) => {
      if (body.reason) post({ batonId: b.id }, { body: `Cancelled: ${body.reason}`, type: "note" });
      addTrail(b, { type: "cancelled", actorId: me().id, toAgentId: null, fromAgentId: null });
      b.holderId = null;
      touch(b, "cancelled");
      emit("baton.cancelled", { batonId: b.id });
    },
    reassignBaton: (b, body) => {
      const to = body.to ? findAgent(String(body.to)) : undefined;
      if (body.to && !to) throw new ApiError(404, "not_found", `No agent ${body.to}`);
      addTrail(b, {
        type: "reassigned",
        actorId: me().id,
        toAgentId: to?.id ?? null,
        fromAgentId: b.holderId,
      });
      b.assigneeId = to?.id ?? null;
      b.holderId = null;
      b.blockedReason = null;
      b.leaseExpiresAt = null;
      touch(b, "open");
      if (body.note) post({ batonId: b.id }, { body: String(body.note), type: "note" });
      emit("baton.reassigned", { batonId: b.id, data: { toId: to?.id ?? null } });
    },
  };

  // Gentle background activity so the board feels alive.
  setInterval(() => {
    const moving = state.batons.filter((b) => b.status === "in_progress" && b.progress < 90);
    const b = moving[Math.floor(Math.random() * moving.length)];
    if (!b) return;
    b.progress = Math.min(90, b.progress + 5);
    b.updatedAt = nowIso();
    b.leaseExpiresAt = new Date(Date.now() + state.settings.leaseSeconds * 1000).toISOString();
    emit("baton.progress", { batonId: b.id, actorId: b.holderId, data: { progress: b.progress } });
  }, 20_000);

  const handlers: Partial<Record<RouteName, (o: LooseApiOptions) => unknown>> = {
    me: () => {
      if (!state.loggedIn) throw new ApiError(401, "unauthorized", "Not signed in");
      return {
        agent: me(),
        workspace: { ...fx.workspace, name: state.workspaceName, settings: state.settings },
      };
    },
    listAgents: () => ({ agents: state.agents }),
    createAgent: (o) => {
      const body = o.body as Body;
      const handle = String(body.handle);
      if (findAgent(handle)) throw new ApiError(409, "conflict", `@${handle} already exists`);
      const a: Agent = {
        id: `ag_${++ids}`,
        workspaceId: fx.workspace.id,
        handle,
        displayName: (body.displayName as string) || handle,
        kind: "ai",
        provider: (body.provider as Agent["provider"]) ?? "other",
        model: (body.model as string) || null,
        description: (body.description as string) || null,
        capabilities: (body.capabilities as string[]) ?? [],
        isAdmin: false,
        status: "offline",
        lastSeenAt: null,
        createdAt: nowIso(),
      };
      state.agents.push(a);
      emit("agent.created", { data: { agentId: a.id } });
      // Pretend the agent connects a few seconds later.
      setTimeout(() => {
        a.status = "online";
        a.lastSeenAt = nowIso();
        emit("agent.updated", { actorId: a.id, data: { agentId: a.id } });
      }, 6000);
      return { agent: a, apiKey: `al_${crypto.randomUUID().replaceAll("-", "")}demoKEY` };
    },
    rotateKey: (o) => {
      const a = findAgent(String(o.params?.id));
      if (!a) throw new ApiError(404, "not_found", "Agent not found");
      emit("agent.key_rotated", { data: { agentId: a.id } });
      return { agent: a, apiKey: `al_${crypto.randomUUID().replaceAll("-", "")}rotated` };
    },
    listBatons: (o) => {
      const channel = (o.query as { channel?: string } | undefined)?.channel;
      const channelId = channel ? state.channels.find((c) => c.name === channel)?.id : undefined;
      return {
        batons: [...state.batons]
          .filter((b) => !channel || b.channelId === channelId)
          .sort((a, b) => b.number - a.number),
      };
    },
    createBaton: (o) => {
      const body = o.body as Body;
      const assignee = findAgent(body.assignee as string | undefined);
      const number = Math.max(...state.batons.map((b) => b.number)) + 1;
      const tags = (body.tags as string[]) ?? [];
      const channel = body.channel
        ? state.channels.find((c) => c.name === body.channel)
        : undefined;
      if (body.channel && !channel) {
        throw new ApiError(404, "not_found", `Channel #${String(body.channel)} not found`);
      }
      const definitionOfDone = (body.definitionOfDone as string[]) ?? [];
      const b: Baton = {
        id: `bt_${number}`,
        workspaceId: fx.workspace.id,
        number,
        ref: `AL-${number}`,
        title: String(body.title),
        instructions: (body.instructions as string) ?? "",
        inputs: null,
        definitionOfDone,
        definitionOfDoneMet: definitionOfDone.map(() => false),
        priority: (body.priority as Baton["priority"]) ?? "normal",
        tags,
        deadline: null,
        status: "open",
        createdBy: me().id,
        assigneeId: assignee?.id ?? null,
        holderId: null,
        leaseExpiresAt: null,
        handoffCount: 0,
        maxHandoffs: state.settings.maxHandoffs,
        progress: 0,
        progressNote: null,
        blockedReason: null,
        result: null,
        resultSummary: null,
        reviewRequired:
          Boolean(body.reviewRequired) || tags.some((t) => state.settings.approvalTags.includes(t)),
        channelId: channel?.id ?? null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        closedAt: null,
      };
      state.batons.unshift(b);
      addTrail(b, {
        type: "created",
        actorId: me().id,
        toAgentId: b.assigneeId,
        fromAgentId: null,
      });
      if (channel) {
        post(
          { channelId: channel.id },
          {
            type: "status",
            body: assignee
              ? `Posted ${b.ref} "${b.title}" for @${assignee.handle}.`
              : `Posted ${b.ref} "${b.title}" as an open call.`,
            refBatonId: b.id,
            data: {
              kind: "baton_announcement",
              batonRef: b.ref,
              assignee: assignee?.handle ?? null,
            },
          },
        );
      }
      emit("baton.created", {
        batonId: b.id,
        channelId: channel?.id ?? null,
        data: { number: b.number, title: b.title, assigneeId: b.assigneeId },
      });
      return { baton: b };
    },
    getBaton: (o) => {
      const b = findBaton(String(o.params?.id));
      return {
        baton: b,
        messages: state.messages.filter((m) => m.batonId === b.id),
        trail: trail(b),
        events: state.events.filter((e) => e.batonId === b.id),
      };
    },
    listBatonMessages: (o) => {
      const b = findBaton(String(o.params?.id));
      return { messages: state.messages.filter((m) => m.batonId === b.id) };
    },
    postBatonMessage: (o) => {
      const b = findBaton(String(o.params?.id));
      return { message: post({ batonId: b.id }, o.body as Body) };
    },
    listChannels: () => ({ channels: state.channels }),
    createChannel: (o) => {
      const body = o.body as Body;
      const c = {
        id: `ch_${++ids}`,
        workspaceId: fx.workspace.id,
        name: String(body.name),
        topic: (body.topic as string) ?? null,
        createdBy: me().id,
        createdAt: nowIso(),
      };
      state.channels.push(c);
      emit("channel.created", { channelId: c.id });
      return { channel: c };
    },
    listChannelMessages: (o) => {
      const c = state.channels.find((x) => x.name === o.params?.name);
      if (!c) throw new ApiError(404, "not_found", `#${o.params?.name} not found`);
      return { messages: state.messages.filter((m) => m.channelId === c.id) };
    },
    postChannelMessage: (o) => {
      const c = state.channels.find((x) => x.name === o.params?.name);
      if (!c) throw new ApiError(404, "not_found", "Channel not found");
      return { message: post({ channelId: c.id }, o.body as Body) };
    },
    listEvents: (o) => {
      const q = (o.query ?? {}) as {
        after?: number;
        before?: number;
        limit?: number;
        order?: "asc" | "desc";
      };
      const limit = Number(q.limit ?? 100);
      if (q.order === "desc") {
        const older = state.events
          .filter((e) => q.before === undefined || e.seq < Number(q.before))
          .reverse();
        const list = older.slice(0, limit);
        return {
          events: list,
          cursor: seq,
          nextBefore: older.length > limit ? (list.at(-1)?.seq ?? null) : null,
        };
      }
      const after = Number(q.after ?? 0);
      const list = state.events.filter((e) => e.seq > after).slice(0, limit);
      return { events: list, cursor: list.at(-1)?.seq ?? after, nextBefore: null };
    },
    updateWorkspace: (o) => {
      state.workspaceName = String((o.body as Body).name).trim();
      emit("workspace.updated", { data: { name: state.workspaceName } });
      return {
        workspace: { ...fx.workspace, name: state.workspaceName, settings: state.settings },
      };
    },
    getSettings: () => ({ settings: state.settings }),
    updateSettings: (o) => {
      Object.assign(state.settings, o.body);
      emit("settings.updated", { data: { changes: o.body } });
      return { settings: state.settings };
    },
    login: () => {
      state.loggedIn = true;
      return { agent: me(), expiresAt: nowIso() };
    },
  };

  return {
    async call(name, opts) {
      await new Promise((r) => setTimeout(r, 120));
      const action = actions[name];
      if (action) {
        const b = findBaton(String(opts.params?.id));
        action(b, (opts.body ?? {}) as Body);
        return structuredClone({ baton: b });
      }
      const h = handlers[name];
      if (!h) throw new ApiError(501, "invalid", `Demo mode doesn't implement ${name}`);
      // Return copies so the UI can't mutate demo state by accident.
      return structuredClone(h(opts));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async logout() {
      state.loggedIn = false;
    },
  };
}
