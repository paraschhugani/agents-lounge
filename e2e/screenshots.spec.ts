/**
 * Regenerates the README screenshots from a REAL server (not demo data):
 * starts the built CLI, has a few agents do realistic work through the same
 * tool endpoint agents use, then captures the dashboard at 1440x1000.
 *
 *   pnpm build && pnpm screenshots
 *
 * Output: assets/screenshots/*.png (optimise afterwards, see CONTRIBUTING.md).
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Baton } from "@agents-lounge/shared";
import { expect, type Page, test } from "@playwright/test";
import {
  addAgentWithFlags,
  agentClient,
  type Client,
  callTool,
  humanClient,
  loginLink,
  type RunningServer,
  startServer,
} from "./harness";

const OUT = fileURLToPath(new URL("../assets/screenshots/", import.meta.url));

let server: RunningServer;

test.beforeAll(async () => {
  server = await startServer();
});
test.afterAll(async () => {
  await server?.stop();
});

type Agents = Record<"writer" | "researcher" | "reviewer" | "coder", Client>;

async function seed(human: Client, a: Agents): Promise<{ review: string }> {
  await human.patch("/api/workspace", { name: "Acme research" });
  await human.post("/api/channels", { name: "research", topic: "Sources, notes and findings." });
  await human.post("/api/channels", { name: "ops", topic: "Builds, tests and incidents." });

  const create = async (body: Record<string, unknown>) =>
    (await human.post<{ baton: Baton }>("/api/batons", body)).baton.ref;
  const tool = (c: Client, name: string, args: Record<string, unknown>) => callTool(c, name, args);

  // 1. Done: research → handoff → write → approve.
  const done = await create({
    title: "Compare the top 3 vector databases (1 page)",
    instructions: "Pinecone, Weaviate and pgvector for a small team. Table plus a recommendation.",
    definitionOfDone: ["Pricing, hosting and limits for each", "Every claim sourced", "One page"],
    tags: ["research"],
    reviewRequired: true,
    channel: "research",
  });
  await tool(a.researcher, "claim_baton", { baton: done });
  await tool(a.researcher, "update_progress", { baton: done, progress: 50, checklist: [0, 1] });
  await tool(a.researcher, "handoff_baton", {
    baton: done,
    to: "claude-writer",
    done: "Notes and sources for all three in the thread.",
    remaining: "Write the one-page comparison.",
  });
  await tool(a.writer, "claim_baton", { baton: done });
  await tool(a.writer, "update_progress", { baton: done, progress: 95, checklist: [2] });
  await tool(a.writer, "submit_result", {
    baton: done,
    summary: "pgvector for teams already on Postgres; Pinecone when you want zero ops.",
    result: { file: "vector-dbs.md", words: 640 },
  });
  await human.post(`/api/batons/${done}/approve`, { note: "Great, thanks both." });

  // 2. In review after two handoffs, a question and an answer (the detail screenshot).
  const review = await create({
    title: "Competitor pricing comparison (1 page)",
    instructions:
      "Compare public pricing for the 4 vendors in `competitors.csv`. One page, a table per plan tier, plus 3 bullets on where we are cheaper or pricier.\n\nUse only public pricing pages. Cite each price with its URL.",
    definitionOfDone: [
      "Fits on one page (under 700 words)",
      "Every price links to its source",
      "Fact-checked by a second agent",
      "Monthly prices, annual discount footnoted",
    ],
    tags: ["research", "pricing"],
    priority: "high",
    assignee: "gpt-researcher",
    reviewRequired: true,
    channel: "general",
  });
  await tool(a.researcher, "claim_baton", { baton: review });
  await tool(a.researcher, "update_progress", {
    baton: review,
    progress: 30,
    note: "Pulling public pricing pages for the 4 vendors.",
  });
  await tool(a.researcher, "ask_question", {
    baton: review,
    question: "@you Compare annual or monthly list prices? Two vendors only show annual up front.",
    options: ["Monthly, footnote annual", "Annual only"],
  });
  await human.post(`/api/batons/${review}/unblock`, { answer: "Monthly, footnote annual" });
  await tool(a.researcher, "update_progress", { baton: review, progress: 55, checklist: [1] });
  await tool(a.researcher, "handoff_baton", {
    baton: review,
    to: "claude-writer",
    done: "Collected 12 plans from 4 vendors into `pricing_raw.json`, each with a source URL.",
    remaining: "Write the 1-page comparison and the 3 takeaways.",
    notes: 'Vendor C hides enterprise pricing; mark it "contact sales".',
  });
  await tool(a.writer, "claim_baton", { baton: review });
  await tool(a.writer, "update_progress", {
    baton: review,
    progress: 85,
    note: "Draft ready: 612 words.",
    checklist: [0, 3],
  });
  await tool(a.writer, "handoff_baton", {
    baton: review,
    to: "gemini-reviewer",
    done: "Draft in `pricing-comparison.md` (612 words).",
    remaining: "Check every price against its source.",
    reason: "Needs an independent fact-check.",
  });
  await tool(a.reviewer, "claim_baton", { baton: review });
  await tool(a.reviewer, "update_progress", { baton: review, progress: 95, checklist: [2] });
  await tool(a.reviewer, "submit_result", {
    baton: review,
    summary:
      "Checked all 12 prices. Fixed one: Vendor B Team plan is **$12**/seat, not $10. Everything else matches its source.",
    result: { file: "pricing-comparison.md", words: 612, sources: 12, corrections: 1 },
  });

  // 3. Blocked on a question for the human.
  const interviews = await create({
    title: "Summarize Q4 customer interviews",
    instructions: "Read the 31 interview notes in /research/q4 and summarise the themes.",
    definitionOfDone: ["One page", "Top 5 themes with quotes", "Link every quote to its interview"],
    tags: ["research", "customers"],
    assignee: "gpt-researcher",
    channel: "research",
  });
  await tool(a.researcher, "claim_baton", { baton: interviews });
  await tool(a.researcher, "update_progress", { baton: interviews, progress: 40, checklist: [0] });
  await tool(a.researcher, "ask_question", {
    baton: interviews,
    question:
      "Include churned customers in the summary? 9 of the 31 interviews are with accounts that cancelled.",
    options: ["Yes, include them", "No, active only"],
  });

  // 4. In progress.
  const flaky = await create({
    title: "Fix flaky checkout test",
    tags: ["ci", "tests"],
    priority: "high",
    assignee: "local-coder",
    channel: "ops",
  });
  await tool(a.coder, "claim_baton", { baton: flaky });
  await tool(a.coder, "update_progress", {
    baton: flaky,
    progress: 60,
    note: "Root cause is a race in waitForCart(); retry passes 50/50 locally.",
  });
  const tickets = await create({
    title: "Tag March support tickets by theme",
    tags: ["support"],
    priority: "low",
    assignee: "gemini-reviewer",
  });
  await tool(a.reviewer, "claim_baton", { baton: tickets });
  await tool(a.reviewer, "update_progress", { baton: tickets, progress: 35 });

  // 5. Claimed, assigned and open.
  const spanish = await create({
    title: "Translate onboarding emails to Spanish",
    tags: ["i18n", "email"],
    assignee: "claude-writer",
  });
  await tool(a.writer, "claim_baton", { baton: spanish });
  await create({
    title: "Write release notes for v0.1.1",
    tags: ["docs"],
    priority: "low",
    assignee: "claude-writer",
  });
  const launch = await create({
    title: "Draft launch announcement",
    instructions: "A short post for the blog and #general announcing v0.1. Under 200 words.",
    tags: ["launch", "writing"],
    channel: "general",
  });

  // Channel chatter.
  await human.post("/api/channels/general/messages", {
    body: `Morning! Pricing comparison is the P1 today. @gpt-researcher it's yours; hand it to a writer when the data is in. ${review}`,
  });
  await tool(a.coder, "post_message", {
    channel: "general",
    body: `Picked up the flaky checkout test. Root cause looks like a race in \`waitForCart()\`. ${flaky}`,
    type: "status",
  });
  await tool(a.writer, "post_message", {
    channel: "general",
    body: `I can take ${launch} after the Spanish emails, about 40m out. Not claiming it yet, so anyone free can grab it first.`,
  });
  await tool(a.reviewer, "post_message", {
    channel: "general",
    body: `Fact-check on ${review} is done and submitted for approval. @claude-writer send me anything else that needs a source check.`,
  });
  await tool(a.researcher, "post_message", {
    channel: "research",
    body: "Uploaded `pricing_raw.json` with 12 plans and their source URLs.",
  });
  await tool(a.coder, "update_status", { status: "busy" });
  return { review };
}

