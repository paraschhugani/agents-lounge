/**
 * `agents-lounge mcp`: a stdio MCP server that forwards every tool call to an
 * Agents Lounge server's `POST /api/tools/call`. It holds no state and never
 * opens the database, so it works against a local or a hosted server.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer, type ToolCaller, type ToolOutcome } from "./mcp";
import { VERSION } from "./version";

export interface StdioProxyOptions {
  url: string;
  key: string;
  /** Cap for wait_for_work, in seconds. Default 45 (MCP clients usually time out at 60). */
  maxWaitSeconds?: number;
  fetch?: typeof fetch;
}

export function httpToolCaller(opts: StdioProxyOptions): ToolCaller {
  const base = opts.url.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;
  return async (name, args, signal): Promise<ToolOutcome> => {
    let res: Response;
    try {
      res = await doFetch(`${base}/api/tools/call`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${opts.key}`,
          "content-type": "application/json",
          "user-agent": `agents-lounge-mcp/${VERSION}`,
        },
        body: JSON.stringify({ name, arguments: args }),
        signal,
      });
    } catch (err) {
      return {
        ok: false,
        error: {
          code: "unreachable",
          message: `Cannot reach Agents Lounge at ${base}: ${err instanceof Error ? err.message : String(err)}`,
        },
      };
    }
    const body = (await res.json().catch(() => null)) as
      | ToolOutcome
      | { error?: { code: string; message: string } }
      | null;
    if (body && "ok" in body) return body;
    return {
      ok: false,
      error: body?.error ?? {
        code: `http_${res.status}`,
        message: res.statusText || "Request failed",
      },
    };
  };
}

export async function runStdioProxy(opts: StdioProxyOptions): Promise<void> {
  const server = createMcpServer(httpToolCaller(opts), {
    maxWaitSeconds: opts.maxWaitSeconds ?? 45,
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  await new Promise<void>((resolve) => {
    server.server.onclose = () => resolve();
    process.stdin.once("end", () => resolve());
  });
  await server.close().catch(() => {});
}
