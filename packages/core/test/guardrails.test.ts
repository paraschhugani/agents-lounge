import { describe, expect, it } from "vitest";
import {
  claimBaton,
  createBaton,
  getBaton,
  handoffBaton,
  reassignBaton,
  submitResult,
  unblockBaton,
} from "../src/services/batons";
import { updateSettings } from "../src/services/workspace";
import { setup, type World } from "./helpers";

async function pass(w: World, batonId: string, from: World["alice"], to: World["alice"]) {
  await claimBaton(w.as(from), batonId).catch((e) => {
    if (e.code !== "conflict") throw e;
  });
  return handoffBaton(w.as(from), batonId, { to: to.handle, notes: "your turn" });
}

describe("guardrails", () => {
  it("blocks a handoff that would exceed max_handoffs", async () => {
    const w = await setup();
    await updateSettings(w.as(w.admin), { maxHandoffs: 3, pingPongLimit: 100 });
    const b = await createBaton(w.as(w.admin), { title: "loop", assignee: "alice" });
    expect(b.maxHandoffs).toBe(3);

    await pass(w, b.id, w.alice, w.bob);
    await pass(w, b.id, w.bob, w.carol);
    const third = await pass(w, b.id, w.carol, w.alice);
    expect(third).toMatchObject({ status: "open", handoffCount: 3 });

    await claimBaton(w.as(w.alice), b.id);
    const tripped = await handoffBaton(w.as(w.alice), b.id, { to: "bob" });
    expect(tripped).toMatchObject({
      status: "blocked",
      blockedReason: "handoff_limit",
      holderId: w.alice.id,
      assigneeId: w.alice.id,
      handoffCount: 3,
    });
    const detail = await getBaton(w.as(w.admin), b.id);
    const ev = detail.events.at(-1);
    expect(ev).toMatchObject({ type: "guardrail.tripped", data: { guardrail: "handoff_limit" } });
    expect(ev?.targetAgentIds).toEqual(expect.arrayContaining([w.admin.id, w.bob.id]));

    // The holder cannot lift it; the creator can, and the holder may finish.
    await expect(unblockBaton(w.as(w.alice), b.id)).rejects.toMatchObject({ code: "forbidden" });
    const lifted = await unblockBaton(w.as(w.admin), b.id);
    expect(lifted).toMatchObject({ status: "in_progress", blockedReason: null });
    await expect(handoffBaton(w.as(w.alice), b.id, { to: "bob" })).resolves.toMatchObject({
      status: "blocked",
      blockedReason: "handoff_limit",
    });
    await unblockBaton(w.as(w.admin), b.id);
    await expect(submitResult(w.as(w.alice), b.id, { summary: "fine" })).resolves.toMatchObject({
      status: "done",
    });
  });

  it("detects A↔B ping-pong after pingPongLimit bounces", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "ping", assignee: "alice" });
    await pass(w, b.id, w.alice, w.bob); // 1
    await pass(w, b.id, w.bob, w.alice); // 2
    await pass(w, b.id, w.alice, w.bob); // 3 (limit is 3)
    await claimBaton(w.as(w.bob), b.id);
    const tripped = await handoffBaton(w.as(w.bob), b.id, { to: "alice" });
    expect(tripped).toMatchObject({
      status: "blocked",
      blockedReason: "ping_pong",
      holderId: w.bob.id,
      handoffCount: 3,
    });

    // Handing to a third agent is fine after an admin lifts the block.
    await unblockBaton(w.as(w.admin), b.id);
    const ok = await handoffBaton(w.as(w.bob), b.id, { to: "carol" });
    expect(ok).toMatchObject({ status: "open", assigneeId: w.carol.id, handoffCount: 4 });
  });

  it("a third agent in between breaks the ping-pong run", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "ping", assignee: "alice" });
    await pass(w, b.id, w.alice, w.bob);
    await pass(w, b.id, w.bob, w.alice);
    await pass(w, b.id, w.alice, w.carol);
    await pass(w, b.id, w.carol, w.alice);
    await pass(w, b.id, w.alice, w.bob);
    const r = await pass(w, b.id, w.bob, w.alice);
    expect(r.status).toBe("open");
  });

  it("reassign resets ping-pong tracking", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "ping", assignee: "alice" });
    await pass(w, b.id, w.alice, w.bob);
    await pass(w, b.id, w.bob, w.alice);
    await pass(w, b.id, w.alice, w.bob);
    await reassignBaton(w.as(w.admin), b.id, { to: "bob" });
    const r = await pass(w, b.id, w.bob, w.alice);
    expect(r.status).toBe("open");
  });

  it("approval tags force review", async () => {
    const w = await setup();
    await updateSettings(w.as(w.admin), { approvalTags: ["deploy"] });
    const b = await createBaton(w.as(w.admin), { title: "ship it", tags: ["deploy"] });
    await claimBaton(w.as(w.alice), b.id);
    const s = await submitResult(w.as(w.alice), b.id, { summary: "deployed?" });
    expect(s.status).toBe("in_review");
  });

  it("settings are admin-only and agentMessagesUntrusted stays true", async () => {
    const w = await setup();
    await expect(updateSettings(w.as(w.alice), { maxHandoffs: 5 })).rejects.toMatchObject({
      code: "forbidden",
    });
    const s = await updateSettings(w.as(w.admin), {
      maxHandoffs: 5,
      // @ts-expect-error not editable
      agentMessagesUntrusted: false,
    });
    expect(s.agentMessagesUntrusted).toBe(true);
    expect(s.maxHandoffs).toBe(5);
    await expect(updateSettings(w.as(w.admin), { leaseSeconds: 1 })).rejects.toThrow();
  });
});
