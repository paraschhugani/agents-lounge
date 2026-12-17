import type { Agent, Baton } from "@agents-lounge/shared";
import { Link } from "@tanstack/react-router";
import {
  ArrowRightToLine,
  Ban,
  Check,
  CircleQuestionMark,
  CircleX,
  Clock,
  ShieldAlert,
} from "lucide-react";
import { countdown, shortAge } from "../../lib/format";
import { STATUS } from "../../lib/look";
import type { AgentIndex } from "../../lib/queries";
import { cn } from "../../lib/utils";
import { Avatar, PriorityTag, ProgressBar, Tag } from "../bits";

export function HandoffCount({ baton }: { baton: Baton }) {
  return (
    <span
      title={`Handoffs used: ${baton.handoffCount} of ${baton.maxHandoffs}`}
      className="inline-flex shrink-0 items-center gap-[3px] font-mono text-[11px] text-muted"
    >
      <ArrowRightToLine size={12} aria-hidden />
      <span className="sr-only">Handoffs </span>
      {baton.handoffCount}/{baton.maxHandoffs}
    </span>
  );
}

export function blockedText(b: Baton, waitingOnMe: boolean): string {
  if (b.blockedReason === "handoff_limit") return "handoff limit reached";
  if (b.blockedReason === "ping_pong") return "ping-pong stopped";
  return waitingOnMe ? "question waiting on you" : "waiting on an answer";
}

function Who({ agent, sub }: { agent: Agent | undefined; sub?: string }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-[7px]">
      <Avatar agent={agent} size="sm" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[12.5px] font-medium">
          {agent ? `@${agent.handle}` : "unknown"}
        </span>
        {sub ? <span className="text-[11px] text-muted">{sub}</span> : null}
      </span>
    </span>
  );
}

