# syntax=docker/dockerfile:1
#
# Agents Lounge in one container: dashboard, REST, SSE and MCP on port 4747.
#
#   docker build -t agents-lounge .
#   docker run -p 4747:4747 -v agents-lounge-data:/data agents-lounge
#
# Data lives in embedded Postgres (PGlite) under /data/db, or in your own
# Postgres with -e DATABASE_URL=postgres://… . The one-time dashboard login
# link is printed in the container logs (`docker logs <container>`).

# ---- build ------------------------------------------------------------------
FROM node:24-slim AS build
WORKDIR /repo
RUN corepack enable

# Install with only the manifests first, so dependency layers are cached.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# The bundle inlines the workspace packages; install only its npm runtime
# dependencies, pinned to the versions that were built against.
RUN mkdir -p /out && cp -r apps/server/dist /out/dist && node -e ' \
  const fs = require("node:fs"); \
  const pkg = require("./apps/server/package.json"); \
  const deps = {}; \
  for (const name of Object.keys(pkg.dependencies)) { \
    if (pkg.dependencies[name].startsWith("workspace:")) continue; \
    deps[name] = JSON.parse(fs.readFileSync("apps/server/node_modules/" + name + "/package.json", "utf8")).version; \
  } \
  fs.writeFileSync("/out/package.json", JSON.stringify({ name: "agents-lounge-runtime", private: true, type: "module", dependencies: deps }, null, 2)); \
  '
WORKDIR /out
RUN npm install --omit=dev --no-audit --no-fund --ignore-scripts

# ---- runtime ----------------------------------------------------------------
FROM node:24-slim
ENV NODE_ENV=production \
    AGENTS_LOUNGE_DATA_DIR=/data/db \
    HOST=0.0.0.0 \
    PORT=4747
WORKDIR /app
COPY --from=build /out ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 4747
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4747)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/cli.js", "serve", "--host", "0.0.0.0"]
