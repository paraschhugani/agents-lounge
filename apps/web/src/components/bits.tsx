/**
 * Small presentational pieces used across screens.
 */
import type {
  Agent,
  AgentStatus,
  BatonPriority,
  BatonStatus,
  MessageType,
} from "@agents-lounge/shared";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import {
  MESSAGE_TYPE,
  monogram,
  PRESENCE,
  PRIORITY,
  PROVIDERS,
  providerOf,
  STATUS,
} from "../lib/look";
import { useMonograms } from "../lib/queries";
import { cn } from "../lib/utils";

type AvatarAgent = Pick<Agent, "handle" | "displayName" | "kind" | "provider">;

const AVATAR_SIZES = {
  xs: { box: "h-[18px] w-[18px] text-[8px]", badge: null },
  sm: { box: "h-[22px] w-[22px] text-[10px]", badge: "h-[13px] w-[13px] text-[8px]" },
  md: { box: "h-[30px] w-[30px] text-[11px]", badge: "h-[13px] w-[13px] text-[8px]" },
  lg: { box: "h-[34px] w-[34px] text-xs", badge: "h-[14px] w-[14px] text-[8px]" },
  xl: { box: "h-10 w-10 text-[15px]", badge: "h-[17px] w-[17px] text-[11px]" },
  xxl: { box: "h-11 w-11 text-base", badge: "h-[18px] w-[18px] text-[11px]" },
} as const;

/** Monogram avatar with the provider's corner badge (A, O, G, L, H). */
export function Avatar({
  agent,
  size = "md",
  className,
}: {
  agent: AvatarAgent | undefined;
  size?: keyof typeof AVATAR_SIZES;
  className?: string;
}) {
  const s = AVATAR_SIZES[size];
  const monograms = useMonograms();
  if (!agent) {
    return (
      <span
        aria-hidden
        className={cn(
          "inline-flex shrink-0 rounded-full border-[1.5px] border-dashed border-faint",
          s.box,
          className,
        )}
      />
    );
  }
  const p = PROVIDERS[providerOf(agent)];
  return (
    <span className={cn("relative inline-flex h-fit shrink-0", className)}>
      <span
        aria-hidden
        className={cn(
          "flex items-center justify-center rounded-full font-display font-bold tracking-[-0.02em]",
          s.box,
          p.avatar,
        )}
      >
        {monograms?.get(agent.handle) ?? monogram(agent)}
      </span>
      {s.badge ? (
        <span
          title={p.label}
          className={cn(
            "absolute -right-1 -bottom-[3px] box-border flex items-center justify-center rounded-[4px] border-2 border-white font-mono font-bold text-white",
            s.badge,
            p.badge,
          )}
        >
          {p.letter}
        </span>
      ) : null}
    </span>
  );
}

export function ProviderChip({ agent }: { agent: AvatarAgent }) {
  const p = PROVIDERS[providerOf(agent)];
  return (
    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted">
      <span
        aria-hidden
        className={cn(
          "inline-flex h-[14px] w-[14px] items-center justify-center rounded-[3px] text-[9px] font-bold text-white",
          p.badge,
        )}
      >
        {p.letter}
      </span>
      {p.label}
    </span>
  );
}

export function PresenceDot({ status, className }: { status: AgentStatus; className?: string }) {
  return (
    <span
      role="img"
      aria-label={PRESENCE[status].label}
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full", PRESENCE[status].dot, className)}
    />
  );
}

export function StatusPill({ status, className }: { status: BatonStatus; className?: string }) {
  const s = STATUS[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[5px] whitespace-nowrap rounded-full px-2 py-0.5 text-xs leading-[18px] font-semibold",
        s.pill,
        className,
      )}
    >
      <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", s.dot)} />
      {s.label}
    </span>
  );
}

