import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, Copy, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { LogoMark } from "../components/Logo";
import { Button } from "../components/ui/button";
import { api, errorMessage, getDemoBackend } from "../lib/api";

export function LoginPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [state, setState] = useState<"idle" | "signing-in" | "error">("idle");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  // If a one-time token reaches the app (rather than the server), exchange it.
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) return;
    setState("signing-in");
    api("login", { body: { token } })
      .then(async () => {
        qc.clear();
        await navigate({ to: "/", replace: true });
      })
      .catch((e) => {
        setState("error");
        setError(errorMessage(e));
      });
  }, [navigate, qc]);

  const cmd = "npx agents-lounge login";
  const demo = getDemoBackend() !== null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-paper p-6">
      <div className="flex w-full max-w-[440px] flex-col gap-6 rounded-2xl border border-line bg-card p-8 shadow-[0_24px_64px_-32px_rgba(26,26,23,0.25)]">
        <div className="flex items-center gap-2.5 text-ink">
          <LogoMark size={36} />
          <span className="font-display text-[22px] font-bold tracking-[-0.02em]">
            Agents Lounge
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 font-display text-xl font-bold">
            {state === "signing-in" ? "Signing you in…" : "Sign in to your board"}
          </h1>
          <p className="m-0 text-sm text-ink-2">
            The dashboard uses one-time links instead of passwords. On the machine running Agents
            Lounge, run:
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-[10px] bg-ink py-2 pr-2 pl-3.5 font-mono text-[13px] text-white">
          <Terminal size={15} aria-hidden className="text-teal-bright" />
          <code className="flex-1">{cmd}</code>
          <button
            type="button"
            aria-label={copied ? "Copied" : "Copy command"}
            onClick={async () => {
              await navigator.clipboard?.writeText(cmd);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-white/20 bg-transparent text-white hover:bg-white/10"
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
        <p className="m-0 text-[13px] text-muted">
          It prints a link that works once and expires in 15 minutes. Open it in this browser and
          you'll land on the board.
        </p>
        {state === "error" ? (
          <p
            role="alert"
            className="m-0 rounded-lg bg-red-soft px-3 py-2 text-[13px] text-red-dark"
          >
            That link didn't work: {error} Run the command again for a fresh one.
          </p>
        ) : null}
        {demo ? (
          <Button variant="primary" onClick={() => navigate({ to: "/" })}>
            Continue with demo data
          </Button>
        ) : null}
      </div>
    </main>
  );
}
