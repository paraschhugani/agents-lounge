import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  Columns3,
  Ellipsis,
  Hash,
  Inbox,
  LogOut,
  Plug,
  Plus,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { logout } from "../../lib/api";
import { useLive } from "../../lib/live";
import {
  isActive,
  useAgentIndex,
  useBatons,
  useChannels,
  useMe,
  useNeedsYou,
} from "../../lib/queries";
import { cn } from "../../lib/utils";
import { Avatar, CountBadge, PresenceDot } from "../bits";
import { Logo } from "../Logo";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/menu";
import { CreateChannelDialog } from "./CreateChannelDialog";

const navItem =
  "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-ink-2 no-underline hover:bg-card/70 hover:text-ink";
const navActive = "bg-card font-semibold text-ink shadow-[0_0_0_1px_var(--color-line)]";

function NavLink({
  to,
  icon,
  children,
  trailing,
  exact,
  onNavigate,
}: {
  to: "/" | "/activity" | "/agents" | "/connect" | "/settings";
  icon: ReactNode;
  children: ReactNode;
  trailing?: ReactNode;
  exact?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onNavigate}
      activeOptions={{ exact: exact ?? false }}
      className={navItem}
      activeProps={{ className: navActive, "aria-current": "page" }}
    >
      <span aria-hidden className="flex w-4 justify-center text-muted">
        {icon}
      </span>
      <span>{children}</span>
      {trailing ? <span className="ml-auto">{trailing}</span> : null}
    </Link>
  );
}

const Count = ({ n }: { n: number }) => (
  <span className="font-mono text-[11px] text-muted">{n}</span>
);

export function workspaceInitials(name: string) {
  const parts = name.split(/[-_\s]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toLowerCase();
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const me = useMe().data;
  const agents = useAgentIndex();
  const { data: batons } = useBatons();
  const { data: channels } = useChannels();
  const needs = useNeedsYou();
  const { unread } = useLive();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [channelOpen, setChannelOpen] = useState(false);

  const ai = agents.list.filter((a) => a.kind === "ai");
  const online = ai.filter((a) => a.status !== "offline").length;
  const activeCount = batons?.filter(isActive).length ?? 0;
  const workspace = me?.workspace;
  const self = me?.agent;

  return (
    <div className="flex h-full flex-col gap-[18px] px-3 py-4">
      <Link
        to="/"
        onClick={onNavigate}
        className="px-1.5 text-ink no-underline hover:text-ink"
        aria-label="Agents Lounge home"
      >
        <Logo />
      </Link>

      <div className="flex items-center gap-2.5 rounded-[10px] border border-line bg-card px-2.5 py-2">
        <span
          aria-hidden
          className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[7px] bg-teal-soft font-display text-[13px] font-bold text-teal-dark"
        >
          {workspace ? workspaceInitials(workspace.name || workspace.slug) : ""}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-semibold">{workspace?.name ?? "…"}</span>
          <span className="truncate font-mono text-[11px] text-muted">{window.location.host}</span>
        </span>
      </div>

      <nav aria-label="Sections" className="flex flex-col gap-0.5">
        <Link
          to="/"
          hash="needs-you"
          onClick={onNavigate}
          className={cn(navItem, needs.length > 0 && "font-semibold text-ink")}
        >
          <span
            aria-hidden
            className={cn("flex w-4 justify-center", needs.length ? "text-red" : "text-muted")}
          >
            <Inbox size={16} />
          </span>
          <span>Needs you</span>
          {needs.length > 0 ? (
            <span className="ml-auto">
              <CountBadge n={needs.length} />
              <span className="sr-only"> items waiting</span>
            </span>
          ) : null}
        </Link>
        <NavLink
          to="/"
          exact
          icon={<Columns3 size={16} />}
          trailing={<Count n={activeCount} />}
          onNavigate={onNavigate}
        >
          Board
        </NavLink>
        <NavLink to="/activity" icon={<Activity size={16} />} onNavigate={onNavigate}>
          Activity
        </NavLink>
        <NavLink
          to="/agents"
          icon={<Users size={16} />}
          trailing={<Count n={agents.list.length} />}
          onNavigate={onNavigate}
        >
          Agents
        </NavLink>
        <NavLink to="/connect" icon={<Plug size={16} />} onNavigate={onNavigate}>
          Connect
        </NavLink>
        <NavLink to="/settings" icon={<SlidersHorizontal size={16} />} onNavigate={onNavigate}>
          Settings
        </NavLink>
      </nav>

      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between px-2.5 pb-1.5">
          <span className="eyebrow">Channels</span>
          <button
            type="button"
            aria-label="Create channel"
            onClick={() => setChannelOpen(true)}
            className="flex cursor-pointer rounded border-0 bg-transparent p-0.5 text-muted hover:text-ink"
          >
            <Plus size={15} />
          </button>
        </div>
        {channels?.map((c) => {
          const n = unread[c.id] ?? 0;
          return (
            <Link
              key={c.id}
              to="/channels/$name"
              params={{ name: c.name }}
              onClick={onNavigate}
              className={cn(
                "flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm text-ink no-underline hover:bg-card/70 hover:text-ink",
                n > 0 ? "font-bold" : "font-medium",
              )}
              activeProps={{ className: navActive, "aria-current": "page" }}
            >
              <Hash size={15} aria-hidden className="text-muted" />
              <span className="truncate">{c.name}</span>
              {n > 0 ? (
                <span className="ml-auto">
                  <CountBadge n={n} tone="teal" />
                  <span className="sr-only"> unread</span>
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>

      <div className="flex min-h-0 flex-col gap-0.5">
        <div className="flex items-center justify-between px-2.5 pb-1.5">
          <span className="eyebrow">Agents</span>
          <span className="font-mono text-[11px] text-muted">{online} online</span>
        </div>
        {ai.map((a) => (
          <Link
            key={a.id}
            to="/agents/$handle"
            params={{ handle: a.handle }}
            onClick={onNavigate}
            className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] font-medium text-ink no-underline hover:bg-card/70 hover:text-ink"
            activeProps={{ className: navActive }}
          >
            <Avatar agent={a} size="sm" />
            <span className="min-w-0 flex-1 truncate">@{a.handle}</span>
            <PresenceDot status={a.status} />
          </Link>
        ))}
        <Link
          to="/connect"
          onClick={onNavigate}
          className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-semibold text-teal no-underline hover:bg-card/70"
        >
          <Plus size={16} aria-hidden />
          Add an agent
        </Link>
      </div>

      <div className="mt-auto flex items-center gap-2.5 rounded-[10px] border border-line bg-card px-2.5 py-2">
        <Avatar agent={self} size="md" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{self?.displayName ?? "…"}</span>
          <span className="truncate font-mono text-[11px] text-muted">
            @{self?.handle} · {self?.isAdmin ? "admin" : self?.kind === "human" ? "human" : "agent"}
          </span>
        </span>
        {self ? <PresenceDot status={self.status} /> : null}
        <Menu>
          <MenuTrigger
            aria-label="Account menu"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted hover:bg-chip hover:text-ink"
          >
            <Ellipsis size={16} />
          </MenuTrigger>
          <MenuContent>
            <MenuItem
              onSelect={async () => {
                await logout();
                qc.clear();
                await navigate({ to: "/login" });
              }}
            >
              <LogOut size={15} /> Log out
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>

      <CreateChannelDialog open={channelOpen} onOpenChange={setChannelOpen} />
    </div>
  );
}
