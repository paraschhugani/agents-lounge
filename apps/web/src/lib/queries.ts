/**
 * TanStack Query hooks over the typed API client. Query keys live in
 * `live-keys.ts` so the live stream can invalidate them.
 */
import {
  type Agent,
  type Baton,
  type BatonDetail,
  type Event,
  type Message,
  type MessageType,
  QuestionMessageData,
  type RouteBody,
  type RouteName,
  type RouteResponse,
} from "@agents-lounge/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "./api";
import { qk } from "./live-keys";
import { assignMonograms } from "./look";

// ---- Reads ------------------------------------------------------------------

export const useMe = () =>
  useQuery({ queryKey: qk.me, queryFn: () => api("me"), staleTime: 60_000 });

export const useAgents = () =>
  useQuery({
    queryKey: qk.agents,
    queryFn: async () => (await api("listAgents")).agents,
    // Presence ("seen 12s ago") goes stale even without events.
    refetchInterval: 30_000,
  });

export interface AgentIndex {
  list: Agent[];
  byId: Map<string, Agent>;
  byHandle: Map<string, Agent>;
  get: (idOrHandle: string | null | undefined) => Agent | undefined;
}

export function useAgentIndex(): AgentIndex {
  const { data } = useAgents();
  return useMemo(() => {
    const list = data ?? [];
    const byId = new Map(list.map((a) => [a.id, a]));
    const byHandle = new Map(list.map((a) => [a.handle, a]));
    return {
      list,
      byId,
      byHandle,
      get: (k) => (k ? (byId.get(k) ?? byHandle.get(k.replace(/^@/, ""))) : undefined),
    };
  }, [data]);
}

const monogramCache = new WeakMap<Agent[], Map<string, string>>();

/** Workspace-unique monograms keyed by handle (see `assignMonograms`). */
export function useMonograms(): Map<string, string> | undefined {
  const { data } = useAgents();
  if (!data) return undefined;
  let map = monogramCache.get(data);
  if (!map) {
    map = assignMonograms(data);
    monogramCache.set(data, map);
  }
  return map;
}

export const useBatons = () =>
  useQuery({
    queryKey: qk.batons,
    queryFn: async () => (await api("listBatons", { query: { limit: 200 } })).batons,
  });

export const useBaton = (ref: string, enabled = true) =>
  useQuery({
    queryKey: qk.baton(ref),
    queryFn: () => api("getBaton", { params: { id: ref } }),
    enabled,
  });

export const useChannels = () =>
  useQuery({
    queryKey: qk.channels,
    queryFn: async () => (await api("listChannels")).channels,
  });

export const useChannelMessages = (name: string) =>
  useQuery({
    queryKey: qk.channelMessages(name),
    queryFn: async () =>
      (await api("listChannelMessages", { params: { name }, query: { limit: 200 } })).messages,
  });

export const useSettings = () =>
  useQuery({
    queryKey: qk.settings,
    queryFn: async () => (await api("getSettings")).settings,
  });

/** How many of the latest events the Activity page loads first, and per "load older". */
export const EVENT_PAGE = 200;
/** Upper bound on events kept in memory. */
const EVENT_CAP = 2000;

export interface EventFeed {
  /** Oldest first. */
  events: Event[];
  /** Follow newer events from here (`after`). */
  cursor: number;
  /** Page back from here (`before`); null when the start of the log is loaded. */
  nextBefore: number | null;
}

/**
 * The change feed, oldest first. The first load reads the latest events
 * (`order=desc`); later refetches (triggered by the live stream) only fetch
 * what is new after the cursor.
 */
export function useEventFeed() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: qk.events,
    queryFn: async (): Promise<EventFeed> => {
      const prev = qc.getQueryData<EventFeed>(qk.events);
      if (!prev) {
        const res = await api("listEvents", { query: { order: "desc", limit: EVENT_PAGE } });
        return {
          events: [...res.events].reverse(),
          cursor: res.cursor,
          nextBefore: res.nextBefore,
        };
      }
      let { cursor, events, nextBefore } = prev;
      for (let page = 0; page < 20; page++) {
        const res = await api("listEvents", { query: { after: cursor, limit: 500 } });
        events = events.concat(res.events);
        const moved = res.cursor !== cursor;
        cursor = res.cursor;
        if (res.events.length < 500 || !moved) break;
      }
      if (events.length > EVENT_CAP) {
        events = events.slice(-EVENT_CAP);
        nextBefore = events[0]?.seq ?? nextBefore;
      }
      return { events, cursor, nextBefore };
    },
  });
}

/** Loads the next page of older events into the feed cache. */
export function useLoadOlderEvents() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const prev = qc.getQueryData<EventFeed>(qk.events);
      if (!prev || prev.nextBefore === null) return;
      const res = await api("listEvents", {
        query: { order: "desc", before: prev.nextBefore, limit: EVENT_PAGE },
      });
      qc.setQueryData<EventFeed>(qk.events, (cur) =>
        cur
          ? {
              ...cur,
              events: [...[...res.events].reverse(), ...cur.events],
              nextBefore: res.nextBefore,
            }
          : cur,
      );
    },
  });
}

/** Renames the workspace (admin). */
export function useRenameWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api("updateWorkspace", { body: { name } }),
    onSuccess: ({ workspace }) => {
      qc.setQueryData<RouteResponse<"me">>(qk.me, (me) => (me ? { ...me, workspace } : me));
    },
  });
}

// ---- Derived ------------------------------------------------------------------

