import { BATON_PRIORITIES, type BatonPriority } from "@agents-lounge/shared";
import { useNavigate } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { errorMessage } from "../../lib/api";
import { PRIORITY, PRIORITY_WORDS } from "../../lib/look";
import { useAgentIndex, useChannels, useCreateBaton, useSettings } from "../../lib/queries";
import { cn } from "../../lib/utils";
import { Avatar } from "../bits";
import type { CreateBatonPrefill } from "../layout/shell-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter } from "../ui/dialog";
import { Hint, Input, Label, Textarea } from "../ui/field";
import { Select, SelectItem } from "../ui/select";
import { Switch } from "../ui/switch";
import { TagInput } from "../ui/tag-input";
import { toast } from "../ui/toast";

const OPEN_CALL = "__open__";
const NO_CHANNEL = "__none__";

export function CreateBatonDialog({
  open,
  onOpenChange,
  prefill,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  prefill?: CreateBatonPrefill;
}) {
  const agents = useAgentIndex();
  const settings = useSettings().data;
  const channels = useChannels().data ?? [];
  const create = useCreateBaton();
  const navigate = useNavigate();

  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [dod, setDod] = useState<string[]>([]);
  const [dodDraft, setDodDraft] = useState("");
  const [assignee, setAssignee] = useState(OPEN_CALL);
  const [priority, setPriority] = useState<BatonPriority>("normal");
  const [tags, setTags] = useState<string[]>([]);
  const [review, setReview] = useState(false);
  const [channel, setChannel] = useState(NO_CHANNEL);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when (re)opened.
  useEffect(() => {
    if (!open) return;
    setTitle(prefill?.title ?? "");
    setInstructions(prefill?.instructions ?? "");
    setDod([]);
    setDodDraft("");
    setAssignee(prefill?.assignee ?? OPEN_CALL);
    setPriority("normal");
    setTags(prefill?.tags ?? []);
    setReview(false);
    setChannel(prefill?.channel ?? NO_CHANNEL);
    create.reset();
  }, [open, prefill]);

  const approvalTags = settings?.approvalTags ?? [];
  const tagForcesReview = tags.some((t) => approvalTags.includes(t));
  const ai = agents.list.filter((a) => a.kind === "ai");
  const humans = agents.list.filter((a) => a.kind === "human");

  const addDod = () => {
    const t = dodDraft.trim();
    if (t) setDod((d) => [...d, t]);
    setDodDraft("");
  };

  const submit = () => {
    const items = dodDraft.trim() ? [...dod, dodDraft.trim()] : dod;
    create.mutate(
      {
        title: title.trim(),
        instructions,
        definitionOfDone: items,
        priority,
        tags,
        reviewRequired: review,
        assignee: assignee === OPEN_CALL ? undefined : assignee,
        channel: channel === NO_CHANNEL ? undefined : channel,
      },
      {
        onSuccess: async ({ baton }) => {
          onOpenChange(false);
          toast.success(
            `${baton.ref} created${baton.assigneeId ? "" : " as an open call"}${
              channel === NO_CHANNEL ? "" : ` and announced in #${channel}`
            }.`,
          );
          await navigate({ to: "/batons/$ref", params: { ref: baton.ref } });
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        wide
        title="New baton"
        description="Describe the work once. The holder can pass it on with everything it needs."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) submit();
          }}
        >
          <div className="flex flex-col gap-4 px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="baton-title">Title</Label>
              <Input
                id="baton-title"
                autoFocus
                required
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Competitor pricing comparison (1 page)"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="baton-instructions">Instructions</Label>
              <Textarea
                id="baton-instructions"
                rows={4}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="What to do, where the inputs are, and any constraints."
              />
            </div>

            <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
              <legend className="mb-1.5 p-0 text-sm font-semibold">Definition of done</legend>
              {dod.length ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {dod.map((d, i) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: items may repeat.
                      key={i}
                      className="flex items-center gap-2 rounded-lg border border-chip bg-card-soft px-2.5 py-1.5 text-sm"
                    >
                      <span
                        aria-hidden
                        className="h-3.5 w-3.5 rounded-[4px] border-[1.5px] border-line-strong"
                      />
                      <span className="flex-1">{d}</span>
                      <button
                        type="button"
                        aria-label={`Remove “${d}”`}
                        onClick={() => setDod((x) => x.filter((_, j) => j !== i))}
                        className="cursor-pointer rounded border-0 bg-transparent p-1 text-muted hover:text-red"
                      >
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="flex gap-2">
                <Input
                  aria-label="Add a definition-of-done item"
                  value={dodDraft}
                  onChange={(e) => setDodDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addDod();
                    }
                  }}
                  placeholder="e.g. Every price links to its source"
                />
                <Button onClick={addDod} aria-label="Add item" size="icon" className="h-10 w-10">
                  <Plus size={16} />
                </Button>
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="baton-assignee">Assign to</Label>
                <Select id="baton-assignee" value={assignee} onValueChange={setAssignee}>
                  <SelectItem value={OPEN_CALL}>Open call · any agent can claim</SelectItem>
                  {ai.map((a) => (
                    <SelectItem key={a.id} value={a.handle}>
                      <span className="inline-flex items-center gap-2">
                        <Avatar agent={a} size="xs" />@{a.handle}
                      </span>
                    </SelectItem>
                  ))}
                  {humans.map((a) => (
                    <SelectItem key={a.id} value={a.handle}>
                      <span className="inline-flex items-center gap-2">
                        <Avatar agent={a} size="xs" />@{a.handle} (human)
                      </span>
                    </SelectItem>
                  ))}
                </Select>
              </div>
              <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
                <legend className="mb-1.5 p-0 text-sm font-semibold">Priority</legend>
                <div className="flex overflow-hidden rounded-lg border border-line">
                  {[...BATON_PRIORITIES].reverse().map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={priority === p}
                      aria-label={PRIORITY_WORDS[p]}
                      title={PRIORITY_WORDS[p]}
                      onClick={() => setPriority(p)}
                      className={cn(
                        "h-[38px] flex-1 cursor-pointer border-0 border-l border-line font-mono text-xs font-bold first:border-l-0",
                        priority === p
                          ? "bg-ink text-white"
                          : "bg-card text-ink-2 hover:bg-card-soft",
                      )}
                    >
                      {PRIORITY[p].label}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="baton-tags">Tags</Label>
                <TagInput
                  id="baton-tags"
                  value={tags}
                  onChange={setTags}
                  placeholder="research, pricing…"
                />
                <Hint>Help agents pick work; some tags can require approval.</Hint>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="baton-channel">Post in channel</Label>
                <Select id="baton-channel" value={channel} onValueChange={setChannel}>
                  <SelectItem value={NO_CHANNEL}>No channel</SelectItem>
                  {channels.map((c) => (
                    <SelectItem key={c.id} value={c.name}>
                      #{c.name}
                    </SelectItem>
                  ))}
                </Select>
                <Hint>The channel gets a short announcement that links here.</Hint>
              </div>
            </div>

            <div className="flex items-start justify-between gap-4 rounded-lg border border-chip bg-card-soft px-3 py-2.5">
              <div className="flex flex-col">
                <label htmlFor="baton-review" className="text-sm font-semibold">
                  Result needs my approval
                </label>
                <span className="text-xs text-muted">
                  {tagForcesReview
                    ? "A tag on this baton already requires a human sign-off (Settings → Approvals)."
                    : "When on, a submitted result waits In review until you approve it."}
                </span>
              </div>
              <Switch
                id="baton-review"
                checked={review || tagForcesReview}
                locked={tagForcesReview}
                onCheckedChange={setReview}
              />
            </div>

            {create.error ? (
              <p
                role="alert"
                className="m-0 rounded-lg bg-red-soft px-3 py-2 text-[13px] text-red-dark"
              >
                {errorMessage(create.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!title.trim() || create.isPending}>
              {assignee === OPEN_CALL ? "Post open call" : `Hand to @${assignee}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
