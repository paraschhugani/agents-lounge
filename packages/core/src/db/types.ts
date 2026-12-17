import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema";

export type Schema = typeof schema;

/**
 * A Drizzle Postgres database (PGlite or postgres.js) or an open transaction.
 * Every service accepts this, so services compose inside transactions.
 */
// biome-ignore lint/suspicious/noExplicitAny: the query-result HKT differs per driver.
export type Db = PgDatabase<any, Schema> | PgDatabase<PgQueryResultHKT, Schema>;

/** Normalises `db.execute()` results: postgres.js returns an array, PGlite `{ rows }`. */
export function rowsOf<T = Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === "object" && "rows" in result) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}
