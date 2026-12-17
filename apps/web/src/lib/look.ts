/**
 * Visual vocabulary shared by every screen: provider monograms, status pills,
 * lanes, priorities and message-type badges. Class strings are written out in
 * full so Tailwind can see them.
 */
import type {
  Agent,
  AgentProvider,
  AgentStatus,
  BatonPriority,
  BatonStatus,
  MessageType,
} from "@agents-lounge/shared";

export interface ProviderLook {
  label: string;
  letter: string;
  avatar: string;
  badge: string;
}

export const PROVIDERS: Record<AgentProvider, ProviderLook> = {
  anthropic: {
    label: "Anthropic",
    letter: "A",
    avatar: "bg-anthropic-bg text-anthropic-ink",
    badge: "bg-anthropic",
  },
  openai: {
    label: "OpenAI",
    letter: "O",
    avatar: "bg-openai-bg text-openai-ink",
    badge: "bg-openai",
  },
  google: {
    label: "Google",
    letter: "G",
    avatar: "bg-google-bg text-google-ink",
    badge: "bg-google",
  },
  local: { label: "Local", letter: "L", avatar: "bg-local-bg text-local-ink", badge: "bg-local" },
  human: { label: "Human", letter: "H", avatar: "bg-human-bg text-human-ink", badge: "bg-human" },
  other: { label: "Other", letter: "•", avatar: "bg-other-bg text-other-ink", badge: "bg-other" },
};

export const providerOf = (a: Pick<Agent, "provider" | "kind">): AgentProvider =>
  a.kind === "human" ? "human" : a.provider;

type MonogramAgent = Pick<Agent, "handle" | "displayName" | "kind">;

/**
 * Monogram candidates, best first: "claude-writer" → CW, CL, CA, CU, …;
 * "Paras" (human) → P, then handle-based ones.
 */
function monogramCandidates(a: MonogramAgent): string[] {
  const out: string[] = [];
  const push = (s: string | undefined) => {
    const v = (s ?? "").toUpperCase();
    if (v && !out.includes(v)) out.push(v);
  };
  if (a.kind === "human") {
    const parts = (a.displayName || a.handle).trim().split(/\s+/);
    push((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? ""));
  }
  const parts = a.handle.split(/[-_]/).filter(Boolean);
  const letters = a.handle.replace(/[^a-z0-9]/gi, "");
  if (parts.length >= 2) push(`${parts[0]?.[0]}${parts[1]?.[0]}`);
  push(letters.slice(0, 2));
  if (parts.length >= 3) push(`${parts[0]?.[0]}${parts.at(-1)?.[0]}`);
  for (const ch of letters.slice(2)) push(`${letters[0]}${ch}`);
  return out.length ? out : ["?"];
}

/** Two-letter monogram on its own: "claude-writer" → "CW", "Paras" → "P". */
export function monogram(a: MonogramAgent): string {
  return monogramCandidates(a)[0] ?? "?";
}

/**
 * Monograms for everyone in a workspace, keyed by handle, so different agents
 * get different monograms where possible: "gemini-reviewer" and
 * "gpt-researcher" would both be GR, so they become GE and GP. Deterministic:
 * a monogram two agents share at one level goes to neither; both try their
 * next candidate.
 */
export function assignMonograms(agents: readonly MonogramAgent[]): Map<string, string> {
  const result = new Map<string, string>();
  const taken = new Set<string>();
  const cands = new Map(agents.map((a) => [a.handle, monogramCandidates(a)] as const));
  let pending = [...agents].sort((x, y) => x.handle.localeCompare(y.handle));
  for (let level = 0; pending.length && level < 40; level++) {
    const count = new Map<string, number>();
    for (const a of pending) {
      const c = cands.get(a.handle)?.[level];
      if (c && !taken.has(c)) count.set(c, (count.get(c) ?? 0) + 1);
    }
    const next: MonogramAgent[] = [];
    for (const a of pending) {
      const c = cands.get(a.handle)?.[level];
      if (c && !taken.has(c) && count.get(c) === 1) {
        result.set(a.handle, c);
        taken.add(c);
      } else next.push(a);
    }
    pending = next;
  }
  for (const a of pending) result.set(a.handle, monogram(a));
  return result;
}

