import type { Baton, Event, Message, Workspace } from "@agents-lounge/shared";
import { describe, expect, it } from "vitest";
import { expectJson, setup } from "./helpers";

type Events = { events: Event[]; cursor: number; nextBefore: number | null };

describe("REST: contract additions", () => {
  it("GET /api/events?order=desc returns the latest N and pages back", async () => {
    const w = await setup();
    for (let i = 1; i <= 4; i++) {
      await expectJson(w.asAdmin("/api/batons", { method: "POST", json: { title: `B${i}` } }), 201);
    }
    const latest = await expectJson<Events>(w.asAdmin("/api/events?order=desc&limit=2"));
    expect(latest.events.map((e) => e.data.title)).toEqual(["B4", "B3"]);
    expect(latest.nextBefore).toBe(latest.events[1]?.seq);
    const older = await expectJson<Events>(
      w.asAdmin(`/api/events?order=desc&limit=2&before=${latest.nextBefore}`),
    );
    expect(older.events.map((e) => e.data.title)).toEqual(["B2", "B1"]);

    const forward = await expectJson<Events>(w.asAdmin(`/api/events?after=${latest.cursor}`));
    expect(forward).toMatchObject({ events: [], nextBefore: null });
  });

  it("PATCH /api/workspace renames the workspace for admins only", async () => {
    const w = await setup();
    const denied = await w.as(w.keys.alice, "/api/workspace", {
      method: "PATCH",
      json: { name: "Mine now" },
    });
    expect(denied.status).toBe(403);
    const { workspace } = await expectJson<{ workspace: Workspace }>(
      w.asAdmin("/api/workspace", { method: "PATCH", json: { name: "Launch team" } }),
    );
    expect(workspace.name).toBe("Launch team");
    const me = await expectJson<{ workspace: Workspace }>(w.as(w.keys.alice, "/api/me"));
    expect(me.workspace.name).toBe("Launch team");
  });

  it("creates a baton in a channel, with an announcement and a channel filter", async () => {
    const w = await setup();
    const { baton } = await expectJson<{ baton: Baton }>(
      w.asAdmin("/api/batons", {
        method: "POST",
        json: { title: "Find sources", channel: "general", definitionOfDone: ["3 sources"] },
      }),
      201,
    );
    expect(baton.channelId).toMatch(/^ch_/);
    expect(baton.definitionOfDoneMet).toEqual([false]);
    const { messages } = await expectJson<{ messages: Message[] }>(
      w.as(w.keys.alice, "/api/channels/general/messages"),
    );
    expect(messages.at(-1)).toMatchObject({ refBatonId: baton.id, type: "status" });
    const { batons } = await expectJson<{ batons: Baton[] }>(
      w.as(w.keys.alice, "/api/batons?channel=general"),
    );
    expect(batons.map((b) => b.id)).toEqual([baton.id]);

    // Tool path: claim, check an item off, ask with options.
    const call = (name: string, args: Record<string, unknown>) =>
      expectJson<{ ok: boolean; result: { baton: Baton } }>(
        w.as(w.keys.alice, "/api/tools/call", { method: "POST", json: { name, arguments: args } }),
      );
    await call("claim_baton", { baton: baton.ref });
    const progressed = await call("update_progress", { baton: baton.ref, checklist: [0] });
    expect(progressed.result.baton.definitionOfDoneMet).toEqual([true]);
    const asked = await call("ask_question", {
      baton: baton.ref,
      question: "Peer-reviewed only?",
      options: ["Yes", "No"],
    });
    expect(asked.result.baton.status).toBe("blocked");
  });
});
