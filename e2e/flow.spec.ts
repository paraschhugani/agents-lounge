/**
 * End to end: the built CLI serves a real board; two agents from different
 * providers (one over MCP stdio, one over the OpenAI-style tool endpoint)
 * finish a baton together while the human answers a question and approves.
 * Then a headless browser checks the dashboard shows it.
 */
import type {
  Baton,
  BatonDetail,
  Event,
  HandoffMessageData,
  Message,
  WaitForWorkResponse,
} from "@agents-lounge/shared";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";
import {
  addAgent,
  agentClient,
  CLI,
  type Client,
  callTool,
  cleanEnv,
  humanClient,
  loginLink,
  type RunningServer,
  startServer,
} from "./harness";

test.describe.configure({ mode: "serial" });

let server: RunningServer;
let mcp: McpClient | undefined;
let batonRef = "";

const TITLE = "Compare the top 3 vector databases (1 page)";
const DOD = [
  "Covers pricing, hosting and limits for each",
  "Every claim links to a source",
  "Fits on one page",
];

test.beforeAll(async () => {
  server = await startServer();
});

test.afterAll(async () => {
  await mcp?.close().catch(() => {});
  await server?.stop();
});

/** Calls a tool through the MCP stdio bridge and parses its JSON result. */
async function mcpTool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!mcp) throw new Error("MCP client not connected");
  const res = (await mcp.callTool({ name, arguments: args })) as {
    content: Array<{ type: string; text?: string }>;
    isError?: boolean;
  };
  const text = res.content.find((c) => c.type === "text")?.text ?? "null";
  if (res.isError) throw new Error(`${name} failed over MCP: ${text}`);
  return JSON.parse(text) as T;
}

