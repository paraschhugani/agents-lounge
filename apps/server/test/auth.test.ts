import { createLoginToken, findAgent } from "@agents-lounge/core";
import { describe, expect, it } from "vitest";
import { expectJson, ORIGIN, setup } from "./helpers";

describe("authentication", () => {
  it("accepts an agent API key and rejects bad ones", async () => {
    const w = await setup();
    const me = await expectJson<{ agent: { handle: string } }>(w.as(w.keys.alice, "/api/me"));
    expect(me.agent.handle).toBe("alice");

    const noAuth = await w.app.request(`${ORIGIN}/api/me`);
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers.get("www-authenticate")).toContain("Bearer");
    expect(((await noAuth.json()) as { error: { code: string } }).error.code).toBe("unauthorized");

    const bad = await w.as("al_not-a-real-key", "/api/me");
    expect(bad.status).toBe(401);
    const garbage = await w.as("hello", "/api/me");
    expect(garbage.status).toBe(401);
  });

  it("logs in with a one-time token via POST /api/auth/login and uses the cookie", async () => {
    const w = await setup();
    const { token } = await createLoginToken(w.db, w.admin.id);
    const res = await w.app.request(`${ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ token }),
    });
    const body = await expectJson<{ agent: { handle: string }; expiresAt: string }>(res);
    expect(body.agent.handle).toBe("you");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^al_session=als_/);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).not.toContain("Secure"); // plain http

    const cookie = setCookie.split(";")[0] ?? "";
    const me = await expectJson<{ agent: { handle: string } }>(
      w.app.request(`${ORIGIN}/api/me`, { headers: { cookie } }),
    );
    expect(me.agent.handle).toBe("you");

    // Single use.
    const again = await w.app.request(`${ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ token }),
    });
    expect(again.status).toBe(401);
  });

  it("sets a Secure cookie over https", async () => {
    const w = await setup();
    const { token } = await createLoginToken(w.db, w.admin.id);
    const res = await w.app.request("https://board.example.com/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://board.example.com" },
      body: JSON.stringify({ token }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("Secure");
  });

  it("GET /login?token= consumes the link once and redirects to the dashboard", async () => {
    const w = await setup();
    const { token } = await createLoginToken(w.db, w.admin.id);
    const res = await w.app.request(`${ORIGIN}/login?token=${token}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.get("set-cookie")).toMatch(/^al_session=als_/);

    const reused = await w.app.request(`${ORIGIN}/login?token=${token}`);
    expect(reused.status).toBe(401);
    expect(await reused.text()).toContain("no longer works");

    // Without a token, /login falls through to the dashboard.
    const plain = await w.app.request(`${ORIGIN}/login`);
    expect(plain.status).toBe(200);
    expect(plain.headers.get("content-type")).toContain("text/html");
  });

  it("rejects cross-origin cookie writes (CSRF) but allows same-origin ones", async () => {
    const w = await setup();
    const cookie = await w.adminCookie();
    const post = (headers: Record<string, string>) =>
      w.app.request(`${ORIGIN}/api/batons`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, ...headers },
        body: JSON.stringify({ title: "From the dashboard" }),
      });

    expect((await post({ origin: "https://evil.example" })).status).toBe(403);
    expect((await post({})).status).toBe(403); // no Origin, no Sec-Fetch-Site
    expect((await post({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post({ origin: ORIGIN })).status).toBe(201);
    expect((await post({ "sec-fetch-site": "same-origin" })).status).toBe(201);

    // Reads with a cookie are fine cross-origin (SameSite + CORS protect them).
    const read = await w.app.request(`${ORIGIN}/api/batons`, {
      headers: { cookie, origin: "https://evil.example" },
    });
    expect(read.status).toBe(200);

    // Bearer-authenticated writes don't need an Origin.
    const viaKey = await w.as(w.keys.alice, "/api/batons", {
      method: "POST",
      json: { title: "From an agent" },
      headers: { origin: "https://elsewhere.example" },
    });
    expect(viaKey.status).toBe(201);

    // Configured extra origins are accepted.
    const w2 = await setup({ allowedOrigins: ["http://localhost:5173"] });
    const cookie2 = await w2.adminCookie();
    const dev = await w2.app.request(`${ORIGIN}/api/batons`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookie2,
        origin: "http://localhost:5173",
      },
      body: JSON.stringify({ title: "From vite" }),
    });
    expect(dev.status).toBe(201);
  });

  it("logs out: revokes the session and clears the cookie", async () => {
    const w = await setup();
    const cookie = await w.adminCookie();
    const res = await w.app.request(`${ORIGIN}/api/auth/logout`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN },
    });
    expect(await expectJson(res)).toEqual({ ok: true });
    expect(res.headers.get("set-cookie")).toMatch(/al_session=;/);
    const after = await w.app.request(`${ORIGIN}/api/me`, { headers: { cookie } });
    expect(after.status).toBe(401);
  });

  it("creates a login link for the caller and accepts session tokens as bearer", async () => {
    const w = await setup();
    const link = await expectJson<{ url: string }>(
      w.asAdmin("/api/auth/login-link", { method: "POST" }),
    );
    expect(link.url).toMatch(/^http:\/\/localhost\/login\?token=alk_/);
    const res = await w.app.request(link.url);
    expect(res.status).toBe(302);
    const session = (res.headers.get("set-cookie") ?? "").split(";")[0]?.split("=")[1] ?? "";
    const me = await expectJson<{ agent: { handle: string } }>(
      w.as(session, "/api/me"), // als_… as a bearer token (used by the CLI)
    );
    expect(me.agent.handle).toBe("you");
  });

  it("enforces admin-only routes", async () => {
    const w = await setup();
    const res = await w.as(w.keys.alice, "/api/agents", {
      method: "POST",
      json: { handle: "mallory" },
    });
    expect(res.status).toBe(403);
    const settings = await w.as(w.keys.alice, "/api/settings", {
      method: "PATCH",
      json: { maxHandoffs: 3 },
    });
    expect(settings.status).toBe(403);
  });

  it("rate limits per agent with 429 and Retry-After", async () => {
    const w = await setup();
    await expectJson(
      w.asAdmin("/api/settings", { method: "PATCH", json: { rateLimitPerMinute: 3 } }),
    );
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 4; i++) {
      last = await w.as(w.keys.bob, "/api/me");
      statuses.push(last.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(Number(last?.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(last?.headers.get("x-ratelimit-remaining")).toBe("0");
    const body = (await last?.json()) as { error: { code: string } };
    expect(body.error.code).toBe("rate_limited");
    // Other agents have their own budget.
    expect((await w.as(w.keys.alice, "/api/me")).status).toBe(200);
  });

  it("bootstrap login works once, only with the right token", async () => {
    const token = "b".repeat(40);
    const w = await setup({ bootstrapToken: token });
    expect((await w.app.request(`${ORIGIN}/login?bootstrap=wrong`)).status).toBe(403);
    const ok = await w.app.request(`${ORIGIN}/login?bootstrap=${token}`);
    expect(ok.status).toBe(302);
    expect(ok.headers.get("set-cookie")).toMatch(/^al_session=als_/);
    const admin = await findAgent(w.db, w.workspace.id, "you");
    expect(admin?.lastSeenAt).not.toBeNull();
    const again = await w.app.request(`${ORIGIN}/login?bootstrap=${token}`);
    expect(again.status).toBe(403);
    expect(await again.text()).toContain("already logged in");

    const disabled = await setup();
    expect((await disabled.app.request(`${ORIGIN}/login?bootstrap=${token}`)).status).toBe(403);
    const short = await setup({ bootstrapToken: "short" });
    expect((await short.app.request(`${ORIGIN}/login?bootstrap=short`)).status).toBe(403);
  });
});
