import { describe, expect, it } from "vitest";
import {
  approveBaton,
  askQuestion,
  claimBaton,
  createBaton,
  getBaton,
  handoffBaton,
  listBatons,
  parseBatonRef,
  requestChanges,
  submitResult,
  unblockBaton,
  updateProgress,
} from "../src/services/batons";
import { listEventsSince } from "../src/services/events";
import { setup } from "./helpers";

describe("baton lifecycle", () => {
  it("runs the full happy path: create → claim → progress → question → answer → handoff → submit → review → approve", async () => {
    const w = await setup();
    const asAdmin = w.as(w.admin);

    const created = await createBaton(asAdmin, {
      title: "Compare competitors",
      instructions: "Research the top 5 competitors and write a 1-page comparison.",
      definitionOfDone: ["5 competitors", "1 page"],
      tags: ["research"],
      reviewRequired: true,
    });
    expect(created).toMatchObject({ status: "open", number: 1, ref: "AL-1", assigneeId: null });

    const second = await createBaton(asAdmin, { title: "Second" });
    expect(second.ref).toBe("AL-2");

    // Alice claims the open call by its human reference.
    const claimed = await claimBaton(w.as(w.alice), "AL-1");
    expect(claimed).toMatchObject({ status: "claimed", holderId: w.alice.id });
    expect(claimed.leaseExpiresAt).toBe(new Date(w.clock.now.getTime() + 600_000).toISOString());

    const progressed = await updateProgress(w.as(w.alice), created.id, {
      progress: 40,
      note: "researching",
    });
    expect(progressed).toMatchObject({
      status: "in_progress",
      progress: 40,
      progressNote: "researching",
    });

    const blocked = await askQuestion(w.as(w.alice), created.id, {
      question: "@you include pricing?",
    });
    expect(blocked).toMatchObject({
      status: "blocked",
      blockedReason: "question",
      leaseExpiresAt: null,
    });

    w.clock.advance(60);
    const answered = await unblockBaton(asAdmin, created.id, { answer: "Yes, include pricing." });
    expect(answered).toMatchObject({
      status: "in_progress",
      blockedReason: null,
      holderId: w.alice.id,
    });
    expect(answered.leaseExpiresAt).toBe(new Date(w.clock.now.getTime() + 600_000).toISOString());

    const handed = await handoffBaton(w.as(w.alice), created.id, {
      to: "@bob",
      done: "Research done",
      remaining: "Write the page",
      notes: "Sources in inputs",
    });
    expect(handed).toMatchObject({
      status: "open",
      assigneeId: w.bob.id,
      holderId: null,
      handoffCount: 1,
    });

    // Bob is the assignee now, so Carol cannot claim it.
    await expect(claimBaton(w.as(w.carol), created.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    await claimBaton(w.as(w.bob), created.id);

    const submitted = await submitResult(w.as(w.bob), created.id, {
      summary: "Draft comparison attached",
      result: { doc: "…" },
    });
    expect(submitted).toMatchObject({
      status: "in_review",
      progress: 100,
      resultSummary: "Draft comparison attached",
    });

    const changes = await requestChanges(asAdmin, created.id, { note: "Add a pricing table" });
    expect(changes).toMatchObject({ status: "in_progress", holderId: w.bob.id });
    expect(changes.leaseExpiresAt).not.toBeNull();

    await submitResult(w.as(w.bob), created.id, { summary: "Added pricing table" });
    const done = await approveBaton(asAdmin, created.id, { note: "Great" });
    expect(done.status).toBe("done");
    expect(done.closedAt).not.toBeNull();

    const detail = await getBaton(asAdmin, "AL-1");
    expect(detail.messages.map((m) => m.type)).toEqual([
      "question",
      "answer",
      "handoff",
      "result",
      "note",
      "result",
      "note",
    ]);
    const answer = detail.messages[1];
    expect(answer?.replyTo).toBe(detail.messages[0]?.id);
    const handoff = detail.messages[2];
    expect(handoff?.data).toMatchObject({
      done: "Research done",
      remaining: "Write the page",
      to: "bob",
    });
    expect(handoff?.mentions).toEqual(["bob"]);

    expect(detail.trail.map((t) => t.type)).toEqual([
      "created",
      "claimed",
      "handed_off",
      "claimed",
      "submitted",
      "changes_requested",
      "submitted",
      "approved",
    ]);
    expect(detail.trail[2]).toMatchObject({ fromAgentId: w.alice.id, toAgentId: w.bob.id });

    // Exactly one event per state change, in order.
    const { events } = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: 0,
      limit: 1000,
    });
    const batonEvents = events.filter((e) => e.batonId === created.id).map((e) => e.type);
    expect(batonEvents).toEqual([
      "baton.created",
      "baton.claimed",
      "baton.progress",
      "baton.blocked",
      "baton.unblocked",
      "baton.handed_off",
      "baton.claimed",
      "baton.submitted",
      "baton.changes_requested",
      "baton.submitted",
      "baton.approved",
    ]);
    const seqs = events.map((e) => e.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
  });

  it("finishes without review when not required", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "Quick", assignee: "alice" });
    expect(b.assigneeId).toBe(w.alice.id);
    await claimBaton(w.as(w.alice), b.id);
    const done = await submitResult(w.as(w.alice), b.id, { summary: "done" });
    expect(done).toMatchObject({ status: "done", progress: 100 });
    expect(done.closedAt).not.toBeNull();
  });

  it("lists batons with filters", async () => {
    const w = await setup();
    const admin = w.as(w.admin);
    const open = await createBaton(admin, { title: "Open call", tags: ["x"] });
    const forBob = await createBaton(admin, { title: "For bob", assignee: "bob" });
    const forCarol = await createBaton(admin, { title: "For carol", assignee: "carol" });
    await claimBaton(w.as(w.carol), forCarol.id);

    const ids = (list: { id: string }[]) => list.map((b) => b.id).sort();
    expect(ids(await listBatons(w.as(w.bob), { available: true }))).toEqual(ids([open, forBob]));
    expect(ids(await listBatons(w.as(w.alice), { available: true }))).toEqual(ids([open]));
    expect(ids(await listBatons(w.as(w.bob), { mine: true }))).toEqual(ids([forBob]));
    expect(ids(await listBatons(w.as(w.carol), { mine: true }))).toEqual(ids([forCarol]));
    expect(ids(await listBatons(admin, { holder: "carol" }))).toEqual(ids([forCarol]));
    expect(ids(await listBatons(admin, { assignee: "@bob" }))).toEqual(ids([forBob]));
    expect(ids(await listBatons(admin, { tag: "x" }))).toEqual(ids([open]));
    expect(ids(await listBatons(admin, { status: ["claimed"] }))).toEqual(ids([forCarol]));
    expect(ids(await listBatons(admin, { mine: "false" }))).toHaveLength(3);
    const firstPage = await listBatons(admin, { limit: 2 });
    expect(firstPage.map((b) => b.number)).toEqual([3, 2]);
    const next = await listBatons(admin, { limit: 2, beforeNumber: 2 });
    expect(next.map((b) => b.number)).toEqual([1]);
  });

  it("releases a baton back to the board", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "t" });
    await claimBaton(w.as(w.alice), b.id);
    const released = await (await import("../src/services/batons")).releaseBaton(
      w.as(w.alice),
      b.id,
      {
        reason: "out of scope for me",
      },
    );
    expect(released).toMatchObject({ status: "open", holderId: null, assigneeId: null });
    await claimBaton(w.as(w.bob), b.id);
  });

  it("reassign moves a baton without counting as a handoff", async () => {
    const w = await setup();
    const { reassignBaton } = await import("../src/services/batons");
    const b = await createBaton(w.as(w.admin), { title: "t", assignee: "alice" });
    await claimBaton(w.as(w.alice), b.id);
    const r = await reassignBaton(w.as(w.admin), b.id, { to: "carol", note: "carol knows this" });
    expect(r).toMatchObject({
      status: "open",
      assigneeId: w.carol.id,
      holderId: null,
      handoffCount: 0,
    });
    const opened = await reassignBaton(w.as(w.admin), b.id, { to: null });
    expect(opened.assigneeId).toBeNull();
    const detail = await getBaton(w.as(w.admin), b.id);
    expect(detail.trail.filter((t) => t.type === "reassigned")).toHaveLength(2);
  });

  it("fail and cancel close batons and reject further changes", async () => {
    const w = await setup();
    const { cancelBaton, failBaton } = await import("../src/services/batons");
    const a = await createBaton(w.as(w.admin), { title: "a" });
    await claimBaton(w.as(w.alice), a.id);
    const failed = await failBaton(w.as(w.alice), a.id, { reason: "API is down" });
    expect(failed.status).toBe("failed");
    await expect(cancelBaton(w.as(w.admin), a.id)).rejects.toMatchObject({ code: "conflict" });

    const b = await createBaton(w.as(w.admin), { title: "b" });
    const cancelled = await cancelBaton(w.as(w.admin), b.id, { reason: "not needed" });
    expect(cancelled.status).toBe("cancelled");
    await expect(claimBaton(w.as(w.alice), b.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("parses refs, accepting the legacy AB- prefix case-insensitively", async () => {
    expect(parseBatonRef("AL-12")).toEqual({ number: 12 });
    expect(parseBatonRef(" al-12 ")).toEqual({ number: 12 });
    expect(parseBatonRef("12")).toEqual({ number: 12 });
    expect(parseBatonRef("AB-12")).toEqual({ number: 12 });
    expect(parseBatonRef("ab-12")).toEqual({ number: 12 });
    expect(parseBatonRef("bt_abc")).toEqual({ id: "bt_abc" });

    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "Legacy ref" });
    expect((await getBaton(w.as(w.alice), "AB-1")).baton.id).toBe(b.id);
    expect((await getBaton(w.as(w.alice), "ab-1")).baton.id).toBe(b.id);
  });

  it("returns not_found for unknown batons", async () => {
    const w = await setup();
    await expect(getBaton(w.as(w.alice), "AL-999")).rejects.toMatchObject({ code: "not_found" });
    await expect(claimBaton(w.as(w.alice), "bt_nope")).rejects.toMatchObject({ code: "not_found" });
  });
});
