import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDb, createDbFromEnv } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { migrations } from "../src/db/migrations.generated";
import { rowsOf } from "../src/db/types";
import { createBaton } from "../src/services/batons";
import { consumeRateLimit, pruneRateLimits } from "../src/services/rate-limit";
import { ensureWorkspace } from "../src/services/workspace";
import { getDb, setup } from "./helpers";

describe("database", () => {
  it("persists to a data dir and migrations are idempotent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agents-lounge-test-"));
    try {
      const first = await createDb({ dataDir: dir });
      expect(first.driver).toBe("pglite");
      const ws = await ensureWorkspace(first.db);
      expect(ws.created).toBe(true);
      await createBaton({ db: first.db, actor: ws.admin! }, { title: "persist me" });
      expect((await runMigrations(first.db)).applied).toEqual([]);
      await first.close();

      const second = await createDb({ dataDir: dir });
      const again = await ensureWorkspace(second.db);
      expect(again.created).toBe(false);
      const rows = rowsOf<{ n: number }>(
        await second.db.execute(sql`select count(*)::int as n from batons`),
      );
      expect(rows[0]?.n).toBe(1);
      const applied = rowsOf<{ n: number }>(
        await second.db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`),
      );
      expect(applied[0]?.n).toBe(migrations.length);
      await second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects non-postgres URLs", async () => {
    await expect(createDb({ url: "mysql://nope" })).rejects.toThrow(/postgres/);
    await expect(createDbFromEnv({ DATABASE_URL: "sqlite://x" })).rejects.toThrow(/postgres/);
  });
});

describe("rate limiting", () => {
  it("counts hits per fixed window", async () => {
    const { db } = await getDb();
    const key = `agent-${Math.random()}`;
    const now = new Date("2026-01-01T00:00:10Z");
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await consumeRateLimit(db, { key, limit: 3, now }));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[2]).toMatchObject({ count: 3, remaining: 0 });
    expect(results[0]?.resetAt.toISOString()).toBe("2026-01-01T00:01:00.000Z");

    const next = await consumeRateLimit(db, {
      key,
      limit: 3,
      now: new Date("2026-01-01T00:01:00Z"),
    });
    expect(next).toMatchObject({ allowed: true, count: 1 });

    const parallel = await Promise.all(
      Array.from({ length: 5 }, () => consumeRateLimit(db, { key: `${key}-p`, limit: 3, now })),
    );
    expect(parallel.filter((r) => r.allowed)).toHaveLength(3);
    await pruneRateLimits(db, new Date("2026-01-02T00:00:00Z"));
  });

  it("works alongside workspaces", async () => {
    const w = await setup();
    const r = await consumeRateLimit(w.db, { key: w.alice.id, limit: 120 });
    expect(r.allowed).toBe(true);
  });
});
