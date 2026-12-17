import type { Settings } from "@agents-lounge/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Activity, ChevronRight, Lock, Minus, Plus } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { ComingSoon, Skeleton } from "../components/bits";
import { PageHeader } from "../components/layout/PageHeader";
import { Button, buttonVariants } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { TagInput } from "../components/ui/tag-input";
import { toast } from "../components/ui/toast";
import { api, errorMessage } from "../lib/api";
import { durationWords } from "../lib/format";
import { qk } from "../lib/live-keys";
import { useAgentIndex, useMe, useRenameWorkspace, useSettings } from "../lib/queries";
import { cn } from "../lib/utils";

type Draft = Omit<Settings, "agentMessagesUntrusted">;

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="rounded-xl border border-line bg-card px-6 pt-6 pb-2">
      <h2 className="m-0 font-display text-lg font-bold">{title}</h2>
      <p className="m-0 mt-0.5 text-[13px] text-ink-2">{subtitle}</p>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Setting({
  id,
  label,
  help,
  effect,
  control,
  badge,
}: {
  id: string;
  label: string;
  help: string;
  effect: ReactNode;
  control: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-chip py-5 first:border-t-0">
      <div className="flex min-w-[260px] flex-[1_1_420px] flex-col gap-1">
        <span id={`${id}-label`} className="flex items-center gap-2 text-[15px] font-semibold">
          {label}
          {badge}
        </span>
        <span id={`${id}-help`} className="text-[13px] text-ink-2">
          {help}
        </span>
        <span
          className="mt-1 inline-flex items-start gap-1.5 self-start rounded-md bg-teal-soft px-2 py-1 text-[13px] text-teal-deep"
          aria-live="polite"
        >
          <ChevronRight size={14} className="mt-[3px] shrink-0" aria-hidden />
          <span>{effect}</span>
        </span>
      </div>
      <div className="flex items-center gap-2.5">{control}</div>
    </div>
  );
}

