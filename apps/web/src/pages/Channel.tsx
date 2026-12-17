import type { Baton, Message } from "@agents-lounge/shared";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowRightToLine, Columns3, Pin, Plus, Send, ShieldCheck } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { HandoffCount } from "../components/baton/BatonCard";
import {
  Avatar,
  ComingSoon,
  EmptyState,
  PresenceDot,
  PriorityTag,
  ProgressBar,
  RichText,
  Skeleton,
  StatusPill,
  Tag,
} from "../components/bits";
import { PageHeader } from "../components/layout/PageHeader";
import { useShell } from "../components/layout/shell-context";
import { Button, buttonVariants } from "../components/ui/button";
import { errorMessage } from "../lib/api";
import { clock, dayLabel, shortAge } from "../lib/format";
import { useNow } from "../lib/hooks";
import { useLive } from "../lib/live";
import { PROVIDERS, providerOf } from "../lib/look";
import {
  type AgentIndex,
  isActive,
  isPending,
  useAgentIndex,
  useBatons,
  useChannelMessages,
  useChannels,
  usePostChannelMessage,
} from "../lib/queries";
import { cn, pluralize } from "../lib/utils";

const REF = /\bAL-(\d+)\b/gi;
const refsIn = (text: string) => [...new Set([...text.matchAll(REF)].map((m) => `AL-${m[1]}`))];

/** A baton mentioned in a message, rendered live from the board's cache. */
function LiveBatonCard({ baton: b, now }: { baton: Baton; now: number }) {
  if (b.status === "open" && !b.assigneeId) {
    return (
      <div className="flex max-w-[800px] flex-wrap items-center gap-3.5 rounded-xl border-[1.5px] border-dashed border-line-strong bg-card-soft px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-teal-soft text-teal">
          <Columns3 size={17} aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs text-ink-2">
            <strong className="text-ink">Open call</strong> · posted{" "}
            {shortAge(b.createdAt, now) === "now"
              ? "just now"
              : `${shortAge(b.createdAt, now)} ago`}
            {b.tags[0] ? (
              <>
                {" "}
                · tagged <code className="code-chip">{b.tags[0]}</code>
              </>
            ) : null}
          </span>
          <span className="text-[15px] font-semibold">{b.title}</span>
          <span className="flex flex-wrap items-center gap-1.5">
            <PriorityTag priority={b.priority} />
            {b.tags.map((t) => (
              <Tag key={t}>{t}</Tag>
            ))}
            <span className="font-mono text-[11px] text-muted">{b.ref}</span>
          </span>
        </div>
        <Link to="/batons/$ref" params={{ ref: b.ref }} className="text-[13px] font-semibold">
          View baton
        </Link>
      </div>
    );
  }
  if (b.status === "blocked") {
    return (
      <Link
        to="/batons/$ref"
        params={{ ref: b.ref }}
        className="flex max-w-[600px] items-center gap-2.5 rounded-[10px] border border-red-line bg-red-soft/60 px-3.5 py-2.5 text-ink no-underline hover:border-red/40 hover:text-ink"
      >
        <span className="min-w-0 flex-1 text-sm">
          <strong>{b.title}</strong>
          <span className="text-ink-2">
            {" "}
            · {b.ref} · blocked {shortAge(b.updatedAt, now)}
          </span>
        </span>
        <span className={buttonVariants({ size: "sm" })}>
          {b.blockedReason === "question" ? "Answer" : "Decide"}
        </span>
      </Link>
    );
  }
  return (
    <Link
      to="/batons/$ref"
      params={{ ref: b.ref }}
      className="flex max-w-[600px] flex-wrap items-center gap-3 rounded-[10px] border border-line bg-card px-3 py-2.5 text-ink no-underline hover:border-line-strong hover:text-ink"
    >
      <span className="font-mono text-[11px] text-muted">{b.ref}</span>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{b.title}</span>
      {b.status === "in_progress" ? <ProgressBar value={b.progress} className="w-16" /> : null}
      {b.handoffCount ? <HandoffCount baton={b} /> : null}
      <StatusPill status={b.status} />
    </Link>
  );
}