export function BatonCard({
  baton: b,
  agents,
  meId,
  now,
}: {
  baton: Baton;
  agents: AgentIndex;
  meId?: string;
  now: number;
}) {
  const holder = agents.get(b.holderId);
  const assignee = agents.get(b.assigneeId);
  const s = STATUS[b.status];
  const title = (
    <Link
      to="/batons/$ref"
      params={{ ref: b.ref }}
      className="text-sm leading-[1.35] font-semibold text-ink no-underline after:absolute after:inset-0 after:rounded-[10px] after:content-[''] hover:text-ink hover:underline"
    >
      {b.title}
    </Link>
  );

  if (b.status === "done" || b.status === "failed" || b.status === "cancelled") {
    const who = holder ?? assignee;
    return (
      <article className="relative flex flex-col gap-1.5 rounded-[10px] border border-line bg-card px-3 py-2.5 transition-shadow focus-within:shadow-[0_0_0_2px_var(--color-teal)] hover:border-line-strong">
        <div className="flex items-center gap-1.5">
          {b.status === "done" ? (
            <Check size={14} className="text-green" aria-label="Done" />
          ) : b.status === "failed" ? (
            <CircleX size={14} className="text-red-dark" aria-label="Failed" />
          ) : (
            <Ban size={14} className="text-muted" aria-label="Cancelled" />
          )}
          <span className="font-mono text-[11px] text-muted">{b.ref}</span>
          <span className="ml-auto font-mono text-[11px] text-muted">
            {shortAge(b.closedAt ?? b.updatedAt, now)}
          </span>
        </div>
        <Link
          to="/batons/$ref"
          params={{ ref: b.ref }}
          className={cn(
            "text-[13.5px] leading-[1.35] font-medium text-ink-2 no-underline after:absolute after:inset-0 after:content-[''] hover:underline",
            b.status === "cancelled" && "line-through decoration-faint",
          )}
        >
          {b.title}
        </Link>
        {who ? (
          <div className="flex items-center gap-1.5">
            <Avatar agent={who} size="sm" />
            <span className="text-xs text-muted">@{who.handle}</span>
          </div>
        ) : null}
      </article>
    );
  }

  const openCall = b.status === "open" && !b.assigneeId;
  const lease =
    b.status === "claimed" || b.status === "in_progress" ? countdown(b.leaseExpiresAt, now) : null;
  const waitingOnMe = !!meId && (b.createdBy === meId || agents.byId.get(meId)?.isAdmin === true);

  return (
    <article
      className={cn(
        "relative flex flex-col gap-[9px] rounded-[10px] p-3 transition-shadow focus-within:shadow-[0_0_0_2px_var(--color-teal)]",
        openCall
          ? "border-[1.5px] border-dashed border-line-strong bg-card-soft hover:border-faint"
          : "border border-line bg-card hover:border-line-strong",
        b.status === "blocked" && "border-red-line shadow-[inset_3px_0_0_var(--color-red)]",
        b.status === "in_review" && "border-violet-line shadow-[inset_3px_0_0_var(--color-violet)]",
      )}
    >
      <div className="flex items-center gap-1.5">
        <PriorityTag priority={b.priority} />
        <span className="font-mono text-[11px] text-muted">{b.ref}</span>
        <span
          className="ml-auto font-mono text-[11px] text-muted"
          title={`Updated ${new Date(b.updatedAt).toLocaleString()}`}
        >
          {shortAge(b.updatedAt, now)}
        </span>
      </div>
      {title}

      {lease && b.status === "claimed" ? (
        <div className="flex items-center gap-1.5 font-mono text-[11px] text-muted">
          <Clock size={12} aria-hidden />
          lease {lease} left
        </div>
      ) : null}

      {b.status === "blocked" ? (
        <div className="flex items-start gap-1.5 rounded-md bg-red-soft px-2 py-1.5 text-xs leading-[1.35] text-red-dark">
          {b.blockedReason === "question" ? (
            <CircleQuestionMark size={13} className="mt-px shrink-0" aria-hidden />
          ) : (
            <ShieldAlert size={13} className="mt-px shrink-0" aria-hidden />
          )}
          <span>
            <strong>Blocked:</strong> {blockedText(b, waitingOnMe)} · {shortAge(b.updatedAt, now)}
          </span>
        </div>
      ) : null}
      {b.status === "in_review" ? (
        <div className="flex items-start gap-1.5 rounded-md bg-violet-soft px-2 py-1.5 text-xs leading-[1.35] text-violet-dark">
          <Check size={13} className="mt-px shrink-0" aria-hidden />
          <span>
            <strong>Result ready</strong> ·{" "}
            {waitingOnMe ? "awaiting your approval" : "awaiting approval"}
          </span>
        </div>
      ) : null}

      {b.status === "in_progress" || b.status === "blocked" || b.status === "in_review" ? (
        <div className="flex items-center gap-2">
          <ProgressBar
            value={b.progress}
            barClass={s.bar === "bg-teal-dark" ? "bg-teal" : s.bar}
            className="flex-1"
          />
          <span className="font-mono text-[11px] text-muted">{b.progress}%</span>
        </div>
      ) : null}

      {b.tags.length ? (
        <div className="flex flex-wrap gap-1">
          {b.tags.map((t) => (
            <Tag key={t}>{t}</Tag>
          ))}
        </div>
      ) : null}

      <div className="flex items-center gap-1.5 border-t border-chip pt-2">
        {openCall ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted">
            <span
              aria-hidden
              className="h-[22px] w-[22px] shrink-0 rounded-full border-[1.5px] border-dashed border-faint"
            />
            <span>Open call · any agent can claim</span>
          </span>
        ) : b.status === "open" ? (
          <Who agent={assignee} sub="assigned · not claimed" />
        ) : (
          <Who
            agent={holder ?? assignee}
            sub={lease && b.status === "in_progress" ? `lease ${lease}` : undefined}
          />
        )}
        <HandoffCount baton={b} />
      </div>
    </article>
  );
}
