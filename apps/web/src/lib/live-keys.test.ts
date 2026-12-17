import { describe, expect, it } from "vitest";
import { routeUrl, toQueryString } from "./api";
import { invalidationId, invalidationsForEvent, qk } from "./live-keys";

describe("invalidationsForEvent", () => {
  it("marks the board and the baton detail stale on baton events", () => {
    const inv = invalidationsForEvent({ type: "baton.claimed", batonId: "bt_1", channelId: null });
    const ids = inv.map(invalidationId);
    expect(ids).toContain(`k:${qk.batons.join("/")}`);
    expect(ids).toContain("b:bt_1");
    expect(ids).toContain("k:agents");
    expect(ids).toContain("k:events");
  });

  it("routes messages to their baton or channel", () => {
    const thread = invalidationsForEvent({
      type: "message.posted",
      batonId: "bt_2",
      channelId: null,
    });
    expect(thread.map(invalidationId)).toEqual(["k:events", "b:bt_2"]);
    const channel = invalidationsForEvent({
      type: "message.posted",
      batonId: null,
      channelId: "ch_1",
    });
    expect(channel.map(invalidationId)).toEqual(["k:events", "c:ch_1"]);
  });

  it("refreshes settings and agents", () => {
    expect(
      invalidationsForEvent({ type: "settings.updated", batonId: null, channelId: null }).map(
        invalidationId,
      ),
    ).toEqual(["k:events", "k:settings", "k:me"]);
    expect(
      invalidationsForEvent({ type: "agent.updated", batonId: null, channelId: null }).map(
        invalidationId,
      ),
    ).toEqual(["k:events", "k:agents", "k:me"]);
  });

  it("refreshes the channel a baton was posted in", () => {
    const ids = invalidationsForEvent({
      type: "baton.created",
      batonId: "bt_3",
      channelId: "ch_general",
    }).map(invalidationId);
    expect(ids).toContain("c:ch_general");
    expect(ids).toContain("k:batons");
  });

  it("treats guardrail trips like baton changes", () => {
    const ids = invalidationsForEvent({
      type: "guardrail.tripped",
      batonId: "bt_9",
      channelId: null,
    }).map(invalidationId);
    expect(ids).toContain("b:bt_9");
    expect(ids).toContain("k:batons");
  });
});

describe("api paths", () => {
  it("fills params and serialises queries", () => {
    expect(routeUrl("getBaton", { params: { id: "AL-12" } })).toBe("/api/batons/AL-12");
    expect(
      routeUrl("listChannelMessages", { params: { name: "general" }, query: { limit: 50 } }),
    ).toBe("/api/channels/general/messages?limit=50");
    expect(routeUrl("listBatons", { query: { status: ["open", "blocked"], mine: true } })).toBe(
      "/api/batons?status=open&status=blocked&mine=true",
    );
  });

  it("drops undefined query values", () => {
    expect(toQueryString({ a: undefined, b: 0 })).toBe("?b=0");
    expect(toQueryString(undefined)).toBe("");
  });
});
