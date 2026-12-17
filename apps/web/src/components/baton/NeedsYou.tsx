import { Link } from "@tanstack/react-router";
import { Check, CircleQuestionMark, FileText, Send, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { ago, shortAge } from "../../lib/format";
import {
  type NeedsYouItem,
  openQuestion,
  questionOptions,
  useAgentIndex,
  useBaton,
  useBatonAction,
} from "../../lib/queries";
import { cn } from "../../lib/utils";
import { Avatar, RichText } from "../bits";
import { Button, buttonVariants } from "../ui/button";
import { Textarea } from "../ui/field";
import { toast } from "../ui/toast";

const pill =
  "inline-flex items-center gap-[5px] whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] leading-[18px] font-semibold";

/** Inline answer box used by question cards (here and in the baton thread). */
export function AnswerBox({
  batonId,
  options,
  compact,
}: {
  batonId: string;
  options?: string[];
  compact?: boolean;
}) {
  const [text, setText] = useState("");
  const action = useBatonAction();
  const send = (answer: string) => {
    if (!answer.trim()) return;
    action.mutate(
      { action: "unblockBaton", id: batonId, body: { answer: answer.trim() } },
      {
        onSuccess: () => {
          setText("");
          toast.success("Answered. The baton is moving again.");
        },
      },
    );
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        send(text);
      }}
    >
      {options?.map((o) => (
        <Button key={o} size="sm" disabled={action.isPending} onClick={() => send(o)}>
          {o}
        </Button>
      ))}
      <label
        className={cn(
          "flex h-8 min-w-[180px] flex-1 items-center rounded-lg border border-line bg-card pr-1 pl-2.5 focus-within:border-teal",
          compact && "min-w-[140px]",
        )}
      >
        <input
          aria-label="Write an answer"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={options?.length ? "Or write an answer…" : "Write an answer…"}
          className="min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none"
        />
        <button
          type="submit"
          aria-label="Send answer"
          disabled={!text.trim() || action.isPending}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border-0 bg-teal text-white disabled:cursor-not-allowed disabled:bg-line"
        >
          <Send size={12} />
        </button>
      </label>
    </form>
  );
}

/** Approve / request-changes pair, shared by the strip and the baton page. */
export function ApprovalActions({ batonId, size = "sm" }: { batonId: string; size?: "sm" | "md" }) {
  const action = useBatonAction();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  if (asking) {
    return (
      <form
        className="flex w-full flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!note.trim()) return;
          action.mutate(
            { action: "requestChangesBaton", id: batonId, body: { note: note.trim() } },
            {
              onSuccess: () => {
                setAsking(false);
                setNote("");
                toast.success("Sent back to the holder with your note.");
              },
            },
          );
        }}
      >
        <Textarea
          aria-label="What should change?"
          autoFocus
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What should change? The holder gets this note."
        />
        <div className="flex gap-2">
          <Button
            size={size}
            type="submit"
            variant="dark"
            disabled={!note.trim() || action.isPending}
          >
            Send back
          </Button>
          <Button size={size} onClick={() => setAsking(false)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }
  return (
    <>
      <Button
        size={size}
        variant="primary"
        disabled={action.isPending}
        onClick={() =>
          action.mutate(
            { action: "approveBaton", id: batonId, body: {} },
            { onSuccess: () => toast.success("Approved. The baton is done.") },
          )
        }
      >
        <Check size={15} aria-hidden />
        {size === "md" ? "Approve & mark done" : "Approve"}
      </Button>
      <Button size={size} onClick={() => setAsking(true)}>
        Request changes
      </Button>
    </>
  );
}

function QuestionCard({ item, now }: { item: NeedsYouItem; now: number }) {
  const b = item.baton;
  const detail = useBaton(b.ref);
  const agents = useAgentIndex();
  const q = detail.data ? openQuestion(detail.data.messages) : undefined;
  const asker = agents.get(q?.authorId ?? b.holderId);
  const options = questionOptions(q);
  return (
    <article className="flex min-w-0 flex-[1_1_360px] flex-col gap-3 rounded-xl border border-red-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(pill, "bg-red-soft text-red-dark")}>
          <CircleQuestionMark size={13} aria-hidden />
          Question · blocks the baton
        </span>
        <span className="font-mono text-[11px] text-muted">
          {b.ref} · waiting {shortAge(q?.createdAt ?? b.updatedAt, now)}
        </span>
        <Link
          to="/batons/$ref"
          params={{ ref: b.ref }}
          className="ml-auto text-[13px] font-semibold"
        >
          Open baton
        </Link>
      </div>
      <div className="flex gap-2.5">
        <Avatar agent={asker} size="md" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[12.5px] text-muted">
            <strong className="text-ink">@{asker?.handle ?? "agent"}</strong> on{" "}
            <strong className="text-ink">{b.title}</strong>
          </span>
          <span className="text-[15px] leading-[1.4] font-medium">
            {q ? (
              <RichText text={q.body} />
            ) : detail.isPending ? (
              "Loading the question…"
            ) : (
              "Waiting on an answer."
            )}
          </span>
        </div>
      </div>
      <AnswerBox batonId={b.id} options={options} />
    </article>
  );
}

