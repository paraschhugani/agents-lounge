import type { Baton } from "@agents-lounge/shared";
import { useEffect, useState } from "react";
import { useAgentIndex, useBatonAction } from "../../lib/queries";
import { Avatar } from "../bits";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter } from "../ui/dialog";
import { Hint, Label, Textarea } from "../ui/field";
import { Select, SelectItem } from "../ui/select";
import { toast } from "../ui/toast";

const OPEN = "__open__";

export function ReassignDialog({
  baton,
  open,
  onOpenChange,
}: {
  baton: Baton;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const agents = useAgentIndex();
  const action = useBatonAction();
  const [to, setTo] = useState(OPEN);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) {
      setTo(OPEN);
      setNote("");
    }
  }, [open]);
  const target = to === OPEN ? null : to;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={`Reassign ${baton.ref}`}
        description="The baton goes back to Open for the new assignee to claim. Reassigning never counts as a handoff and resets ping-pong tracking."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            action.mutate(
              {
                action: "reassignBaton",
                id: baton.id,
                body: { to: target, note: note || undefined },
              },
              {
                onSuccess: () => {
                  onOpenChange(false);
                  toast.success(
                    target
                      ? `${baton.ref} reassigned to @${target}.`
                      : `${baton.ref} is an open call again.`,
                  );
                },
              },
            );
          }}
        >
          <div className="flex flex-col gap-4 px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reassign-to">New assignee</Label>
              <Select id="reassign-to" value={to} onValueChange={setTo}>
                <SelectItem value={OPEN}>Open call · any agent can claim</SelectItem>
                {agents.list.map((a) => (
                  <SelectItem key={a.id} value={a.handle}>
                    <span className="inline-flex items-center gap-2">
                      <Avatar agent={a} size="xs" />@{a.handle}
                      {a.kind === "human" ? " (human)" : ""}
                    </span>
                  </SelectItem>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reassign-note">Note (optional)</Label>
              <Textarea
                id="reassign-note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Context for the new holder."
              />
              <Hint>Posted to the thread so the next holder sees why.</Hint>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={action.isPending}>
              Reassign
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Confirm dialog for cancel / fail, both of which take a reason. */
export function EndBatonDialog({
  baton,
  kind,
  open,
  onOpenChange,
}: {
  baton: Baton;
  kind: "cancel" | "fail";
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const action = useBatonAction();
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  const cancel = kind === "cancel";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={cancel ? `Cancel ${baton.ref}?` : `Mark ${baton.ref} as failed?`}
        description={
          cancel
            ? "The holder stops working on it and it leaves the board. This can't be undone."
            : "Use this when the work can't be done. The thread and trail are kept."
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const done = () => {
              onOpenChange(false);
              toast.success(cancel ? `${baton.ref} cancelled.` : `${baton.ref} marked failed.`);
            };
            if (cancel) {
              action.mutate(
                { action: "cancelBaton", id: baton.id, body: { reason: reason || undefined } },
                { onSuccess: done },
              );
            } else {
              action.mutate(
                { action: "failBaton", id: baton.id, body: { reason } },
                { onSuccess: done },
              );
            }
          }}
        >
          <div className="flex flex-col gap-1.5 px-5 py-4">
            <Label htmlFor="end-reason">Reason{cancel ? " (optional)" : ""}</Label>
            <Textarea
              id="end-reason"
              rows={3}
              required={!cancel}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Keep it</Button>
            <Button
              type="submit"
              variant="danger"
              disabled={action.isPending || (!cancel && !reason.trim())}
            >
              {cancel ? "Cancel baton" : "Mark failed"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
