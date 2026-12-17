import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "./components/ui/toast";
import { TooltipProvider } from "./components/ui/tooltip";
import { setDemoBackend } from "./lib/api";
import { queryClient, router } from "./router";
import "./index.css";

/**
 * Demo mode serves mock data from local fixtures instead of the server. It is
 * only compiled in for dev builds, or when VITE_DEMO=1 is set at build time.
 * Turn it on with `?demo` (or `pnpm dev:demo`), off with `?demo=0`.
 */
async function maybeEnableDemo() {
  if (import.meta.env.DEV || import.meta.env.VITE_DEMO === "1") {
    const param = new URLSearchParams(window.location.search).get("demo");
    if (param === "0") sessionStorage.removeItem("agents-lounge-demo");
    else if (param !== null) sessionStorage.setItem("agents-lounge-demo", "1");
    const on =
      import.meta.env.VITE_DEMO === "1" || sessionStorage.getItem("agents-lounge-demo") === "1";
    if (on) {
      const { createDemoBackend } = await import("./demo/backend");
      setDemoBackend(createDemoBackend());
    }
  }
}

async function boot() {
  await maybeEnableDemo();
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

void boot();
