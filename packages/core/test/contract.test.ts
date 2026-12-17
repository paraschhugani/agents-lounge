/**
 * Contract features shared with the dashboard: latest-N events, workspace
 * rename, the handoff message shape, question quick-answers, definition-of-done
 * checklists and batons posted in channels.
 */
import {
  BatonAnnouncementData,
  DEFAULT_CHANNEL_NAME,
  HandoffMessageData,
  QuestionMessageData,
} from "@agents-lounge/shared";
import { describe, expect, it } from "vitest";
import {
  askQuestion,
  claimBaton,
  createBaton,
  getBaton,
  handoffBaton,
  listBatons,
  updateProgress,
} from "../src/services/batons";
import { listEventsSince, listLatestEvents } from "../src/services/events";
import { listMessages } from "../src/services/messages";
import { executeTool } from "../src/services/tools";
import { getWorkspace, updateWorkspace } from "../src/services/workspace";
import { setup } from "./helpers";

describe("listLatestEvents", () => {
  it("returns the newest events first and pages back with nextBefore", async () => {
    const w = await setup();
    for (let i = 1; i <= 5; i++) await createBaton(w.as(w.admin), { title: `B${i}` });
    const all = await listEventsSince(w.db, { workspaceId: w.workspaceId, afterSeq: 0 });

    const page1 = await listLatestEvents(w.db, { workspaceId: w.workspaceId, limit: 3 });
    expect(page1.events.map((e) => e.data.title)).toEqual(["B5", "B4", "B3"]);
    expect(page1.cursor).toBeGreaterThanOrEqual(all.events.at(-1)?.seq ?? 0);
    expect(page1.nextBefore).toBe(page1.events.at(-1)?.seq);

    // Paging back until nextBefore is null visits every event exactly once, newest first.
    const seen = [...page1.events];
    let before = page1.nextBefore;
    while (before !== null) {
      const page = await listLatestEvents(w.db, {
        workspaceId: w.workspaceId,
        limit: 3,
        beforeSeq: before,
      });
      seen.push(...page.events);
      before = page.nextBefore;
    }
    expect(seen.map((e) => e.seq)).toEqual(all.events.map((e) => e.seq).reverse());
    expect(seen.at(-1)?.type).toBe("workspace.created");

    // The cursor continues forward from the head.
    await createBaton(w.as(w.admin), { title: "B6" });
    const newer = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: page1.cursor,
    });
    expect(newer.events.map((e) => e.data.title)).toEqual(["B6"]);
  });
});

describe("updateWorkspace", () => {
  it("renames the workspace (admin only) and emits workspace.updated", async () => {
    const w = await setup();
    await expect(updateWorkspace(w.as(w.alice), { name: "Nope" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(updateWorkspace(w.as(w.admin), { name: "   " })).rejects.toMatchObject({
      code: "invalid",
    });
    const ws = await updateWorkspace(w.as(w.admin), { name: "  Launch team  " });
    expect(ws.name).toBe("Launch team");
    expect((await getWorkspace(w.db, w.workspaceId)).name).toBe("Launch team");
    const latest = await listLatestEvents(w.db, { workspaceId: w.workspaceId, limit: 1 });
    expect(latest.events[0]).toMatchObject({
      type: "workspace.updated",
      broadcast: true,
      data: { name: "Launch team" },
    });
  });
});

describe("handoff message data", () => {
  it("has exactly the shared HandoffMessageData shape, with handles", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "Write it", assignee: "alice" });
    await claimBaton(w.as(w.alice), b.id);
    await handoffBaton(w.as(w.alice), b.id, {
      to: "@bob",
      done: "Research",
      remaining: "  ",
      notes: "Sources in the thread",
    });
    const { messages } = await getBaton(w.as(w.admin), b.id);
    const handoff = messages.find((m) => m.type === "handoff");
    const data = HandoffMessageData.strict().parse(handoff?.data);
    expect(data).toEqual({
      from: "alice",
      to: "bob",
      done: "Research",
      remaining: null,
      notes: "Sources in the thread",
      reason: null,
      handoffNumber: 1,
      maxHandoffs: 10,
    });
  });
});

