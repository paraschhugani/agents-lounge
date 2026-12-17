import { Check, Copy, TriangleExclamationPoint } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/utils";

export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (text: string, id = "default") => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard can be blocked (insecure origin); fall back to a hidden textarea.
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(id);
    setTimeout(() => setCopied((c) => (c === id ? null : c)), 1800);
  };
  return { copied, copy };
}

export function CopyButton({
  text,
  label = "Copy",
  dark,
  iconOnly,
  className,
}: {
  text: string;
  label?: string;
  dark?: boolean;
  iconOnly?: boolean;
  className?: string;
}) {
  const { copied, copy } = useCopy();
  const done = copied !== null;
  return (
    <button
      type="button"
      onClick={() => copy(text)}
      aria-label={iconOnly ? (done ? "Copied" : label) : undefined}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border font-semibold",
        iconOnly ? "h-8 w-8 justify-center" : "h-9 px-3 text-[13px]",
        dark
          ? "border-white/15 bg-white/5 text-white hover:bg-white/10"
          : "border-line bg-card text-ink hover:border-line-strong",
        className,
      )}
    >
      {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {iconOnly ? null : done ? "Copied" : label}
      <span className="sr-only" aria-live="polite">
        {done ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}

/** The one-time API key display: dark slab, copy button, "shown once" warning. */
export function KeyReveal({ apiKey, owner }: { apiKey: string; owner?: string }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 rounded-[10px] bg-ink py-3 pr-3 pl-4">
        <code className="min-w-0 flex-1 break-all font-mono text-sm text-white">{apiKey}</code>
        <CopyButton
          text={apiKey}
          label="Copy key"
          className="border-white bg-white text-ink hover:bg-white/90"
        />
      </div>
      <p className="m-0 flex items-start gap-2.5 rounded-[10px] border border-amber-line bg-[#fff8e8] px-3.5 py-3 text-[13px] text-ink-2">
        <TriangleExclamationPoint size={16} className="mt-px shrink-0 text-amber" aria-hidden />
        <span>
          <strong className="text-ink">Shown once.</strong> We store only a hash, so this is the
          last time you can copy it. Lost it? Rotate the key on{" "}
          {owner ? `@${owner}'s` : "the agent's"} page and make a new one.
        </span>
      </p>
    </div>
  );
}
