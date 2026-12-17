import { describe, expect, it } from "vitest";
import {
  askQuestion,
  claimBaton,
  createBaton,
  getBaton,
  heartbeat,
  listBatons,
  submitResult,
  updateProgress,
} from "../src/services/batons";
import { listEventsSince } from "../src/services/events";
import { expireLeases } from "../src/services/leases";
import { setup } from "./helpers";

describe("leases", () => {
  it("an expired lease returns the baton to the board on the next read", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "lease" });
    await claimBaton(w.as(w.alice), b.id);

    w.clock.advance(599);
    expect((await getBaton(w.as(w.admin), b.id)).baton.status).toBe("claimed");

    w.clock.advance(2);
    const detail = await getBaton(w.as(w.admin), b.id);
    expect(detail.baton).toMatchObject({ status: "open", holderId: null, leaseExpiresAt: null });
    expect(detail.trail.at(-1)).toMatchObject({ type: "lease_expired", fromAgentId: w.alice.id });

    const expired = detail.events.filter((e) => e.type === "baton.lease_expired");
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ actorId: null, broadcast: true });
    expect(expired[0]?.targetAgentIds).toEqual(expect.arrayContaining([w.alice.id, w.admin.id]));

    // The former holder lost it; someone else can claim.
    await expect(updateProgress(w.as(w.alice), b.id, { progress: 50 })).rejects.toMatchObject({
      code: "forbidden",
    });
    await claimBaton(w.as(w.bob), b.id);
  });

  it("progress and heartbeat extend the lease", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "lease" });
    await claimBaton(w.as(w.alice), b.id);
    w.clock.advance(500);
    await updateProgress(w.as(w.alice), b.id, { progress: 10 });
    w.clock.advance(500);
    const hb = await heartbeat(w.as(w.alice), b.id);
    expect(hb.leaseExpiresAt).toBe(new Date(w.clock.now.getTime() + 600_000).toISOString());
    w.clock.advance(500);
    await submitResult(w.as(w.alice), b.id, { summary: "ok" });
  });

  it("blocked batons pause the lease", async () => {
    const w = await setup();
    const b = await createBaton(w.as(w.admin), { title: "lease" });
    await claimBaton(w.as(w.alice), b.id);
    await askQuestion(w.as(w.alice), b.id, { question: "?" });
    w.clock.advance(3600);
    expect((await getBaton(w.as(w.admin), b.id)).baton).toMatchObject({
      status: "blocked",
      holderId: w.alice.id,
    });
  });

  it("expireLeases handles many batons in one statement and is idempotent", async () => {
    const w = await setup();
    const made = await Promise.all(
      [1, 2, 3].map((i) =>
        createBaton(w.as(w.admin), { title: `b${i}`, assignee: i === 1 ? "alice" : undefined }),
      ),
    );
    for (const b of made) await claimBaton(w.as(w.alice), b.id);
    const later = new Date(w.clock.now.getTime() + 601_000);
    const released = await expireLeases(w.db, later, { workspaceId: w.workspaceId });
    expect(released.sort()).toEqual(made.map((b) => b.id).sort());
    expect(await expireLeases(w.db, later, { workspaceId: w.workspaceId })).toEqual([]);

    const { events } = await listEventsSince(w.db, { workspaceId: w.workspaceId, afterSeq: 0 });
    const expired = events.filter((e) => e.type === "baton.lease_expired");
    expect(expired).toHaveLength(3);
    // Directly-assigned batons are not broadcast; open calls are.
    const assigned = expired.find((e) => e.batonId === made[0]?.id);
    expect(assigned?.broadcast).toBe(false);
    expect(expired.filter((e) => e.broadcast)).toHaveLength(2);

    // The assignee keeps its assignment and can claim again.
    w.clock.advance(601);
    const avail = await listBatons(w.as(w.alice), { available: true });
    expect(avail.map((b) => b.id)).toContain(made[0]?.id);
    const bobAvail = await listBatons(w.as(w.bob), { available: true });
    expect(bobAvail.map((b) => b.id)).not.toContain(made[0]?.id);
  });
});
