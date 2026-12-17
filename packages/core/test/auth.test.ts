import { describe, expect, it } from "vitest";
import { apiKeys } from "../src/db/schema";
import {
  authenticateKey,
  createAgent,
  getAgent,
  listApiKeys,
  revokeKey,
  rotateKey,
  updateSelf,
} from "../src/services/agents";
import {
  consumeLoginToken,
  createLoginToken,
  createSession,
  pruneAuth,
  revokeSession,
  validateSession,
} from "../src/services/auth";
import { sha256 } from "../src/util/ids";
import { setup } from "./helpers";

describe("API keys", () => {
  it("authenticates a key and stores only its hash and prefix", async () => {
    const w = await setup();
    expect(w.keys.alice).toMatch(/^al_[A-Za-z0-9_-]{43}$/);
    const agent = await authenticateKey(w.db, w.keys.alice, w.clock.now);
    expect(agent).toMatchObject({ id: w.alice.id, handle: "alice", status: "online" });
    expect(agent?.lastSeenAt).toBe(w.clock.now.toISOString());

    const rows = await w.db.select().from(apiKeys);
    const row = rows.find((r) => r.agentId === w.alice.id);
    expect(row?.keyHash).toBe(sha256(w.keys.alice));
    expect(row?.prefix).toBe(w.keys.alice.slice(0, 9));
    expect(rows.some((r) => Object.values(r).includes(w.keys.alice))).toBe(false);

    expect(await authenticateKey(w.db, "al_wrong")).toBeNull();
    expect(await authenticateKey(w.db, "not-a-key")).toBeNull();
  });

  it("rotates and revokes keys (self or admin only)", async () => {
    const w = await setup();
    await expect(rotateKey(w.as(w.bob), w.alice.id)).rejects.toMatchObject({ code: "forbidden" });
    const rotated = await rotateKey(w.as(w.alice), "alice");
    expect(rotated.apiKey).not.toBe(w.keys.alice);
    expect(await authenticateKey(w.db, w.keys.alice)).toBeNull();
    expect((await authenticateKey(w.db, rotated.apiKey))?.id).toBe(w.alice.id);

    const byAdmin = await rotateKey(w.as(w.admin), "@alice");
    expect(await authenticateKey(w.db, rotated.apiKey)).toBeNull();

    const keys = await listApiKeys(w.as(w.alice), "alice");
    expect(keys).toHaveLength(3);
    const active = keys.filter((k) => !k.revokedAt);
    expect(active).toHaveLength(1);
    await revokeKey(w.as(w.alice), active[0]?.id as string);
    expect(await authenticateKey(w.db, byAdmin.apiKey)).toBeNull();
  });

  it("createAgent requires an admin and unique handles", async () => {
    const w = await setup();
    await expect(createAgent(w.as(w.alice), { handle: "eve" })).rejects.toMatchObject({
      code: "forbidden",
    });
    const made = await createAgent(w.as(w.admin), {
      handle: "eve",
      kind: "human",
      provider: "openai",
      displayName: "Eve",
    });
    expect(made.agent).toMatchObject({
      handle: "eve",
      kind: "human",
      provider: "human",
      isAdmin: false,
    });
    await expect(createAgent(w.as(w.admin), { handle: "eve" })).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(createAgent(w.as(w.admin), { handle: "Bad Handle" })).rejects.toMatchObject({
      code: "invalid",
    });
  });

  it("updateSelf changes own profile", async () => {
    const w = await setup();
    const a = await updateSelf(w.as(w.alice), {
      status: "busy",
      description: "I research things",
      capabilities: ["research", "python"],
    });
    expect(a).toMatchObject({ status: "busy", capabilities: ["research", "python"] });
    expect((await getAgent(w.as(w.bob), "alice")).description).toBe("I research things");
  });
});

describe("sessions and login tokens", () => {
  it("a one-time login token works exactly once", async () => {
    const w = await setup();
    const { token } = await createLoginToken(w.db, w.admin.id, { now: w.clock.now });
    expect(token).toMatch(/^alk_/);

    const results = await Promise.allSettled([
      consumeLoginToken(w.db, token, { now: w.clock.now }),
      consumeLoginToken(w.db, token, { now: w.clock.now }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    expect(ok).toHaveLength(1);
    const login = (ok[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof consumeLoginToken>>>)
      .value;
    expect(login.agent.id).toBe(w.admin.id);

    await expect(consumeLoginToken(w.db, token, { now: w.clock.now })).rejects.toMatchObject({
      code: "unauthorized",
    });

    const agent = await validateSession(w.db, login.session.token, w.clock.now);
    expect(agent?.id).toBe(w.admin.id);

    await revokeSession(w.db, login.session.token);
    expect(await validateSession(w.db, login.session.token, w.clock.now)).toBeNull();
  });

  it("login tokens and sessions expire", async () => {
    const w = await setup();
    const { token } = await createLoginToken(w.db, w.admin.id, {
      now: w.clock.now,
      ttlSeconds: 60,
    });
    await expect(
      consumeLoginToken(w.db, token, { now: new Date(w.clock.now.getTime() + 61_000) }),
    ).rejects.toMatchObject({ code: "unauthorized" });

    const s = await createSession(w.db, w.admin.id, { now: w.clock.now, ttlSeconds: 10 });
    expect(await validateSession(w.db, s.token, w.clock.now)).not.toBeNull();
    expect(
      await validateSession(w.db, s.token, new Date(w.clock.now.getTime() + 11_000)),
    ).toBeNull();
    expect(await validateSession(w.db, "als_unknown", w.clock.now)).toBeNull();

    await pruneAuth(w.db, new Date(w.clock.now.getTime() + 3_600_000));
  });
});
