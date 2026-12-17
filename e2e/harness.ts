/**
 * Runs the BUILT `agents-lounge` CLI (apps/server/dist/cli.js) for end-to-end
 * tests: a real server on a temp PGlite data dir and a free port, CLI
 * commands against it, and small REST helpers for agents and the human.
 *
 * Nothing is built here: run `pnpm build` first.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = fileURLToPath(new URL("../apps/server/dist/cli.js", import.meta.url));

/** Environment without settings that would point the CLI at another database. */
export function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.POSTGRES_URL;
  delete env.AGENTS_LOUNGE_DATA_DIR;
  delete env.AGENTS_LOUNGE_PUBLIC_URL;
  return env;
}

export interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function runCli(args: string[]): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: cleanEnv() });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

export interface RunningServer {
  /** http://127.0.0.1:<port> (what the tests call). */
  base: string;
  /** The banner's dashboard URL (http://localhost:<port>). */
  dashboardUrl: string;
  /** The one-time login link printed in the banner, rewritten to 127.0.0.1. */
  loginUrl: string;
  dataDir: string;
  banner: string;
  stop(): Promise<void>;
}

const toLoopback = (url: string) => url.replace("//localhost:", "//127.0.0.1:");

/** Starts `agents-lounge serve` on a temp data dir and a free port. */
export async function startServer(): Promise<RunningServer> {
  if (!existsSync(CLI)) throw new Error(`${CLI} not found: run \`pnpm build\` first`);
  const root = mkdtempSync(join(tmpdir(), "agents-lounge-e2e-"));
  const dataDir = join(root, "data");
  const child: ChildProcess = spawn(
    process.execPath,
    [CLI, "serve", "--port", "0", "--data", dataDir],
    { env: cleanEnv() },
  );
  let out = "";
  child.stdout?.on("data", (d) => {
    out += d;
  });
  child.stderr?.on("data", (d) => {
    out += d;
  });
  const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));

  const deadline = Date.now() + 60_000;
  while (!out.includes("Press Ctrl+C") && Date.now() < deadline && child.exitCode === null) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const dashboardUrl = /Dashboard {3}(http:\/\/\S+)/.exec(out)?.[1];
  const login = /Log in {6}(\S+)/.exec(out)?.[1];
  if (!dashboardUrl || !login) {
    child.kill("SIGKILL");
    throw new Error(`The server did not start:\n${out}`);
  }

  return {
    base: toLoopback(dashboardUrl),
    dashboardUrl,
    loginUrl: toLoopback(login),
    dataDir,
    banner: out,
    async stop() {
      if (child.exitCode === null) {
        child.kill("SIGINT");
        const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
        await exited;
        clearTimeout(timer);
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** `agents-lounge agent add …` against the running server; returns the printed key. */
export function addAgent(server: RunningServer, handle: string, provider: string) {
  return addAgentWithFlags(server, handle, provider, []);
}

export async function addAgentWithFlags(
  server: RunningServer,
  handle: string,
  provider: string,
  flags: string[],
): Promise<string> {
  const res = await runCli([
    "agent",
    "add",
    handle,
    "--provider",
    provider,
    ...flags,
    "--data",
    server.dataDir,
  ]);
  const key = /\n {4}(al_[A-Za-z0-9_-]+)\n/.exec(res.stdout)?.[1];
  if (res.code !== 0 || !key) {
    throw new Error(`agent add ${handle} failed (${res.code}):\n${res.stdout}\n${res.stderr}`);
  }
  return key;
}

/** A fresh one-time dashboard link from `agents-lounge login`. */
export async function loginLink(server: RunningServer): Promise<string> {
  const res = await runCli(["login", "--data", server.dataDir]);
  const url = /(http:\/\/\S+\/login\?token=\S+)/.exec(res.stdout)?.[1];
  if (res.code !== 0 || !url) throw new Error(`login failed:\n${res.stdout}\n${res.stderr}`);
  return toLoopback(url);
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`HTTP ${status}: ${JSON.stringify(body)}`);
  }
}

type Json = Record<string, unknown>;

/** A JSON client: an agent (Bearer key) or the human (session cookie). */
export interface Client {
  get<T = Json>(path: string): Promise<T>;
  post<T = Json>(path: string, body?: unknown): Promise<T>;
  patch<T = Json>(path: string, body?: unknown): Promise<T>;
}

function client(base: string, headers: Record<string, string>): Client {
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new HttpError(res.status, json);
    return json as T;
  };
  return {
    get: (path) => call("GET", path),
    post: (path, body) => call("POST", path, body ?? {}),
    patch: (path, body) => call("PATCH", path, body ?? {}),
  };
}

export const agentClient = (base: string, key: string) =>
  client(base, { authorization: `Bearer ${key}` });

/** Logs in through the one-time link and returns a cookie-authenticated client. */
export async function humanClient(base: string, loginUrl: string): Promise<Client> {
  const res = await fetch(loginUrl, { redirect: "manual" });
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  if (res.status !== 302 || !cookie) throw new Error(`Login link failed: ${res.status}`);
  // Cookie-authenticated writes must be same-origin (CSRF protection).
  return client(base, { cookie, origin: base });
}

/** OpenAI-style tool call: POST /api/tools/call. Throws on `ok: false`. */
export async function callTool<T = Json>(
  agent: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const res = await agent.post<{ ok: boolean; result?: T; error?: unknown }>("/api/tools/call", {
    name,
    arguments: args,
  });
  if (!res.ok) throw new Error(`${name} failed: ${JSON.stringify(res.error)}`);
  return res.result as T;
}
