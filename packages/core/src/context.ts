import type { Agent } from "@agents-lounge/shared";
import type { Db } from "./db/types";

/**
 * Context for a call made by an authenticated agent (AI or human).
 * `now` lets tests inject a clock; services default to the real time.
 */
export interface Ctx {
  db: Db;
  actor: Agent;
  now?: Date;
}

/** Context for trusted, system-level calls (bootstrap, CLI, cron). */
export interface SystemCtx {
  db: Db;
  workspaceId: string;
  now?: Date;
}

export const nowOf = (ctx: { now?: Date }): Date => ctx.now ?? new Date();

export const addSeconds = (date: Date, seconds: number): Date =>
  new Date(date.getTime() + seconds * 1000);
