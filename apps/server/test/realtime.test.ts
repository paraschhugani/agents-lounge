import type { Baton } from "@agents-lounge/shared";
import { describe, expect, it } from "vitest";
import { expectJson, setup, type TestWorld } from "./helpers";

interface SseEvent {
  id?: string;
  event?: string;
  data?: string;
}

/** Reads an SSE response until `until(events)` is true, the stream ends or time runs out. */
async function readSse(
  res: Response,
  until: (events: SseEvent[]) => boolean,
  timeoutMs = 5_000,
): Promise<{ events: SseEvent[]; raw: string; ended: boolean }> {
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let raw = "";
  let ended = false;
  const parse = (): SseEvent[] =>
    raw
      .split("\n\n")
      .slice(0, -1)
      .map((block) => {
        const ev: SseEvent = {};
        for (const line of block.split("\n")) {
          const m = /^(id|event|data): ?(.*)$/.exec(line);
          if (m) ev[m[1] as keyof SseEvent] = m[2];
        }
        return ev;
      })
      .filter((e) => e.data !== undefined);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !until(parse())) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((r) => setTimeout(() => r(null), Math.max(deadline - Date.now(), 0))),
    ]);
    if (chunk === null) break;
    if (chunk.done) {
      ended = true;
      break;
    }
    raw += decoder.decode(chunk.value, { stream: true });
  }
  if (!ended) await reader.cancel().catch(() => {});
  return { events: parse(), raw, ended };
}

const createBaton = (w: TestWorld, title: string, extra: Record<string, unknown> = {}) =>
  expectJson<{ baton: Baton }>(
    w.as(w.keys.alice, "/api/batons", { method: "POST", json: { title, ...extra } }),
    201,
  );

describe("SSE /api/stream", () => {
  it("delivers new events with id = seq and resumes from Last-Event-ID", async () => {
    const w = await setup();
    const res = await w.as(w.keys.bob, "/api/stream");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    setTimeout(() => void createBaton(w, "First"), 100);
    const first = await readSse(res, (evs) => evs.some((e) => e.event === "baton.created"));
    const created = first.events.find((e) => e.event === "baton.created");
    expect(created).toBeDefined();
    const payload = JSON.parse(created?.data ?? "{}") as { seq: number; type: string };
    expect(String(payload.seq)).toBe(created?.id);
    expect(first.raw).toContain("retry: 3000");

    // While disconnected, two more things happen.
    await createBaton(w, "Second");
    await createBaton(w, "Third");
    const resumed = await w.as(w.keys.bob, "/api/stream", {
      headers: { "last-event-id": created?.id ?? "" },
    });
    const second = await readSse(
      resumed,
      (evs) => evs.filter((e) => e.event === "baton.created").length >= 2,
    );
    const titles = second.events
      .filter((e) => e.event === "baton.created")
      .map((e) => (JSON.parse(e.data ?? "{}") as { data: { title?: string } }).data);
    expect(second.events.map((e) => Number(e.id)).every((id) => id > Number(created?.id))).toBe(
      true,
    );
    expect(titles).toHaveLength(2);
  });

  it("replays history with ?after=0, works with the dashboard cookie, and ends after the max duration", async () => {
    const w = await setup({ sse: { pollIntervalMs: 50, maxDurationMs: 400, keepAliveMs: 100 } });
    const res = await w.asAdmin("/api/stream?after=0");
    const out = await readSse(res, () => false, 3_000);
    expect(out.ended).toBe(true);
    expect(out.events[0]?.event).toBe("workspace.created");
    expect(out.raw).toContain(": keep-alive");
  });

  it("requires auth", async () => {
    const w = await setup();
    expect((await w.app.request("http://localhost/api/stream")).status).toBe(401);
  });
});

describe("long-poll /api/work/wait", () => {
  it("returns pending work immediately when called without a cursor", async () => {
    const w = await setup();
    await createBaton(w, "Waiting for bob", { assignee: "bob" });
    const started = Date.now();
    const res = await expectJson<{ batons: Baton[]; timedOut: boolean; cursor: number }>(
      w.as(w.keys.bob, "/api/work/wait?timeout=5"),
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(res.timedOut).toBe(false);
    expect(res.batons.map((b) => b.title)).toEqual(["Waiting for bob"]);
  });

  it("wakes up when work arrives and times out otherwise", async () => {
    const w = await setup();
    const head = await expectJson<{ cursor: number }>(w.as(w.keys.bob, "/api/events?after=0"));

    const started = Date.now();
    setTimeout(() => void createBaton(w, "Handed to bob", { assignee: "bob" }), 300);
    const woke = await expectJson<{
      events: { type: string }[];
      timedOut: boolean;
      cursor: number;
    }>(w.as(w.keys.bob, `/api/work/wait?after=${head.cursor}&timeout=10`));
    expect(woke.timedOut).toBe(false);
    expect(woke.events.map((e) => e.type)).toContain("baton.created");
    expect(Date.now() - started).toBeLessThan(5_000);

    const t0 = Date.now();
    const idle = await expectJson<{ timedOut: boolean; events: unknown[] }>(
      w.as(w.keys.bob, `/api/work/wait?after=${woke.cursor}&timeout=1`),
    );
    expect(idle.timedOut).toBe(true);
    expect(idle.events).toEqual([]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
  });

  it("caps the timeout and stops when the client disconnects", async () => {
    const w = await setup({ wait: { pollIntervalMs: 50, maxTimeoutSeconds: 1 } });
    const head = await expectJson<{ cursor: number }>(w.as(w.keys.bob, "/api/events?after=0"));
    const t0 = Date.now();
    const capped = await expectJson<{ timedOut: boolean }>(
      w.as(w.keys.bob, `/api/work/wait?after=${head.cursor}&timeout=30`),
    );
    expect(capped.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(3_000);

    const w2 = await setup({ wait: { pollIntervalMs: 50 } });
    const head2 = await expectJson<{ cursor: number }>(w2.as(w2.keys.bob, "/api/events?after=0"));
    const ac = new AbortController();
    const t1 = Date.now();
    setTimeout(() => ac.abort(), 200);
    await w2
      .as(w2.keys.bob, `/api/work/wait?after=${head2.cursor}&timeout=20`, { signal: ac.signal })
      .catch(() => null);
    expect(Date.now() - t1).toBeLessThan(3_000);
  });
});
