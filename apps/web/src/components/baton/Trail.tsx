import type { Agent, Baton, TrailEntry } from "@agents-lounge/shared";
import { Check } from "lucide-react";
import { Fragment } from "react";
import { ago } from "../../lib/format";
import type { AgentIndex } from "../../lib/queries";
import { cn } from "../../lib/utils";
import { Avatar } from "../bits";

interface Node {
  agent?: Agent;
  /** Placeholder node: open call or a pending approval. */
  ghost?: "open" | "approval";
  caption: string;
  at?: string;
  /** Label on the connector leading into this node. */
  via?: string;
  viaTone?: "handoff" | "plain";
}

/** Folds trail entries into a row of holders joined by labelled connectors. */
export function buildTrailNodes(
  baton: Baton,
  trail: TrailEntry[],
  agents: AgentIndex,
  approver: Agent | undefined,
): Node[] {
  const nodes: Node[] = [];
  const last = () => nodes[nodes.length - 1];
  let handoffs = 0;
  for (const t of trail) {
    const actor = agents.get(t.actorId);
    const to = agents.get(t.toAgentId);
    switch (t.type) {
      case "created":
        nodes.push({
          agent: actor,
          caption: to ? "Created & assigned" : "Created as open call",
          at: t.at,
        });
        if (to) nodes.push({ agent: to, caption: "Assigned", at: t.at, via: "assigned" });
        else nodes.push({ ghost: "open", caption: "Open call", at: t.at, via: "posted" });
        break;
      case "claimed": {
        const l = last();
        if (l && (l.agent?.id === t.actorId || l.ghost === "open")) {
          if (l.ghost === "open") nodes.pop();
          const prev = last();
          if (prev?.agent?.id === t.actorId) {
            prev.caption = "Claimed";
            prev.at = t.at;
          } else nodes.push({ agent: actor, caption: "Claimed", at: t.at, via: "claimed" });
        } else nodes.push({ agent: actor, caption: "Claimed", at: t.at, via: "claimed" });
        break;
      }
      case "handed_off":
        handoffs += 1;
        if (last()) last()!.caption = "Handed off";
        nodes.push({
          agent: to,
          caption: "Received",
          at: t.at,
          via: `handoff ${handoffs}`,
          viaTone: "handoff",
        });
        break;
      case "reassigned":
        nodes.push(
          to
            ? { agent: to, caption: "Reassigned", at: t.at, via: "reassigned" }
            : { ghost: "open", caption: "Back to open call", at: t.at, via: "reassigned" },
        );
        break;
      case "released":
      case "lease_expired":
        nodes.push({
          ghost: "open",
          caption: t.type === "released" ? "Released" : "Lease expired",
          at: t.at,
          via: t.type === "released" ? "released" : "expired",
        });
        break;
      case "submitted":
        if (last()?.agent?.id === t.actorId) {
          last()!.caption = "Submitted";
          last()!.at = t.at;
        } else nodes.push({ agent: actor, caption: "Submitted", at: t.at, via: "submitted" });
        break;
      case "changes_requested":
        nodes.push({ agent: actor, caption: "Asked for changes", at: t.at, via: "review" });
        break;
      case "approved":
        nodes.push({ agent: actor, caption: "Approved", at: t.at, via: "approved" });
        break;
      case "failed":
      case "cancelled":
        nodes.push({
          agent: actor,
          caption: t.type === "failed" ? "Marked failed" : "Cancelled",
          at: t.at,
          via: t.type,
        });
        break;
    }
  }
  if (baton.status === "in_review") {
    nodes.push({ agent: approver, ghost: "approval", caption: "Approval", via: "next" });
  }
  return nodes;
}

export function Trail({
  baton,
  trail,
  agents,
  approver,
  now,
  meId,
}: {
  baton: Baton;
  trail: TrailEntry[];
  agents: AgentIndex;
  approver: Agent | undefined;
  now: number;
  meId?: string;
}) {
  const nodes = buildTrailNodes(baton, trail, agents, approver);
  const holderIndex = baton.holderId
    ? nodes.map((n) => n.agent?.id).lastIndexOf(baton.holderId)
    : -1;
  const distinct = new Set(trail.filter((t) => t.toAgentId).map((t) => t.toAgentId)).size;

  return (
    <section
      aria-label="Baton trail"
      className="flex flex-col gap-3.5 rounded-xl border border-line bg-card px-5 py-[18px]"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="m-0 font-display text-base font-bold">Baton trail</h2>
        <span className="text-[13px] text-muted">
          Who held it, in order. {baton.handoffCount} of {baton.maxHandoffs} handoffs used
          {baton.blockedReason === "ping_pong"
            ? "; ping-pong stopped it."
            : distinct > 1
              ? "; no ping-pong."
              : "."}
        </span>
      </div>
      {nodes.length === 0 ? (
        <p className="m-0 text-[13px] text-muted">No history yet.</p>
      ) : (
        <div className="overflow-x-auto pb-1">
          <ol
            className="m-0 flex list-none items-start p-0"
            style={{ minWidth: nodes.length * 140 }}
          >
            {nodes.map((n, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: trail nodes are positional and append-only.
              <Fragment key={`${i}-${n.caption}`}>
                {i > 0 ? (
                  <li
                    aria-label={n.via}
                    className="flex min-w-7 flex-1 flex-col items-center gap-1 pt-1.5"
                  >
                    <span
                      className={cn(
                        "whitespace-nowrap font-mono text-[10.5px] font-semibold",
                        n.viaTone === "handoff" ? "text-violet" : "text-muted",
                      )}
                    >
                      {n.via}
                    </span>
                    <span
                      aria-hidden
                      className={cn(
                        "w-full border-t-2 border-dashed",
                        n.viaTone === "handoff" ? "border-violet" : "border-faint",
                      )}
                    />
                  </li>
                ) : null}
                <li className="flex w-[120px] shrink-0 flex-col items-center gap-1.5 text-center">
                  {n.ghost === "approval" || (n.ghost === "open" && !n.agent) ? (
                    <span
                      aria-hidden
                      className="flex h-10 w-10 items-center justify-center rounded-full border-[1.5px] border-dashed border-faint text-muted"
                    >
                      {n.ghost === "approval" ? <Check size={16} /> : null}
                    </span>
                  ) : (
                    <span
                      className={cn(
                        "inline-flex rounded-full",
                        i === holderIndex && "ring-2 ring-violet ring-offset-2",
                      )}
                    >
                      <Avatar agent={n.agent} size="xl" />
                    </span>
                  )}
                  <span className="text-[12.5px] font-semibold text-ink">
                    {n.agent ? `@${n.agent.handle}` : n.ghost === "open" ? "anyone" : ""}
                  </span>
                  <span className="text-xs leading-[1.3] text-muted">
                    {n.ghost === "approval"
                      ? approver?.id === meId
                        ? "Your approval"
                        : "Approval"
                      : n.caption}
                  </span>
                  <span className="font-mono text-[11px] text-muted">
                    {n.at ? ago(n.at, now) : "waiting"}
                  </span>
                  {i === holderIndex ? (
                    <span className="rounded-[4px] bg-violet px-1.5 py-px font-mono text-[10.5px] font-bold text-white">
                      HOLDER
                    </span>
                  ) : null}
                </li>
              </Fragment>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
