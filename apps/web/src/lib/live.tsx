/**
 * One EventSource for the whole app. Each change-feed event marks the matching
 * queries stale (debounced), tracks unread channel messages and exposes the
 * connection state for the status bar.
 */
import { type BatonDetail, type Channel, EVENT_TYPES, type Event } from "@agents-lounge/shared";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getDemoBackend } from "./api";
import { type Invalidation, invalidationId, invalidationsForEvent, qk } from "./live-keys";

export type LiveStatus = "connecting" | "live" | "reconnecting" | "offline";

interface LiveState {
  status: LiveStatus;
  unread: Record<string, number>;
  /** Tell the stream which channel is on screen (its messages are read). */
  setActiveChannel: (channelId: string | null) => void;
  /** Bumps whenever an event arrives; handy for "updated just now" UI. */
  lastEventAt: number | null;
}

const LiveContext = createContext<LiveState>({
  status: "connecting",
  unread: {},
  setActiveChannel: () => {},
  lastEventAt: null,
});

export const useLive = () => useContext(LiveContext);

const DEBOUNCE_MS = 150;

function apply(qc: QueryClient, inv: Invalidation) {
  switch (inv.kind) {
    case "key":
      void qc.invalidateQueries({ queryKey: inv.key });
      return;
    case "baton":
      void qc.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] === "baton" &&
          (q.state.data as BatonDetail | undefined)?.baton.id === inv.batonId,
      });
      return;
    case "channel": {
      const name = qc
        .getQueryData<Channel[]>(qk.channels)
        ?.find((c) => c.id === inv.channelId)?.name;
      void qc.invalidateQueries({ queryKey: name ? qk.channelMessages(name) : ["channel"] });
      return;
    }
  }
}

function parseEvent(raw: unknown): Event | null {
  try {
    const e = (typeof raw === "string" ? JSON.parse(raw) : raw) as Event;
    return e && typeof e.type === "string" ? e : null;
  } catch {
    return null;
  }
}

export function LiveProvider({ meId, children }: { meId: string | null; children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const activeChannel = useRef<string | null>(null);
  const meRef = useRef(meId);
  meRef.current = meId;

  const setActiveChannel = useCallback((id: string | null) => {
    activeChannel.current = id;
    if (id) setUnread((u) => (u[id] ? { ...u, [id]: 0 } : u));
  }, []);

  useEffect(() => {
    if (!meId) return;
    const pending = new Map<string, Invalidation>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastSeq = -1;

    const flush = () => {
      timer = undefined;
      for (const inv of pending.values()) apply(qc, inv);
      pending.clear();
    };

    const onEvent = (raw: unknown) => {
      const e = parseEvent(raw);
      if (!e) return;
      // The stream may replay on reconnect; seq is strictly increasing.
      if (e.seq <= lastSeq) return;
      lastSeq = e.seq;
      for (const inv of invalidationsForEvent(e)) pending.set(invalidationId(inv), inv);
      timer ??= setTimeout(flush, DEBOUNCE_MS);
      setLastEventAt(Date.now());
      const ch = e.channelId;
      if (
        e.type === "message.posted" &&
        ch &&
        e.actorId !== meRef.current &&
        activeChannel.current !== ch
      ) {
        setUnread((u) => ({ ...u, [ch]: (u[ch] ?? 0) + 1 }));
      }
    };

    const demo = getDemoBackend();
    if (demo) {
      setStatus("live");
      const off = demo.subscribe(onEvent);
      return () => {
        off();
        if (timer) clearTimeout(timer);
      };
    }

    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let hadError = false;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      es = new EventSource("/api/stream", { withCredentials: true });
      es.onopen = () => {
        setStatus("live");
        attempts = 0;
        if (hadError) {
          // We may have missed events while away; refresh everything once.
          hadError = false;
          void qc.invalidateQueries();
        }
      };
      es.onmessage = (m) => onEvent(m.data);
      for (const type of EVENT_TYPES) {
        es.addEventListener(type, (m) => onEvent((m as MessageEvent).data));
      }
      es.onerror = () => {
        hadError = true;
        if (es?.readyState === EventSource.CLOSED) {
          // The browser gave up (e.g. 401 or server down). Retry with backoff.
          es.close();
          setStatus("offline");
          attempts += 1;
          retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempts));
        } else {
          setStatus("reconnecting");
        }
      };
    };
    connect();

    const onOnline = () => {
      if (es?.readyState === EventSource.CLOSED) {
        if (retry) clearTimeout(retry);
        connect();
      }
    };
    window.addEventListener("online", onOnline);

    return () => {
      disposed = true;
      window.removeEventListener("online", onOnline);
      if (retry) clearTimeout(retry);
      if (timer) clearTimeout(timer);
      es?.close();
    };
  }, [meId, qc]);

  const value = useMemo(
    () => ({ status, unread, setActiveChannel, lastEventAt }),
    [status, unread, setActiveChannel, lastEventAt],
  );
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}
