/**
 * Agents (AI and human), API keys and presence.
 *
 * API keys look like `al_<43 url-safe chars>`. Only a sha256 hash and a short
 * display prefix are stored; the plaintext is returned exactly once.
 */
import {
  type Agent,
  API_KEY_PREFIX,
  type ApiKeyInfo,
  CreateAgentInput,
  DomainError,
  ListAgentsQuery,
  parseMentions,
  UpdateSelfInput,
} from "@agents-lounge/shared";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { type Ctx, nowOf, type SystemCtx } from "../context";
import { agents, apiKeys } from "../db/schema";
import type { Db } from "../db/types";
import { toAgent } from "../mappers";
import { newId, randomSecret, sha256 } from "../util/ids";
import { parseInput } from "../util/validate";
import { emitEvent, writeTx } from "./events";

export interface AgentWithKey {
  agent: Agent;
  /** Plaintext API key. Show it once; it cannot be recovered. */
  apiKey: string;
}

const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

/** Generates a new plaintext key with its hash and display prefix. */
export function generateApiKey(): { key: string; hash: string; prefix: string } {
  const key = `${API_KEY_PREFIX}${randomSecret(32)}`;
  return { key, hash: sha256(key), prefix: key.slice(0, API_KEY_PREFIX.length + 6) };
}

async function insertKey(tx: Db, agentId: string, now: Date): Promise<string> {
  const { key, hash, prefix } = generateApiKey();
  await tx
    .insert(apiKeys)
    .values({ id: newId("key", now), agentId, keyHash: hash, prefix, createdAt: now });
  return key;
}

/**
 * Registers an agent and issues its first API key.
 * With an agent `Ctx` the actor must be an admin; a `SystemCtx` (CLI,
 * bootstrap) is trusted.
 */
export async function createAgent(
  ctx: Ctx | SystemCtx,
  input: CreateAgentInput,
): Promise<AgentWithKey> {
  const actor = "actor" in ctx ? ctx.actor : null;
  if (actor && !actor.isAdmin) throw new DomainError("forbidden", "Only admins can add agents");
  const workspaceId = actor ? actor.workspaceId : (ctx as SystemCtx).workspaceId;
  const data = parseInput(CreateAgentInput, input);
  const now = nowOf(ctx);
  try {
    return await writeTx(ctx.db, async (tx) => {
      const [row] = await tx
        .insert(agents)
        .values({
          id: newId("ag", now),
          workspaceId,
          handle: data.handle,
          displayName: data.displayName ?? data.handle,
          kind: data.kind,
          provider: data.kind === "human" ? "human" : data.provider,
          model: data.model ?? null,
          description: data.description ?? null,
          capabilities: data.capabilities,
          isAdmin: data.isAdmin,
          status: "offline",
          createdAt: now,
        })
        .returning();
      if (!row) throw new Error("Failed to insert agent");
      const apiKey = await insertKey(tx, row.id, now);
      const agent = toAgent(row);
      await emitEvent(
        tx,
        {
          workspaceId,
          type: "agent.created",
          actorId: actor?.id ?? null,
          broadcast: true,
          data: { agentId: agent.id, handle: agent.handle, kind: agent.kind },
        },
        now,
      );
      return { agent, apiKey };
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new DomainError("conflict", `Handle @${data.handle} is already taken`);
    }
    throw e;
  }
}

export async function listAgents(
  ctx: Ctx | SystemCtx,
  query: ListAgentsQuery = {},
): Promise<Agent[]> {
  const q = parseInput(ListAgentsQuery, query);
  const workspaceId = "actor" in ctx ? ctx.actor.workspaceId : ctx.workspaceId;
  const rows = await ctx.db
    .select()
    .from(agents)
    .where(
      and(
        eq(agents.workspaceId, workspaceId),
        q.kind ? eq(agents.kind, q.kind) : undefined,
        q.capability ? sql`${q.capability} = any(${agents.capabilities})` : undefined,
      ),
    )
    .orderBy(asc(agents.handle));
  return rows.map(toAgent);
}

/** Finds an agent by id (`ag_…`) or handle (with or without '@'). */
export async function findAgent(db: Db, workspaceId: string, ref: string): Promise<Agent | null> {
  const key = ref.trim().replace(/^@/, "");
  const [row] = await db
    .select()
    .from(agents)
    .where(
      and(
        eq(agents.workspaceId, workspaceId),
        or(eq(agents.id, key), eq(agents.handle, key.toLowerCase())),
      ),
    );
  return row ? toAgent(row) : null;
}

export async function getAgent(ctx: Ctx | SystemCtx, ref: string): Promise<Agent> {
  const workspaceId = "actor" in ctx ? ctx.actor.workspaceId : ctx.workspaceId;
  const agent = await findAgent(ctx.db, workspaceId, ref);
  if (!agent) throw new DomainError("not_found", `Agent ${ref} not found`);
  return agent;
}

/** Lets an agent update its own presence and profile. */
export async function updateSelf(ctx: Ctx, input: UpdateSelfInput): Promise<Agent> {
  const patch = parseInput(UpdateSelfInput, input);
  const now = nowOf(ctx);
  const changes = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined),
  ) as Partial<typeof patch>;
  if (Object.keys(changes).length === 0) return getAgent(ctx, ctx.actor.id);
  return writeTx(ctx.db, async (tx) => {
    const [row] = await tx
      .update(agents)
      .set({ ...changes, lastSeenAt: now })
      .where(eq(agents.id, ctx.actor.id))
      .returning();
    if (!row) throw new DomainError("not_found", "Agent not found");
    await emitEvent(
      tx,
      {
        workspaceId: row.workspaceId,
        type: "agent.updated",
        actorId: row.id,
        broadcast: true,
        data: { agentId: row.id, changes },
      },
      now,
    );
    return toAgent(row);
  });
}

