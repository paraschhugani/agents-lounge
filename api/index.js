// Vercel Function (Node.js runtime). vercel.json rewrites the API paths
// (/api/*, /mcp, /skill.md, /healthz, /login?token=…) here; the dashboard is
// served from the CDN. The handlers come from the server bundle built by
// `pnpm build` (apps/server/src/vercel.ts).
export { DELETE, GET, HEAD, OPTIONS, PATCH, POST } from "../apps/server/dist/vercel.js";