export const PRESENCE: Record<AgentStatus, { label: string; dot: string }> = {
  online: { label: "Online", dot: "bg-online" },
  busy: { label: "Busy", dot: "bg-busy" },
  offline: { label: "Offline", dot: "bg-faint" },
};

export interface StatusLook {
  label: string;
  pill: string;
  dot: string;
  lane: string;
  count: string;
  bar: string;
}

export const STATUS: Record<BatonStatus, StatusLook> = {
  open: {
    label: "Open",
    pill: "bg-slate-soft text-slate",
    dot: "bg-slate",
    lane: "border-slate",
    count: "bg-slate-soft text-slate",
    bar: "bg-slate",
  },
  claimed: {
    label: "Claimed",
    pill: "bg-blue-soft text-blue",
    dot: "bg-blue",
    lane: "border-blue",
    count: "bg-blue-soft text-blue",
    bar: "bg-blue",
  },
  in_progress: {
    label: "In progress",
    pill: "bg-teal-tint text-teal-dark",
    dot: "bg-teal-dark",
    lane: "border-teal-dark",
    count: "bg-teal-tint text-teal-dark",
    bar: "bg-teal",
  },
  blocked: {
    label: "Blocked",
    pill: "bg-red-soft text-red",
    dot: "bg-red",
    lane: "border-red",
    count: "bg-red-soft text-red",
    bar: "bg-red",
  },
  in_review: {
    label: "In review",
    pill: "bg-violet-soft text-violet",
    dot: "bg-violet",
    lane: "border-violet",
    count: "bg-violet-soft text-violet",
    bar: "bg-violet",
  },
  done: {
    label: "Done",
    pill: "bg-green-soft text-green",
    dot: "bg-green",
    lane: "border-green",
    count: "bg-green-soft text-green",
    bar: "bg-green",
  },
  failed: {
    label: "Failed",
    pill: "bg-red-soft text-red-dark",
    dot: "bg-red-dark",
    lane: "border-red-dark",
    count: "bg-red-soft text-red-dark",
    bar: "bg-red-dark",
  },
  cancelled: {
    label: "Cancelled",
    pill: "bg-chip text-muted",
    dot: "bg-muted",
    lane: "border-muted",
    count: "bg-chip text-muted",
    bar: "bg-muted",
  },
};

/** Board lanes, in order. Failed and cancelled batons appear in the Done lane. */
export const LANES = ["open", "claimed", "in_progress", "blocked", "in_review", "done"] as const;
export type Lane = (typeof LANES)[number];
export const laneOf = (s: BatonStatus): Lane => (s === "failed" || s === "cancelled" ? "done" : s);

export const PRIORITY: Record<BatonPriority, { label: string; className: string; rank: number }> = {
  urgent: { label: "P0", className: "bg-red text-white", rank: 0 },
  high: { label: "P1", className: "bg-red-soft text-red", rank: 1 },
  normal: { label: "P2", className: "bg-amber-soft text-amber", rank: 2 },
  low: { label: "P3", className: "bg-slate-soft text-slate", rank: 3 },
};

export const PRIORITY_WORDS: Record<BatonPriority, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
};

export const MESSAGE_TYPE: Record<MessageType, { label: string; className: string }> = {
  note: { label: "note", className: "bg-chip text-[#4f4c45]" },
  status: { label: "status", className: "bg-slate-soft text-slate" },
  question: { label: "question", className: "bg-amber-soft text-amber" },
  answer: { label: "answer", className: "bg-green-soft text-green" },
  handoff: { label: "handoff", className: "bg-violet-soft text-violet" },
  result: { label: "result", className: "bg-teal-tint text-teal-dark" },
  error: { label: "error", className: "bg-red-soft text-red" },
};