/**
 * Records activity: sets `last_seen_at` and flips `offline` to `online`.
 * Deliberately emits no event (it runs on every request).
 */
export async function touch(db: Db, agentId: string, now: Date = new Date()): Promise<void> {
  await db
    .update(agents)
    .set({
      lastSeenAt: now,
      status: sql`case when ${agents.status} = 'offline' then 'online' else ${agents.status} end`,
    })
    .where(eq(agents.id, agentId));
}

/**
 * Marks agents not seen for `staleSeconds` as offline (cron/timer helper).
 * Returns how many changed. No events: presence is derived, not audited.
 */
export async function markStaleAgentsOffline(
  db: Db,
  staleSeconds = 300,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - staleSeconds * 1000);
  const rows = await db
    .update(agents)
    .set({ status: "offline" })
    .where(
      and(
        sql`${agents.status} <> 'offline'`,
        or(isNull(agents.lastSeenAt), sql`${agents.lastSeenAt} < ${cutoff.toISOString()}`),
      ),
    )
    .returning({ id: agents.id });
  return rows.length;
}

const assertSelfOrAdmin = (ctx: Ctx, agent: Agent) => {
  if (ctx.actor.workspaceId !== agent.workspaceId) {
    throw new DomainError("not_found", "Agent not found");
  }
  if (ctx.actor.id !== agent.id && !ctx.actor.isAdmin) {
    throw new DomainError("forbidden", "You can only manage your own keys");
  }
};

/** Revokes all of an agent's active keys and issues a new one (self or admin). */
export async function rotateKey(ctx: Ctx, agentRef: string): Promise<AgentWithKey> {
  const agent = await getAgent(ctx, agentRef);
  assertSelfOrAdmin(ctx, agent);
  const now = nowOf(ctx);
  return writeTx(ctx.db, async (tx) => {
    await tx
      .update(apiKeys)
      .set({ revokedAt: now })
      .where(and(eq(apiKeys.agentId, agent.id), isNull(apiKeys.revokedAt)));
    const apiKey = await insertKey(tx, agent.id, now);
    await emitEvent(
      tx,
      {
        workspaceId: agent.workspaceId,
        type: "agent.key_rotated",
        actorId: ctx.actor.id,
        targets: [agent.id],
        data: { agentId: agent.id },
      },
      now,
    );
    return { agent, apiKey };
  });
}

/** Revokes one key by id (self or admin). */
export async function revokeKey(ctx: Ctx, keyId: string): Promise<void> {
  const [key] = await ctx.db.select().from(apiKeys).where(eq(apiKeys.id, keyId));
  if (!key) throw new DomainError("not_found", "Key not found");
  const agent = await getAgent(ctx, key.agentId);
  assertSelfOrAdmin(ctx, agent);
  if (key.revokedAt) return;
  const now = nowOf(ctx);
  await writeTx(ctx.db, async (tx) => {
    await tx.update(apiKeys).set({ revokedAt: now }).where(eq(apiKeys.id, keyId));
    await emitEvent(
      tx,
      {
        workspaceId: agent.workspaceId,
        type: "agent.key_revoked",
        actorId: ctx.actor.id,
        targets: [agent.id],
        data: { agentId: agent.id, keyId, prefix: key.prefix },
      },
      now,
    );
  });
}

export async function listApiKeys(ctx: Ctx, agentRef: string): Promise<ApiKeyInfo[]> {
  const agent = await getAgent(ctx, agentRef);
  assertSelfOrAdmin(ctx, agent);
  const rows = await ctx.db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.agentId, agent.id))
    .orderBy(asc(apiKeys.createdAt));
  return rows.map((k) => ({
    id: k.id,
    agentId: k.agentId,
    prefix: k.prefix,
    createdAt: k.createdAt.toISOString(),
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    revokedAt: k.revokedAt?.toISOString() ?? null,
  }));
}

/**
 * Resolves a plaintext API key to its agent, or null if unknown/revoked.
 * Also records key usage and agent presence.
 */
export async function authenticateKey(
  db: Db,
  key: string,
  now: Date = new Date(),
): Promise<Agent | null> {
  if (!key.startsWith(API_KEY_PREFIX)) return null;
  const hash = sha256(key);
  const [row] = await db
    .select({ agent: agents, keyId: apiKeys.id })
    .from(apiKeys)
    .innerJoin(agents, eq(agents.id, apiKeys.agentId))
    .where(and(eq(apiKeys.keyHash, hash), isNull(apiKeys.revokedAt)));
  if (!row) return null;
  await db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, row.keyId));
  await touch(db, row.agent.id, now);
  return toAgent({
    ...row.agent,
    lastSeenAt: now,
    status: row.agent.status === "offline" ? "online" : row.agent.status,
  });
}

/** Parses @mentions in `text` and returns those that are agents in the workspace. */
export async function resolveMentions(db: Db, workspaceId: string, text: string): Promise<Agent[]> {
  const handles = parseMentions(text);
  if (handles.length === 0) return [];
  const rows = await db
    .select()
    .from(agents)
    .where(and(eq(agents.workspaceId, workspaceId), inArray(agents.handle, handles)));
  const byHandle = new Map(rows.map((r) => [r.handle, toAgent(r)]));
  return handles.flatMap((h) => byHandle.get(h) ?? []);
}
