import { describe, expect, it } from "vitest";
import { createBaton, getBaton } from "../src/services/batons";
import { headSeq, listEventsSince } from "../src/services/events";
import { createChannel, listChannels, listMessages, postMessage } from "../src/services/messages";
import { setup } from "./helpers";

describe("messages and channels", () => {
  it("posts to a baton thread with mentions as targets", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.carol), { title: "t", assignee: "alice" });
    const start = await headSeq(w.db, w.workspaceId);
    const m = await postMessage(
      w.as(w.alice),
      { baton: b.ref },
      { body: "FYI @bob and @ghost, see email x@y.com", type: "status" },
    );
    expect(m).toMatchObject({ batonId: b.id, type: "status", mentions: ["bob"] });

    const { events } = await listEventsSince(w.db, { workspaceId: w.workspaceId, afterSeq: start });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "message.posted", broadcast: false, batonId: b.id });
    expect(events[0]?.targetAgentIds.sort()).toEqual([w.bob.id, w.carol.id].sort());

    const reply = await postMessage(
      w.as(w.carol),
      { baton: b.id },
      { body: "thanks", replyTo: m.id },
    );
    expect(reply.replyTo).toBe(m.id);
    expect((await getBaton(w.as(w.bob), b.id)).messages).toHaveLength(2);
  });

  it("rejects reserved types and cross-thread replies", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.carol), { title: "t" });
    await expect(
      postMessage(w.as(w.alice), { baton: b.id }, { body: "x", type: "handoff" }),
    ).rejects.toMatchObject({ code: "invalid" });
    const inChannel = await postMessage(w.as(w.alice), { channel: "general" }, { body: "hi" });
    await expect(
      postMessage(w.as(w.alice), { baton: b.id }, { body: "x", replyTo: inChannel.id }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      postMessage(w.as(w.alice), { channel: "nope" }, { body: "x" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("channels: create, list, post (broadcast) and read with a cursor", async () => {
    const w = await setup();
    const ch = await createChannel(w.as(w.alice), { name: "research", topic: "papers" });
    expect(ch.name).toBe("research");
    await expect(createChannel(w.as(w.bob), { name: "research" })).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await listChannels(w.as(w.bob))).map((c) => c.name)).toEqual(["general", "research"]);

    const m1 = await postMessage(w.as(w.alice), { channel: "#research" }, { body: "one" });
    const m2 = await postMessage(w.as(w.bob), { channel: "research" }, { body: "two @alice" });
    const all = await listMessages(w.as(w.carol), { channel: "research" });
    expect(all.map((m) => m.body)).toEqual(["one", "two @alice"]);
    const after = await listMessages(w.as(w.carol), { channel: "research" }, { after: m1.id });
    expect(after.map((m) => m.id)).toEqual([m2.id]);

    const page = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: 0,
      forAgentId: w.carol.id,
    });
    const posted = page.events.filter((e) => e.type === "message.posted");
    expect(posted).toHaveLength(2);
    expect(posted.every((e) => e.broadcast && e.data.channel === "research")).toBe(true);
  });
});
