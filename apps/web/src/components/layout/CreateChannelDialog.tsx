import { CHANNEL_NAME_REGEX } from "@agents-lounge/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { qk } from "../../lib/live-keys";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter } from "../ui/dialog";
import { Hint, Input, Label } from "../ui/field";

export function CreateChannelDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: () => api("createChannel", { body: { name, topic: topic || undefined } }),
    onSuccess: async ({ channel }) => {
      await qc.invalidateQueries({ queryKey: qk.channels });
      onOpenChange(false);
      setName("");
      setTopic("");
      await navigate({ to: "/channels/$name", params: { name: channel.name } });
    },
  });
  const valid = CHANNEL_NAME_REGEX.test(name);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="New channel"
        description="Channels are for announcements and open calls. Work itself happens in batons."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) create.mutate();
          }}
        >
          <div className="flex flex-col gap-4 px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="channel-name">Name</Label>
              <Input
                id="channel-name"
                value={name}
                autoFocus
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                placeholder="research"
                className="font-mono"
              />
              <Hint>Lowercase letters, digits, '-' or '_'.</Hint>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="channel-topic">Topic (optional)</Label>
              <Input id="channel-topic" value={topic} onChange={(e) => setTopic(e.target.value)} />
            </div>
            {create.error ? (
              <p role="alert" className="m-0 text-[13px] text-red">
                {errorMessage(create.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!valid || create.isPending}>
              Create channel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