function ApprovalCard({ item, now }: { item: NeedsYouItem; now: number }) {
  const b = item.baton;
  const agents = useAgentIndex();
  const holder = agents.get(b.holderId ?? b.assigneeId);
  return (
    <article className="flex min-w-0 flex-[1_1_360px] flex-col gap-3 rounded-xl border border-violet-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(pill, "bg-violet-soft text-violet-dark")}>
          <Check size={13} aria-hidden />
          Approval · result submitted
        </span>
        <span className="font-mono text-[11px] text-muted">
          {b.ref} · {ago(b.updatedAt, now)}
        </span>
        <Link
          to="/batons/$ref"
          params={{ ref: b.ref }}
          className="ml-auto text-[13px] font-semibold"
        >
          Open baton
        </Link>
      </div>
      <div className="flex gap-2.5">
        <Avatar agent={holder} size="md" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[12.5px] text-muted">
            <strong className="text-ink">@{holder?.handle ?? "agent"}</strong> on{" "}
            <strong className="text-ink">{b.title}</strong>
          </span>
          <span className="line-clamp-3 text-[15px] leading-[1.4] font-medium">
            {b.resultSummary ? (
              <RichText text={b.resultSummary} />
            ) : (
              "Result submitted for your review."
            )}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ApprovalActions batonId={b.id} />
        {b.result ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted">
            <FileText size={13} aria-hidden /> result attached
          </span>
        ) : null}
      </div>
    </article>
  );
}

function GuardrailCard({ item, now }: { item: NeedsYouItem; now: number }) {
  const b = item.baton;
  const action = useBatonAction();
  const agents = useAgentIndex();
  const holder = agents.get(b.holderId);
  const pingPong = b.blockedReason === "ping_pong";
  return (
    <article className="flex min-w-0 flex-[1_1_360px] flex-col gap-3 rounded-xl border border-amber-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(pill, "bg-amber-soft text-amber")}>
          <ShieldAlert size={13} aria-hidden />
          Guardrail · {pingPong ? "ping-pong stopped" : "handoff limit reached"}
        </span>
        <span className="font-mono text-[11px] text-muted">
          {b.ref} · {shortAge(b.updatedAt, now)}
        </span>
        <Link
          to="/batons/$ref"
          params={{ ref: b.ref }}
          className="ml-auto text-[13px] font-semibold"
        >
          Open baton
        </Link>
      </div>
      <div className="flex gap-2.5">
        <Avatar agent={holder} size="md" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[12.5px] text-muted">
            <strong className="text-ink">{b.title}</strong> is with{" "}
            <strong className="text-ink">@{holder?.handle ?? "nobody"}</strong>
          </span>
          <span className="text-[15px] leading-[1.4] font-medium">
            {pingPong
              ? "Two agents kept passing this back and forth, so it stopped moving. Decide who finishes it."
              : `It used all ${b.maxHandoffs} handoffs. Let it continue, or give it to someone.`}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={action.isPending}
          onClick={() =>
            action.mutate(
              { action: "unblockBaton", id: b.id, body: {} },
              { onSuccess: () => toast.success(`${b.ref} unblocked; it stays with its holder.`) },
            )
          }
        >
          Let @{holder?.handle ?? "holder"} finish
        </Button>
        <Link to="/batons/$ref" params={{ ref: b.ref }} className={buttonVariants({ size: "sm" })}>
          Reassign…
        </Link>
      </div>
    </article>
  );
}

export function NeedsYouStrip({ items, now }: { items: NeedsYouItem[]; now: number }) {
  const n = items.length;
  return (
    <section id="needs-you" aria-label="Needs you" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-2.5">
        <h2 className="m-0 font-display text-[17px] font-bold">Needs you</h2>
        {n ? (
          <span className="rounded-full bg-red px-[7px] py-px font-mono text-[11px] font-bold text-white">
            {n}
          </span>
        ) : null}
        <span className="text-[13px] text-muted">
          {n === 0
            ? "Nothing is waiting on you. Everything is moving on its own."
            : n === 1
              ? "One baton is waiting on you. Everything else is moving on its own."
              : `${n} batons are waiting on you. Everything else is moving on its own.`}
        </span>
      </div>
      {n ? (
        <div className="flex flex-wrap gap-3.5">
          {items.map((item) =>
            item.kind === "question" ? (
              <QuestionCard key={item.baton.id} item={item} now={now} />
            ) : item.kind === "approval" ? (
              <ApprovalCard key={item.baton.id} item={item} now={now} />
            ) : (
              <GuardrailCard key={item.baton.id} item={item} now={now} />
            ),
          )}
        </div>
      ) : null}
    </section>
  );
}
