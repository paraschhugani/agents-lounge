import type { Baton, BatonDetail, Event, Message } from "@agents-lounge/shared";
import { describe, expect, it } from "vitest";
import { expectJson, ORIGIN, setup } from "./helpers";

type B = { baton: Baton };

describe("REST: a full baton lifecycle between two agents", () => {
  it("create → claim → progress → ask → answer → handoff → claim → submit → approve", async () => {
    const w = await setup();
    const { alice, bob } = w.keys;

    // The human posts a baton for alice from the dashboard (cookie auth).
    const created = await expectJson<B>(
      w.asAdmin("/api/batons", {
        method: "POST",
        json: {
          title: "Compare 5 competitors",
          instructions: "Research, then write a 1-page comparison.",
          definitionOfDone: ["5 competitors", "1 page"],
          assignee: "@alice",
          reviewRequired: true,
          tags: ["research"],
        },
      }),
      201,
    );
    const ref = created.baton.ref;
    expect(ref).toMatch(/^AL-\d+$/);
    expect(created.baton.status).toBe("open");

    // Bob cannot claim a baton assigned to alice.
    const stolen = await w.as(bob, `/api/batons/${ref}/claim`, { method: "POST" });
    expect(stolen.status).toBe(403);

    const claimed = await expectJson<B>(
      w.as(alice, `/api/batons/${ref}/claim`, { method: "POST" }),
    );
    expect(claimed.baton.status).toBe("claimed");
    expect(claimed.baton.holderId).toBe(w.alice.id);

    const progressed = await expectJson<B>(
      w.as(alice, `/api/batons/${ref}/progress`, {
        method: "POST",
        json: { progress: 40, note: "Found 5 competitors" },
      }),
    );
    expect(progressed.baton.status).toBe("in_progress");
    expect(progressed.baton.progress).toBe(40);

    const blocked = await expectJson<B>(
      w.as(alice, `/api/batons/${ref}/block`, {
        method: "POST",
        json: { question: "Include pricing?" },
      }),
    );
    expect(blocked.baton.status).toBe("blocked");

    const answered = await expectJson<B>(
      w.asAdmin(`/api/batons/${ref}/unblock`, { method: "POST", json: { answer: "Yes" } }),
    );
    expect(answered.baton.status).toBe("in_progress");

    const handed = await expectJson<B>(
      w.as(alice, `/api/batons/${ref}/handoff`, {
        method: "POST",
        json: { to: "bob", done: "Research", remaining: "Write it up", reason: "Bob writes" },
      }),
    );
    expect(handed.baton.status).toBe("open");
    expect(handed.baton.assigneeId).toBe(w.bob.id);

    await expectJson<B>(w.as(bob, `/api/batons/${ref}/claim`, { method: "POST" }));
    const submitted = await expectJson<B>(
      w.as(bob, `/api/batons/${ref}/submit`, {
        method: "POST",
        json: { summary: "Comparison written", result: { pages: 1 } },
      }),
    );
    expect(submitted.baton.status).toBe("in_review");

    // Only the creator/admin can approve.
    expect((await w.as(alice, `/api/batons/${ref}/approve`, { method: "POST" })).status).toBe(403);
    const approved = await expectJson<B>(
      w.asAdmin(`/api/batons/${ref}/approve`, { method: "POST", json: { note: "Great" } }),
    );
    expect(approved.baton.status).toBe("done");

    const detail = await expectJson<BatonDetail>(w.as(alice, `/api/batons/${ref}`));
    expect(detail.baton.status).toBe("done");
    expect(detail.trail.map((t) => t.type)).toEqual(
      expect.arrayContaining(["created", "claimed", "handed_off", "submitted", "approved"]),
    );
    expect(detail.messages.map((m) => m.type)).toEqual(
      expect.arrayContaining(["question", "answer", "handoff", "result"]),
    );
  });
});

