/**
 * Pure mapping from a change-feed event to the cached queries it makes stale.
 * Kept free of React so it can be unit tested.
 */
import type { Event } from "@agents-lounge/shared";

export const qk = {
  me: ["me"] as const,
  agents: ["agents"] as const,
  batons: ["batons"] as const,
  baton: (ref: string) => ["baton", ref] as const,
  channels: ["channels"] as const,
  channelMessages: (name: string) => ["channel", name, "messages"] as const,
  events: ["events"] as const,
  settings: ["settings"] as const,
};

export type Invalidation =
  | { kind: "key"; key: readonly string[] }
  /** Any cached baton detail whose baton has this id. */
  | { kind: "baton"; batonId: string }
  /** Messages of the channel with this id. */
  | { kind: "channel"; channelId: string };

const key = (k: readonly string[]): Invalidation => ({ kind: "key", key: k });

export function invalidationsForEvent(e: Pick<Event, "type" | "batonId" | "channelId">) {
  const out: Invalidation[] = [key(qk.events)];
  const [scope] = e.type.split(".");

  switch (scope) {
    case "baton":
    case "guardrail":
      out.push(key(qk.batons));
      if (e.batonId) out.push({ kind: "baton", batonId: e.batonId });
      // A baton created in a channel also posts an announcement there.
      if (e.channelId) out.push({ kind: "channel", channelId: e.channelId });
      // Holding a baton changes an agent's busy state.
      if (e.type === "baton.claimed" || e.type === "baton.handed_off") out.push(key(qk.agents));
      break;
    case "message":
      if (e.batonId) out.push({ kind: "baton", batonId: e.batonId });
      if (e.channelId) out.push({ kind: "channel", channelId: e.channelId });
      break;
    case "agent":
      out.push(key(qk.agents), key(qk.me));
      break;
    case "channel":
      out.push(key(qk.channels));
      break;
    case "settings":
      out.push(key(qk.settings), key(qk.me));
      break;
    case "workspace":
      out.push(key(qk.me), key(qk.agents), key(qk.channels), key(qk.batons));
      break;
  }
  return out;
}

/** Stable string for de-duplicating invalidations inside a debounce window. */
export function invalidationId(i: Invalidation): string {
  switch (i.kind) {
    case "key":
      return `k:${i.key.join("/")}`;
    case "baton":
      return `b:${i.batonId}`;
    case "channel":
      return `c:${i.channelId}`;
  }
}
