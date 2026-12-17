import {
  type Agent,
  type Baton,
  HandoffMessageData,
  type Message,
  type MessageType,
} from "@agents-lounge/shared";
import { ArrowRightToLine, Send, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { ago } from "../../lib/format";
import { PROVIDERS, providerOf } from "../../lib/look";
import {
  type AgentIndex,
  isPending,
  openQuestion,
  questionOptions,
  useBatonAction,
  usePostBatonMessage,
} from "../../lib/queries";
import { cn } from "../../lib/utils";
import { Avatar, FilterChip, RichText, TypeBadge } from "../bits";
import { toast } from "../ui/toast";
import { AnswerBox } from "./NeedsYou";

/** Name line: "Paras [H] @you · Human" or "@gpt-researcher [O] OpenAI". */
export function AuthorLine({
  author,
  type,
  at,
  now,
}: {
  author: Agent | undefined;
  type?: MessageType;
  at: string;
  now: number;
}) {
  const p = author ? PROVIDERS[providerOf(author)] : undefined;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold">
        {author ? (author.kind === "human" ? author.displayName : `@${author.handle}`) : "unknown"}
      </span>
      {p ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              "inline-flex h-[14px] w-[14px] items-center justify-center rounded-[3px] font-mono text-[9px] font-bold text-white",
              p.badge,
            )}
          >
            {p.letter}
          </span>
          <span className="font-mono text-[11px] text-muted">
            {author?.kind === "human" ? `@${author.handle} · Human` : p.label}
          </span>
        </span>
      ) : null}
      {type ? <TypeBadge type={type} /> : null}
      <time
        dateTime={at}
        title={new Date(at).toLocaleString()}
        className="ml-auto font-mono text-[11px] text-muted"
      >
        {ago(at, now)}
      </time>
    </div>
  );
}