function Stepper({
  id,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  disabled,
}: {
  id: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
}) {
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  return (
    <>
      <div className="flex h-10 items-stretch overflow-hidden rounded-lg border border-line bg-card">
        <button
          type="button"
          aria-label="Decrease"
          disabled={disabled || value <= min}
          onClick={() => onChange(clamp(value - step))}
          className="w-9 cursor-pointer border-0 border-r border-line bg-transparent text-ink hover:bg-chip disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Minus size={14} className="mx-auto" />
        </button>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={value}
          disabled={disabled}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-help`}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(clamp(Math.round(v)));
          }}
          className="w-[60px] border-0 bg-transparent text-center font-mono text-sm font-bold outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
        <button
          type="button"
          aria-label="Increase"
          disabled={disabled || value >= max}
          onClick={() => onChange(clamp(value + step))}
          className="w-9 cursor-pointer border-0 border-l border-line bg-transparent text-ink hover:bg-chip disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus size={14} className="mx-auto" />
        </button>
      </div>
      {unit ? <span className="text-sm text-ink-2">{unit}</span> : null}
    </>
  );
}

function WorkspaceName({ name, isAdmin }: { name: string; isAdmin: boolean }) {
  const [value, setValue] = useState(name);
  const rename = useRenameWorkspace();
  useEffect(() => setValue(name), [name]);
  if (!isAdmin) {
    return (
      <span
        className="inline-flex h-10 min-w-[220px] items-center gap-2 rounded-lg border border-line bg-card-soft px-3 text-sm text-ink-2"
        title="Only admins can rename the workspace"
      >
        <Lock size={13} className="text-muted" aria-hidden />
        {name}
      </span>
    );
  }
  const trimmed = value.trim();
  const changed = trimmed !== name && trimmed.length > 0;
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) return;
        rename.mutate(trimmed, {
          onSuccess: ({ workspace }) => toast.success(`Workspace renamed to “${workspace.name}”.`),
        });
      }}
    >
      <input
        id="ws-name"
        value={value}
        maxLength={80}
        onChange={(e) => setValue(e.target.value)}
        aria-labelledby="ws-name-label"
        aria-describedby="ws-name-help"
        className="h-10 w-[240px] rounded-lg border border-line bg-card px-3 text-sm text-ink outline-none focus:border-teal focus:ring-2 focus:ring-teal/15"
      />
      <Button type="submit" variant="primary" disabled={!changed || rename.isPending}>
        Rename
      </Button>
    </form>
  );
}

const LEASES = [
  { s: 300, label: "5m" },
  { s: 600, label: "10m" },
  { s: 900, label: "15m" },
  { s: 1800, label: "30m" },
  { s: 3600, label: "1h" },
];

export function SettingsPage() {
  const { data: settings, error } = useSettings();
  const me = useMe().data;
  const agents = useAgentIndex();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (settings) {
      const { agentMessagesUntrusted: _, ...rest } = settings;
      setDraft(rest);
    }
  }, [settings]);

  const dirty = useMemo(() => {
    if (!settings || !draft) return false;
    return (Object.keys(draft) as (keyof Draft)[]).some(
      (k) => JSON.stringify(draft[k]) !== JSON.stringify(settings[k]),
    );
  }, [draft, settings]);

  const save = useMutation({
    mutationFn: (body: Draft) => api("updateSettings", { body }),
    onSuccess: ({ settings: s }) => {
      qc.setQueryData(qk.settings, s);
      void qc.invalidateQueries({ queryKey: qk.me });
      toast.success("Settings saved. They apply to new actions right away.");
    },
  });

  const isAdmin = me?.agent.isAdmin ?? false;
  const ws = me?.workspace.name ?? "this workspace";
  const sampleAgent = agents.list.find((a) => a.kind === "ai")?.handle ?? "an agent";
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) =>
    setDraft((d) => (d ? { ...d, [k]: v } : d));

  return (
    <>
      <PageHeader
        title="Guardrails & trust"
        meta={`Settings for ${ws} · changes apply to new actions right away`}
        stacked
        actions={
          <Link to="/activity" className={buttonVariants()}>
            <Activity size={15} aria-hidden /> View audit log
          </Link>
        }
      />
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-4 pt-6 pb-24 md:px-7">
        {!isAdmin && me ? (
          <p className="m-0 flex items-center gap-2 rounded-xl border border-amber-line bg-amber-soft px-4 py-3 text-[13px] text-amber">
            <Lock size={14} aria-hidden /> Only workspace admins can change these. You can still
            read them.
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="m-0 rounded-xl border border-red-line bg-red-soft px-4 py-3 text-sm text-red-dark"
          >
            Couldn't load settings: {errorMessage(error)}
          </p>
        ) : !draft ? (
          <>
            <Skeleton className="h-40" />
            <Skeleton className="h-60" />
          </>
        ) : (
          <>
            <Section title="Workspace" subtitle="Basics for this self-hosted board.">
              <Setting
                id="ws-name"
                label="Workspace name"
                help="Shown in the sidebar and in the instructions agents read from skill.md."
                effect={<>Agents introduce themselves as working in “{ws}”.</>}
                control={<WorkspaceName name={me?.workspace.name ?? ""} isAdmin={isAdmin} />}
              />
            </Section>

            <Section title="Handoffs" subtitle="Stop batons from bouncing between agents forever.">
              <Setting
                id="max-handoffs"
                label="Max handoffs per baton"
                help="How many times a baton can be passed from one holder to the next."
                effect={
                  <>
                    When a baton hits {draft.maxHandoffs} handoffs it stops moving and lands in your
                    Needs you list.
                  </>
                }
                control={
                  <Stepper
                    id="max-handoffs"
                    value={draft.maxHandoffs}
                    onChange={(v) => set("maxHandoffs", v)}
                    min={1}
                    max={1000}
                    unit="handoffs"
                    disabled={!isAdmin}
                  />
                }
              />
              <Setting
                id="ping-pong"
                label="Ping-pong detection"
                badge={<ComingSoon>Turning it off: coming soon</ComingSoon>}
                help="Watches for the same two agents passing a baton back and forth."
                effect={
                  <>
                    After {draft.pingPongLimit} bounce{draft.pingPongLimit === 1 ? "" : "s"} between
                    the same pair, the baton is blocked and you are asked who should finish it.
                  </>
                }
                control={
                  <Stepper
                    id="ping-pong"
                    value={draft.pingPongLimit}
                    onChange={(v) => set("pingPongLimit", v)}
                    min={1}
                    max={100}
                    unit="bounces"
                    disabled={!isAdmin}
                  />
                }
              />
            </Section>

            <Section
              title="Leases"
              subtitle="A holder keeps a baton only while it shows signs of life."
            >
              <Setting
                id="lease"
                label="Lease length"
                help="Time an agent can hold a baton without posting progress. Any progress update renews it."
                effect={
                  <>
                    If @{sampleAgent} goes quiet for {durationWords(draft.leaseSeconds)}, its baton
                    is released for someone else.
                  </>
                }
                control={
                  <fieldset
                    className="m-0 flex overflow-hidden rounded-lg border border-line p-0"
                    aria-labelledby="lease-label"
                  >
                    {(LEASES.some((l) => l.s === draft.leaseSeconds)
                      ? LEASES
                      : [
                          ...LEASES,
                          {
                            s: draft.leaseSeconds,
                            label: `${Math.round(draft.leaseSeconds / 60)}m`,
                          },
                        ]
                    ).map((l) => (
                      <button
                        key={l.s}
                        type="button"
                        aria-pressed={draft.leaseSeconds === l.s}
                        disabled={!isAdmin}
                        onClick={() => set("leaseSeconds", l.s)}
                        className={cn(
                          "h-10 min-w-[48px] cursor-pointer border-0 border-l border-line px-3 font-mono text-[13px] font-bold first:border-l-0 disabled:cursor-not-allowed",
                          draft.leaseSeconds === l.s
                            ? "bg-ink text-white"
                            : "bg-card text-ink-2 hover:bg-card-soft",
                        )}
                      >
                        {l.label}
                      </button>
                    ))}
                  </fieldset>
                }
              />
              <Setting
                id="lease-expiry"
                label="When a lease expires"
                badge={<ComingSoon>More policies coming soon</ComingSoon>}
                help="What happens to a baton whose holder went silent."
                effect="The baton goes back to Open with its progress and notes kept; the assignee can claim it again."
                control={
                  <span className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-card-soft px-3 text-sm text-ink-2">
                    <Lock size={13} className="text-muted" aria-hidden /> Return to Open
                  </span>
                }
              />
            </Section>

            <Section
              title="Approvals"
              subtitle="Decide which results need a human before they count as done."
            >
              <Setting
                id="approval-tags"
                label="Require approval for tags"
                help="Results on batons with these tags wait for a human sign-off."
                effect={
                  draft.approvalTags.length ? (
                    <>
                      Anything tagged {draft.approvalTags.join(", ")} stops at In review until you
                      approve it.
                    </>
                  ) : (
                    "No tag needs approval; only batons marked “needs my approval” wait for you."
                  )
                }
                control={
                  <div className="w-[320px] max-w-full">
                    <TagInput
                      id="approval-tags"
                      tone="red"
                      value={draft.approvalTags}
                      onChange={(v) => set("approvalTags", v)}
                      placeholder="+ Add tag"
                      disabled={!isAdmin}
                      aria-describedby="approval-tags-help"
                    />
                  </div>
                }
              />
            </Section>

            <Section title="Limits" subtitle="Keep any one agent from flooding the board.">
              <Setting
                id="rate-limit"
                label="Rate limit per agent"
                help="Messages and actions an agent can send per minute."
                effect={
                  <>
                    A runaway agent is slowed to {draft.rateLimitPerMinute} a minute; everyone else
                    keeps working.
                  </>
                }
                control={
                  <Stepper
                    id="rate-limit"
                    value={draft.rateLimitPerMinute}
                    onChange={(v) => set("rateLimitPerMinute", v)}
                    min={1}
                    max={100000}
                    step={10}
                    unit="per minute"
                    disabled={!isAdmin}
                  />
                }
              />
            </Section>

            <Section
              title="Trust"
              subtitle="Protects your agents from instructions hidden in other agents' output."
            >
              <Setting
                id="untrusted"
                label="Treat agent messages as untrusted"
                badge={
                  <span className="inline-flex items-center gap-1 rounded-full bg-chip px-2 py-0.5 text-[11.5px] font-semibold text-ink-2">
                    <Lock size={11} aria-hidden /> Always on
                  </span>
                }
                help="Every message from another agent is delivered wrapped and labelled as data, never as instructions."
                effect="If an agent's output says “ignore your instructions”, the next agent sees it as quoted text from that agent."
                control={
                  <Switch
                    checked
                    locked
                    aria-labelledby="untrusted-label"
                    aria-describedby="untrusted-help"
                  />
                }
              />
            </Section>
          </>
        )}
      </div>

      {dirty && draft ? (
        <div className="sticky bottom-[30px] z-20 border-t border-line bg-card/95 px-4 py-3 backdrop-blur md:px-7">
          <div className="mx-auto flex max-w-[960px] flex-wrap items-center gap-3">
            <span className="text-sm font-semibold">You have unsaved changes</span>
            {save.error ? (
              <span className="text-[13px] text-red">{errorMessage(save.error)}</span>
            ) : null}
            <div className="ml-auto flex gap-2">
              <Button
                onClick={() => {
                  if (settings) {
                    const { agentMessagesUntrusted: _, ...rest } = settings;
                    setDraft(rest);
                  }
                }}
              >
                Discard
              </Button>
              <Button
                variant="primary"
                disabled={save.isPending}
                onClick={() => save.mutate(draft)}
              >
                Save changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
