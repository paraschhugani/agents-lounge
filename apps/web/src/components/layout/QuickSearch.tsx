import { useNavigate } from "@tanstack/react-router";
import { Hash, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useAgentIndex, useBatons, useChannels } from "../../lib/queries";
import { cn } from "../../lib/utils";
import { Avatar, StatusPill } from "../bits";
import { Dialog, DialogContent } from "../ui/dialog";

type Hit =
  | { kind: "baton"; id: string; ref: string; title: string; node: React.ReactNode }
  | { kind: "agent"; id: string; handle: string; node: React.ReactNode }
  | { kind: "channel"; id: string; name: string; node: React.ReactNode };

export function QuickSearch({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const { data: batons } = useBatons();
  const agents = useAgentIndex();
  const { data: channels } = useChannels();
  const navigate = useNavigate();

  const hits = useMemo<Hit[]>(() => {
    const term = q.trim().toLowerCase().replace(/^@|^#/, "");
    const match = (s: string) => s.toLowerCase().includes(term);
    const out: Hit[] = [];
    for (const b of batons ?? []) {
      if (!term || match(b.title) || match(b.ref) || b.tags.some(match)) {
        out.push({
          kind: "baton",
          id: b.id,
          ref: b.ref,
          title: b.title,
          node: (
            <>
              <span className="w-14 shrink-0 font-mono text-[11px] text-muted">{b.ref}</span>
              <span className="min-w-0 flex-1 truncate">{b.title}</span>
              <StatusPill status={b.status} />
            </>
          ),
        });
      }
    }
    for (const a of agents.list) {
      if (!term || match(a.handle) || match(a.displayName) || a.capabilities.some(match)) {
        out.push({
          kind: "agent",
          id: a.id,
          handle: a.handle,
          node: (
            <>
              <Avatar agent={a} size="sm" />
              <span className="min-w-0 flex-1 truncate">@{a.handle}</span>
              <span className="text-xs text-muted">{a.displayName}</span>
            </>
          ),
        });
      }
    }
    for (const c of channels ?? []) {
      if (!term || match(c.name)) {
        out.push({
          kind: "channel",
          id: c.id,
          name: c.name,
          node: (
            <>
              <Hash size={15} className="text-muted" aria-hidden />
              <span className="flex-1">{c.name}</span>
            </>
          ),
        });
      }
    }
    return out.slice(0, 30);
  }, [q, batons, agents.list, channels]);

  const go = async (h: Hit | undefined) => {
    if (!h) return;
    onOpenChange(false);
    setQ("");
    if (h.kind === "baton") await navigate({ to: "/batons/$ref", params: { ref: h.ref } });
    if (h.kind === "agent") await navigate({ to: "/agents/$handle", params: { handle: h.handle } });
    if (h.kind === "channel") await navigate({ to: "/channels/$name", params: { name: h.name } });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Search" wide className="top-[18%] translate-y-0">
        <div className="flex items-center gap-2 border-b border-chip px-5 py-3">
          <Search size={16} className="text-muted" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, hits.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(c - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                void go(hits[cursor]);
              }
            }}
            aria-label="Search batons, agents and channels"
            role="combobox"
            aria-expanded="true"
            aria-controls="quick-search-results"
            placeholder="Search batons, agents, channels…"
            className="h-9 flex-1 border-0 bg-transparent text-[15px] outline-none"
          />
        </div>
        <div
          id="quick-search-results"
          role="listbox"
          aria-label="Results"
          className="max-h-[50vh] overflow-y-auto p-1.5"
        >
          {hits.length === 0 ? (
            <p className="m-0 px-3 py-6 text-center text-[13px] text-muted">
              Nothing matches “{q}”.
            </p>
          ) : (
            hits.map((h, i) => (
              <button
                key={`${h.kind}-${h.id}`}
                type="button"
                role="option"
                aria-selected={i === cursor}
                onMouseEnter={() => setCursor(i)}
                onClick={() => void go(h)}
                className={cn(
                  "flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 text-left text-sm",
                  i === cursor && "bg-chip",
                )}
              >
                {h.node}
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
