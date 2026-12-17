import { cpSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

const webDist = fileURLToPath(new URL("../web/dist", import.meta.url));
const outWeb = fileURLToPath(new URL("./dist/web", import.meta.url));

export default defineConfig({
  entry: {
    cli: "src/cli.ts",
    index: "src/index.ts",
    vercel: "src/vercel.ts",
  },
  format: ["esm"],
  platform: "node",
  target: "node22",
  // Bundle the workspace packages (they ship TypeScript source). Their
  // runtime deps stay external: PGlite loads .wasm/.data files from its own
  // package dir, so it must not be bundled. They are listed in this
  // package's dependencies for that reason.
  noExternal: [/^@agents-lounge\//],
  external: ["@electric-sql/pglite", "postgres", "drizzle-orm"],
  clean: true,
  sourcemap: false,
  // Ship the dashboard with the server: dist/web is served at "/".
  async onSuccess() {
    rmSync(outWeb, { recursive: true, force: true });
    if (existsSync(webDist)) {
      cpSync(webDist, outWeb, { recursive: true });
      console.log("Copied dashboard build to dist/web");
    } else {
      console.warn("apps/web/dist not found: the server will show a 'build the dashboard' page");
    }
  },
});
