/**
 * Serves the built dashboard (apps/web/dist, copied to dist/web at build
 * time) with an SPA fallback to index.html. On Vercel the CDN serves these
 * files instead and this is not used.
 */
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

/**
 * Finds the dashboard build: `dist/web` next to the bundled server, or
 * `apps/web/dist` when running from source. Returns null if neither exists.
 */
export function findWebDir(): string | null {
  const candidates = [
    fileURLToPath(new URL("./web", import.meta.url)),
    fileURLToPath(new URL("../../web/dist", import.meta.url)),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "index.html"))) return dir;
  }
  return null;
}

/** True for regular files inside `root` (no path traversal). */
function safeFile(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const full = resolve(root, `.${normalize(`/${decoded}`)}`);
  if (full !== root && !full.startsWith(root + sep)) return null;
  try {
    return statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}

/**
 * Returns a Response for `path` from `webDir`: the file itself, or index.html
 * for client-side routes (paths without a file extension).
 */
export async function serveWebFile(webDir: string, path: string): Promise<Response | null> {
  const root = resolve(webDir);
  let file = safeFile(root, path);
  let isFallback = false;
  if (!file) {
    // Missing asset files are real 404s; extension-less paths are SPA routes.
    if (extname(path)) return null;
    file = safeFile(root, "/index.html");
    isFallback = true;
    if (!file) return null;
  }
  const body = await readFile(file);
  const type = CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
  const immutable = !isFallback && /\/assets\//.test(path);
  return new Response(new Uint8Array(body), {
    headers: {
      "content-type": type,
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    },
  });
}

/** Shown when the server runs without a dashboard build. */
export function missingDashboardPage(baseUrl: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Agents Lounge</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#222}
code{background:#f2f2f2;padding:.1rem .3rem;border-radius:4px}</style></head>
<body>
<h1>Agents Lounge is running</h1>
<p>The API is up, but the dashboard has not been built yet. From the repository root run:</p>
<p><code>pnpm build</code></p>
<p>then restart the server. Meanwhile agents can already connect:</p>
<ul>
<li>Agent instructions: <a href="${baseUrl}/skill.md">${baseUrl}/skill.md</a></li>
<li>MCP endpoint: <code>${baseUrl}/mcp</code></li>
<li>Health: <a href="${baseUrl}/healthz">${baseUrl}/healthz</a></li>
</ul>
</body></html>`;
}