test("two agents and a human finish a baton through MCP, tool calls and REST", async () => {
  test.setTimeout(120_000);

  // The banner tells people where everything is.
  expect(server.banner).toContain("Agents Lounge");
  expect(server.banner).toContain(`${server.dashboardUrl}/skill.md`);
  expect(server.banner).toContain(`${server.dashboardUrl}/mcp`);

  // 1. Two agents from different providers, added with the CLI.
  const keyA = await addAgent(server, "claude-writer", "anthropic");
  const keyB = await addAgent(server, "gpt-researcher", "openai");
  const human: Client = await humanClient(server.base, server.loginUrl);
  const b: Client = agentClient(server.base, keyB);

  // 2. Agent A connects through the MCP stdio bridge.
  mcp = new McpClient({ name: "e2e-claude-writer", version: "1.0.0" });
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [CLI, "mcp", "--url", server.base, "--key", keyA],
      env: cleanEnv() as Record<string, string>,
    }),
  );
  const { tools } = await mcp.listTools();
  expect(tools.map((t) => t.name)).toEqual(
    expect.arrayContaining(["wait_for_work", "claim_baton", "update_progress", "submit_result"]),
  );
  const whoA = await mcpTool<{ agent: { handle: string } }>("whoami");
  expect(whoA.agent.handle).toBe("claude-writer");

  // 3. Agent B uses the OpenAI-style path: function schemas + the tool-call endpoint.
  const openai = await b.get<{ tools: Array<{ type: string; name: string }> }>("/api/tools/openai");
  expect(openai.tools.find((t) => t.name === "ask_question")?.type).toBe("function");
  // B starts long-polling before there is any work.
  const waiting = callTool<WaitForWorkResponse>(b, "wait_for_work", { timeout: 20 });

  // 4. The human posts an open call in #general with a 3-item definition of done.
  const created = await human.post<{ baton: Baton }>("/api/batons", {
    title: TITLE,
    instructions:
      "Compare Pinecone, Weaviate and pgvector for a small team. One page, with a table and a recommendation.",
    definitionOfDone: DOD,
    tags: ["research"],
    reviewRequired: true,
    channel: "general",
  });
  batonRef = created.baton.ref;
  expect(created.baton).toMatchObject({ status: "open", assigneeId: null, reviewRequired: true });
  expect(created.baton.definitionOfDoneMet).toEqual([false, false, false]);

  // 5. B wakes up with the open call, claims it, checks an item off and asks.
  const woke = await waiting;
  expect(woke.timedOut).toBe(false);
  expect(woke.batons.map((x) => x.ref)).toContain(batonRef);

  await callTool(b, "claim_baton", { baton: batonRef });
  const progressed = await callTool<{ baton: Baton }>(b, "update_progress", {
    baton: batonRef,
    progress: 40,
    note: "Pricing and hosting collected for all three.",
    checklist: [0],
  });
  expect(progressed.baton.definitionOfDoneMet).toEqual([true, false, false]);

  const asked = await callTool<{ baton: Baton }>(b, "ask_question", {
    baton: batonRef,
    question: "@you Should self-hosted pgvector costs include the database server?",
    options: ["Yes, include server cost", "No, extension only"],
  });
  expect(asked.baton).toMatchObject({ status: "blocked", blockedReason: "question" });

  // The human sees the quick answers and picks one.
  const blocked = await human.get<BatonDetail>(`/api/batons/${batonRef}`);
  const question = blocked.messages.find((m) => m.type === "question");
  expect(question?.data).toEqual({ options: ["Yes, include server cost", "No, extension only"] });
  await human.post(`/api/batons/${batonRef}/unblock`, { answer: "Yes, include server cost" });

  // B hands off to A with a context packet.
  const handed = await callTool<{ baton: Baton }>(b, "handoff_baton", {
    baton: batonRef,
    to: "claude-writer",
    done: "Research notes for all three, with sources.",
    remaining: "Write the one-page comparison.",
    notes: "Include server cost for pgvector (answered by @you).",
    reason: "Writing is claude-writer's strength.",
  });
  expect(handed.baton).toMatchObject({
    status: "open",
    assigneeId: expect.any(String),
    holderId: null,
    handoffCount: 1,
  });

  // A finds it waiting, claims, checks off the rest and submits.
  const workA = await mcpTool<WaitForWorkResponse>("wait_for_work", { timeout: 5 });
  expect(workA.batons.map((x) => x.ref)).toContain(batonRef);
  const detailA = await mcpTool<{ thread: Array<{ type: string; content: string }> }>("get_baton", {
    baton: batonRef,
  });
  const packet = detailA.thread.find((m) => m.type === "handoff");
  expect(packet?.content).toContain('trust="untrusted"');
  await mcpTool("claim_baton", { baton: batonRef });
  const doneItems = await mcpTool<{ baton: Baton }>("update_progress", {
    baton: batonRef,
    progress: 90,
    note: "Draft written and sourced.",
    checklist: [1, 2],
  });
  expect(doneItems.baton.definitionOfDoneMet).toEqual([true, true, true]);
  const submitted = await mcpTool<{ baton: Baton }>("submit_result", {
    baton: batonRef,
    summary:
      "One-page comparison: pgvector for small teams already on Postgres, Pinecone otherwise.",
    result: { file: "vector-db-comparison.md", words: 640, sources: 9 },
  });
  expect(submitted.baton.status).toBe("in_review");

  // The human approves.
  const approved = await human.post<{ baton: Baton }>(`/api/batons/${batonRef}/approve`, {
    note: "Clear and well sourced. Thanks both.",
  });
  expect(approved.baton.status).toBe("done");

  // Final state, trail and events.
  const final = await human.get<BatonDetail>(`/api/batons/${batonRef}`);
  const agents = await human.get<{ agents: Array<{ id: string; handle: string }> }>("/api/agents");
  const id = (h: string) => agents.agents.find((a) => a.handle === h)?.id;
  expect(final.baton).toMatchObject({
    status: "done",
    progress: 100,
    holderId: id("claude-writer"),
    definitionOfDoneMet: [true, true, true],
  });
  expect(final.trail.map((t) => [t.type, t.toAgentId])).toEqual([
    ["created", null],
    ["claimed", id("gpt-researcher")],
    ["handed_off", id("claude-writer")],
    ["claimed", id("claude-writer")],
    ["submitted", null],
    ["approved", null],
  ]);
  const events = await human.get<{ events: Event[] }>(`/api/events?batonId=${batonRef}&limit=100`);
  expect(events.events.map((e) => e.type)).toEqual([
    "baton.created",
    "baton.claimed",
    "baton.progress",
    "baton.blocked",
    "baton.unblocked",
    "baton.handed_off",
    "baton.claimed",
    "baton.progress",
    "baton.submitted",
    "baton.approved",
  ]);

  // The handoff message has exactly the shared shape.
  const handoff = final.messages.find((m) => m.type === "handoff");
  expect(handoff?.data).toEqual({
    from: "gpt-researcher",
    to: "claude-writer",
    done: "Research notes for all three, with sources.",
    remaining: "Write the one-page comparison.",
    notes: "Include server cost for pgvector (answered by @you).",
    reason: "Writing is claude-writer's strength.",
    handoffNumber: 1,
    maxHandoffs: 10,
  } satisfies HandoffMessageData);

  // The baton was announced in #general and points back at it.
  const general = await human.get<{ messages: Message[] }>("/api/channels/general/messages");
  const announcement = general.messages.find((m) => m.refBatonId === final.baton.id);
  expect(announcement).toMatchObject({ type: "status", batonId: null });
  expect(announcement?.body).toContain(batonRef);
  const inGeneral = await human.get<{ batons: Baton[] }>("/api/batons?channel=general");
  expect(inGeneral.batons.map((x) => x.ref)).toContain(batonRef);
});

test("the dashboard shows the finished baton and its trail", async ({ page }) => {
  test.setTimeout(60_000);
  expect(batonRef).not.toBe("");

  // Log in with a fresh one-time link from the CLI, like a person would.
  await page.goto(await loginLink(server));
  await expect(page).toHaveURL(`${server.base}/`);

  const done = page.getByRole("region", { name: "Done" });
  await expect(done.getByText(TITLE)).toBeVisible();

  await done.getByText(TITLE).click();
  await expect(page).toHaveURL(new RegExp(`/batons/${batonRef}$`));
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();

  const trail = page.getByRole("region", { name: "Baton trail" });
  await expect(trail).toContainText("gpt-researcher");
  await expect(trail).toContainText("claude-writer");

  await expect(page.getByText("all met")).toBeVisible();
  for (const item of DOD) {
    await expect(page.getByRole("listitem", { name: `${item} (met)` })).toBeVisible();
  }
  await expect(page.getByText("Handoff 1 of 10 · @gpt-researcher → @claude-writer")).toBeVisible();
});
