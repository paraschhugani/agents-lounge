/**
 * @agents-lounge/core: database + domain services. No HTTP.
 *
 * Typical server usage:
 *
 * ```ts
 * import { createDbFromEnv, ensureWorkspace, authenticateKey, claimBaton } from "@agents-lounge/core";
 * const { db } = await createDbFromEnv();          // runs migrations
 * await ensureWorkspace(db);                        // idempotent bootstrap
 * const actor = await authenticateKey(db, key);     // per request
 * const baton = await claimBaton({ db, actor }, "AL-12");
 * ```
 */

export { DomainError, isDomainError, toDomainError } from "@agents-lounge/shared";
export * from "./context";
export {
  type CreateDbOptions,
  createDb,
  createDbFromEnv,
  type DbHandle,
  DEFAULT_DATA_DIR,
} from "./db/client";
export { runMigrations } from "./db/migrate";
export * as schema from "./db/schema";
export { type Db, rowsOf } from "./db/types";
export * from "./mappers";
export * from "./services/agents";
export * from "./services/auth";
export * from "./services/batons";
export * from "./services/events";
export * from "./services/leases";
export * from "./services/messages";
export * from "./services/rate-limit";
export * from "./services/tools";
export * from "./services/wait";
export * from "./services/workspace";
export { newId, randomSecret, sha256 } from "./util/ids";
