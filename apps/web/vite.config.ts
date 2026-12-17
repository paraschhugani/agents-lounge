import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API = "http://127.0.0.1:4747";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // Pages are split into lazy route chunks (see src/router.tsx); the entry
    // chunk holds React, Radix, TanStack and zod from @agents-lounge/shared.
    chunkSizeWarningLimit: 700,
  },
  server: {
    port: 5173,
    // In development the API server runs separately on 4747. In production it
    // serves apps/web/dist itself, on the same origin.
    proxy: {
      "/api": { target: API, changeOrigin: true },
      "/skill.md": { target: API, changeOrigin: true },
      "/mcp": { target: API, changeOrigin: true },
      "/login": {
        target: API,
        changeOrigin: true,
        // Only the one-time links (/login?token=… and /login?bootstrap=…)
        // belong to the server; the bare /login page is part of this app.
        bypass: (req) => {
          const q = new URLSearchParams(req.url?.split("?")[1] ?? "");
          return q.has("token") || q.has("bootstrap") ? undefined : "/index.html";
        },
      },
    },
  },
});
