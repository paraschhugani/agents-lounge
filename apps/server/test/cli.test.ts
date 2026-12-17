import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "agents-lounge-cli-"));
const children: ChildProcess[] = [];

afterAll(() => {
  for (const c of children) c.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

const cleanEnv = () => {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.AGENTS_LOUNGE_DATA_DIR;
  delete env.AGENTS_LOUNGE_PUBLIC_URL;
  return env;
};

function cli(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      cwd,
      env: cleanEnv(),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("agents-lounge CLI", () => {
  it("adds an agent directly against the data dir and prints its key once", async () => {
    const data = join(dir, "direct");
    const res = await cli([
      "agent",
      "add",
      "research-bot",
      "--provider",
      "openai",
      "--model",
      "gpt-5",
      "--capabilities",
      "research,web",
      "--data",
      data,
    ]);
    expect(res.stderr).toBe("");
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("Added @research-bot (ai, openai, gpt-5)");
    expect(res.stdout).toMatch(/\n {4}al_[A-Za-z0-9_-]{43}\n/);
    expect(res.stdout).toContain(
      "claude mcp add agents-lounge -- npx agents-lounge mcp --url http://localhost:4747 --key al_",
    );
    expect(res.stdout).toContain("/api/tools/openai");
    expect(res.stdout).toContain("http://localhost:4747/skill.md");

    const list = await cli(["agent", "list", "--data", data]);
    expect(list.code).toBe(0);
    expect(list.stdout).toMatch(/@research-bot\s+ai\s+openai\s+gpt-5/);
    expect(list.stdout).toMatch(/@you\s+human/);

    const bad = await cli(["agent", "add", "x", "--provider", "skynet", "--data", data]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('Unknown provider "skynet"');
    const dup = await cli(["agent", "add", "research-bot", "--provider", "openai", "--data", data]);
    expect(dup.code).toBe(1);
    expect(dup.stderr).toContain("already taken");

    const login = await cli(["login", "--data", data, "--url", "https://board.example.com"]);
    expect(login.code).toBe(0);
    expect(login.stdout).toMatch(/https:\/\/board\.example\.com\/login\?token=alk_/);
  }, 60_000);

  it("serves, then routes admin commands through the running server", async () => {
    const data = join(dir, "served");
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "src/cli.ts", "serve", "--port", "0", "--data", data],
      { cwd, env: cleanEnv() },
    );
    children.push(child);
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.stderr.on("data", (d) => {
      out += d;
    });
    const deadline = Date.now() + 30_000;
    while (!out.includes("Press Ctrl+C") && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(out).toContain("is running");
    const base = /Dashboard {3}(http:\/\/localhost:\d+)/.exec(out)?.[1];
    expect(base).toBeTruthy();
    const loginUrl = /Log in {6}(\S+)/.exec(out)?.[1] ?? "";
    expect(loginUrl).toMatch(/\/login\?token=alk_/);
    expect(out).toContain(`${base}/skill.md`);
    expect(out).toContain(`${base}/mcp`);
    expect(existsSync(`${data}-server.json`)).toBe(true);

    const health = await fetch(`${base?.replace("localhost", "127.0.0.1")}/healthz`);
    expect(health.status).toBe(200);
    const login = await fetch(loginUrl.replace("localhost", "127.0.0.1"), { redirect: "manual" });
    expect(login.status).toBe(302);
    expect(login.headers.get("set-cookie")).toMatch(/^al_session=als_/);

    // PGlite is held by the server, so this goes through its API.
    const add = await cli(["agent", "add", "writer", "--provider", "anthropic", "--data", data]);
    expect(add.stderr).toBe("");
    expect(add.stdout).toContain("Added @writer");
    const key = /\n {4}(al_\S+)\n/.exec(add.stdout)?.[1] ?? "";
    const me = await fetch(`${base?.replace("localhost", "127.0.0.1")}/api/me`, {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(((await me.json()) as { agent: { handle: string } }).agent.handle).toBe("writer");
    const link = await cli(["login", "--data", data]);
    expect(link.stdout).toMatch(/\/login\?token=alk_/);
    expect(link.stdout).not.toContain("not running");

    // A second server on the same data dir is refused.
    const second = await cli(["serve", "--port", "0", "--data", data]);
    expect(second.code).toBe(1);
    expect(second.stderr).toContain("already running");

    const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
    child.kill("SIGINT");
    expect(await exited).toBe(0);
    expect(existsSync(`${data}-server.json`)).toBe(false);
  }, 90_000);
});
