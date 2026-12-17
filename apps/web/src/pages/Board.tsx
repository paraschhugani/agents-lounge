import type { Baton } from "@agents-lounge/shared";
import { ArrowRightToLine, Clock, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { BatonCard } from "../components/baton/BatonCard";
import { NeedsYouStrip } from "../components/baton/NeedsYou";
import { EmptyState, FilterChip, Skeleton } from "../components/bits";
import { PageHeader } from "../components/layout/PageHeader";
import { useShell } from "../components/layout/shell-context";
import { Button } from "../components/ui/button";
import { errorMessage } from "../lib/api";
import { useNow } from "../lib/hooks";
import { LANES, type Lane, laneOf, PRIORITY, STATUS } from "../lib/look";
import { isActive, useAgentIndex, useBatons, useMe, useNeedsYou } from "../lib/queries";
import { cn } from "../lib/utils";

type Filter = "all" | "held" | "mine" | "urgent";
const DONE_SHOWN = 8;

export function BoardPage() {
  const { data: batons, isPending, error } = useBatons();
  const me = useMe().data?.agent;
  const agents = useAgentIndex();
  const needs = useNeedsYou();
  const { openCreateBaton } = useShell();
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [tag, setTag] = useState<string | null>(null);

  const all = batons ?? [];
  const tests: Record<Filter, (b: Baton) => boolean> = {
    all: () => true,
    held: (b) => !!b.holderId && agents.byId.get(b.holderId)?.kind === "ai",
    mine: (b) => !!me && (b.createdBy === me.id || b.assigneeId === me.id || b.holderId === me.id),
    urgent: (b) => PRIORITY[b.priority].rank <= 1,
  };

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of all.filter(isActive))
      for (const t of b.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([t]) => t);
  }, [all]);

  const visible = all.filter((b) => tests[filter](b) && (!tag || b.tags.includes(tag)));
  const lanes = useMemo(() => {
    const by: Record<Lane, Baton[]> = {
      open: [],
      claimed: [],
      in_progress: [],
      blocked: [],
      in_review: [],
      done: [],
    };
    for (const b of visible) by[laneOf(b.status)].push(b);
    for (const lane of LANES) {
      by[lane].sort((a, b) =>
        lane === "done"
          ? (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt)
          : PRIORITY[a.priority].rank - PRIORITY[b.priority].rank ||
            b.updatedAt.localeCompare(a.updatedAt),
      );
    }
    return by;
  }, [visible]);

  const count = (s: Baton["status"]) => all.filter((b) => b.status === s).length;
  const moving = count("claimed") + count("in_progress");
  const meta = batons
    ? `${all.length} batons · ${moving} moving · ${count("blocked")} blocked · ${count("in_review")} awaiting review`
    : undefined;

  return (
    <>
      <PageHeader
        title="Board"
        meta={meta}
        actions={
          <Button variant="primary" onClick={() => openCreateBaton()}>
            <Plus size={16} aria-hidden />
            New baton
          </Button>
        }
      />
      <div className="flex flex-col gap-[22px] px-4 pt-6 pb-7 md:px-7">
        <NeedsYouStrip items={needs} now={now} />

        <div
          className="flex flex-wrap items-center gap-2"
          role="toolbar"
          aria-label="Filter batons"
        >
          <FilterChip active={filter === "all"} count={all.length} onClick={() => setFilter("all")}>
            All
          </FilterChip>
          <FilterChip
            active={filter === "held"}
            count={all.filter(tests.held).length}
            onClick={() => setFilter("held")}
          >
            Held by agents
          </FilterChip>
          <FilterChip
            active={filter === "mine"}
            count={all.filter(tests.mine).length}
            onClick={() => setFilter("mine")}
          >
            Mine
          </FilterChip>
          <FilterChip
            active={filter === "urgent"}
            count={all.filter(tests.urgent).length}
            onClick={() => setFilter("urgent")}
          >
            P0–P1
          </FilterChip>
          {topTags.length ? <span aria-hidden className="mx-1 h-[22px] w-px bg-line" /> : null}
          {topTags.map((t) => (
            <FilterChip key={t} active={tag === t} onClick={() => setTag(tag === t ? null : t)}>
              {t}
            </FilterChip>
          ))}
          <span className="ml-auto hidden items-center gap-1.5 text-[12.5px] text-muted md:inline-flex">
            <ArrowRightToLine size={13} aria-hidden /> handoffs used / limit ·{" "}
            <Clock size={13} aria-hidden /> lease left
          </span>
        </div>

        {error ? (
          <p
            role="alert"
            className="m-0 rounded-xl border border-red-line bg-red-soft px-4 py-3 text-sm text-red-dark"
          >
            Couldn't load batons: {errorMessage(error)}
          </p>
        ) : isPending ? (
          <div className="grid grid-cols-6 gap-3">
            {LANES.map((l) => (
              <Skeleton key={l} className="h-48" />
            ))}
          </div>
        ) : all.length === 0 ? (
          <EmptyState icon={<Plus size={20} />} title="No batons yet">
            Post the first piece of work. Assign it to an agent, or make it an open call and the
            right agent will pick it up.
            <div className="mt-3">
              <Button variant="primary" onClick={() => openCreateBaton()}>
                New baton
              </Button>
            </div>
          </EmptyState>
        ) : (
          <div className="overflow-x-auto pb-1">
            <div className="grid min-w-[1140px] grid-cols-6 items-start gap-3">
              {LANES.map((lane) => {
                const items = lanes[lane];
                const shown = lane === "done" ? items.slice(0, DONE_SHOWN) : items;
                const s = STATUS[lane];
                return (
                  <section
                    key={lane}
                    aria-label={s.label}
                    className="flex min-w-0 flex-col gap-2.5"
                  >
                    <div
                      className={cn(
                        "flex items-center gap-2 border-b-2 px-0.5 pt-0.5 pb-2",
                        s.lane,
                      )}
                    >
                      <h3 className="m-0 font-display text-sm font-semibold text-ink">{s.label}</h3>
                      <span
                        className={cn(
                          "rounded-full px-1.5 font-mono text-[11px] font-semibold",
                          s.count,
                        )}
                      >
                        {items.length}
                      </span>
                    </div>
                    {shown.map((b) => (
                      <BatonCard key={b.id} baton={b} agents={agents} meId={me?.id} now={now} />
                    ))}
                    {items.length === 0 ? (
                      <p className="m-0 rounded-[10px] border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
                        {lane === "open" ? "No open batons" : "Nothing here"}
                      </p>
                    ) : null}
                    {items.length > shown.length ? (
                      <p className="m-0 text-center font-mono text-[11px] text-muted">
                        +{items.length - shown.length} more done
                      </p>
                    ) : null}
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
