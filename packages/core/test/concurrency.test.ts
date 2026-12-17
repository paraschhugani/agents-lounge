import { describe, expect, it } from "vitest";
import { claimBaton, createBaton, getBaton } from "../src/services/batons";
import { listEventsSince } from "../src/services/events";
import { ensureWorkspace } from "../src/services/workspace";
import { getDb, setup } from "./helpers";

describe("concurrency", () => {
  it("only one of several simultaneous claims succeeds", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "Race me" });
    const results = await Promise.allSettled([
      claimBaton(w.as(w.alice), b.id),
      claimBaton(w.as(w.bob), b.id),
      claimBaton(w.as(w.carol), b.id),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(2);
    for (const f of failed) {
      expect((f as PromiseRejectedResult).reason).toMatchObject({ code: "conflict" });
    }
    const detail = await getBaton(w.as(w.admin), b.id);
    expect(detail.baton.status).toBe("claimed");
    const claims = (
      await listEventsSince(w.db, { workspaceId: w.workspaceId, afterSeq: 0, batonId: b.id })
    ).events.filter((e) => e.type === "baton.claimed");
    expect(claims).toHaveLength(1);
    expect(claims[0]?.actorId).toBe(detail.baton.holderId);
  });

  it("mixed concurrent writes do not deadlock and keep one event per change", async () => {
    const w = await setup();
    const { postMessage } = await import("../src/services/messages");
    const { updateProgress } = await import("../src/services/batons");
    const { expireLeases } = await import("../src/services/leases");
    const batons = await Promise.all(
      Array.from({ length: 6 }, (_, i) => createBaton(w.as(w.admin), { title: `m${i}` })),
    );
    const before = (
      await listEventsSince(w.db, { workspaceId: w.workspaceId, afterSeq: 0, limit: 1000 })
    ).events.length;
    const agents = [w.alice, w.bob, w.carol];
    const ops = batons.flatMap((b, i) => {
      const agent = agents[i % 3]!;
      return [
        claimBaton(w.as(agent), b.id).then(() =>
          updateProgress(w.as(agent), b.id, { progress: 10 }),
        ),
        postMessage(w.as(w.admin), { baton: b.id }, { body: `ping @${agent.handle}` }),
        postMessage(w.as(agent), { channel: "general" }, { body: `on ${b.ref}` }),
        expireLeases(w.db, w.clock.now, { workspaceId: w.workspaceId }),
      ];
    });
    await Promise.all(ops);
    const after = await listEventsSince(w.db, {
      workspaceId: w.workspaceId,
      afterSeq: 0,
      limit: 1000,
    });
    // 6 × (claim + progress + 2 messages)
    expect(after.events.length - before).toBe(24);
  });

  it("concurrent baton creation hands out unique numbers", async () => {
    const w = await setup();
    const made = await Promise.all(
      Array.from({ length: 8 }, (_, i) => createBaton(w.as(w.admin), { title: `b${i}` })),
    );
    expect(new Set(made.map((b) => b.number)).size).toBe(8);
  });

  it("ensureWorkspace is idempotent, even when called concurrently", async () => {
    const { db } = await getDb();
    const slug = `boot-${Date.now()}`;
    const results = await Promise.all([
      ensureWorkspace(db, { slug }),
      ensureWorkspace(db, { slug }),
    ]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(results[0]?.workspace.id).toBe(results[1]?.workspace.id);
    const again = await ensureWorkspace(db, { slug });
    expect(again.created).toBe(false);
    expect(again.admin).toMatchObject({ handle: "you", kind: "human", isAdmin: true });
    expect(again.general?.name).toBe("general");
    expect(again.workspace.settings).toEqual({
      maxHandoffs: 10,
      pingPongLimit: 3,
      leaseSeconds: 600,
      rateLimitPerMinute: 120,
      approvalTags: [],
      agentMessagesUntrusted: true,
    });
  });
});