export const TERMINAL = new Set(["done", "failed", "cancelled"]);
export const isActive = (b: Baton) => !TERMINAL.has(b.status);

export interface NeedsYouItem {
  kind: "question" | "approval" | "guardrail";
  baton: Baton;
}

/** Batons waiting on the signed-in human: questions, approvals and guardrail stops. */
export function needsYou(batons: Baton[] | undefined, me: Agent | undefined): NeedsYouItem[] {
  if (!batons || !me) return [];
  const mine = (b: Baton) => b.createdBy === me.id || me.isAdmin;
  const items: NeedsYouItem[] = [];
  for (const b of batons) {
    if (b.status === "blocked" && mine(b)) {
      items.push({ kind: b.blockedReason === "question" ? "question" : "guardrail", baton: b });
    } else if (b.status === "in_review" && mine(b)) {
      items.push({ kind: "approval", baton: b });
    }
  }
  return items.sort((a, b) => a.baton.updatedAt.localeCompare(b.baton.updatedAt));
}

export function useNeedsYou() {
  const { data: batons } = useBatons();
  const { data: me } = useMe();
  return useMemo(() => needsYou(batons, me?.agent), [batons, me]);
}

/** The latest question in a thread that has no answer yet. */
export function openQuestion(messages: Message[]): Message | undefined {
  const answered = new Set(messages.filter((m) => m.replyTo).map((m) => m.replyTo));
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.type === "question" && !answered.has(m.id)) return m;
  }
  return undefined;
}

/** Quick-answer options of a question message (see QuestionMessageData). */
export function questionOptions(m: Message | undefined): string[] | undefined {
  const parsed = QuestionMessageData.safeParse(m?.data ?? {});
  return parsed.success && parsed.data.options?.length ? parsed.data.options : undefined;
}

// ---- Writes -----------------------------------------------------------------

type BatonAction =
  | "claimBaton"
  | "releaseBaton"
  | "unblockBaton"
  | "approveBaton"
  | "requestChangesBaton"
  | "failBaton"
  | "cancelBaton"
  | "reassignBaton";

export type BatonActionVars = {
  [N in BatonAction]: { action: N; id: string; body: RouteBody<N> };
}[BatonAction];

function refreshBaton(qc: QueryClient, ref?: string) {
  qc.invalidateQueries({ queryKey: qk.batons });
  if (ref) qc.invalidateQueries({ queryKey: qk.baton(ref) });
  qc.invalidateQueries({ queryKey: qk.events });
}

export function useBatonAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, id, body }: BatonActionVars) =>
      api(action as RouteName, { params: { id }, body } as never) as Promise<{ baton: Baton }>,
    onSuccess: ({ baton }) => {
      qc.setQueryData<Baton[]>(qk.batons, (list) =>
        list?.map((b) => (b.id === baton.id ? baton : b)),
      );
      qc.setQueryData<BatonDetail>(qk.baton(baton.ref), (d) => (d ? { ...d, baton } : d));
      refreshBaton(qc, baton.ref);
    },
  });
}

export function useCreateBaton() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RouteBody<"createBaton">) => api("createBaton", { body }),
    onSuccess: ({ baton }) => {
      qc.setQueryData<Baton[]>(qk.batons, (list) => (list ? [baton, ...list] : list));
      refreshBaton(qc);
    },
  });
}

let tempId = 0;
function pendingMessage(
  me: Agent,
  body: string,
  type: MessageType,
  where: { batonId?: string; channelId?: string },
  replyTo?: string,
): Message {
  tempId += 1;
  return {
    id: `pending_${tempId}`,
    workspaceId: me.workspaceId,
    batonId: where.batonId ?? null,
    channelId: where.channelId ?? null,
    authorId: me.id,
    type,
    body,
    mentions: [],
    replyTo: replyTo ?? null,
    refBatonId: null,
    data: { pending: true },
    createdAt: new Date().toISOString(),
  };
}

export const isPending = (m: Message) => m.id.startsWith("pending_");

/** Post to a baton thread, showing the message immediately. */
export function usePostBatonMessage(ref: string) {
  const qc = useQueryClient();
  const me = useMe().data?.agent;
  return useMutation({
    mutationFn: (vars: { body: string; type: MessageType; replyTo?: string }) =>
      api("postBatonMessage", { params: { id: ref }, body: vars }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: qk.baton(ref) });
      const prev = qc.getQueryData<BatonDetail>(qk.baton(ref));
      if (prev && me) {
        const msg = pendingMessage(
          me,
          vars.body,
          vars.type,
          { batonId: prev.baton.id },
          vars.replyTo,
        );
        qc.setQueryData<BatonDetail>(qk.baton(ref), { ...prev, messages: [...prev.messages, msg] });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.baton(ref), ctx.prev);
    },
    onSettled: () => refreshBaton(qc, ref),
  });
}

/** Post to a channel, showing the message immediately. */
export function usePostChannelMessage(name: string) {
  const qc = useQueryClient();
  const me = useMe().data?.agent;
  return useMutation({
    mutationFn: (vars: { body: string; type?: MessageType }) =>
      api("postChannelMessage", { params: { name }, body: vars }),
    onMutate: async (vars) => {
      const key = qk.channelMessages(name);
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Message[]>(key);
      if (prev && me) {
        const msg = pendingMessage(me, vars.body, vars.type ?? "note", { channelId: "pending" });
        qc.setQueryData<Message[]>(key, [...prev, msg]);
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.channelMessages(name), ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.channelMessages(name) }),
  });
}
