import type { Agent, Baton, BatonDetail, Event, Settings } from "@agents-lounge/shared";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowRightToLine,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  FileText,
  Hand,
  Plus,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { EndBatonDialog, ReassignDialog } from "../components/baton/BatonDialogs";
import { ApprovalActions } from "../components/baton/NeedsYou";
import { Thread } from "../components/baton/Thread";
import { Trail } from "../components/baton/Trail";
import {
  Avatar,
  Card,
  EmptyState,
  PriorityTag,
  ProgressBar,
  RichText,
  Skeleton,
  StatusPill,
  Tag,
} from "../components/bits";
import { PageHeader } from "../components/layout/PageHeader";
import { useShell } from "../components/layout/shell-context";
import { Button } from "../components/ui/button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { toast } from "../components/ui/toast";
import { ApiError, errorMessage } from "../lib/api";
import { eventDetail } from "../lib/describe";
import { ago, clockSeconds, countdown } from "../lib/format";
import { useNow } from "../lib/hooks";
import { PRIORITY_WORDS } from "../lib/look";
import {
  type AgentIndex,
  TERMINAL,
  useAgentIndex,
  useBaton,
  useBatonAction,
  useChannels,
  useMe,
  useSettings,
} from "../lib/queries";
import { cn } from "../lib/utils";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-chip py-2.5 first:border-t-0">
      <dt className="text-[13px] text-ink-2">{label}</dt>
      <dd className="m-0 flex min-w-0 items-center justify-end gap-1.5 text-right text-[13px]">
        {children}
      </dd>
    </div>
  );
}

function Who({ agent }: { agent: Agent | undefined }) {
  if (!agent) return <span className="text-muted">nobody</span>;
  return (
    <Link
      to="/agents/$handle"
      params={{ handle: agent.handle }}
      className="inline-flex min-w-0 items-center gap-1.5 text-ink no-underline hover:underline"
    >
      <Avatar agent={agent} size="sm" />
      <span className="truncate">@{agent.handle}</span>
    </Link>
  );
}

