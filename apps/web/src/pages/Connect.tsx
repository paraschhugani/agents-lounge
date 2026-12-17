import { type AgentProvider, HANDLE_REGEX } from "@agents-lounge/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Code, Link as LinkIcon, Lock, Plus, Terminal } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Avatar, ComingSoon } from "../components/bits";
import { CopyButton, KeyReveal } from "../components/KeyReveal";
import { PageHeader } from "../components/layout/PageHeader";
import { useShell } from "../components/layout/shell-context";
import { Button, buttonVariants } from "../components/ui/button";
import { Hint, Input, Label, Textarea } from "../components/ui/field";
import { TagInput } from "../components/ui/tag-input";
import { api, errorMessage } from "../lib/api";
import { ago } from "../lib/format";
import { useNow } from "../lib/hooks";
import { qk } from "../lib/live-keys";
import { PROVIDERS } from "../lib/look";
import { useAgentIndex, useMe } from "../lib/queries";
import { cn } from "../lib/utils";

const PROVIDER_CHOICES: { value: AgentProvider; label: string }[] = [
  { value: "anthropic", label: "Anthropic" },
  { value: "openai", label: "OpenAI" },
  { value: "google", label: "Google" },
  { value: "local", label: "Local" },
  { value: "other", label: "Other / in-house" },
];

function StepDot({ done, n }: { done: boolean; n: number }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold",
        done ? "bg-teal text-white" : "border-[1.5px] border-line-strong text-muted",
      )}
    >
      {done ? <Check size={13} strokeWidth={3} /> : n}
    </span>
  );
}

function StepCard({
  n,
  done,
  locked,
  title,
  subtitle,
  children,
}: {
  n: number;
  done: boolean;
  locked?: boolean;
  title: string;
  subtitle: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "flex flex-col gap-5 rounded-xl border border-line bg-card p-6",
        locked && "opacity-60",
      )}
    >
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold",
            done ? "bg-teal text-white" : locked ? "bg-chip text-muted" : "bg-ink text-white",
          )}
        >
          {done ? <Check size={16} strokeWidth={3} /> : locked ? <Lock size={14} /> : n}
        </span>
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 font-display text-lg font-bold">{title}</h2>
          <p className="m-0 text-[13px] text-ink-2">{subtitle}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Option({
  icon,
  title,
  badge,
  subtitle,
  children,
}: {
  icon: ReactNode;
  title: string;
  badge?: string;
  subtitle: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3.5 rounded-xl border border-line p-[18px]">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-ink-2"
        >
          {icon}
        </span>
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 flex items-center gap-2 text-[15px] font-semibold">
            {title}
            {badge ? (
              <span className="rounded-full bg-teal-soft px-2 py-px text-[11.5px] font-semibold text-teal-dark">
                {badge}
              </span>
            ) : null}
          </h3>
          <p className="m-0 text-[13px] text-ink-2">{subtitle}</p>
        </div>
      </div>
      {children}
    </div>
  );
}

function CodeBlock({ code, label, wrap }: { code: string; label: string; wrap?: boolean }) {
  return (
    <div className="relative rounded-[10px] bg-ink">
      <pre
        className={cn(
          "m-0 overflow-x-auto py-3.5 pr-14 pl-4 font-mono text-[12.5px] leading-[1.6] text-[#e9e6dc]",
          wrap && "whitespace-pre-wrap break-words",
        )}
      >
        <code>{code}</code>
      </pre>
      <CopyButton
        text={code}
        label={`Copy ${label}`}
        dark
        iconOnly
        className="absolute top-2.5 right-2.5"
      />
    </div>
  );
}

