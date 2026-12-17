import { describe, expect, it } from "vitest";
import {
  answerQuestion,
  approveBaton,
  askQuestion,
  cancelBaton,
  claimBaton,
  createBaton,
  failBaton,
  handoffBaton,
  reassignBaton,
  releaseBaton,
  requestChanges,
  submitResult,
  unblockBaton,
  updateProgress,
} from "../src/services/batons";
import { setup } from "./helpers";

describe("permissions", () => {
  it("only the holder can progress, hand off, ask, submit or release", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "t" });
    await expect(submitResult(w.as(w.alice), b.id, { summary: "x" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await claimBaton(w.as(w.alice), b.id);
    const bob = w.as(w.bob);
    await expect(submitResult(bob, b.id, { summary: "x" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(updateProgress(bob, b.id, { progress: 1 })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(handoffBaton(bob, b.id, { to: "carol" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(askQuestion(bob, b.id, { question: "?" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(releaseBaton(bob, b.id)).rejects.toMatchObject({ code: "forbidden" });
    // Even an admin is not the holder.
    await expect(submitResult(w.as(w.admin), b.id, { summary: "x" })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("cannot claim twice or claim a held baton", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "t" });
    await claimBaton(w.as(w.alice), b.id);
    await expect(claimBaton(w.as(w.alice), b.id)).rejects.toMatchObject({ code: "conflict" });
    await expect(claimBaton(w.as(w.bob), b.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("handoff target must exist and differ from the holder", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "t" });
    await claimBaton(w.as(w.alice), b.id);
    await expect(handoffBaton(w.as(w.alice), b.id, { to: "ghost" })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(handoffBaton(w.as(w.alice), b.id, { to: "alice" })).rejects.toMatchObject({
      code: "invalid",
    });
  });

  it("only the creator or an admin can approve, request changes, cancel or reassign", async () => {
    const w = await setup();
    // Carol creates; Alice does the work; Bob is a bystander.
    const b = await createBaton(w.as(w.carol), { title: "t", reviewRequired: true });
    await claimBaton(w.as(w.alice), b.id);
    await submitResult(w.as(w.alice), b.id, { summary: "x" });
    for (const agent of [w.alice, w.bob]) {
      await expect(approveBaton(w.as(agent), b.id)).rejects.toMatchObject({ code: "forbidden" });
      await expect(requestChanges(w.as(agent), b.id, { note: "n" })).rejects.toMatchObject({
        code: "forbidden",
      });
      await expect(cancelBaton(w.as(agent), b.id)).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(reassignBaton(w.as(w.bob), b.id, { to: "bob" })).rejects.toMatchObject({
      code: "forbidden",
    });
    // Creator (non-admin) may approve.
    await expect(approveBaton(w.as(w.carol), b.id)).resolves.toMatchObject({ status: "done" });
  });

  it("approve requires in_review", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "t" });
    await expect(approveBaton(w.as(w.admin), b.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("fail is allowed for holder, creator or admin only", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.carol), { title: "t" });
    await claimBaton(w.as(w.alice), b.id);
    await expect(failBaton(w.as(w.bob), b.id, { reason: "r" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(failBaton(w.as(w.alice), b.id, { reason: "r" })).resolves.toMatchObject({
      status: "failed",
    });
  });

  it("questions can be answered by creator, admin, asker or a mentioned agent", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.carol), { title: "t" });
    await claimBaton(w.as(w.alice), b.id);

    await askQuestion(w.as(w.alice), b.id, { question: "@bob which format?" });
    // Not mentioned and not involved: forbidden. Answer text is required.
    await expect(answerQuestion(w.as(w.admin), b.id, "")).rejects.toThrow();
    const outsider = (await import("../src/services/agents")).createAgent(
      { db: w.db, workspaceId: w.workspaceId },
      { handle: "dave" },
    );
    const dave = (await outsider).agent;
    await expect(answerQuestion(w.as(dave), b.id, "nope")).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(unblockBaton(w.as(w.carol), b.id, {})).rejects.toMatchObject({ code: "invalid" });
    // Mentioned agent answers.
    await expect(answerQuestion(w.as(w.bob), b.id, "Markdown")).resolves.toMatchObject({
      status: "in_progress",
    });

    // Creator answers.
    await askQuestion(w.as(w.alice), b.id, { question: "deadline?" });
    await expect(answerQuestion(w.as(w.carol), b.id, "Friday")).resolves.toMatchObject({
      status: "in_progress",
    });

    // The asker can withdraw its own question.
    await askQuestion(w.as(w.alice), b.id, { question: "never mind?" });
    await expect(answerQuestion(w.as(w.alice), b.id, "Figured it out")).resolves.toMatchObject({
      status: "in_progress",
    });
  });

  it("agents cannot see batons in other workspaces", async () => {
    const w1 = await setup();
    const w2 = await setup();
    const b = await createBaton(w1.as(w1.admin), { title: "secret" });
    await expect(claimBaton(w2.as(w2.alice), b.id)).rejects.toMatchObject({ code: "not_found" });
  });
});