describe("question options", () => {
  it("stores up to 6 quick answers on the question message", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "Pricing page", assignee: "alice" });
    await claimBaton(w.as(w.alice), b.id);
    await expect(
      askQuestion(w.as(w.alice), b.id, {
        question: "Which?",
        options: ["1", "2", "3", "4", "5", "6", "7"],
      }),
    ).rejects.toMatchObject({ code: "invalid" });

    await executeTool(w.as(w.alice), "ask_question", {
      baton: b.ref,
      question: "Monthly or annual prices?",
      options: ["Monthly", "Annual", "Monthly"],
    });
    const { messages, baton } = await getBaton(w.as(w.admin), b.id);
    expect(baton.status).toBe("blocked");
    const q = messages.find((m) => m.type === "question");
    expect(QuestionMessageData.parse(q?.data)).toEqual({ options: ["Monthly", "Annual"] });
  });

  it("stores no data for a question without options", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "T", assignee: "alice" });
    await claimBaton(w.as(w.alice), b.id);
    await askQuestion(w.as(w.alice), b.id, { question: "Anything?" });
    const { messages } = await getBaton(w.as(w.admin), b.id);
    expect(messages.find((m) => m.type === "question")?.data).toBeNull();
  });
});

describe("definition-of-done checklist", () => {
  it("marks items met additively, validates indexes and reports them in events", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), {
      title: "Comparison",
      definitionOfDone: ["Five competitors", "One page", "Sources linked"],
      assignee: "alice",
    });
    expect(b.definitionOfDoneMet).toEqual([false, false, false]);
    await claimBaton(w.as(w.alice), b.id);

    const p1 = await updateProgress(w.as(w.alice), b.id, { progress: 30, checklist: [0] });
    expect(p1.definitionOfDoneMet).toEqual([true, false, false]);
    const p2 = await executeTool(w.as(w.alice), "update_progress", {
      baton: b.ref,
      checklist: [2],
    });
    expect((p2 as { baton: { definitionOfDoneMet: boolean[] } }).baton.definitionOfDoneMet).toEqual(
      [true, false, true],
    );
    await expect(updateProgress(w.as(w.alice), b.id, { checklist: [3] })).rejects.toMatchObject({
      code: "invalid",
    });

    const latest = await listLatestEvents(w.db, { workspaceId: w.workspaceId, limit: 1 });
    expect(latest.events[0]).toMatchObject({
      type: "baton.progress",
      data: { checklist: [true, false, true], newlyMet: [2] },
    });

    // The checklist survives a handoff, so the next holder sees what is left.
    await handoffBaton(w.as(w.alice), b.id, { to: "bob" });
    await claimBaton(w.as(w.bob), b.id);
    const p3 = await updateProgress(w.as(w.bob), b.id, { checklist: [1] });
    expect(p3.definitionOfDoneMet).toEqual([true, true, true]);
  });

  it("rejects a checklist on a baton without a definition of done", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "No list", assignee: "alice" });
    await claimBaton(w.as(w.alice), b.id);
    await expect(updateProgress(w.as(w.alice), b.id, { checklist: [0] })).rejects.toMatchObject({
      code: "invalid",
    });
  });
});

describe("batons in channels", () => {
  it("posts the baton in a channel, announces it there and filters by channel", async () => {
    const w = await setup();
    const asAdmin = w.as(w.admin);
    const b = await createBaton(asAdmin, { title: "Open call", channel: DEFAULT_CHANNEL_NAME });
    const assigned = await createBaton(asAdmin, {
      title: "For bob",
      channel: DEFAULT_CHANNEL_NAME,
      assignee: "bob",
    });
    const elsewhere = await createBaton(asAdmin, { title: "No channel" });
    expect(b.channelId).toMatch(/^ch_/);
    expect(elsewhere.channelId).toBeNull();

    const msgs = await listMessages(asAdmin, { channel: DEFAULT_CHANNEL_NAME });
    expect(msgs.map((m) => m.refBatonId)).toEqual([b.id, assigned.id]);
    expect(msgs[0]).toMatchObject({ type: "status", batonId: null, channelId: b.channelId });
    expect(BatonAnnouncementData.parse(msgs[0]?.data)).toEqual({
      kind: "baton_announcement",
      batonRef: b.ref,
      assignee: null,
    });
    expect(msgs[1]?.mentions).toEqual(["bob"]);
    expect(msgs[1]?.body).toContain(assigned.ref);

    const inChannel = await listBatons(asAdmin, { channel: DEFAULT_CHANNEL_NAME });
    expect(inChannel.map((x) => x.ref).sort()).toEqual([assigned.ref, b.ref].sort());

    const created = await listLatestEvents(w.db, { workspaceId: w.workspaceId, limit: 3 });
    const ev = created.events.find((e) => e.batonId === b.id);
    expect(ev).toMatchObject({
      type: "baton.created",
      channelId: b.channelId,
      broadcast: true,
      data: { channel: DEFAULT_CHANNEL_NAME, messageId: msgs[0]?.id },
    });

    await expect(createBaton(asAdmin, { title: "X", channel: "nope" })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(listBatons(asAdmin, { channel: "nope" })).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
