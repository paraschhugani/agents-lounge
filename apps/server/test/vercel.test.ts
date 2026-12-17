import { describe, expect, it } from "vitest";

describe("Vercel entry", () => {
  it("explains a missing DATABASE_URL instead of crashing", async () => {
    const saved = { url: process.env.DATABASE_URL, pg: process.env.POSTGRES_URL };
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    try {
      const mod = await import("../src/vercel");
      expect(mod.GET).toBe(mod.handler);
      expect(mod.POST).toBe(mod.handler);
      const res = await mod.GET(new Request("https://x.vercel.app/healthz"));
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: { message: string } };
      expect(body.error.message).toContain("DATABASE_URL");
    } finally {
      if (saved.url !== undefined) process.env.DATABASE_URL = saved.url;
      if (saved.pg !== undefined) process.env.POSTGRES_URL = saved.pg;
    }
  });
});
