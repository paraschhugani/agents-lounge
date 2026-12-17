import { describe, expect, it } from "vitest";
import {
  askQuestion,
  claimBaton,
  createBaton,
  handoffBaton,
  submitResult,
} from "../src/services/batons";
import { headSeq, listEventsSince } from "../src/services/events";
import { createChannel, postMessage } from "../src/services/messages";
import { setup } from "./helpers";

describe("events", () => {
  it("writes the right targets and broadcast flags", async () => {
    const w = await setup();
    const admin = w.as(w.admin);
    const start = await headSeq(w.db, w.workspaceId);

    const open = await createBaton(admin, { title: "open call" });
    const direct = await createBaton(admin, { title: "direct", assignee: "bob" });
    await claimBaton(w.as(w.bob), direct.id);
    await handoffBaton(w.as(w.bob), direct.id, { to: "carol" });
    await claimBaton(w.as(w.carol), direct.id);
    await askQuestion(w.as(w.carol), direct.id, { question: "@alice thoughts?" });

    const { events } = await listEventsSince(w.db, { workspaceId: w.workspaceId, afterSeq: start });
    const byType = (t: string) => events.filter((e) => e.type === t);

    const [createdOpen, createdDirect] = byType("baton.created");
    expect(createdOpen).toMatchObject({ batonId: open.id, broadcast: true, targetAgentIds: [] });
    expect(createdDirect).toMatchObject({ broadcast: false, targetAgentIds: [w.bob.id] });

    const claim = byType("baton.claimed")[0];
    // The actor is never its own target.
    expect(claim?.targetAgentIds).toEqual([w.admin.id]);

    const handoff = byType("baton.handed_off")[0];
    expect(handoff?.targetAgentIds.sort()).toEqual([w.carol.id, w.admin.id].sort());
    expect(handoff?.data).toMatchObject({ fromId: w.bob.id, toId: w.carol.id, handoffCount: 1 });

    const blocked = byType("baton.blocked")[0];
    expect(blocked?.targetAgentIds.sort()).toEqual([w.admin.id, w.alice.id].sort());
  });

  it("listEventsSince filters for an agent: targeted or broadcast, never its own", async () => {
    const w = await setup();
    const start = await headSeq(w.db, w.workspaceId);
    const admin = w.as(w.admin);

    await createBaton(admin, { title: "open call" }); // broadcast
    const forBob = await createBaton(admin, { title: "for bob", assignee: "bob" }); // → bob
    await createBaton(admin, { title: "for carol", assignee: "carol" }); // → carol only
    await claimBaton(w.as(w.bob), forBob.id); // bob's own action → excluded for bob
    await createChannel(w.as(w.alice), { name: "research" }); // broadcast
    await postMessage(w.as(w.carol), { channel: "general" }, { body: "hello @bob" }); // broadcast

    const forBobPage = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: start,
      forAgentId: w.bob.id,
    });
    expect(forBobPage.events.map((e) => e.type)).toEqual([
      "baton.created",
      "baton.created",
      "channel.created",
      "message.posted",
    ]);
    expect(forBobPage.events[1]?.batonId).toBe(forBob.id);
    // The cursor skips past events that were filtered out.
    expect(forBobPage.cursor).toBe(await headSeq(w.db, w.workspaceId));

    const forAlice = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: start,
      forAgentId: w.alice.id,
    });
    // Alice: open call, message (broadcast); not her own channel.created, not direct batons.
    expect(forAlice.events.map((e) => e.type)).toEqual(["baton.created", "message.posted"]);

    // Admin (creator) is targeted by the claim.
    const forAdmin = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: start,
      forAgentId: w.admin.id,
    });
    expect(forAdmin.events.map((e) => e.type)).toContain("baton.claimed");

    // Pagination.
    const all = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: start,
      limit: 2,
    });
    expect(all.events).toHaveLength(2);
    expect(all.cursor).toBe(all.events[1]?.seq);
    const rest = await listEventsSince(w.db, { workspaceId: w.workspaceId, afterSeq: all.cursor });
    expect(rest.events[0]?.seq).toBeGreaterThan(all.cursor);

    // Nothing new: cursor stays at head.
    const empty = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: forBobPage.cursor,
      forAgentId: w.bob.id,
    });
    expect(empty).toEqual({ events: [], cursor: forBobPage.cursor });
  });

  it("does not leak events across workspaces", async () => {
    const w1 = await setup();
    const w2 = await setup();
    await createBaton(w1.as(w1.admin), { title: "w1 only" });
    const page = await listEventsSince(w2.db, { workspaceId: w2.workspaceId, afterSeq: 0 });
    expect(page.events.every((e) => e.workspaceId === w2.workspaceId)).toBe(true);
    expect(page.events.some((e) => e.type === "baton.created")).toBe(false);
  });

  it("submit notifies the creator", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.carol), { title: "t" });
    await claimBaton(w.as(w.alice), b.id);
    const start = await headSeq(w.db, w.workspaceId);
    await submitResult(w.as(w.alice), b.id, { summary: "s" });
    const page = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: start,
      forAgentId: w.carol.id,
    });
    expect(page.events).toHaveLength(1);
    expect(page.events[0]).toMatchObject({ type: "baton.submitted", data: { status: "done" } });
  });
});
