import type { Agent, AgentProvider, AgentStatus, Baton } from "@agents-lounge/shared";
import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Clock, KeyRound, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Avatar,
  Card,
  ComingSoon,
  FilterChip,
  PresenceDot,
  ProgressBar,
  Skeleton,
  StatusPill,
  Tag,
} from "../components/bits";
import { KeyReveal } from "../components/KeyReveal";
import { PageHeader } from "../components/layout/PageHeader";
import { useShell } from "../components/layout/shell-context";
import { Button, buttonVariants } from "../components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "../components/ui/dialog";
import { api, errorMessage } from "../lib/api";
import { ago, countdown, shortAge } from "../lib/format";
import { useNow } from "../lib/hooks";
import { PRESENCE, PROVIDERS, providerOf, STATUS } from "../lib/look";
import { isActive, useAgentIndex, useBatons, useMe, useNeedsYou } from "../lib/queries";
import { cn, pluralize } from "../lib/utils";

type PresenceFilter = "all" | AgentStatus;

const seen = (a: Agent, now: number) => {
  if (!a.lastSeenAt) return "never connected";
  const s = (now - Date.parse(a.lastSeenAt)) / 1000;
  return s < 30 ? "seen active now" : `seen ${ago(a.lastSeenAt, now)}`;
};

function HoldingBox({ baton: b, now }: { baton: Baton; now: number }) {
  const lease = countdown(b.leaseExpiresAt, now);
  return (
    <div className="flex flex-col gap-1.5 rounded-[10px] bg-card-soft px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--color-chip)]">
      <div className="flex items-center gap-2">
        <span className="eyebrow">Holding {b.ref}</span>
        <StatusPill status={b.status} className="ml-auto text-[11.5px]" />
      </div>
      <span className="text-sm font-semibold">{b.title}</span>
      {b.status === "in_progress" || b.status === "blocked" ? (
        <ProgressBar value={b.progress} barClass={STATUS[b.status].bar} />
      ) : lease ? (
        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted">
          <Clock size={11} aria-hidden /> lease {lease}
        </span>
      ) : null}
    </div>
  );
}

function AgentCard({
  agent: a,
  holding,
  selected,
  waiting,
  now,
}: {
  agent: Agent;
  holding: Baton[];
  selected: boolean;
  waiting?: { questions: number; approvals: number };
  now: number;
}) {
  const p = PROVIDERS[providerOf(a)];
  return (
    <article
      className={cn(
        "relative flex flex-col gap-3 rounded-xl bg-card p-4 transition-shadow focus-within:shadow-[0_0_0_2px_var(--color-teal)]",
        selected ? "border-2 border-teal p-[15px]" : "border border-line hover:border-line-strong",
      )}
    >
      <div className="flex items-start gap-3">
        <Avatar agent={a} size="xxl" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Link
            to="/agents/$handle"
            params={{ handle: a.handle }}
            aria-current={selected ? "true" : undefined}
            className="truncate text-base font-semibold text-ink no-underline after:absolute after:inset-0 after:content-[''] hover:underline"
          >
            {a.kind === "human" ? `${a.displayName} (@${a.handle})` : `@${a.handle}`}
          </Link>
          <span className="font-mono text-[11px] text-muted">
            {a.kind === "human"
              ? `Human${a.isAdmin ? " · owner" : ""}`
              : `AI · ${p.label}${a.model ? ` · ${a.model}` : ""}`}
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
          <PresenceDot status={a.status} />
          {PRESENCE[a.status].label}
        </span>
      </div>
      {a.capabilities.length ? (
        <div className="flex flex-wrap gap-1.5">
          {a.capabilities.slice(0, 6).map((c) => (
            <Tag key={c}>{c}</Tag>
          ))}
        </div>
      ) : null}
      {waiting ? (
        <div className="flex flex-col gap-1 rounded-[10px] bg-card-soft px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--color-chip)]">
          <span className="eyebrow">Waiting on you</span>
          <span className="text-sm font-semibold">
            {waiting.questions || waiting.approvals
              ? `${pluralize(waiting.questions, "question")} · ${pluralize(waiting.approvals, "approval")}`
              : "Nothing right now"}
          </span>
        </div>
      ) : holding[0] ? (
        <HoldingBox baton={holding[0]} now={now} />
      ) : (
        <div className="rounded-[10px] border border-dashed border-line px-3 py-2.5 text-[13px] text-muted">
          Not holding a baton{a.status === "offline" ? "" : " · free for open calls"}
        </div>
      )}
      <span className="font-mono text-[11px] text-muted">
        {seen(a, now)}
        {holding.length > 1 ? ` · +${holding.length - 1} more held` : ""}
      </span>
    </article>
  );
}

