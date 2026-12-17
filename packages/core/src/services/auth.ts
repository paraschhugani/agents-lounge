/**
 * Dashboard sessions and one-time login tokens.
 *
 * Flow: the CLI calls `createLoginToken` for `@you` and prints a link like
 * `http://localhost:4747/login#token=alk_…`. The dashboard POSTs the token to
 * `/api/auth/login`, the server calls `consumeLoginToken` (works once) and
 * sets the returned session token as an HttpOnly cookie. Each request then
 * calls `validateSession`.
 *
 * Only sha256 hashes of tokens are stored.
 */
import {
  type Agent,
  DomainError,
  LOGIN_TOKEN_TTL_SECONDS,
  SESSION_TTL_SECONDS,
} from "@agents-lounge/shared";
import { and, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import { addSeconds } from "../context";
import { agents, loginTokens, sessions } from "../db/schema";
import type { Db } from "../db/types";
import { toAgent } from "../mappers";
import { newId, randomSecret, sha256 } from "../util/ids";
import { touch } from "./agents";

export const SESSION_TOKEN_PREFIX = "als_";
export const LOGIN_TOKEN_PREFIX = "alk_";

export interface IssuedToken {
  /** Plaintext token. Not stored; hand it to the user once. */
  token: string;
  expiresAt: Date;
}

export async function createSession(
  db: Db,
  agentId: string,
  opts: { now?: Date; ttlSeconds?: number } = {},
): Promise<IssuedToken> {
  const now = opts.now ?? new Date();
  const token = `${SESSION_TOKEN_PREFIX}${randomSecret(32)}`;
  const expiresAt = addSeconds(now, opts.ttlSeconds ?? SESSION_TTL_SECONDS);
  await db.insert(sessions).values({
    id: newId("ses", now),
    tokenHash: sha256(token),
    agentId,
    createdAt: now,
    expiresAt,
  });
  return { token, expiresAt };
}

/** Returns the session's agent, or null when unknown, expired or revoked. */
export async function validateSession(
  db: Db,
  token: string,
  now: Date = new Date(),
): Promise<Agent | null> {
  if (!token.startsWith(SESSION_TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({ agent: agents })
    .from(sessions)
    .innerJoin(agents, eq(agents.id, sessions.agentId))
    .where(
      and(
        eq(sessions.tokenHash, sha256(token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
      ),
    );
  if (!row) return null;
  await touch(db, row.agent.id, now);
  return toAgent(row.agent);
}

/** Logs out: revokes the session. No-op for unknown tokens. */
export async function revokeSession(db: Db, token: string, now: Date = new Date()): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.tokenHash, sha256(token)), isNull(sessions.revokedAt)));
}

/** Issues a one-time login token for an agent (normally the human admin). */
export async function createLoginToken(
  db: Db,
  agentId: string,
  opts: { now?: Date; ttlSeconds?: number } = {},
): Promise<IssuedToken> {
  const now = opts.now ?? new Date();
  const token = `${LOGIN_TOKEN_PREFIX}${randomSecret(32)}`;
  const expiresAt = addSeconds(now, opts.ttlSeconds ?? LOGIN_TOKEN_TTL_SECONDS);
  await db.insert(loginTokens).values({
    id: newId("lt", now),
    tokenHash: sha256(token),
    agentId,
    createdAt: now,
    expiresAt,
  });
  return { token, expiresAt };
}

export interface LoginResult {
  agent: Agent;
  session: IssuedToken;
}

/**
 * Exchanges a one-time login token for a new session. The token is marked
 * used atomically, so it works exactly once even under concurrent requests.
 * Throws `unauthorized` for unknown, expired or already-used tokens.
 */
export async function consumeLoginToken(
  db: Db,
  token: string,
  opts: { now?: Date; sessionTtlSeconds?: number } = {},
): Promise<LoginResult> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const [used] = await tx
      .update(loginTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(loginTokens.tokenHash, sha256(token)),
          isNull(loginTokens.usedAt),
          gt(loginTokens.expiresAt, now),
        ),
      )
      .returning({ agentId: loginTokens.agentId });
    if (!used)
      throw new DomainError("unauthorized", "Login link is invalid, expired or already used");
    const [agent] = await tx.select().from(agents).where(eq(agents.id, used.agentId));
    if (!agent) throw new DomainError("unauthorized", "Agent no longer exists");
    const session = await createSession(tx, agent.id, { now, ttlSeconds: opts.sessionTtlSeconds });
    return { agent: toAgent(agent), session };
  });
}

/** Deletes expired/used login tokens and expired/revoked sessions (cron helper). */
export async function pruneAuth(db: Db, now: Date = new Date()): Promise<void> {
  await db
    .delete(loginTokens)
    .where(or(lt(loginTokens.expiresAt, now), isNotNull(loginTokens.usedAt)));
  await db.delete(sessions).where(or(lt(sessions.expiresAt, now), isNotNull(sessions.revokedAt)));
}
