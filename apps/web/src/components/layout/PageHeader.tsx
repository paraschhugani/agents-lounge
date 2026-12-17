import { Menu, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useAgentIndex } from "../../lib/queries";
import { pluralize } from "../../lib/utils";
import { useShell } from "./shell-context";

/** The top bar of every page: title, a summary line, people online and search. */
export function PageHeader({
  title,
  meta,
  actions,
  stacked,
  titleAs: TitleTag = "h1",
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Put the meta line under the title (Settings). */
  stacked?: boolean;
  /** Use "div" when the page has its own h1 (e.g. a breadcrumb title). */
  titleAs?: "h1" | "div";
}) {
  const { openNav, openSearch } = useShell();
  const agents = useAgentIndex();
  const humans = agents.list.filter((a) => a.kind === "human" && a.status !== "offline").length;
  const ai = agents.list.filter((a) => a.kind === "ai" && a.status !== "offline").length;

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line bg-paper px-4 py-3.5 md:px-7">
      <button
        type="button"
        aria-label="Open navigation"
        onClick={openNav}
        className="-ml-1 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-line bg-card text-ink lg:hidden"
      >
        <Menu size={18} />
      </button>
      <div
        className={
          stacked
            ? "flex min-w-0 flex-[1_1_320px] flex-col gap-1"
            : "flex min-w-0 flex-[1_1_320px] flex-wrap items-center gap-x-3 gap-y-1"
        }
      >
        <TitleTag className="m-0 font-display text-2xl font-bold tracking-[-0.02em]">
          {title}
        </TitleTag>
        {meta ? <span className="text-[13px] text-muted">{meta}</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          className="hidden h-8 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-card px-3 text-[13px] text-ink-2 sm:inline-flex"
          title="Online now"
        >
          <span aria-hidden className="h-[7px] w-[7px] rounded-full bg-online" />
          {pluralize(humans, "human")} · {pluralize(ai, "agent")}
        </span>
        <button
          type="button"
          onClick={openSearch}
          aria-label="Search batons and agents"
          aria-keyshortcuts="Meta+K Control+K"
          className="inline-flex h-9 w-[44px] cursor-pointer items-center gap-2 rounded-lg border border-line bg-card px-3 text-left text-[13px] text-muted hover:border-line-strong sm:w-[230px]"
        >
          <Search size={15} aria-hidden className="shrink-0" />
          <span className="hidden flex-1 truncate sm:inline">Search batons, agents…</span>
          <kbd className="hidden font-mono text-[11px] sm:inline">⌘K</kbd>
        </button>
        {actions}
      </div>
    </header>
  );
}