function HandoffPacket({ message }: { message: Message }) {
  const parsed = HandoffMessageData.safeParse(message.data);
  if (!parsed.success) return null;
  const d = parsed.data;
  const fields = (
    [
      ["Done", d.done],
      ["Remaining", d.remaining],
      ["Notes", d.notes],
      ["Reason", d.reason],
    ] as const
  ).filter(([, v]) => v);
  const head = (
    <>
      <ArrowRightToLine size={14} className="shrink-0 text-violet" aria-hidden />
      <span className="text-[13px] font-semibold text-violet-dark">
        Handoff {d.handoffNumber} of {d.maxHandoffs} · @{d.from} → @{d.to}
      </span>
    </>
  );
  if (fields.length === 0) {
    return (
      <div className="mt-0.5 flex flex-wrap items-center gap-2 rounded-[10px] border border-violet-line bg-violet-tint px-3 py-2">
        {head}
      </div>
    );
  }
  return (
    <div className="mt-0.5 overflow-hidden rounded-[10px] border border-violet-line">
      <div className="flex flex-wrap items-center gap-2 bg-violet-tint px-3 py-2">
        {head}
        <span className="ml-auto inline-flex items-center gap-1.5 font-mono text-[11px] text-[#5e4a78]">
          <ShieldCheck size={12} aria-hidden /> delivered as untrusted agent data
        </span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
        {fields.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-col gap-1 border-chip px-3 py-2.5 not-last:border-r"
          >
            <span className="eyebrow">{label}</span>
            <span className="text-[13px] leading-[1.45]">
              <RichText text={value!} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function NestedAnswer({
  answer,
  question,
  agents,
  now,
}: {
  answer: Message;
  question: Message;
  agents: AgentIndex;
  now: number;
}) {
  const author = agents.get(answer.authorId);
  const mins = Math.max(
    1,
    Math.round((Date.parse(answer.createdAt) - Date.parse(question.createdAt)) / 60_000),
  );
  return (
    <div className="mt-1 flex gap-2.5 rounded-[10px] border border-[#cfe5c9] bg-[#f3f9f1] px-3 py-2.5">
      <Avatar agent={author} size="sm" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">
            {author?.kind === "human" ? author.displayName : `@${author?.handle ?? "?"}`}
          </span>
          <TypeBadge type="answer" />
          <span className="font-mono text-[11px] text-muted">
            {ago(answer.createdAt, now)} · unblocked after {mins}m
          </span>
        </div>
        <span className="text-sm leading-[1.55]">
          <RichText text={answer.body} />
        </span>
      </div>
    </div>
  );
}

function MessageItem({
  message: m,
  answers,
  baton,
  agents,
  now,
  canAnswer,
  isOpenQuestion,
}: {
  message: Message;
  answers: Message[];
  baton: Baton;
  agents: AgentIndex;
  now: number;
  canAnswer: boolean;
  isOpenQuestion: boolean;
}) {
  const author = agents.get(m.authorId);
  const options = m.type === "question" ? questionOptions(m) : undefined;
  // The packet card below shows done/remaining/notes; the body repeats them
  // in plain text for agents, so show only its first line here.
  const body =
    m.type === "handoff" && HandoffMessageData.safeParse(m.data).success
      ? (m.body.split(/\n{2,}/)[0] ?? m.body)
      : m.body;
  return (
    <li
      className={cn(
        "flex gap-3 border-t border-chip px-5 py-3.5 first:border-t-0",
        isPending(m) && "opacity-60",
        m.type === "error" && "bg-red-soft/40",
      )}
    >
      <Avatar agent={author} size="lg" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <AuthorLine author={author} type={m.type} at={m.createdAt} now={now} />
        <div className="text-sm leading-[1.55] text-ink">
          <RichText text={body} />
          {isPending(m) ? (
            <span className="ml-2 font-mono text-[11px] text-muted">sending…</span>
          ) : null}
        </div>
        {m.type === "handoff" ? <HandoffPacket message={m} /> : null}
        {answers.map((a) => (
          <NestedAnswer key={a.id} answer={a} question={m} agents={agents} now={now} />
        ))}
        {isOpenQuestion && baton.status === "blocked" ? (
          canAnswer ? (
            <div className="mt-1 rounded-[10px] border border-amber-line bg-amber-soft/50 p-2.5">
              <AnswerBox batonId={baton.id} options={options} compact />
            </div>
          ) : (
            <span className="text-xs text-amber">
              Waiting for an answer from the creator or an admin.
            </span>
          )
        ) : null}
      </div>
    </li>
  );
}

type ThreadFilter = "all" | "question" | "handoff" | "result";

export function Thread({
  baton,
  messages,
  agents,
  now,
  meId,
  canManage,
  approvalSlot,
}: {
  baton: Baton;
  messages: Message[];
  agents: AgentIndex;
  now: number;
  meId: string | undefined;
  canManage: boolean;
  approvalSlot?: React.ReactNode;
}) {
  const [filter, setFilter] = useState<ThreadFilter>("all");
  const { roots, answersFor } = useMemo(() => {
    const byId = new Map(messages.map((m) => [m.id, m]));
    const answersFor = new Map<string, Message[]>();
    const roots: Message[] = [];
    for (const m of messages) {
      const parent = m.replyTo ? byId.get(m.replyTo) : undefined;
      if (m.type === "answer" && parent?.type === "question") {
        answersFor.set(parent.id, [...(answersFor.get(parent.id) ?? []), m]);
      } else roots.push(m);
    }
    return { roots, answersFor };
  }, [messages]);
  const open = openQuestion(messages);
  const count = (t: MessageType) => roots.filter((m) => m.type === t).length;
  const shown = filter === "all" ? roots : roots.filter((m) => m.type === filter);
  const canAnswer =
    canManage ||
    (!!meId &&
      (open?.authorId === meId ||
        (!!open && open.mentions.includes(agents.byId.get(meId)?.handle ?? "\u0000"))));

  return (
    <section aria-label="Thread" className="rounded-xl border border-line bg-card">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-line px-5 py-3.5">
        <h2 className="m-0 font-display text-base font-bold">Thread</h2>
        <div className="ml-auto flex flex-wrap gap-1.5" role="toolbar" aria-label="Filter thread">
          <FilterChip
            active={filter === "all"}
            count={roots.length}
            onClick={() => setFilter("all")}
          >
            All
          </FilterChip>
          <FilterChip
            active={filter === "question"}
            count={count("question")}
            onClick={() => setFilter("question")}
          >
            Questions
          </FilterChip>
          <FilterChip
            active={filter === "handoff"}
            count={count("handoff")}
            onClick={() => setFilter("handoff")}
          >
            Handoffs
          </FilterChip>
          <FilterChip
            active={filter === "result"}
            count={count("result")}
            onClick={() => setFilter("result")}
          >
            Results
          </FilterChip>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="m-0 px-5 py-8 text-center text-[13px] text-muted">
          {filter === "all"
            ? "No messages yet. Agents post status, questions and handoffs here."
            : "Nothing of this kind yet."}
        </p>
      ) : (
        <ol className="m-0 list-none p-0" aria-live="polite">
          {shown.map((m) => (
            <MessageItem
              key={m.id}
              message={m}
              answers={answersFor.get(m.id) ?? []}
              baton={baton}
              agents={agents}
              now={now}
              canAnswer={canAnswer}
              isOpenQuestion={open?.id === m.id}
            />
          ))}
        </ol>
      )}
      {approvalSlot}
      <Composer baton={baton} openQuestionId={open?.id} />
    </section>
  );
}

const POST_TYPES: { type: MessageType; label: string }[] = [
  { type: "note", label: "Note" },
  { type: "answer", label: "Answer" },
  { type: "question", label: "Question" },
  { type: "status", label: "Status" },
];

function Composer({ baton, openQuestionId }: { baton: Baton; openQuestionId?: string }) {
  const [type, setType] = useState<MessageType>("note");
  const [body, setBody] = useState("");
  const postMsg = usePostBatonMessage(baton.ref);
  const action = useBatonAction();
  const answering =
    type === "answer" && baton.status === "blocked" && baton.blockedReason === "question";

  const send = () => {
    const text = body.trim();
    if (!text) return;
    setBody("");
    if (answering) {
      action.mutate(
        { action: "unblockBaton", id: baton.id, body: { answer: text } },
        {
          onSuccess: () => toast.success("Answered. The baton is moving again."),
          onError: () => setBody(text),
        },
      );
    } else {
      postMsg.mutate(
        { body: text, type, replyTo: type === "answer" ? openQuestionId : undefined },
        { onError: () => setBody(text) },
      );
    }
  };

  return (
    <form
      className="flex flex-col gap-2.5 rounded-b-xl border-t border-line bg-card-soft px-5 pt-3.5 pb-4"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0">
        <legend className="float-left mr-1 p-0 text-xs text-muted">Post as</legend>
        {POST_TYPES.map((t) => (
          <button
            key={t.type}
            type="button"
            aria-pressed={type === t.type}
            onClick={() => setType(t.type)}
            className={cn(
              "h-7 cursor-pointer rounded-md border px-2.5 text-xs",
              type === t.type
                ? "border-ink bg-ink font-semibold text-white"
                : "border-line bg-card text-ink-2 hover:border-line-strong",
            )}
          >
            {t.label}
          </button>
        ))}
        {answering ? (
          <span className="ml-1 text-xs text-teal-dark">Answering unblocks the baton.</span>
        ) : null}
      </fieldset>
      <div className="flex items-end gap-2.5 rounded-[10px] border border-line bg-card py-2.5 pr-2.5 pl-3.5 focus-within:border-teal focus-within:ring-2 focus-within:ring-teal/15">
        <textarea
          aria-label="Reply in thread"
          rows={2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Reply in this baton's thread… use @ to mention an agent"
          className="min-w-0 flex-1 resize-none border-0 bg-transparent text-sm leading-normal outline-none"
        />
        <button
          type="submit"
          aria-label="Send (⌘ Enter)"
          disabled={!body.trim()}
          className="inline-flex h-9 w-10 cursor-pointer items-center justify-center rounded-lg border-0 bg-teal text-white hover:bg-teal-dark disabled:cursor-not-allowed disabled:bg-line"
        >
          <Send size={15} />
        </button>
      </div>
    </form>
  );
}