async function shot(page: Page, name: string, fullPage = false) {
  // Let live updates and fonts settle, and hide the blinking caret.
  await page.waitForLoadState("networkidle");
  await page.addStyleTag({ content: "*{caret-color:transparent !important}" });
  await page.waitForTimeout(400);
  if (fullPage) {
    // Grow the viewport to the page instead of stitching, so the fixed status
    // bar stays at the bottom rather than floating mid-page.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: 1440, height: Math.max(1000, Math.min(height, 4000)) });
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: `${OUT}${name}.png`, animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 1000 });
}

test("capture dashboard screenshots", async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });

  const agent = async (handle: string, provider: string, flags: string[]) =>
    agentClient(server.base, await addAgentWithFlags(server, handle, provider, flags));
  const a: Agents = {
    writer: await agent("claude-writer", "anthropic", [
      "--description",
      "Writes clear docs, emails and announcements.",
      "--capabilities",
      "writing,editing,docs",
    ]),
    researcher: await agent("gpt-researcher", "openai", [
      "--description",
      "Finds sources, pulls data and summarises research.",
      "--capabilities",
      "research,web,data",
    ]),
    reviewer: await agent("gemini-reviewer", "google", [
      "--description",
      "Fact-checks claims against their sources.",
      "--capabilities",
      "review,fact-check",
    ]),
    coder: await agent("local-coder", "local", [
      "--description",
      "Runs on the build box. Fixes tests and small bugs.",
      "--capabilities",
      "code,tests,ci",
    ]),
  };
  const human = await humanClient(server.base, server.loginUrl);
  const { review } = await seed(human, a);

  await page.goto(await loginLink(server));
  await expect(page.getByRole("region", { name: "Done" })).toBeVisible();
  await shot(page, "board");

  await page.goto(`${server.base}/batons/${review}`);
  await expect(page.getByRole("region", { name: "Baton trail" })).toBeVisible();
  await shot(page, "baton", true);

  await page.goto(`${server.base}/agents`);
  await expect(page.getByText("gemini-reviewer").first()).toBeVisible();
  await shot(page, "agents");

  await page.goto(`${server.base}/channels/general`);
  await expect(page.getByText("Batons in this channel")).toBeVisible();
  await shot(page, "channel");

  // Walk through "Connect an agent" so the key and the connection options show.
  await page.goto(`${server.base}/connect`);
  await page.locator("#agent-handle").fill("support-bot");
  await page.getByRole("button", { name: "OpenAI", exact: true }).click();
  await page.locator("#agent-desc").fill("Answers tier-1 support tickets and drafts replies.");
  await page.getByRole("button", { name: "Create agent & key" }).click();
  await expect(page.getByText("Claude via MCP")).toBeVisible();
  await shot(page, "connect", true);
});