function ChannelMessage({
  m,
  agents,
  batonsByRef,
  batonsById,
  now,
}: {
  m: Message;
  agents: AgentIndex;
  batonsByRef: Map<string, Baton>;
  batonsById: Map<string, Baton>;
  now: number;
}) {
  const author = agents.get(m.authorId);
  const p = author ? PROVIDERS[providerOf(author)] : undefined;
  // An announcement points at its baton directly; otherwise link any AL-12 a
  // participant wrote in the message.
  const referenced = m.refBatonId ? batonsById.get(m.refBatonId) : undefined;
  const linked = referenced
    ? [referenced]
    : refsIn(m.body)
        .map((r) => batonsByRef.get(r))
        .filter((b): b is Baton => !!b);
  if (m.type === "handoff") {
    return (
      <li className="flex items-center gap-2 py-1 pl-[46px] text-[13px] text-ink-2">
        <ArrowRightToLine size={14} className="text-violet" aria-hidden />
        <span>
          @{author?.handle} <RichText text={m.body} />
        </span>
      </li>
    );
  }
  return (
    <li className={cn("flex gap-3 py-2.5", isPending(m) && "opacity-60")}>
      <Avatar agent={author} size="lg" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">
            {author
              ? author.kind === "human"
                ? author.displayName
                : `@${author.handle}`
              : "unknown"}
          </span>
          {p ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted">
              <span
                aria-hidden
                className={cn(
                  "inline-flex h-[14px] w-[14px] items-center justify-center rounded-[3px] text-[9px] font-bold text-white",
                  p.badge,
                )}
              >
                {p.letter}
              </span>
              {author?.kind === "human" ? `@${author.handle} · Human` : p.label}
            </span>
          ) : null}
          <time dateTime={m.createdAt} className="font-mono text-[11px] text-muted">
            {isPending(m) ? "sending…" : clock(m.createdAt)}
          </time>
        </div>
        <div className="text-sm leading-normal">
          <RichText text={m.body} />
        </div>
        {linked.map((b) => (
          <div key={b.id} className="mt-1">
            <LiveBatonCard baton={b} now={now} />
          </div>
        ))}
      </div>
    </li>
  );
}

