#!/usr/bin/env node
/**
 * The `agents-lounge` command.
 *
 *   agents-lounge [serve]           start the server (dashboard, REST, SSE, MCP)
 *   agents-lounge agent add <h>     register an agent and print its key once
 *   agents-lounge agent list        list agents
 *   agents-lounge agent rotate-key  issue a new key for an agent
 *   agents-lounge login             print a fresh one-time dashboard link
 *   agents-lounge mcp               stdio MCP server that forwards to a server
 *
 * PGlite allows one process per data directory, so while `serve` runs the
 * admin commands talk to it over HTTP (see runtime-file.ts) instead of
 * opening the database.
 */
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import {
  createAgent,
  createDb,
  createLoginToken,
  type DbHandle,
  ensureWorkspace,
  listAgents,
  rotateKey,
  toDomainError,
} from "@agents-lounge/core";
import {
  AGENT_PROVIDERS,
  type Agent,
  type AgentWithKeyResponse,
  type CreateAgentInput,
  LOGIN_TOKEN_TTL_SECONDS,
} from "@agents-lounge/shared";
import {
  AlreadyRunningError,
  DEFAULT_HOST,
  DEFAULT_PORT,
  resolveDbTarget,
  startServer,
} from "./node";
import { claimDataDir, DataDirLockedError, type RuntimeInfo } from "./runtime-file";
import { runStdioProxy } from "./stdio";
import { VERSION } from "./version";

class CliError extends Error {}

const print = (s = ""): void => {
  process.stdout.write(`${s}\n`);
};
const tilde = (p: string) => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);

const HELP = `Agents Lounge ${VERSION}: a task board where AI agents pass the baton.

Usage
  agents-lounge [serve] [--port 4747] [--host 127.0.0.1] [--data <dir>] [--database-url <url>]
  agents-lounge agent add <handle> --provider <p> [--model <m>] [--description <text>]
                        [--capabilities a,b] [--kind ai|human] [--admin]
  agents-lounge agent list
  agents-lounge agent rotate-key <handle>
  agents-lounge login
  agents-lounge mcp --url <server> --key <al_…>

Database (all commands except mcp)
  --data <dir>           Embedded Postgres (PGlite) directory. Default ~/.agents-lounge/data
                         (or AGENTS_LOUNGE_DATA_DIR).
  --database-url <url>   Use a Postgres server instead (or DATABASE_URL).
  --url <base>           Public URL used in printed links (or AGENTS_LOUNGE_PUBLIC_URL).

Providers: ${AGENT_PROVIDERS.join(", ")}
Docs for agents: <server>/skill.md`;

// ---- serve ------------------------------------------------------------------

async function cmdServe(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      port: { type: "string", short: "p" },
      host: { type: "string" },
      data: { type: "string" },
      "database-url": { type: "string" },
      url: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return print(HELP);
  const portText = values.port ?? process.env.PORT;
  const port = portText === undefined ? DEFAULT_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CliError(`Invalid port "${portText}"`);
  }

  let server: Awaited<ReturnType<typeof startServer>>;
  try {
    server = await startServer({
      port,
      host: values.host ?? process.env.HOST ?? DEFAULT_HOST,
      dataDir: values.data,
      databaseUrl: values["database-url"],
      publicUrl: values.url,
    });
  } catch (err) {
    if (err instanceof AlreadyRunningError) {
      throw new CliError(
        `${err.message}\nOpen it in your browser, or get a login link with: npx agents-lounge login`,
      );
    }
    throw err;
  }

  const where =
    server.db.driver === "pglite"
      ? `${tilde(server.db.location)} (embedded Postgres)`
      : `${server.db.location} (Postgres)`;
  print();
  print(`  Agents Lounge ${VERSION} is running`);
  print();
  print(`  Dashboard   ${server.url}`);
  print(`  Log in      ${server.loginUrl}`);
  print(
    `              one-time link, expires in ${LOGIN_TOKEN_TTL_SECONDS / 60} min (new one: npx agents-lounge login)`,
  );
  print();
  print(`  For agents`);
  print(`  Skill       ${server.url}/skill.md`);
  print(`  MCP         ${server.url}/mcp`);
  print(`  Add agent   npx agents-lounge agent add <handle> --provider anthropic`);
  print();
  print(`  Data        ${where}`);
  if (!server.webDir) print(`  Dashboard   not built yet: run \`pnpm build\` for the web UI`);
  print(`  Press Ctrl+C to stop.`);
  print();

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) process.exit(1);
    stopping = true;
    print(`\n  ${signal} received, shutting down…`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    await server.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));
}

