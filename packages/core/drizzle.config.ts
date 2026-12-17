import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit is only used to *generate* SQL migrations from src/db/schema.ts.
 * Migrations are applied at runtime by `createDb` (see src/db/migrate.ts).
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
