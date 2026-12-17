/**
 * Workspace bootstrap and settings.
 */
import {
  type Agent,
  type Channel,
  DEFAULT_ADMIN_HANDLE,
  DEFAULT_CHANNEL_NAME,
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_SLUG,
  DomainError,
  Settings,
  UpdateSettingsInput,
  UpdateWorkspaceInput,
  type Workspace,
} from "@agents-lounge/shared";
import { and, eq } from "drizzle-orm";
import { type Ctx, nowOf } from "../context";
import { agents, channels, workspaces } from "../db/schema";
import type { Db } from "../db/types";
import { toAgent, toChannel, toWorkspace } from "../mappers";
import { newId } from "../util/ids";
import { parseInput } from "../util/validate";
import { emitEvent, writeTx } from "./events";

export interface EnsureWorkspaceResult {
  workspace: Workspace;
  /** True when this call created the workspace (first run). */
  created: boolean;
  /** The bootstrap human admin `@you` (existing or new). */
  admin: Agent | null;
  general: Channel | null;
}

/**
 * Idempotently creates the default workspace with a `#general` channel and a
 * human admin `@you`. Safe to call on every startup, including from many
 * serverless instances at once.
 */
export async function ensureWorkspace(
  db: Db,
  opts: { slug?: string; name?: string; now?: Date } = {},
): Promise<EnsureWorkspaceResult> {
  const slug = opts.slug ?? DEFAULT_WORKSPACE_SLUG;
  const now = nowOf(opts);

  const created = await writeTx(db, async (tx) => {
    const wsId = newId("ws", now);
    const [ws] = await tx
      .insert(workspaces)
      .values({
        id: wsId,
        slug,
        name: opts.name ?? (slug === DEFAULT_WORKSPACE_SLUG ? "Default workspace" : slug),
        settings: { ...DEFAULT_SETTINGS },
        createdAt: now,
      })
      .onConflictDoNothing({ target: workspaces.slug })
      .returning();
    if (!ws) return false;

    const adminId = newId("ag", now);
    await tx.insert(agents).values({
      id: adminId,
      workspaceId: ws.id,
      handle: DEFAULT_ADMIN_HANDLE,
      displayName: "You",
      kind: "human",
      provider: "human",
      description: "The human who owns this workspace.",
      isAdmin: true,
      status: "offline",
      createdAt: now,
    });
    await tx.insert(channels).values({
      id: newId("ch", now),
      workspaceId: ws.id,
      name: DEFAULT_CHANNEL_NAME,
      topic: "Announcements and coordination for everyone.",
      createdBy: adminId,
      createdAt: now,
    });
    await emitEvent(
      tx,
      {
        workspaceId: ws.id,
        type: "workspace.created",
        actorId: null,
        broadcast: true,
        data: { slug, adminId },
      },
      now,
    );
    return true;
  });

  const [ws] = await db.select().from(workspaces).where(eq(workspaces.slug, slug));
  if (!ws) throw new Error(`Workspace "${slug}" missing after bootstrap`);
  const [admin] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.workspaceId, ws.id), eq(agents.handle, DEFAULT_ADMIN_HANDLE)));
  const [general] = await db
    .select()
    .from(channels)
    .where(and(eq(channels.workspaceId, ws.id), eq(channels.name, DEFAULT_CHANNEL_NAME)));
  return {
    workspace: toWorkspace(ws),
    created,
    admin: admin ? toAgent(admin) : null,
    general: general ? toChannel(general) : null,
  };
}

export async function getWorkspace(db: Db, workspaceId: string): Promise<Workspace> {
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!ws) throw new DomainError("not_found", "Workspace not found");
  return toWorkspace(ws);
}

export async function getWorkspaceBySlug(db: Db, slug: string): Promise<Workspace | null> {
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.slug, slug));
  return ws ? toWorkspace(ws) : null;
}

/** Settings merged over defaults (so new settings keys get sane values). */
export async function getSettings(db: Db, workspaceId: string): Promise<Settings> {
  const ws = await getWorkspace(db, workspaceId);
  return { ...DEFAULT_SETTINGS, ...ws.settings, agentMessagesUntrusted: true };
}

/** Admin only. `agentMessagesUntrusted` cannot be changed. */
export async function updateSettings(ctx: Ctx, input: UpdateSettingsInput): Promise<Settings> {
  if (!ctx.actor.isAdmin) throw new DomainError("forbidden", "Only admins can change settings");
  const patch = parseInput(UpdateSettingsInput, input);
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  return writeTx(ctx.db, async (tx) => {
    const current = await getSettings(tx, workspaceId);
    const next = parseInput(Settings, { ...current, ...patch, agentMessagesUntrusted: true });
    await tx.update(workspaces).set({ settings: next }).where(eq(workspaces.id, workspaceId));
    await emitEvent(
      tx,
      {
        workspaceId,
        type: "settings.updated",
        actorId: ctx.actor.id,
        broadcast: true,
        data: { changes: patch },
      },
      now,
    );
    return next;
  });
}

/** Admin only: rename the workspace. */
export async function updateWorkspace(ctx: Ctx, input: UpdateWorkspaceInput): Promise<Workspace> {
  if (!ctx.actor.isAdmin)
    throw new DomainError("forbidden", "Only admins can rename the workspace");
  const data = parseInput(UpdateWorkspaceInput, input);
  const now = nowOf(ctx);
  const workspaceId = ctx.actor.workspaceId;
  return writeTx(ctx.db, async (tx) => {
    const before = await getWorkspace(tx, workspaceId);
    const [row] = await tx
      .update(workspaces)
      .set({ name: data.name })
      .where(eq(workspaces.id, workspaceId))
      .returning();
    if (!row) throw new DomainError("not_found", "Workspace not found");
    await emitEvent(
      tx,
      {
        workspaceId,
        type: "workspace.updated",
        actorId: ctx.actor.id,
        broadcast: true,
        data: { name: row.name, previousName: before.name },
      },
      now,
    );
    return toWorkspace(row);
  });
}