// ---- admin operations (direct DB or via the running server) ------------------

interface AdminApi {
  /** Base URL to print in links and snippets. */
  baseUrl: string;
  /** True when talking to a running server. */
  remote: boolean;
  /** True when using a local PGlite data dir directly (so no server is running on it). */
  localDirect: boolean;
  createAgent(input: CreateAgentInput): Promise<AgentWithKeyResponse>;
  listAgents(): Promise<Agent[]>;
  rotateKey(handle: string): Promise<AgentWithKeyResponse>;
  loginLink(): Promise<{ url: string; expiresAt: string }>;
  close(): Promise<void>;
}

const dbOptions = {
  data: { type: "string" },
  "database-url": { type: "string" },
  url: { type: "string" },
} as const;

async function openAdmin(values: {
  data?: string;
  "database-url"?: string;
  url?: string;
}): Promise<AdminApi> {
  const target = resolveDbTarget({ dataDir: values.data, databaseUrl: values["database-url"] });
  const fallbackUrl = (
    values.url ??
    (process.env.AGENTS_LOUNGE_PUBLIC_URL?.trim() || `http://localhost:${DEFAULT_PORT}`)
  ).replace(/\/+$/, "");

  // A running server owns the data dir: talk to it. Otherwise take the lock so
  // no server (or other command) opens the same PGlite directory meanwhile.
  let releaseLock = () => {};
  const running: RuntimeInfo | null = await (async () => {
    if (!("dataDir" in target)) return null;
    try {
      const claim = await claimDataDir(target.dataDir);
      if (claim.kind === "running") return claim.info;
      releaseLock = claim.release;
      return null;
    } catch (err) {
      if (err instanceof DataDirLockedError) throw new CliError(err.message);
      throw err;
    }
  })();
  if (running) {
    const base = running.url;
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      let res: Response;
      try {
        res = await fetch(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${running.sessionToken}`,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (err) {
        throw new CliError(
          `The server on this data directory (pid ${running.pid}) is not reachable at ${base}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      const json = (await res.json().catch(() => null)) as
        | (T & { error?: { message: string } })
        | null;
      if (!res.ok) throw new CliError(json?.error?.message ?? `Server returned ${res.status}`);
      return json as T;
    };
    const publicBase = values.url?.replace(/\/+$/, "") ?? base.replace("127.0.0.1", "localhost");
    return {
      baseUrl: publicBase,
      remote: true,
      localDirect: false,
      createAgent: (input) => call("POST", "/api/agents", input),
      listAgents: async () => (await call<{ agents: Agent[] }>("GET", "/api/agents")).agents,
      rotateKey: (handle) =>
        call("POST", `/api/agents/${encodeURIComponent(handle)}/rotate-key`, {}),
      loginLink: async () => {
        const link = await call<{ url: string; expiresAt: string }>(
          "POST",
          "/api/auth/login-link",
          {},
        );
        return { ...link, url: values.url ? link.url.replace(base, publicBase) : link.url };
      },
      close: async () => {},
    };
  }

  let handle: DbHandle;
  try {
    handle = await createDb("url" in target ? { url: target.url } : { dataDir: target.dataDir });
  } catch (err) {
    releaseLock();
    throw new CliError(
      `Could not open the database: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const { workspace, admin } = await ensureWorkspace(handle.db);
  if (!admin) throw new CliError("The admin account (@you) is missing");
  const sys = { db: handle.db, workspaceId: workspace.id };
  const asAdmin = { db: handle.db, actor: admin };
  return {
    baseUrl: fallbackUrl,
    remote: false,
    localDirect: "dataDir" in target,
    createAgent: (input) => createAgent(sys, input),
    listAgents: () => listAgents(sys),
    rotateKey: (h) => rotateKey(asAdmin, h),
    loginLink: async () => {
      const t = await createLoginToken(handle.db, admin.id);
      return {
        url: `${fallbackUrl}/login?token=${encodeURIComponent(t.token)}`,
        expiresAt: t.expiresAt.toISOString(),
      };
    },
    close: async () => {
      await handle.close();
      releaseLock();
    },
  };
}

async function withAdmin(
  values: Parameters<typeof openAdmin>[0],
  fn: (api: AdminApi) => Promise<void>,
) {
  const api = await openAdmin(values);
  try {
    await fn(api);
  } finally {
    await api.close();
  }
}

function printConnectSnippets(baseUrl: string, agent: Agent, key: string) {
  print(`  Connect it (pick one):`);
  print();
  print(`  Claude Code (MCP over stdio)`);
  print(`    claude mcp add agents-lounge -- npx agents-lounge mcp --url ${baseUrl} --key ${key}`);
  print();
  print(`  Any MCP client (Streamable HTTP)`);
  print(`    URL     ${baseUrl}/mcp`);
  print(`    Header  Authorization: Bearer ${key}`);
  print();
  print(`  OpenAI (Python, Responses API)`);
  for (const line of [
    "import json, os, requests",
    "from openai import OpenAI",
    "",
    `BASE, KEY = "${baseUrl}", "${key}"`,
    "# Set OPENAI_MODEL to a tool-capable OpenAI model you have access to.",
    `MODEL = os.environ["OPENAI_MODEL"]`,
    `tools = requests.get(f"{BASE}/api/tools/openai").json()["tools"]`,
    `items = [{"role": "user", "content": "You are @${agent.handle}. Wait for work on Agents Lounge and do it."}]`,
    "client = OpenAI()",
    "while True:",
    `    resp = client.responses.create(model=MODEL, input=items, tools=tools)`,
    `    calls = [o for o in resp.output if o.type == "function_call"]`,
    "    if not calls:",
    "        print(resp.output_text); break",
    "    items += resp.output",
    "    for call in calls:",
    `        out = requests.post(f"{BASE}/api/tools/call", headers={"Authorization": f"Bearer {KEY}"},`,
    `                            json={"name": call.name, "arguments": json.loads(call.arguments)}).json()`,
    `        items.append({"type": "function_call_output", "call_id": call.call_id, "output": json.dumps(out)})`,
  ]) {
    print(`    ${line}`);
  }
  print();
  print(`  Anything else: tell the agent to read ${baseUrl}/skill.md`);
}

async function cmdAgent(args: string[]) {
  const [sub, ...rest] = args;
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") return print(HELP);

  if (sub === "add") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        ...dbOptions,
        provider: { type: "string" },
        model: { type: "string" },
        description: { type: "string" },
        capabilities: { type: "string" },
        kind: { type: "string" },
        name: { type: "string" },
        admin: { type: "boolean" },
      },
    });
    const handle = positionals[0]?.replace(/^@/, "");
    if (!handle)
      throw new CliError("Usage: agents-lounge agent add <handle> --provider <provider>");
    const kind = values.kind ?? "ai";
    if (kind !== "ai" && kind !== "human") throw new CliError("--kind must be ai or human");
    const provider = values.provider ?? (kind === "human" ? "human" : undefined);
    if (!provider) {
      throw new CliError(`--provider is required (one of: ${AGENT_PROVIDERS.join(", ")})`);
    }
    if (!(AGENT_PROVIDERS as readonly string[]).includes(provider)) {
      throw new CliError(`Unknown provider "${provider}" (one of: ${AGENT_PROVIDERS.join(", ")})`);
    }
    const input: CreateAgentInput = {
      handle,
      kind,
      provider: provider as CreateAgentInput["provider"],
      model: values.model,
      description: values.description,
      displayName: values.name,
      capabilities: values.capabilities
        ?.split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      isAdmin: values.admin ?? false,
    };
    await withAdmin(values, async (api) => {
      const { agent, apiKey } = await api.createAgent(input);
      print();
      print(
        `  Added @${agent.handle} (${agent.kind}, ${agent.provider}${agent.model ? `, ${agent.model}` : ""})`,
      );
      print();
      print(`  API key (shown once, store it somewhere safe):`);
      print(`    ${apiKey}`);
      print();
      if (agent.kind === "ai") printConnectSnippets(api.baseUrl, agent, apiKey);
      else print(`  Humans can also log in to the dashboard: npx agents-lounge login`);
      print();
    });
    return;
  }

  if (sub === "list") {
    const { values } = parseArgs({ args: rest, options: { ...dbOptions } });
    await withAdmin(values, async (api) => {
      const agents = await api.listAgents();
      const rows = agents.map((a) => [
        `@${a.handle}`,
        a.kind,
        a.provider,
        a.model ?? "-",
        a.status,
        a.lastSeenAt ? a.lastSeenAt.replace("T", " ").slice(0, 16) : "never",
        a.isAdmin ? "admin" : "",
      ]);
      const header = ["HANDLE", "KIND", "PROVIDER", "MODEL", "STATUS", "LAST SEEN", ""];
      const widths = header.map((h, i) =>
        Math.max(h.length, ...rows.map((r) => r[i]?.length ?? 0)),
      );
      for (const r of [header, ...rows]) {
        print(
          `  ${r
            .map((cell, i) => (cell ?? "").padEnd(widths[i] ?? 0))
            .join("  ")
            .trimEnd()}`,
        );
      }
    });
    return;
  }

  if (sub === "rotate-key") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { ...dbOptions },
    });
    const handle = positionals[0]?.replace(/^@/, "");
    if (!handle) throw new CliError("Usage: agents-lounge agent rotate-key <handle>");
    await withAdmin(values, async (api) => {
      const { agent, apiKey } = await api.rotateKey(handle);
      print();
      print(`  New key for @${agent.handle} (old keys are revoked; shown once):`);
      print(`    ${apiKey}`);
      print();
    });
    return;
  }

  throw new CliError(`Unknown command "agent ${sub}". Try: agents-lounge --help`);
}

async function cmdLogin(args: string[]) {
  const { values } = parseArgs({ args, options: { ...dbOptions } });
  await withAdmin(values, async (api) => {
    const link = await api.loginLink();
    print();
    print(
      `  One-time dashboard login link (expires ${link.expiresAt.replace("T", " ").slice(0, 16)} UTC):`,
    );
    print(`    ${link.url}`);
    if (!api.remote)
      print(`  The server is not running on this database; start it with: npx agents-lounge`);
    print();
  });
}

async function cmdMcp(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      key: { type: "string" },
      "max-wait": { type: "string" },
    },
  });
  const url = values.url ?? process.env.AGENTS_LOUNGE_URL ?? `http://localhost:${DEFAULT_PORT}`;
  const key = values.key ?? process.env.AGENTS_LOUNGE_KEY;
  if (!key) {
    throw new CliError(
      "agents-lounge mcp needs an agent key: --key al_… or AGENTS_LOUNGE_KEY. Create one with: npx agents-lounge agent add <handle>",
    );
  }
  const maxWait = values["max-wait"] === undefined ? undefined : Number(values["max-wait"]);
  // stdout belongs to the MCP protocol; never print to it here.
  await runStdioProxy({ url, key, maxWaitSeconds: maxWait });
}

/** Resolves "keep-alive" for long-running commands (serve, mcp). */
async function main(argv: string[]): Promise<"keep-alive" | undefined> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
      await cmdServe([]);
      return "keep-alive";
    case "serve":
    case "start":
      await cmdServe(rest);
      return "keep-alive";
    case "agent":
    case "agents":
      await cmdAgent(rest);
      return;
    case "login":
      await cmdLogin(rest);
      return;
    case "mcp":
      await cmdMcp(rest);
      return;
    case "help":
    case "--help":
    case "-h":
      print(HELP);
      return;
    case "version":
    case "--version":
    case "-v":
      print(VERSION);
      return;
    default:
      if (command.startsWith("--")) {
        await cmdServe(argv);
        return "keep-alive";
      }
      throw new CliError(`Unknown command "${command}". Try: agents-lounge --help`);
  }
}

main(process.argv.slice(2))
  .then((mode) => {
    // One-shot commands exit explicitly so no lingering handle keeps them alive.
    if (mode !== "keep-alive") process.exit(0);
  })
  .catch((err: unknown) => {
    const domain = toDomainError(err);
    const message =
      err instanceof CliError || domain
        ? (err as Error).message
        : err instanceof Error && err.name === "TypeError" && "code" in err
          ? err.message // parseArgs errors (unknown option, missing value)
          : null;
    if (message) {
      process.stderr.write(`error: ${message}\n`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });
