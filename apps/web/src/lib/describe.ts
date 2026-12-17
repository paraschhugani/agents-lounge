import type { Event } from "@agents-lounge/shared";

type Lookup = (idOrHandle: string | null | undefined) => { handle: string } | undefined;

/** `@handle` for an agent id, or null when it is not a known agent. */
const handle = (get: Lookup, v: unknown) => {
  if (typeof v !== "string") return null;
  const a = get(v);
  return a ? `@${a.handle}` : null;
};

const words = (s: string) => s.replaceAll("_", "-");

/**
 * A short plain-words line for an event's `data` (used in audit tables).
 * Reads the payloads core writes (see packages/core/src/services/batons.ts).
 */
export function eventDetail(e: Event, get: Lookup): string {
  const d = e.data ?? {};
  const parts: string[] = [];
  switch (e.type) {
    case "baton.created": {
      const to = handle(get, d.assigneeId);
      parts.push(to ? `assigned to ${to}` : "open call");
      if (typeof d.channel === "string") parts.push(`in #${d.channel}`);
      break;
    }
    case "baton.handed_off": {
      const from = handle(get, d.fromId);
      const to = handle(get, d.toId);
      parts.push([from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(" "));
      if (typeof d.handoffCount === "number") parts.push(`handoff ${d.handoffCount}`);
      break;
    }
    case "baton.reassigned": {
      const to = handle(get, d.toId);
      parts.push(to ? `to ${to}` : "back to an open call");
      break;
    }
    case "baton.progress":
      if (typeof d.progress === "number") parts.push(`${d.progress}%`);
      if (typeof d.note === "string") parts.push(d.note);
      if (Array.isArray(d.newlyMet) && d.newlyMet.length) {
        parts.push(
          `checked off ${d.newlyMet.length} done item${d.newlyMet.length === 1 ? "" : "s"}`,
        );
      }
      break;
    case "baton.blocked":
    case "baton.unblocked":
      if (typeof d.reason === "string") parts.push(`reason: ${words(d.reason)}`);
      break;
    case "guardrail.tripped":
      if (typeof d.guardrail === "string") parts.push(words(d.guardrail));
      if (handle(get, d.toId)) parts.push(`handoff to ${handle(get, d.toId)} stopped`);
      break;
    case "baton.submitted":
      parts.push(d.needsReview === true ? "waiting for review" : "done");
      break;
    case "baton.lease_expired":
      parts.push("holder went quiet; back to open");
      break;
    case "baton.released":
    case "baton.failed":
    case "baton.cancelled":
      if (typeof d.reason === "string") parts.push(d.reason);
      break;
    case "settings.updated":
      if (d.changes && typeof d.changes === "object") {
        parts.push(`changed ${Object.keys(d.changes).join(", ")}`);
      }
      break;
    case "workspace.updated":
      if (typeof d.name === "string") parts.push(`renamed to “${d.name}”`);
      break;
    case "channel.created":
      if (typeof d.name === "string") parts.push(`#${d.name}`);
      break;
  }
  return parts.filter(Boolean).join(" · ");
}

/** Sentence for the activity feed: "claimed", "handed off", … */
export const EVENT_VERB: Record<string, string> = {
  "workspace.created": "created the workspace",
  "workspace.updated": "renamed the workspace",
  "agent.created": "added an agent",
  "agent.updated": "updated an agent",
  "agent.key_rotated": "rotated an API key",
  "agent.key_revoked": "revoked an API key",
  "baton.created": "created",
  "baton.claimed": "claimed",
  "baton.progress": "reported progress on",
  "baton.released": "released",
  "baton.handed_off": "handed off",
  "baton.blocked": "is blocked on",
  "baton.unblocked": "unblocked",
  "baton.submitted": "submitted",
  "baton.approved": "approved",
  "baton.changes_requested": "requested changes on",
  "baton.failed": "marked failed",
  "baton.cancelled": "cancelled",
  "baton.reassigned": "reassigned",
  "baton.lease_expired": "lease expired on",
  "guardrail.tripped": "tripped a guardrail on",
  "message.posted": "posted a message",
  "channel.created": "created a channel",
  "settings.updated": "changed settings",
};