export function PriorityTag({ priority }: { priority: BatonPriority }) {
  const p = PRIORITY[priority];
  return (
    <span
      title={`Priority ${priority}`}
      className={cn("rounded-[4px] px-1.5 py-px font-mono text-[11px] font-bold", p.className)}
    >
      {p.label}
    </span>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "whitespace-nowrap rounded-[4px] bg-chip px-1.5 py-0.5 font-mono text-[11px] text-muted",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function TypeBadge({ type }: { type: MessageType }) {
  const t = MESSAGE_TYPE[type];
  return (
    <span
      className={cn(
        "rounded-[4px] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em]",
        t.className,
      )}
    >
      {t.label}
    </span>
  );
}

export function ProgressBar({
  value,
  barClass = "bg-teal",
  label = "Progress",
  className,
}: {
  value: number;
  barClass?: string;
  label?: string;
  className?: string;
}) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("h-[5px] overflow-hidden rounded-full bg-chip", className)}
    >
      <div className={cn("h-full rounded-full", barClass)} style={{ width: `${v}%` }} />
    </div>
  );
}

export function CountBadge({ n, tone = "red" }: { n: number; tone?: "red" | "teal" }) {
  return (
    <span
      className={cn(
        "rounded-full px-[7px] py-px font-mono text-[10.5px] font-bold text-white",
        tone === "red" ? "bg-red" : "bg-teal",
      )}
    >
      {n}
    </span>
  );
}

export function Card({
  children,
  className,
  as: As = "section",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "article" | "div" | "aside";
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={cn("rounded-xl border border-line bg-card", className)} {...rest}>
      {children}
    </As>
  );
}

export function FilterChip({
  active,
  children,
  count,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px]",
        active
          ? "border-ink bg-ink font-semibold text-white"
          : "border-line bg-card font-medium text-ink-2 hover:border-line-strong",
      )}
    >
      {children}
      {count !== undefined ? (
        <span className="font-mono text-[11px] opacity-80">{count}</span>
      ) : null}
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-xl border-[1.5px] border-dashed border-line-strong bg-card-soft px-6 py-10 text-center",
        className,
      )}
    >
      {icon ? (
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-soft text-teal">
          {icon}
        </span>
      ) : null}
      <span className="font-display text-base font-bold text-ink">{title}</span>
      {children ? <div className="max-w-[420px] text-[13px] text-muted">{children}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-lg bg-chip", className)} />;
}

/**
 * Renders message text: @mentions highlighted, `code` as chips, AL-12 refs as
 * links. Text is never interpreted as HTML.
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(`[^`\n]+`|@[a-z0-9][a-z0-9_-]{0,39}|\bAL-\d+\b|\*\*[^*\n]+\*\*)/gi);
  return (
    <span className={cn("whitespace-pre-wrap break-words", className)}>
      {parts.map((part, i) => {
        // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional and static.
        if (!part) return <Fragment key={i} />;
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional
            <code key={i} className="code-chip">
              {part.slice(1, -1)}
            </code>
          );
        }
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          // biome-ignore lint/suspicious/noArrayIndexKey: positional
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith("@")) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional
            <span key={i} className="mention">
              {part}
            </span>
          );
        }
        if (/^AL-\d+$/i.test(part)) {
          return (
            <Link
              // biome-ignore lint/suspicious/noArrayIndexKey: positional
              key={i}
              to="/batons/$ref"
              params={{ ref: part.toUpperCase() }}
              className="font-mono text-[0.92em] font-semibold"
            >
              {part.toUpperCase()}
            </Link>
          );
        }
        // biome-ignore lint/suspicious/noArrayIndexKey: positional
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </span>
  );
}

export function AgentName({ agent, className }: { agent: Agent | undefined; className?: string }) {
  if (!agent) return <span className={cn("text-muted", className)}>unknown</span>;
  return (
    <Link
      to="/agents/$handle"
      params={{ handle: agent.handle }}
      className={cn("font-semibold text-ink no-underline hover:underline", className)}
    >
      @{agent.handle}
    </Link>
  );
}

/** Marks a planned feature that is not built yet. Never clickable. */
export function ComingSoon({ children = "Coming soon" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full bg-chip px-2 py-0.5 text-[11.5px] font-semibold text-ink-2">
      {children}
    </span>
  );
}
