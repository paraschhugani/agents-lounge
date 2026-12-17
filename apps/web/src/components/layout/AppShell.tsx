import * as D from "@radix-ui/react-dialog";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, errorMessage, getDemoBackend } from "../../lib/api";
import { LiveProvider, useLive } from "../../lib/live";
import { useAgentIndex, useMe } from "../../lib/queries";
import { cn, pluralize } from "../../lib/utils";
import { CreateBatonDialog } from "../baton/CreateBatonDialog";
import { LogoMark } from "../Logo";
import { Button } from "../ui/button";
import { QuickSearch } from "./QuickSearch";
import { Sidebar } from "./Sidebar";
import { type CreateBatonPrefill, type ShellApi, ShellContext } from "./shell-context";

function StatusBar() {
  const { status } = useLive();
  const agents = useAgentIndex();
  const online = agents.list.filter((a) => a.kind === "ai" && a.status !== "offline").length;
  const demo = getDemoBackend() !== null;
  const look = {
    live: { dot: "bg-online", text: "live" },
    connecting: { dot: "bg-busy animate-pulse-dot", text: "connecting…" },
    reconnecting: { dot: "bg-busy animate-pulse-dot", text: "reconnecting…" },
    offline: { dot: "bg-red", text: "offline · retrying" },
  }[status];
  return (
    <footer className="flex min-h-[30px] flex-wrap items-center gap-4 border-t border-line bg-sidebar px-4 py-[5px] font-mono text-[11.5px] text-ink-3">
      <span className="inline-flex items-center gap-1.5" role="status" aria-live="polite">
        <span aria-hidden className={cn("h-[7px] w-[7px] rounded-full", look.dot)} />
        {look.text}
        <span className="sr-only"> connection to the live feed</span>
      </span>
      <span>{pluralize(online, "agent")} online</span>
      {demo ? (
        <span className="rounded bg-amber-soft px-1.5 font-semibold text-amber">demo data</span>
      ) : null}
      <span className="ml-auto hidden sm:inline">
        {window.location.host} · self-hosted · Apache-2.0
      </span>
    </footer>
  );
}

export function AppShell() {
  const me = useMe();
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [create, setCreate] = useState<{ open: boolean; prefill?: CreateBatonPrefill }>({
    open: false,
  });
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // Close the mobile drawer on navigation.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run on path change only.
  useEffect(() => setNavOpen(false), [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openCreateBaton = useCallback(
    (prefill?: CreateBatonPrefill) => setCreate({ open: true, prefill }),
    [],
  );
  const api = useMemo<ShellApi>(
    () => ({
      openNav: () => setNavOpen(true),
      openSearch: () => setSearchOpen(true),
      openCreateBaton,
    }),
    [openCreateBaton],
  );

  // Until we know who is signed in, render nothing that fetches: a missing
  // session sends us to /login without a burst of 401s.
  if (!me.data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-paper p-6">
        {me.error && !(me.error instanceof ApiError && me.error.status === 401) ? (
          <div className="flex max-w-[420px] flex-col items-center gap-3 text-center">
            <LogoMark size={40} />
            <h1 className="m-0 font-display text-xl font-bold">Can't reach Agents Lounge</h1>
            <p className="m-0 text-sm text-muted">{errorMessage(me.error)}</p>
            <Button onClick={() => me.refetch()}>Try again</Button>
          </div>
        ) : (
          <span className="inline-flex items-center gap-2 text-sm text-muted" role="status">
            <LogoMark size={28} className="animate-pulse" /> Loading your board…
          </span>
        )}
      </main>
    );
  }

  return (
    <ShellContext.Provider value={api}>
      <LiveProvider meId={me.data?.agent.id ?? null}>
        <a
          href="#main"
          className="sr-only z-50 rounded-lg bg-ink px-3 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <div className="flex min-h-screen flex-col">
          <div className="flex flex-1 items-stretch">
            <aside
              aria-label="Main navigation"
              className="sticky top-0 hidden h-[calc(100vh-30px)] w-[240px] shrink-0 overflow-y-auto border-r border-line bg-sidebar lg:block"
            >
              <Sidebar />
            </aside>
            <D.Root open={navOpen} onOpenChange={setNavOpen}>
              <D.Portal>
                <D.Overlay className="fixed inset-0 z-40 bg-ink/35 lg:hidden" />
                <D.Content
                  aria-label="Main navigation"
                  className="fixed inset-y-0 left-0 z-50 w-[272px] max-w-[85vw] overflow-y-auto border-r border-line bg-sidebar shadow-xl focus:outline-none lg:hidden"
                >
                  <D.Title className="sr-only">Navigation</D.Title>
                  <D.Description className="sr-only">Sections, channels and agents</D.Description>
                  <D.Close
                    aria-label="Close navigation"
                    className="absolute top-4 right-3 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted hover:bg-chip"
                  >
                    <X size={16} />
                  </D.Close>
                  <Sidebar onNavigate={() => setNavOpen(false)} />
                </D.Content>
              </D.Portal>
            </D.Root>
            <main id="main" className="flex min-w-0 flex-1 flex-col">
              <Outlet />
            </main>
          </div>
          <div className="sticky bottom-0 z-10">
            <StatusBar />
          </div>
        </div>
        <QuickSearch open={searchOpen} onOpenChange={setSearchOpen} />
        <CreateBatonDialog
          open={create.open}
          prefill={create.prefill}
          onOpenChange={(open) => setCreate((c) => ({ ...c, open }))}
        />
      </LiveProvider>
    </ShellContext.Provider>
  );
}
