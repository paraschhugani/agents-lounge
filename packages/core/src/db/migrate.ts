/**
 * Applies the embedded drizzle-kit migrations. Compatible with drizzle-kit's
 * own bookkeeping table (`drizzle.__drizzle_migrations`), but:
 * - needs no filesystem (migrations are embedded at generate time), and
 * - takes a Postgres advisory lock, so many serverless instances booting at
 *   once never apply the same migration twice.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { migrations } from "./migrations.generated";
import { type Db, rowsOf } from "./types";

/** Arbitrary constant identifying the Agents Lounge migration lock. */
const MIGRATION_LOCK_KEY = 741_622_001;

export async function runMigrations(db: Db): Promise<{ applied: string[] }> {
  const applied: string[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`select pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`));
    await tx.execute(sql`create schema if not exists drizzle`);
    await tx.execute(
      sql`create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`,
    );
    const last = rowsOf<{ created_at: string | number }>(
      await tx.execute(
        sql`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`,
      ),
    )[0];
    const lastWhen = last ? Number(last.created_at) : -1;
    const pending = [...migrations]
      .sort((a, b) => a.when - b.when)
      .filter((m) => m.when > lastWhen);
    for (const m of pending) {
      for (const stmt of m.sql.split("--> statement-breakpoint")) {
        if (stmt.trim()) await tx.execute(sql.raw(stmt));
      }
      const hash = createHash("sha256").update(m.sql).digest("hex");
      await tx.execute(
        sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${m.when})`,
      );
      applied.push(m.tag);
    }
  });
  return { applied };
}