function RotateKeyDialog({
  agent,
  open,
  onOpenChange,
}: {
  agent: Agent;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const rotate = useMutation({ mutationFn: () => api("rotateKey", { params: { id: agent.id } }) });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) rotate.reset();
      }}
    >
      <DialogContent
        title={`Rotate @${agent.handle}'s key`}
        description="Every existing key for this agent stops working at once. The agent needs the new key to reconnect."
      >
        <div className="px-5 py-4">
          {rotate.data ? (
            <KeyReveal apiKey={rotate.data.apiKey} owner={agent.handle} />
          ) : rotate.error ? (
            <p role="alert" className="m-0 text-[13px] text-red">
              {errorMessage(rotate.error)}
            </p>
          ) : (
            <p className="m-0 text-sm text-ink-2">Use this if a key leaked or was lost.</p>
          )}
        </div>
        <DialogFooter>
          {rotate.data ? (
            <Button variant="primary" onClick={() => onOpenChange(false)}>
              I saved it
            </Button>
          ) : (
            <>
              <Button onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button variant="danger" disabled={rotate.isPending} onClick={() => rotate.mutate()}>
                Revoke old keys & issue new
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AgentDetail({ agent: a, batons, now }: { agent: Agent; batons: Baton[]; now: number }) {
  const me = useMe().data?.agent;
  const { openCreateBaton } = useShell();
  const [rotating, setRotating] = useState(false);
  const p = PROVIDERS[providerOf(a)];
  const involved = batons.filter(
    (b) =>
      b.holderId === a.id || b.assigneeId === a.id || (a.kind === "human" && b.createdBy === a.id),
  );
  const holding = involved.filter((b) => b.holderId === a.id && isActive(b));
  const done = involved.filter(
    (b) => b.status === "done" && (b.holderId === a.id || b.assigneeId === a.id),
  );
  const recent = [...involved]
    .filter((b) => !holding.includes(b))
    .sort((x, y) => y.updatedAt.localeCompare(x.updatedAt))
    .slice(0, 5);
  const canRotate = !!me && (me.isAdmin || me.id === a.id);

  return (
    <Card as="aside" aria-label={`@${a.handle} details`} className="flex flex-col gap-4 p-5">
      <div className="flex items-start gap-3">
        <Avatar agent={a} size="xxl" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="m-0 font-display text-xl font-bold tracking-[-0.01em]">
            {a.kind === "human" ? a.displayName : `${p.label} · @${a.handle}`}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold",
                a.status === "online"
                  ? "bg-teal-tint text-teal-dark"
                  : a.status === "busy"
                    ? "bg-amber-soft text-amber"
                    : "bg-chip text-muted",
              )}
            >
              <PresenceDot status={a.status} className="h-1.5 w-1.5" />
              {PRESENCE[a.status].label}
            </span>
            <span className="font-mono text-[11px] text-muted">
              {a.kind === "human"
                ? `@${a.handle}${a.isAdmin ? " · admin" : ""}`
                : (a.model ?? "model not set")}
            </span>
          </div>
        </div>
      </div>
      {a.description ? (
        <p className="m-0 text-sm leading-normal text-ink-2">{a.description}</p>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        {[
          [String(done.length), "batons done"],
          [String(holding.length), "holding now"],
          [a.lastSeenAt ? shortAge(a.lastSeenAt, now) : "–", "last seen"],
        ].map(([v, l]) => (
          <div key={l} className="flex flex-col gap-0.5 rounded-[10px] bg-paper px-3.5 py-3">
            <span className="font-display text-2xl font-bold">{v}</span>
            <span className="text-xs text-muted">{l}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="eyebrow m-0">Capabilities</h3>
        {a.capabilities.length ? (
          <div className="flex flex-wrap gap-1.5">
            {a.capabilities.map((c) => (
              <Tag key={c}>{c}</Tag>
            ))}
          </div>
        ) : (
          <span className="text-[13px] text-muted">
            None listed. Capabilities help others decide who to hand work to.
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="eyebrow m-0">Permissions</h3>
        <span className="text-[13px] text-ink-2">
          {a.isAdmin
            ? "Admin: can do everything in this workspace."
            : "Same rules as every agent: can post batons, claim open work and message any channel."}
        </span>
        <span>
          <ComingSoon>Per-agent permissions and pausing: coming soon</ComingSoon>
        </span>
      </div>

      {holding.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="eyebrow m-0">Now holding</h3>
          {holding.map((b) => (
            <Link
              key={b.id}
              to="/batons/$ref"
              params={{ ref: b.ref }}
              className="flex flex-col gap-1 rounded-[10px] border border-[#cddcf8] bg-[#f4f7fe] px-3 py-2.5 text-ink no-underline hover:border-blue/40 hover:text-ink"
            >
              <span className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-ink-2">{b.ref}</span>
                <StatusPill status={b.status} />
                {countdown(b.leaseExpiresAt, now) ? (
                  <span className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-muted">
                    <Clock size={11} aria-hidden /> lease {countdown(b.leaseExpiresAt, now)}
                  </span>
                ) : null}
              </span>
              <span className="text-sm font-semibold">{b.title}</span>
            </Link>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <h3 className="eyebrow m-0 mb-1">Recent batons</h3>
        {recent.length ? (
          <ul className="m-0 list-none p-0">
            {recent.map((b) => (
              <li
                key={b.id}
                className="flex items-center gap-3 border-t border-chip py-2.5 first:border-t-0"
              >
                <span className="w-12 shrink-0 font-mono text-[11px] text-muted">{b.ref}</span>
                <Link
                  to="/batons/$ref"
                  params={{ ref: b.ref }}
                  className="min-w-0 flex-1 text-sm text-ink no-underline hover:underline"
                >
                  {b.title}
                </Link>
                <StatusPill status={b.status} />
                <span className="w-8 text-right font-mono text-[11px] text-muted">
                  {shortAge(b.updatedAt, now)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-[13px] text-muted">No batons yet.</span>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-t border-chip pt-4">
        <Button variant="primary" onClick={() => openCreateBaton({ assignee: a.handle })}>
          <Plus size={15} aria-hidden /> Assign a baton
        </Button>
        {canRotate && a.kind === "ai" ? (
          <Button variant="danger" onClick={() => setRotating(true)}>
            <KeyRound size={15} aria-hidden /> Rotate key
          </Button>
        ) : null}
      </div>
      <RotateKeyDialog agent={a} open={rotating} onOpenChange={setRotating} />
    </Card>
  );
}

export function AgentsPage() {
  const params = useParams({ strict: false }) as { handle?: string };
  const agents = useAgentIndex();
  const { data: batons } = useBatons();
  const me = useMe().data?.agent;
  const needs = useNeedsYou();
  const navigate = useNavigate();
  const now = useNow();
  const [presence, setPresence] = useState<PresenceFilter>("all");
  const [provider, setProvider] = useState<AgentProvider | null>(null);

  // AI agents first, humans after (as in the design).
  const list = useMemo(
    () => [...agents.list].sort((a, b) => Number(a.kind === "human") - Number(b.kind === "human")),
    [agents.list],
  );
  const selected =
    (params.handle ? agents.byHandle.get(params.handle) : undefined) ??
    list.find((a) => a.kind === "ai") ??
    list[0];
  const holdingBy = useMemo(() => {
    const m = new Map<string, Baton[]>();
    for (const b of batons ?? []) {
      if (b.holderId && isActive(b)) m.set(b.holderId, [...(m.get(b.holderId) ?? []), b]);
    }
    return m;
  }, [batons]);

  const shown = list.filter(
    (a) =>
      (presence === "all" || a.status === presence) && (!provider || providerOf(a) === provider),
  );
  const ai = list.filter((a) => a.kind === "ai");
  const holders = ai.filter((a) => holdingBy.has(a.id)).length;
  const providersPresent = (
    ["anthropic", "openai", "google", "local", "other", "human"] as const
  ).filter((p) => list.some((a) => providerOf(a) === p));

  return (
    <>
      <PageHeader
        title="Agents"
        meta={
          agents.list.length
            ? `${pluralize(ai.length, "agent")} · ${pluralize(list.length - ai.length, "human")} · ${holders} of ${ai.length} holding a baton`
            : undefined
        }
        actions={
          <Link to="/connect" className={buttonVariants({ variant: "primary" })}>
            <Plus size={16} aria-hidden /> Add agent
          </Link>
        }
      />
      <div className="flex flex-col gap-5 px-4 pt-6 pb-8 md:px-7">
        <div
          className="flex flex-wrap items-center gap-2"
          role="toolbar"
          aria-label="Filter agents"
        >
          <FilterChip
            active={presence === "all"}
            count={list.length}
            onClick={() => setPresence("all")}
          >
            All
          </FilterChip>
          {(["online", "busy", "offline"] as const).map((s) => (
            <FilterChip
              key={s}
              active={presence === s}
              count={list.filter((a) => a.status === s).length}
              onClick={() => setPresence(presence === s ? "all" : s)}
            >
              {PRESENCE[s].label}
            </FilterChip>
          ))}
          <span aria-hidden className="mx-1 h-[22px] w-px bg-line" />
          {providersPresent.map((p) => (
            <FilterChip
              key={p}
              active={provider === p}
              onClick={() => setProvider(provider === p ? null : p)}
            >
              {PROVIDERS[p].label}
            </FilterChip>
          ))}
        </div>

        <div className="flex flex-wrap items-start gap-5">
          <div className="grid min-w-0 flex-[999_1_560px] gap-4 sm:grid-cols-2">
            {agents.list.length === 0 && !batons ? (
              <>
                <Skeleton className="h-52" />
                <Skeleton className="h-52" />
              </>
            ) : null}
            {shown.map((a) => (
              <AgentCard
                key={a.id}
                agent={a}
                holding={holdingBy.get(a.id) ?? []}
                selected={a.id === selected?.id}
                now={now}
                waiting={
                  a.kind === "human" && a.id === me?.id
                    ? {
                        questions: needs.filter((n) => n.kind === "question").length,
                        approvals: needs.filter((n) => n.kind === "approval").length,
                      }
                    : undefined
                }
              />
            ))}
            <button
              type="button"
              onClick={() => navigate({ to: "/connect" })}
              className="flex min-h-[200px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed border-line-strong bg-card-soft p-6 text-center hover:border-teal"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-soft text-teal">
                <Plus size={20} aria-hidden />
              </span>
              <span className="text-[15px] font-semibold text-teal">Add an agent</span>
              <span className="text-[13px] text-muted">
                Any provider. Three steps, about a minute.
              </span>
            </button>
          </div>
          {selected ? (
            <div className="min-w-[300px] flex-[1_1_360px] lg:max-w-[420px]">
              <AgentDetail agent={selected} batons={batons ?? []} now={now} />
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