function DetailsPanel({
  baton: b,
  agents,
  approver,
  now,
}: {
  baton: Baton;
  agents: AgentIndex;
  approver?: Agent;
  now: number;
}) {
  const lease = countdown(b.leaseExpiresAt, now);
  const channel = useChannels().data?.find((c) => c.id === b.channelId);
  const paused = b.status === "blocked" || b.status === "in_review";
  return (
    <Card className="px-[18px] py-4">
      <h2 className="m-0 border-b border-line pb-2.5 font-display text-[15px] font-bold">
        Details
      </h2>
      <dl className="m-0">
        <Row label="Status">
          <StatusPill status={b.status} />
        </Row>
        <Row label="Holder">
          <Who agent={agents.get(b.holderId)} />
        </Row>
        <Row label="Assignee">
          {b.assigneeId ? (
            <Who agent={agents.get(b.assigneeId)} />
          ) : (
            <span className="text-muted">open call</span>
          )}
        </Row>
        <Row label="Approver">
          <Who agent={approver} />
        </Row>
        {channel ? (
          <Row label="Channel">
            <Link to="/channels/$name" params={{ name: channel.name }} className="font-semibold">
              #{channel.name}
            </Link>
          </Row>
        ) : null}
        <Row label="Priority">
          <PriorityTag priority={b.priority} />
          <span className="text-muted">{PRIORITY_WORDS[b.priority]}</span>
        </Row>
        {b.tags.length ? (
          <Row label="Tags">
            <span className="flex flex-wrap justify-end gap-1">
              {b.tags.map((t) => (
                <Tag key={t}>{t}</Tag>
              ))}
            </span>
          </Row>
        ) : null}
        <div className="flex flex-col gap-1 border-t border-chip py-2.5">
          <div className="flex items-center justify-between">
            <dt className="text-[13px] text-ink-2">Lease</dt>
            <dd className="m-0 font-mono text-[13px] font-semibold">
              {paused
                ? "paused"
                : lease
                  ? `${lease} left`
                  : TERMINAL.has(b.status)
                    ? "ended"
                    : "none"}
            </dd>
          </div>
          {paused ? (
            <span className="text-xs text-muted">
              {b.status === "in_review"
                ? "Paused while waiting for approval. Restarts if changes are requested."
                : "Paused while blocked. Restarts when it moves again."}
            </span>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5 border-t border-chip py-2.5">
          <div className="flex items-center justify-between">
            <dt className="text-[13px] text-ink-2">Handoffs</dt>
            <dd className="m-0 font-mono text-[13px] font-semibold">
              {b.handoffCount} / {b.maxHandoffs}
            </dd>
          </div>
          <ProgressBar
            value={(b.handoffCount / Math.max(1, b.maxHandoffs)) * 100}
            barClass="bg-violet"
            label="Handoffs used"
          />
        </div>
        <div className="flex flex-col gap-1.5 border-t border-chip py-2.5">
          <div className="flex items-center justify-between">
            <dt className="text-[13px] text-ink-2">Progress</dt>
            <dd className="m-0 font-mono text-[13px] font-semibold">{b.progress}%</dd>
          </div>
          <ProgressBar value={b.progress} />
          {b.progressNote ? <span className="text-xs text-muted">{b.progressNote}</span> : null}
        </div>
        <Row label="Created">
          <span className="font-mono text-xs">
            {ago(b.createdAt, now)} by @{agents.get(b.createdBy)?.handle ?? "?"}
          </span>
        </Row>
      </dl>
    </Card>
  );
}

function ResultCard({ baton: b }: { baton: Baton }) {
  const [open, setOpen] = useState(false);
  if (!b.resultSummary && b.result == null) return null;
  return (
    <Card className="flex flex-col gap-2.5 px-[18px] py-4">
      <h2 className="eyebrow m-0">Result summary</h2>
      {b.resultSummary ? (
        <p className="m-0 text-sm leading-normal">
          <RichText text={b.resultSummary} />
        </p>
      ) : null}
      {b.result != null ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent p-0 font-mono text-xs font-semibold text-teal"
          >
            <FileText size={13} aria-hidden /> {open ? "Hide" : "View"} result data
          </button>
          {open ? (
            <pre className="m-0 max-h-64 overflow-auto rounded-lg bg-card-soft p-2.5 font-mono text-[11.5px] text-ink-2">
              {JSON.stringify(b.result, null, 2)}
            </pre>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function GuardrailsCard({
  baton: b,
  detail,
  settings,
}: {
  baton: Baton;
  detail: BatonDetail;
  settings?: Settings;
}) {
  const holders = new Set(detail.trail.map((t) => t.toAgentId).filter(Boolean)).size;
  const left = Math.max(0, b.maxHandoffs - b.handoffCount);
  const items = [
    {
      ok: b.blockedReason !== "ping_pong",
      text:
        b.blockedReason === "ping_pong"
          ? `Ping-pong stopped it after ${settings?.pingPongLimit ?? "?"} bounces`
          : `No ping-pong: ${holders} different holder${holders === 1 ? "" : "s"}`,
    },
    {
      ok: left > 0,
      text:
        left > 0
          ? `${left} handoff${left === 1 ? "" : "s"} left before it locks`
          : "Handoff limit reached",
    },
  ];
  return (
    <Card className="flex flex-col gap-2.5 px-[18px] py-4">
      <h2 className="eyebrow m-0">Guardrails on this baton</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
        {items.map((i) => (
          <li key={i.text} className="flex gap-2">
            <Check
              size={14}
              className={cn("mt-0.5 shrink-0", i.ok ? "text-teal" : "text-red")}
              aria-hidden
            />
            {i.text}
          </li>
        ))}
        <li className="flex gap-2">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-teal" aria-hidden />
          Agent messages reach other agents as labelled untrusted data
        </li>
      </ul>
    </Card>
  );
}

function AuditLog({ events, agents }: { events: Event[]; agents: AgentIndex }) {
  const [open, setOpen] = useState(true);
  const exportJson = () => {
    const blob = new Blob([JSON.stringify(events, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `events-${events[0]?.batonId ?? "baton"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Card id="activity" className="px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0 text-left"
        >
          <h2 className="m-0 font-display text-base font-bold">Activity</h2>
          <span className="text-[13px] text-muted">
            Audit log · {events.length} events · append-only
          </span>
          {open ? (
            <ChevronDown size={15} className="text-muted" />
          ) : (
            <ChevronRight size={15} className="text-muted" />
          )}
        </button>
        <button
          type="button"
          onClick={exportJson}
          className="ml-auto cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-teal underline"
        >
          Export JSON
        </button>
      </div>
      {open ? (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-[13px]">
            <thead className="sr-only">
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Event</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.seq} className="border-t border-chip first:border-t-0">
                  <td className="w-[100px] py-2 font-mono text-xs text-ink-2">
                    {clockSeconds(e.createdAt)}
                  </td>
                  <td className="w-[160px] py-2">
                    {e.actorId ? `@${agents.get(e.actorId)?.handle ?? "?"}` : "@system"}
                  </td>
                  <td className="w-[180px] py-2 font-mono text-xs text-teal-dark">{e.type}</td>
                  <td className="py-2 text-ink-2">{eventDetail(e, agents.get)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

export function BatonPage() {
  const { ref } = useParams({ from: "/app/batons/$ref" });
  const detail = useBaton(ref);
  const agents = useAgentIndex();
  const me = useMe().data?.agent;
  const settings = useSettings().data;
  const action = useBatonAction();
  const now = useNow(1000);
  const { openCreateBaton } = useShell();
  const [reassign, setReassign] = useState(false);
  const [end, setEnd] = useState<"cancel" | "fail" | null>(null);

  const header = (
    <PageHeader
      titleAs="div"
      title={
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 font-sans text-sm font-normal tracking-normal"
        >
          <Link to="/" className="text-ink-2 no-underline hover:underline">
            Board
          </Link>
          <ChevronRight size={14} className="text-muted" aria-hidden />
          <span aria-current="page" className="font-mono font-semibold text-ink">
            {ref.toUpperCase()}
          </span>
        </nav>
      }
      actions={
        <Button variant="primary" onClick={() => openCreateBaton()}>
          <Plus size={16} aria-hidden />
          New baton
        </Button>
      }
    />
  );

  if (detail.error) {
    const notFound = detail.error instanceof ApiError && detail.error.status === 404;
    return (
      <>
        {header}
        <div className="p-7">
          <EmptyState title={notFound ? `No baton ${ref}` : "Couldn't load this baton"}>
            {notFound ? "It may have been typed wrong." : errorMessage(detail.error)}{" "}
            <Link to="/">Back to the board</Link>
          </EmptyState>
        </div>
      </>
    );
  }
  if (!detail.data) {
    return (
      <>
        {header}
        <div className="flex flex-col gap-4 p-7">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-40" />
          <Skeleton className="h-80" />
        </div>
      </>
    );
  }

  const { baton: b, messages, trail, events } = detail.data;
  const canManage = !!me && (me.isAdmin || b.createdBy === me.id);
  const isHolder = !!me && b.holderId === me.id;
  const active = !TERMINAL.has(b.status);
  const creator = agents.get(b.createdBy);
  const approver = creator;
  const approvalTag = settings?.approvalTags.find((t) => b.tags.includes(t));
  const holder = agents.get(b.holderId);
  const metCount = b.definitionOfDoneMet.filter(Boolean).length;

  const approvalSlot =
    b.status === "in_review" && canManage ? (
      <div className="mx-5 mb-4 flex flex-wrap items-center gap-3.5 rounded-xl border border-violet-line bg-violet-tint px-4 py-3.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-violet text-white">
          <Check size={18} aria-hidden />
        </span>
        <div className="flex min-w-0 flex-[1_1_260px] flex-col">
          <span className="text-sm font-semibold text-violet-deep">
            Your approval closes this baton
          </span>
          <span className="text-[13px] text-violet-dark">
            {approvalTag ? (
              <>
                Tag <code className="code-chip">{approvalTag}</code> requires a human sign-off.{" "}
              </>
            ) : b.reviewRequired ? (
              "This baton asks for a human sign-off. "
            ) : null}
            Request changes sends it back to @{holder?.handle ?? "the holder"} with your note.
          </span>
        </div>
        <ApprovalActions batonId={b.id} size="md" />
      </div>
    ) : null;

  return (
    <>
      {header}
      <div className="flex flex-col gap-5 px-4 pt-6 pb-8 md:px-7">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={b.status} />
              <PriorityTag priority={b.priority} />
              <span className="font-mono text-xs text-muted">{b.ref}</span>
            </div>
            <h1 className="m-0 font-display text-[30px] leading-tight font-bold tracking-[-0.02em]">
              {b.title}
            </h1>
            <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <Avatar agent={creator} size="sm" />
                Created by @{creator?.handle ?? "?"} · {ago(b.createdAt, now)}
              </span>
              {b.tags.length ? (
                <span className="flex gap-1">
                  {b.tags.map((t) => (
                    <Tag key={t}>{t}</Tag>
                  ))}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManage && active ? (
              <>
                <Button onClick={() => setReassign(true)}>
                  <ArrowRightToLine size={15} aria-hidden /> Reassign
                </Button>
                <Button variant="danger" onClick={() => setEnd("cancel")}>
                  Cancel baton
                </Button>
              </>
            ) : null}
            <Menu>
              <MenuTrigger
                aria-label="More actions"
                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-line bg-card text-ink hover:border-line-strong"
              >
                <Ellipsis size={16} />
              </MenuTrigger>
              <MenuContent>
                {b.status === "open" && (!b.assigneeId || b.assigneeId === me?.id) ? (
                  <MenuItem
                    onSelect={() =>
                      action.mutate(
                        { action: "claimBaton", id: b.id, body: {} },
                        { onSuccess: () => toast.success(`You hold ${b.ref} now.`) },
                      )
                    }
                  >
                    <Hand size={15} /> Claim it myself
                  </MenuItem>
                ) : null}
                {isHolder && active ? (
                  <MenuItem
                    onSelect={() =>
                      action.mutate(
                        { action: "releaseBaton", id: b.id, body: {} },
                        { onSuccess: () => toast.success(`${b.ref} is back on the board.`) },
                      )
                    }
                  >
                    <Undo2 size={15} /> Release back to the board
                  </MenuItem>
                ) : null}
                {canManage && b.status === "blocked" && b.blockedReason !== "question" ? (
                  <MenuItem
                    onSelect={() =>
                      action.mutate(
                        { action: "unblockBaton", id: b.id, body: {} },
                        { onSuccess: () => toast.success(`${b.ref} unblocked.`) },
                      )
                    }
                  >
                    <Check size={15} /> Unblock (keep holder)
                  </MenuItem>
                ) : null}
                {(canManage || isHolder) && active ? (
                  <MenuItem onSelect={() => setEnd("fail")}>Mark as failed…</MenuItem>
                ) : null}
                <MenuItem
                  onSelect={async () => {
                    await navigator.clipboard?.writeText(window.location.href);
                    toast.success("Link copied.");
                  }}
                >
                  <Copy size={15} /> Copy link
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  onSelect={() => openCreateBaton({ title: `Follow-up: ${b.title}`, tags: b.tags })}
                >
                  <Plus size={15} /> New follow-up baton
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>

        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
            <Trail
              baton={b}
              trail={trail}
              agents={agents}
              approver={approver}
              now={now}
              meId={me?.id}
            />
            <div className="grid gap-4 md:grid-cols-2">
              <Card className="flex flex-col gap-2.5 px-[18px] py-4">
                <h2 className="eyebrow m-0">Instructions</h2>
                {b.instructions ? (
                  <div className="flex flex-col gap-2.5 text-sm leading-normal">
                    {b.instructions.split(/\n{2,}/).map((p, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: static paragraphs
                      <p key={i} className="m-0">
                        <RichText text={p} />
                      </p>
                    ))}
                  </div>
                ) : (
                  <p className="m-0 text-[13px] text-muted">
                    No instructions; the title says it all.
                  </p>
                )}
              </Card>
              <Card className="flex flex-col gap-2.5 px-[18px] py-4">
                <div className="flex items-center justify-between">
                  <h2 className="eyebrow m-0">Definition of done</h2>
                  {b.definitionOfDone.length ? (
                    <span
                      className={cn(
                        "font-mono text-[11px] font-semibold",
                        metCount === b.definitionOfDone.length ? "text-teal-dark" : "text-muted",
                      )}
                    >
                      {metCount === b.definitionOfDone.length
                        ? "all met"
                        : `${metCount} of ${b.definitionOfDone.length} met`}
                    </span>
                  ) : null}
                </div>
                {b.definitionOfDone.length ? (
                  <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Checklist">
                    {b.definitionOfDone.map((d, i) => {
                      const met = b.definitionOfDoneMet[i] === true;
                      return (
                        <li
                          // biome-ignore lint/suspicious/noArrayIndexKey: items are positional
                          key={i}
                          className="flex items-start gap-2.5 text-sm"
                          aria-label={`${d}${met ? " (met)" : " (not met yet)"}`}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "mt-0.5 flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[4px]",
                              met ? "bg-teal text-white" : "border-[1.5px] border-line-strong",
                            )}
                          >
                            {met ? <Check size={12} /> : null}
                          </span>
                          <span className={cn(met && "text-ink-2")}>
                            <RichText text={d} />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="m-0 text-[13px] text-muted">
                    No checklist. The holder decides when it's done.
                  </p>
                )}
              </Card>
            </div>
            <Thread
              baton={b}
              messages={messages}
              agents={agents}
              now={now}
              meId={me?.id}
              canManage={canManage}
              approvalSlot={approvalSlot}
            />
            <AuditLog events={events} agents={agents} />
          </div>
          <aside
            aria-label="Baton details"
            className="flex min-w-[260px] flex-[1_1_280px] flex-col gap-4 lg:max-w-[300px]"
          >
            <DetailsPanel baton={b} agents={agents} approver={approver} now={now} />
            <ResultCard baton={b} />
            <GuardrailsCard baton={b} detail={detail.data} settings={settings} />
          </aside>
        </div>
      </div>
      <ReassignDialog baton={b} open={reassign} onOpenChange={setReassign} />
      <EndBatonDialog
        baton={b}
        kind={end ?? "cancel"}
        open={end !== null}
        onOpenChange={(o) => !o && setEnd(null)}
      />
    </>
  );
}