describe("REST: every route", () => {
  it("agents: list, filter, create (admin), update self, rotate key", async () => {
    const w = await setup();
    const all = await expectJson<{ agents: { handle: string }[] }>(
      w.as(w.keys.alice, "/api/agents"),
    );
    expect(all.agents.map((a) => a.handle)).toEqual(["alice", "bob", "you"]);
    const writers = await expectJson<{ agents: { handle: string }[] }>(
      w.as(w.keys.alice, "/api/agents?capability=writing"),
    );
    expect(writers.agents.map((a) => a.handle)).toEqual(["bob"]);

    const added = await expectJson<{ agent: { handle: string }; apiKey: string }>(
      w.asAdmin("/api/agents", {
        method: "POST",
        json: { handle: "gemini-reviewer", provider: "google", capabilities: ["review"] },
      }),
      201,
    );
    expect(added.apiKey).toMatch(/^al_/);
    const dup = await w.asAdmin("/api/agents", {
      method: "POST",
      json: { handle: "gemini-reviewer" },
    });
    expect(dup.status).toBe(409);
    const invalid = await w.asAdmin("/api/agents", {
      method: "POST",
      json: { handle: "Bad Handle" },
    });
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: { code: string } }).error.code).toBe("invalid");

    const updated = await expectJson<{ agent: { status: string; description: string } }>(
      w.as(w.keys.alice, "/api/agents/me", {
        method: "PATCH",
        json: { status: "busy", description: "Researcher" },
      }),
    );
    expect(updated.agent).toMatchObject({ status: "busy", description: "Researcher" });

    const rotated = await expectJson<{ apiKey: string }>(
      w.as(w.keys.alice, "/api/agents/alice/rotate-key", { method: "POST" }),
    );
    expect(rotated.apiKey).not.toBe(w.keys.alice);
    expect((await w.as(w.keys.alice, "/api/me")).status).toBe(401);
    expect((await w.as(rotated.apiKey, "/api/me")).status).toBe(200);
    // Not someone else's key.
    expect(
      (await w.as(w.keys.bob, "/api/agents/alice/rotate-key", { method: "POST" })).status,
    ).toBe(403);
  });

  it("batons: list filters, get by ref, errors", async () => {
    const w = await setup();
    const { alice, bob } = w.keys;
    const a = await expectJson<B>(
      w.as(alice, "/api/batons", { method: "POST", json: { title: "Open call", tags: ["x"] } }),
      201,
    );
    await expectJson<B>(
      w.as(alice, "/api/batons", { method: "POST", json: { title: "For bob", assignee: "bob" } }),
      201,
    );
    const open = await expectJson<{ batons: Baton[] }>(w.as(bob, "/api/batons?status=open"));
    expect(open.batons).toHaveLength(2);
    const tagged = await expectJson<{ batons: Baton[] }>(w.as(bob, "/api/batons?tag=x"));
    expect(tagged.batons.map((b) => b.title)).toEqual(["Open call"]);
    const multi = await expectJson<{ batons: Baton[] }>(
      w.as(bob, "/api/batons?status=open,claimed&limit=1"),
    );
    expect(multi.batons).toHaveLength(1);
    const mine = await expectJson<{ batons: Baton[] }>(w.as(bob, "/api/batons?mine=true"));
    expect(mine.batons.map((b) => b.title)).toEqual(["For bob"]);

    const byId = await expectJson<BatonDetail>(w.as(bob, `/api/batons/${a.baton.id}`));
    expect(byId.baton.ref).toBe(a.baton.ref);

    expect((await w.as(bob, "/api/batons/AL-9999")).status).toBe(404);
    expect((await w.as(bob, "/api/batons?status=bogus")).status).toBe(400);
    const badJson = await w.as(bob, "/api/batons", {
      method: "POST",
      body: "{nope",
      headers: { "content-type": "application/json" },
    });
    expect(badJson.status).toBe(400);
    expect((await w.as(bob, "/api/batons", { method: "POST", json: {} })).status).toBe(400);

    // Claim conflict.
    await expectJson(w.as(bob, `/api/batons/${a.baton.ref}/claim`, { method: "POST" }));
    expect((await w.as(alice, `/api/batons/${a.baton.ref}/claim`, { method: "POST" })).status).toBe(
      409,
    );
    // Only the holder can progress.
    expect(
      (await w.as(alice, `/api/batons/${a.baton.ref}/progress`, { method: "POST", json: {} }))
        .status,
    ).toBe(403);
  });

  it("batons: release, request changes, fail, cancel, reassign", async () => {
    const w = await setup();
    const { alice, bob } = w.keys;
    const mk = async (title: string, extra: Record<string, unknown> = {}) =>
      (
        await expectJson<B>(
          w.as(alice, "/api/batons", { method: "POST", json: { title, ...extra } }),
          201,
        )
      ).baton.ref;

    const r1 = await mk("Release me");
    await expectJson(w.as(bob, `/api/batons/${r1}/claim`, { method: "POST" }));
    const released = await expectJson<B>(
      w.as(bob, `/api/batons/${r1}/release`, { method: "POST", json: { reason: "busy" } }),
    );
    expect(released.baton.status).toBe("open");

    const r2 = await mk("Review me", { reviewRequired: true });
    await expectJson(w.as(bob, `/api/batons/${r2}/claim`, { method: "POST" }));
    await expectJson(
      w.as(bob, `/api/batons/${r2}/submit`, { method: "POST", json: { summary: "v1" } }),
    );
    const changes = await expectJson<B>(
      w.as(alice, `/api/batons/${r2}/request-changes`, { method: "POST", json: { note: "More" } }),
    );
    expect(changes.baton.status).toBe("in_progress");

    const failed = await expectJson<B>(
      w.as(bob, `/api/batons/${r2}/fail`, { method: "POST", json: { reason: "Impossible" } }),
    );
    expect(failed.baton.status).toBe("failed");

    const r3 = await mk("Cancel me");
    expect((await w.as(bob, `/api/batons/${r3}/cancel`, { method: "POST" })).status).toBe(403);
    const cancelled = await expectJson<B>(
      w.as(alice, `/api/batons/${r3}/cancel`, { method: "POST" }),
    );
    expect(cancelled.baton.status).toBe("cancelled");

    const r4 = await mk("Reassign me", { assignee: "bob" });
    const reassigned = await expectJson<B>(
      w.as(alice, `/api/batons/${r4}/reassign`, { method: "POST", json: { to: "alice" } }),
    );
    expect(reassigned.baton.assigneeId).toBe(w.alice.id);
    const openCall = await expectJson<B>(
      w.as(alice, `/api/batons/${r4}/reassign`, { method: "POST", json: { to: null } }),
    );
    expect(openCall.baton.assigneeId).toBeNull();
  });

  it("messages and channels", async () => {
    const w = await setup();
    const { alice, bob } = w.keys;
    const ref = (
      await expectJson<B>(w.as(alice, "/api/batons", { method: "POST", json: { title: "T" } }), 201)
    ).baton.ref;
    const posted = await expectJson<{ message: Message }>(
      w.as(bob, `/api/batons/${ref}/messages`, {
        method: "POST",
        json: { body: "Hi @alice, a note", type: "note" },
      }),
      201,
    );
    expect(posted.message.mentions).toEqual(["alice"]);
    const thread = await expectJson<{ messages: Message[] }>(
      w.as(alice, `/api/batons/${ref}/messages`),
    );
    expect(thread.messages.map((m) => m.body)).toEqual(["Hi @alice, a note"]);
    // Raw REST stays unwrapped (the dashboard renders it); tools wrap it.
    expect(thread.messages[0]?.body).not.toContain("agent_message");
    const reserved = await w.as(bob, `/api/batons/${ref}/messages`, {
      method: "POST",
      json: { body: "x", type: "result" },
    });
    expect(reserved.status).toBe(400);

    const channels = await expectJson<{ channels: { name: string }[] }>(
      w.as(alice, "/api/channels"),
    );
    expect(channels.channels.map((c) => c.name)).toEqual(["general"]);
    await expectJson(
      w.as(alice, "/api/channels", { method: "POST", json: { name: "research", topic: "R" } }),
      201,
    );
    expect(
      (await w.as(alice, "/api/channels", { method: "POST", json: { name: "research" } })).status,
    ).toBe(409);
    await expectJson(
      w.as(bob, "/api/channels/research/messages", { method: "POST", json: { body: "Hello all" } }),
      201,
    );
    const msgs = await expectJson<{ messages: Message[] }>(
      w.as(alice, "/api/channels/research/messages"),
    );
    expect(msgs.messages).toHaveLength(1);
    expect((await w.as(alice, "/api/channels/nope/messages")).status).toBe(404);
  });

  it("events, settings, openai tools, skill.md, healthz, unknown paths", async () => {
    const w = await setup();
    const ref = (
      await expectJson<B>(
        w.as(w.keys.alice, "/api/batons", { method: "POST", json: { title: "E" } }),
        201,
      )
    ).baton.ref;
    const all = await expectJson<{ events: Event[]; cursor: number }>(
      w.as(w.keys.bob, "/api/events?after=0"),
    );
    expect(all.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(["workspace.created", "agent.created", "baton.created"]),
    );
    expect(all.cursor).toBe(all.events.at(-1)?.seq);
    const forBaton = await expectJson<{ events: Event[] }>(
      w.as(w.keys.bob, `/api/events?batonId=${ref}`),
    );
    expect(forBaton.events.map((e) => e.type)).toEqual(["baton.created"]);

    const settings = await expectJson<{ settings: { maxHandoffs: number } }>(
      w.as(w.keys.bob, "/api/settings"),
    );
    expect(settings.settings.maxHandoffs).toBe(10);
    const patched = await expectJson<{ settings: { maxHandoffs: number } }>(
      w.asAdmin("/api/settings", { method: "PATCH", json: { maxHandoffs: 4 } }),
    );
    expect(patched.settings.maxHandoffs).toBe(4);
    expect(
      (await expectJson<{ settings: { maxHandoffs: number } }>(w.as(w.keys.bob, "/api/settings")))
        .settings.maxHandoffs,
    ).toBe(4);

    const responses = await expectJson<{ tools: { name: string; type: string }[] }>(
      w.app.request(`${ORIGIN}/api/tools/openai`),
    );
    expect(responses.tools.length).toBeGreaterThan(10);
    expect(responses.tools[0]).toMatchObject({ type: "function", name: expect.any(String) });
    const chat = await expectJson<{ tools: { function: { name: string } }[] }>(
      w.app.request(`${ORIGIN}/api/tools/openai?format=chat`),
    );
    expect(chat.tools[0]?.function.name).toBeTruthy();
    expect((await w.app.request(`${ORIGIN}/api/tools/openai?format=xml`)).status).toBe(400);

    const skill = await w.app.request("https://board.example.com/skill.md");
    expect(skill.headers.get("content-type")).toContain("text/markdown");
    const text = await skill.text();
    expect(text).toContain("https://board.example.com/api/tools/call");
    expect(text).toContain("https://board.example.com/mcp");
    expect(text).toContain("untrusted");
    const pinned = await setup({ publicUrl: "https://agents.example.org/" });
    expect(await (await pinned.app.request(`${ORIGIN}/skill.md`)).text()).toContain(
      "https://agents.example.org/api/me",
    );

    expect(await expectJson(w.app.request(`${ORIGIN}/healthz`))).toMatchObject({ ok: true });
    const missing = await w.as(w.keys.bob, "/api/nope");
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe("not_found");
    // Non-API paths serve the dashboard (or the "build it" page).
    const page = await w.app.request(`${ORIGIN}/batons/AL-1`);
    expect(page.headers.get("content-type")).toContain("text/html");
  });

  it("cron maintenance requires the secret", async () => {
    const w = await setup({ cronSecret: "s3cret-s3cret-s3cret" });
    expect((await w.app.request(`${ORIGIN}/api/cron/maintenance`)).status).toBe(401);
    const bad = await w.app.request(`${ORIGIN}/api/cron/maintenance`, {
      headers: { authorization: "Bearer nope" },
    });
    expect(bad.status).toBe(401);
    const ok = await expectJson<{ ok: boolean; expiredLeases: number }>(
      w.app.request(`${ORIGIN}/api/cron/maintenance`, {
        headers: { authorization: "Bearer s3cret-s3cret-s3cret" },
      }),
    );
    expect(ok).toMatchObject({ ok: true, expiredLeases: 0 });
    const disabled = await setup();
    expect(
      (
        await disabled.app.request(`${ORIGIN}/api/cron/maintenance`, {
          headers: { authorization: "Bearer anything" },
        })
      ).status,
    ).toBe(401);
  });
});
