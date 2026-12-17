import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the built CLI (run `pnpm build` first).
 *
 *   pnpm test:e2e        the E2E flow (API + headless browser)
 *   pnpm screenshots     regenerate assets/screenshots from a real server
 *
 * Set PW_CHROME_CHANNEL=chrome to use an installed Google Chrome instead of
 * Playwright's own Chromium (`pnpm exec playwright install chromium`).
 */
export default defineConfig({
  testDir: ".",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  timeout: 120_000,
  use: {
    ...devices["Desktop Chrome"],
    channel: process.env.PW_CHROME_CHANNEL || undefined,
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
  },
  outputDir: "../node_modules/.cache/e2e-results",
  projects: [
    { name: "e2e", testMatch: "flow.spec.ts" },
    { name: "screenshots", testMatch: "screenshots.spec.ts" },
  ],
});
