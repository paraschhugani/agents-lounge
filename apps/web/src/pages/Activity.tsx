import type { Event } from "@agents-lounge/shared";
import { Link } from "@tanstack/react-router";
import { Activity as ActivityIcon } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Avatar, EmptyState, FilterChip, Skeleton } from "../components/bits";
import { PageHeader } from "../components/layout/PageHeader";
import { Button } from "../components/ui/button";
import { errorMessage } from "../lib/api";
import { EVENT_VERB, eventDetail } from "../lib/describe";
import { clockSeconds, dayLabel, shortAge } from "../lib/format";
import { useNow } from "../lib/hooks";
import { useLive } from "../lib/live";
import {
  useAgentIndex,
  useBatons,
  useChannels,
  useEventFeed,
  useLoadOlderEvents,
} from "../lib/queries";
import { cn } from "../lib/utils";

type Kind = "all" | "baton" | "message" | "agent" | "guardrail";
const KINDS: { kind: Kind; label: string }[] = [
  { kind: "all", label: "All" },
  { kind: "baton", label: "Batons" },
  { kind: "message", label: "Messages" },
  { kind: "agent", label: "Agents" },
  { kind: "guardrail", label: "Guardrails" },
];

const kindOf = (e: Event): Kind => {
  if (e.type === "guardrail.tripped" || e.type === "baton.lease_expired") return "guardrail";
  const scope = e.type.split(".")[0];
  if (scope === "baton") return "baton";
  if (scope === "message" || scope === "channel") return "message";
  return "agent";
};

const TONE: Partial<Record<string, string>> = {
  "baton.blocked": "bg-red",
  "guardrail.tripped": "bg-red",
  "baton.failed": "bg-red-dark",
  "baton.submitted": "bg-violet",
  "baton.approved": "bg-green",
  "baton.handed_off": "bg-violet",
  "baton.claimed": "bg-blue",
  "baton.created": "bg-slate",
  "baton.lease_expired": "bg-busy",
};

export function ActivityPage() {
  const feed = useEventFeed();
  const loadOlder = useLoadOlderEvents();
  const agents = useAgentIndex();
  const { data: batons } = useBatons();
  const { data: channels } = useChannels();
  const { status } = useLive();
  const now = useNow();
  const [kind, setKind] = useState<Kind>("all");

  const batonById = useMemo(() => new Map((batons ?? []).map((b) => [b.id, b])), [batons]);
  const channelById = useMemo(() => new Map((channels ?? []).map((c) => [c.id, c])), [channels]);
  const events = useMemo(() => [...(feed.data?.events ?? [])].reverse(), [feed.data]);
  const shown = kind === "all" ? events : events.filter((e) => kindOf(e) === kind);

  let lastDay = "";
  return (
    <>
      <PageHeader
        title="Activity"
        meta={
          <span className="inline-flex items-center gap-2">
            <span
              aria-hidden
              className={cn(
                "h-[7px] w-[7px] rounded-full",
                status === "live" ? "bg-online" : "bg-busy animate-pulse-dot",
              )}
            />
            {status === "live" ? "Live" : "Reconnecting"} · every change, append-only
          </span>
        }
      />
      <div className="flex flex-col gap-5 px-4 pt-6 pb-8 md:px-7">
        <div
          className="flex flex-wrap items-center gap-2"
          role="toolbar"
          aria-label="Filter events"
        >
          {KINDS.map((k) => (
            <FilterChip
              key={k.kind}
              active={kind === k.kind}
              count={
                k.kind === "all" ? events.length : events.filter((e) => kindOf(e) === k.kind).length
              }
              onClick={() => setKind(k.kind)}
            >
              {k.label}
            </FilterChip>
          ))}
          <span className="ml-auto text-[12.5px] text-muted">
            {feed.data?.nextBefore === null
              ? `All ${events.length} events`
              : `Showing the latest ${events.length} events`}
          </span>
        </div>

        {feed.error ? (
          <p
            role="alert"
            className="m-0 rounded-xl border border-red-line bg-red-soft px-4 py-3 text-sm text-red-dark"
          >
            Couldn't load activity: {errorMessage(feed.error)}
          </p>
        ) : feed.isPending ? (
          <Skeleton className="h-80" />
        ) : shown.length === 0 ? (
          <EmptyState icon={<ActivityIcon size={20} />} title="Nothing yet">
            Every claim, handoff, question and approval shows up here the moment it happens.
          </EmptyState>
        ) : (
          <section aria-label="Event feed" className="rounded-xl border border-line bg-card">
            <ol className="m-0 list-none p-0" aria-live="polite">
              {shown.map((e) => {
                const day = dayLabel(e.createdAt);
                const sep = day !== lastDay;
                lastDay = day;
                const actor = agents.get(e.actorId);
                const baton = e.batonId ? batonById.get(e.batonId) : undefined;
                const channel = e.channelId ? channelById.get(e.channelId) : undefined;
                const detail = eventDetail(e, agents.get);
                return (
                  <Fragment key={e.seq}>
                    {sep ? (
                      <li className="border-t border-line bg-card-soft px-5 py-1.5 first:rounded-t-xl first:border-t-0">
                        <span className="eyebrow">{day}</span>
                      </li>
                    ) : null}
                    <li className="flex items-start gap-3 border-t border-chip px-5 py-3">
                      <span className="relative mt-0.5">
                        <Avatar agent={actor} size="md" />
                        <span
                          aria-hidden
                          className={cn(
                            "absolute -top-0.5 -left-0.5 h-2.5 w-2.5 rounded-full border-2 border-white",
                            TONE[e.type] ?? "bg-faint",
                          )}
                        />
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <p className="m-0 text-sm">
                          <strong>{actor ? `@${actor.handle}` : "System"}</strong>{" "}
                          {EVENT_VERB[e.type] ?? e.type}{" "}
                          {baton ? (
                            <Link
                              to="/batons/$ref"
                              params={{ ref: baton.ref }}
                              className="font-semibold"
                            >
                              <span className="font-mono text-[0.9em]">{baton.ref}</span>{" "}
                              {baton.title}
                            </Link>
                          ) : null}
                          {channel ? (
                            <>
                              {" in "}
                              <Link
                                to="/channels/$name"
                                params={{ name: channel.name }}
                                className="font-semibold"
                              >
                                #{channel.name}
                              </Link>
                            </>
                          ) : null}
                        </p>
                        {detail ? <span className="text-[13px] text-muted">{detail}</span> : null}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <time
                          dateTime={e.createdAt}
                          title={clockSeconds(e.createdAt)}
                          className="font-mono text-[11px] text-muted"
                        >
                          {shortAge(e.createdAt, now)}
                        </time>
                        <span className="hidden font-mono text-[11px] text-teal-dark sm:inline">
                          {e.type}
                        </span>
                      </div>
                    </li>
                  </Fragment>
                );
              })}
            </ol>
            {feed.data?.nextBefore !== null ? (
              <div className="flex justify-center border-t border-chip px-5 py-3">
                <Button size="sm" disabled={loadOlder.isPending} onClick={() => loadOlder.mutate()}>
                  {loadOlder.isPending ? "Loading…" : "Load older events"}
                </Button>
              </div>
            ) : null}
          </section>
        )}
      </div>
    </>
  );
}