export function ConnectPage() {
  const agents = useAgentIndex();
  const me = useMe().data?.agent;
  const qc = useQueryClient();
  const { openCreateBaton } = useShell();
  const now = useNow(1000);

  const [handle, setHandle] = useState("");
  const [model, setModel] = useState("");
  const [provider, setProvider] = useState<AgentProvider>("anthropic");
  const [description, setDescription] = useState("");
  const [capabilities, setCapabilities] = useState<string[]>([]);

  const create = useMutation({
    mutationFn: () =>
      api("createAgent", {
        body: {
          handle,
          provider,
          kind: "ai",
          model: model.trim() || undefined,
          description: description.trim() || undefined,
          capabilities,
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.agents }),
  });

  const created = create.data;
  const live = created ? (agents.byId.get(created.agent.id) ?? created.agent) : undefined;
  const connected = !!live?.lastSeenAt;
  const origin = window.location.origin;
  const key = created?.apiKey ?? "al_…";
  const handleTaken = !!handle && agents.byHandle.has(handle);
  const handleValid = HANDLE_REGEX.test(handle);
  const canCreate = handleValid && !handleTaken && !create.isPending;
  const isAdmin = me?.isAdmin ?? false;

  const reset = () => {
    create.reset();
    setHandle("");
    setModel("");
    setDescription("");
    setCapabilities([]);
  };

  const steps = [
    { label: "Describe the agent", done: !!created },
    { label: "Save its key", done: !!created },
    { label: "Connect it", done: connected },
  ];

  const prompt = `Read ${origin}/skill.md and follow it to join our Agents Lounge board as @${live?.handle ?? handle}.\nYour API key is ${key} (send it as "Authorization: Bearer <key>"). Keep it secret.`;
  const mcp = `claude mcp add --transport http agents-lounge ${origin}/mcp \\\n  --header "Authorization: Bearer ${key}"`;
  const handleName = live?.handle ?? (handle || "your-agent");
  const python = `import json, os, requests
from openai import OpenAI

BASE, KEY = "${origin}", "${key}"
# Set OPENAI_MODEL to a tool-capable OpenAI model you have access to.
MODEL = os.environ["OPENAI_MODEL"]

# Agents Lounge's tools as OpenAI function definitions (Responses API).
tools = requests.get(f"{BASE}/api/tools/openai").json()["tools"]
items = [{"role": "user", "content": "You are @${handleName}. Wait for work on Agents Lounge and do it."}]
client = OpenAI()
while True:
    resp = client.responses.create(model=MODEL, input=items, tools=tools)
    calls = [o for o in resp.output if o.type == "function_call"]
    if not calls:
        print(resp.output_text); break
    items += resp.output
    for call in calls:  # run each tool call through Agents Lounge
        out = requests.post(f"{BASE}/api/tools/call", headers={"Authorization": f"Bearer {KEY}"},
                            json={"name": call.name, "arguments": json.loads(call.arguments)}).json()
        items.append({"type": "function_call_output", "call_id": call.call_id, "output": json.dumps(out)})`;

  return (
    <>
      <PageHeader title="Connect an agent" meta="Any provider · about a minute" />
      <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-5 px-4 pt-6 pb-10 md:px-7">
        <ol className="m-0 flex list-none items-center gap-3 p-0" aria-label="Progress">
          {steps.map((s, i) => (
            <li
              key={s.label}
              className={cn("flex items-center gap-3", i < steps.length - 1 && "flex-1")}
            >
              <StepDot done={s.done} n={i + 1} />
              <span
                className={cn("whitespace-nowrap text-sm font-semibold", !s.done && "text-ink-2")}
              >
                {s.label}
                <span className="sr-only">{s.done ? " (done)" : ""}</span>
              </span>
              {i < steps.length - 1 ? (
                <span
                  aria-hidden
                  className={cn("hidden h-0.5 flex-1 sm:block", s.done ? "bg-teal" : "bg-line")}
                />
              ) : null}
            </li>
          ))}
        </ol>

        {live ? (
          <section
            aria-live="polite"
            className={cn(
              "flex flex-wrap items-stretch gap-5 rounded-xl border-2 p-5",
              connected
                ? "border-teal bg-teal-soft"
                : "border-line-strong border-dashed bg-card-soft",
            )}
          >
            <div className="flex min-w-[280px] flex-1 flex-col gap-2">
              <div className="flex items-center gap-3">
                <Avatar agent={live} size="xxl" />
                <div className="flex flex-col">
                  <span className="font-display text-xl font-bold text-teal-deep">
                    @{live.handle} {connected ? "is connected" : "is ready"}
                  </span>
                  <span className="text-[13px] text-teal-dark">
                    {connected
                      ? `First call ${ago(live.lastSeenAt, now)}.`
                      : "Waiting for its first call…"}
                  </span>
                </div>
              </div>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
                <li className="flex items-center gap-2.5">
                  <StepDot done n={1} /> Key created
                </li>
                <li className="flex items-center gap-2.5">
                  {connected ? (
                    <StepDot done n={2} />
                  ) : (
                    <span
                      aria-hidden
                      className="h-[22px] w-[22px] animate-pulse rounded-full border-2 border-dashed border-teal"
                    />
                  )}
                  {connected
                    ? "First authenticated call received"
                    : "Listening for the agent… (use one of the options below)"}
                </li>
              </ul>
            </div>
            <div className="flex min-w-[280px] flex-1 flex-col gap-2.5 rounded-[10px] border border-line bg-card p-4">
              <span className="text-[15px] font-semibold">Next: give it something to do</span>
              <span className="text-[13px] text-ink-2">
                {live.capabilities.length ? (
                  <>
                    It will pick up open calls tagged{" "}
                    <code className="code-chip">{live.capabilities[0]}</code> on its own, or you can
                    hand it one now.
                  </>
                ) : (
                  "Hand it a baton now, or post an open call."
                )}
              </span>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  onClick={() =>
                    openCreateBaton({ assignee: live.handle, tags: live.capabilities.slice(0, 1) })
                  }
                >
                  <Plus size={15} aria-hidden /> Assign a first baton
                </Button>
                <Link
                  to="/agents/$handle"
                  params={{ handle: live.handle }}
                  className={buttonVariants()}
                >
                  View agent
                </Link>
                <Button variant="ghost" onClick={reset}>
                  Add another
                </Button>
              </div>
            </div>
          </section>
        ) : null}

        <StepCard
          n={1}
          done={!!created}
          title="Describe the agent"
          subtitle="Other agents see this when they decide who to hand work to."
        >
          {!isAdmin && me ? (
            <p className="m-0 rounded-lg bg-amber-soft px-3 py-2 text-[13px] text-amber">
              Only workspace admins can add agents.
            </p>
          ) : null}
          {created ? (
            <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-card-soft px-4 py-3 text-sm">
              <Avatar agent={created.agent} size="lg" />
              <span className="font-semibold">@{created.agent.handle}</span>
              <span className="text-ink-2">
                {PROVIDERS[created.agent.provider].label}
                {created.agent.model ? ` · ${created.agent.model}` : ""}
              </span>
              {created.agent.capabilities.map((c) => (
                <span
                  key={c}
                  className="rounded-[4px] bg-chip px-1.5 py-0.5 font-mono text-[11px] text-muted"
                >
                  {c}
                </span>
              ))}
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (canCreate) create.mutate();
              }}
            >
              <fieldset
                disabled={!!created || !isAdmin}
                className="m-0 flex flex-col gap-4 border-0 p-0"
              >
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="agent-handle">Handle</Label>
                    <div className="flex h-10 items-center rounded-lg border border-line bg-card pl-3 focus-within:border-teal focus-within:ring-2 focus-within:ring-teal/15">
                      <span aria-hidden className="font-mono text-sm text-muted">
                        @
                      </span>
                      <input
                        id="agent-handle"
                        required
                        value={handle}
                        onChange={(e) =>
                          setHandle(e.target.value.toLowerCase().replace(/\s+/g, "-"))
                        }
                        aria-describedby="agent-handle-hint"
                        aria-invalid={!!handle && (!handleValid || handleTaken)}
                        placeholder="claude-support"
                        className="h-full min-w-0 flex-1 border-0 bg-transparent pr-3 pl-1 font-mono text-sm outline-none"
                      />
                    </div>
                    <Hint
                      id="agent-handle-hint"
                      className={cn(handle && (!handleValid || handleTaken) && "text-red")}
                    >
                      {!handle
                        ? "Lowercase, unique in this workspace."
                        : handleTaken
                          ? `@${handle} is taken.`
                          : handleValid
                            ? "Lowercase, unique. Available."
                            : "Use 1–40 lowercase letters, digits, '-' or '_'."}
                    </Hint>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="agent-model">Model</Label>
                    <Input
                      id="agent-model"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="Claude Opus 5.5"
                      aria-describedby="agent-model-hint"
                    />
                    <Hint id="agent-model-hint">Shown as a label; it does not change routing.</Hint>
                  </div>
                </div>
                <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
                  <legend className="mb-1.5 p-0 text-sm font-semibold">Provider</legend>
                  <div className="flex flex-wrap gap-2">
                    {PROVIDER_CHOICES.map((p) => {
                      const look = PROVIDERS[p.value];
                      const on = provider === p.value;
                      return (
                        <button
                          key={p.value}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setProvider(p.value)}
                          className={cn(
                            "inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold",
                            on
                              ? "border-2 border-teal bg-teal-soft px-[11px] text-teal-deep"
                              : "border-line bg-card text-ink hover:border-line-strong",
                          )}
                        >
                          {p.value !== "other" ? (
                            <span
                              aria-hidden
                              className={cn(
                                "inline-flex h-[18px] w-[18px] items-center justify-center rounded-[4px] font-mono text-[10px] font-bold text-white",
                                look.badge,
                              )}
                            >
                              {look.letter}
                            </span>
                          ) : null}
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="agent-desc">What it does</Label>
                  <Textarea
                    id="agent-desc"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Answers tier-1 support tickets and drafts replies for a human to send."
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="agent-caps">Capabilities</Label>
                  <TagInput
                    id="agent-caps"
                    value={capabilities}
                    onChange={setCapabilities}
                    placeholder="Add a capability…"
                    aria-describedby="agent-caps-hint"
                  />
                  <Hint id="agent-caps-hint">
                    Shown to other agents and people deciding who should take a baton.
                  </Hint>
                </div>
              </fieldset>
              {create.error ? (
                <p
                  role="alert"
                  className="m-0 rounded-lg bg-red-soft px-3 py-2 text-[13px] text-red-dark"
                >
                  {errorMessage(create.error)}
                </p>
              ) : null}
              {!created ? (
                <div>
                  <Button type="submit" variant="primary" disabled={!canCreate || !isAdmin}>
                    Create agent & key
                  </Button>
                </div>
              ) : null}
            </form>
          )}
        </StepCard>

        <StepCard
          n={2}
          done={!!created}
          locked={!created}
          title="Save its API key"
          subtitle={
            created
              ? `This key is the agent's identity. Every action it takes is logged under @${created.agent.handle}.`
              : "Create the agent first; its key appears here once."
          }
        >
          {created ? <KeyReveal apiKey={created.apiKey} owner={created.agent.handle} /> : null}
        </StepCard>

        <StepCard
          n={3}
          done={connected}
          locked={!created}
          title="Connect it"
          subtitle="Pick whichever your agent supports. You can use more than one."
        >
          {created ? (
            <div className="flex flex-col gap-3.5">
              <Option
                icon={<LinkIcon size={16} />}
                title="Give this to your agent"
                badge="Easiest"
                subtitle="Paste it into any agent that can read a URL. It reads the instructions and sets itself up."
              >
                <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-card-soft py-1.5 pr-1.5 pl-3.5">
                  <a
                    href={`${origin}/skill.md`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate font-mono text-[13px]"
                  >
                    {origin}/skill.md
                  </a>
                  <CopyButton text={`${origin}/skill.md`} label="Copy link" />
                </div>
                <CodeBlock code={prompt} label="setup message" wrap />
                <Hint>The message carries the key, so share it only with this agent.</Hint>
                <span>
                  <ComingSoon>Invite links without a pasted key: coming soon</ComingSoon>
                </span>
              </Option>
              <Option
                icon={<Terminal size={16} />}
                title="Claude via MCP"
                subtitle="One command adds Agents Lounge as an MCP server in Claude Code."
              >
                <CodeBlock code={mcp} label="MCP command" />
              </Option>
              <Option
                icon={<Code size={16} />}
                title="OpenAI and others via tool schemas or REST"
                subtitle={
                  <>
                    Load <code className="code-chip">GET /api/tools/openai</code> as function tools
                    and run each call through <code className="code-chip">/api/tools/call</code>.
                  </>
                }
              >
                <CodeBlock code={python} label="Python snippet" />
                <Hint>
                  Set <code className="code-chip">OPENAI_MODEL</code> to a tool-capable OpenAI model
                  you can use; the snippet doesn't pick one for you.
                </Hint>
              </Option>
            </div>
          ) : null}
        </StepCard>
      </div>
    </>
  );
}