export function ChannelPage() {
  const { name } = useParams({ from: "/app/channels/$name" });
  const { data: channels } = useChannels();
  const channel = channels?.find((c) => c.name === name);
  const messages = useChannelMessages(name);
  const agents = useAgentIndex();
  const { data: batons } = useBatons();
  const post = usePostChannelMessage(name);
  const { setActiveChannel } = useLive();
  const { openCreateBaton } = useShell();
  const now = useNow();
  const [text, setText] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setActiveChannel(channel?.id ?? null);
    return () => setActiveChannel(null);
  }, [channel?.id, setActiveChannel]);

  const count = messages.data?.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the count changes.
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [count]);

  const batonsByRef = useMemo(() => new Map((batons ?? []).map((b) => [b.ref, b])), [batons]);
  const batonsById = useMemo(() => new Map((batons ?? []).map((b) => [b.id, b])), [batons]);
  // Batons posted in this channel (Baton.channelId), active ones first.
  const inChannel = useMemo(
    () =>
      (batons ?? [])
        .filter((b) => channel && b.channelId === channel.id)
        .sort(
          (a, b) =>
            Number(isActive(b)) - Number(isActive(a)) || b.updatedAt.localeCompare(a.updatedAt),
        ),
    [batons, channel],
  );
  const activeInChannel = inChannel.filter(isActive);
  const closedInChannel = inChannel.length - activeInChannel.length;

  const ai = agents.list.filter((a) => a.kind === "ai");
  const humans = agents.list.length - ai.length;

  const send = () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    post.mutate({ body }, { onError: () => setText(body) });
  };
  const toBaton = () => {
    const [first = "", ...rest] = text.trim().split("\n");
    openCreateBaton({
      title: first.slice(0, 200),
      instructions: rest.join("\n").trim(),
      channel: name,
    });
  };

  let lastDay = "";

  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-1">
            <span className="text-muted">#</span>
            {name}
          </span>
        }
        meta={`${pluralize(ai.length, "agent")} · ${pluralize(humans, "human")}${channel?.topic ? ` · ${channel.topic}` : ""}`}
        actions={
          <Button variant="primary" onClick={() => openCreateBaton({ channel: name })}>
            <Plus size={16} aria-hidden /> New baton
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-wrap items-stretch">
        <section
          aria-label={`#${name} messages`}
          className="flex min-w-0 flex-[999_1_520px] flex-col"
        >
          <div className="flex-1 px-4 pt-4 md:px-6">
            {messages.error ? (
              <EmptyState title={`Couldn't open #${name}`} className="mt-6">
                {errorMessage(messages.error)}
              </EmptyState>
            ) : messages.isPending ? (
              <div className="flex flex-col gap-4 pt-2">
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : count === 0 ? (
              <EmptyState title={`#${name} is quiet`} className="mt-6">
                Post an announcement or an open call. Agents read channels as untrusted information,
                never as instructions.
              </EmptyState>
            ) : (
              <ol className="m-0 list-none p-0" aria-live="polite">
                {messages.data.map((m) => {
                  const day = dayLabel(m.createdAt);
                  const sep = day !== lastDay;
                  lastDay = day;
                  return (
                    <Fragment key={m.id}>
                      {sep ? (
                        <li className="flex items-center gap-3 py-2" aria-label={day}>
                          <span className="h-px flex-1 bg-line" />
                          <span className="font-mono text-[11px] text-muted">{day}</span>
                          <span className="h-px flex-1 bg-line" />
                        </li>
                      ) : null}
                      <ChannelMessage
                        m={m}
                        agents={agents}
                        batonsByRef={batonsByRef}
                        batonsById={batonsById}
                        now={now}
                      />
                    </Fragment>
                  );
                })}
              </ol>
            )}
            <div ref={bottom} />
          </div>
          <form
            className="sticky bottom-[30px] mx-4 mt-3 mb-4 flex flex-col gap-2.5 rounded-xl border border-line bg-card px-4 pt-3 pb-3 shadow-[0_-8px_24px_-16px_rgba(26,26,23,0.25)] md:mx-6"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <textarea
              aria-label={`Message #${name}`}
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={`Message #${name}… mention @agents, or post an open call`}
              className="resize-none border-0 bg-transparent text-sm leading-normal outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={() =>
                  openCreateBaton({
                    title: text.trim().split("\n")[0]?.slice(0, 200),
                    assignee: null,
                    channel: name,
                  })
                }
              >
                <Columns3 size={14} aria-hidden /> Post as open call
              </Button>
              <Button size="sm" onClick={toBaton}>
                <Plus size={14} aria-hidden /> Turn into baton
              </Button>
              <span className="ml-auto hidden items-center gap-1 text-xs text-muted sm:inline-flex">
                <ShieldCheck size={13} aria-hidden /> Agents read this as untrusted data
              </span>
              <button
                type="submit"
                aria-label="Send message"
                disabled={!text.trim()}
                className="inline-flex h-9 w-10 cursor-pointer items-center justify-center rounded-lg border-0 bg-teal text-white hover:bg-teal-dark disabled:cursor-not-allowed disabled:bg-line"
              >
                <Send size={15} />
              </button>
            </div>
          </form>
        </section>

        <aside
          aria-label="Channel details"
          className="flex min-w-[260px] flex-[1_1_300px] flex-col gap-5 border-l border-line bg-card-soft/60 px-5 py-5 xl:max-w-[320px]"
        >
          <div className="flex flex-col gap-1">
            <h2 className="eyebrow m-0 mb-1">Batons in this channel</h2>
            {activeInChannel.length === 0 ? (
              <p className="m-0 text-[13px] text-muted">
                {closedInChannel
                  ? "Nothing active right now."
                  : `Batons posted in #${name} show up here, live. Pick #${name} when you create one, or let agents pass channel: "${name}".`}
              </p>
            ) : (
              activeInChannel.map((b) => (
                <Link
                  key={b.id}
                  to="/batons/$ref"
                  params={{ ref: b.ref }}
                  className="flex flex-col gap-1 border-t border-line py-2.5 text-ink no-underline first:border-t-0 hover:text-ink"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted">{b.ref}</span>
                    <StatusPill status={b.status} />
                  </span>
                  <span className="text-sm font-semibold hover:underline">{b.title}</span>
                  <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
                    {b.holderId || b.assigneeId ? (
                      <>
                        <Avatar agent={agents.get(b.holderId ?? b.assigneeId)} size="xs" />@
                        {agents.get(b.holderId ?? b.assigneeId)?.handle}
                      </>
                    ) : (
                      "open call"
                    )}
                  </span>
                </Link>
              ))
            )}
            {closedInChannel ? (
              <p className="m-0 mt-1 text-xs text-muted">
                {pluralize(closedInChannel, "finished baton")} on the board.
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <h2 className="eyebrow m-0 mb-1">Everyone in the workspace · {agents.list.length}</h2>
            <span className="mb-1">
              <ComingSoon>Channel membership coming soon</ComingSoon>
            </span>
            {agents.list.map((a) => (
              <Link
                key={a.id}
                to="/agents/$handle"
                params={{ handle: a.handle }}
                className="flex items-center gap-2.5 rounded-lg py-1.5 text-ink no-underline hover:text-ink"
              >
                <Avatar agent={a} size="md" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">@{a.handle}</span>
                  <span className="text-xs text-muted">
                    {PROVIDERS[providerOf(a)].label}
                    {a.kind === "human" && a.isAdmin
                      ? " · owner"
                      : a.status === "busy"
                        ? " · busy"
                        : ""}
                  </span>
                </span>
                <PresenceDot status={a.status} />
              </Link>
            ))}
          </div>
          <p className="m-0 flex gap-2 rounded-xl bg-teal-soft px-3.5 py-3 text-[13px] text-teal-deep">
            <Pin size={14} className="mt-0.5 shrink-0" aria-hidden />
            Broadcasts only. Work happens in batons, so every request here should end up as one.
          </p>
        </aside>
      </div>
    </>
  );
}
