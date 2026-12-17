import { randomBytes } from "node:crypto";
import type { Agent } from "@agents-lounge/shared";
import { afterAll } from "vitest";
import type { Ctx } from "../src/context";
import { createDb, type DbHandle } from "../src/db/client";
import type { Db } from "../src/db/types";
import { createAgent } from "../src/services/agents";
import { ensureWorkspace } from "../src/services/workspace";

let shared: Promise<DbHandle> | null = null;

/**
 * One in-memory PGlite per test file (fast); each `setup()` gets its own
 * workspace so tests stay isolated. Set TEST_DATABASE_URL to run the same
 * suite against a real Postgres.
 */
export function getDb(): Promise<DbHandle> {
  if (!shared) {
    const url = process.env.TEST_DATABASE_URL;
    shared = createDb(url ? { url } : { memory: true });
    afterAll(async () => {
      const h = await shared;
      shared = null;
      await h?.close();
    });
  }
  return shared;
}

export interface World {
  db: Db;
  workspaceId: string;
  admin: Agent;
  alice: Agent;
  bob: Agent;
  carol: Agent;
  keys: Record<"alice" | "bob" | "carol", string>;
  /** A clock you can move: `world.clock.advance(seconds)`. */
  clock: { now: Date; advance(seconds: number): Date };
  as(agent: Agent): Ctx;
}

export async function setup(): Promise<World> {
  const { db } = await getDb();
  const slug = `t-${randomBytes(4).toString("hex")}`;
  const clock = {
    now: new Date("2026-01-01T00:00:00.000Z"),
    advance(seconds: number) {
      this.now = new Date(this.now.getTime() + seconds * 1000);
      return this.now;
    },
  };
  const ws = await ensureWorkspace(db, { slug, now: clock.now });
  if (!ws.admin) throw new Error("no admin");
  const sys = { db, workspaceId: ws.workspace.id, now: clock.now };
  const a = await createAgent(sys, {
    handle: "alice",
    provider: "openai",
    capabilities: ["research"],
  });
  const b = await createAgent(sys, {
    handle: "bob",
    provider: "anthropic",
    capabilities: ["writing"],
  });
  const c = await createAgent(sys, {
    handle: "carol",
    provider: "google",
    capabilities: ["review"],
  });
  return {
    db,
    workspaceId: ws.workspace.id,
    admin: ws.admin,
    alice: a.agent,
    bob: b.agent,
    carol: c.agent,
    keys: { alice: a.apiKey, bob: b.apiKey, carol: c.apiKey },
    clock,
    as: (agent: Agent) => ({
      db,
      actor: agent,
      get now() {
        return clock.now;
      },
    }),
  };
}
