import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { createDatabase } from "../src/db";
import { generateWebmailSsoToken, hashIredmailPassword, IRedMailDriver } from "../src/mailadmin/iredmail";
import { UpstreamMailer } from "../src/relay/mailer";
import { generateTotpCode } from "../src/totp";
import { rewriteHtmlForTracking } from "../src/tracking/rewriter";
import { TrackingService } from "../src/tracking/service";
import { classifyUserAgent } from "../src/tracking/ua";

function createTestContext() {
  const config = loadConfig({
    APP_URL: "https://track.example.com",
    TRACKING_URL: "https://track.example.com",
    APP_SECRET: "test-secret-1234567890",
    DATABASE_PATH: ":memory:",
    SMTP_RELAY_ENABLED: "false",
    REQUIRE_2FA: "false",
  });
  const db = createDatabase(":memory:");
  const tracking = new TrackingService(db, config);
  const mailer = new UpstreamMailer(config);
  const mailAdmin = new IRedMailDriver(config);
  const app = createApp({ config, db, tracking, mailer, mailAdmin });
  return { app, db, config, tracking };
}

describe("HTML rewriter & UA classifier", () => {
  test("injects open pixel and rewrites http/https links while skipping mailto and data-no-track", () => {
    const res = rewriteHtmlForTracking({
      html: `<html><body>
        <a href="https://example.com/docs?a=1&amp;b=2">Docs</a>
        <a href="mailto:hi@example.com">Email</a>
        <a href="https://example.com/unsub" data-no-track>Unsubscribe</a>
        <a href="#top">Top</a>
      </body></html>`,
      trackingBaseUrl: "https://track.example.com",
      openToken: "tok_open_123",
      trackOpens: true,
      trackClicks: true,
    });

    expect(res.pixelUrl).toBe("https://track.example.com/t/o/tok_open_123.gif");
    expect(res.html).toContain('src="https://track.example.com/t/o/tok_open_123.gif"');
    expect(res.links).toHaveLength(1);
    expect(res.links[0].originalUrl).toBe("https://example.com/docs?a=1&b=2");
    expect(res.html).toContain(`https://track.example.com/t/c/${res.links[0].token}`);
    expect(res.html).toContain('href="mailto:hi@example.com"');
    expect(res.html).toContain('href="https://example.com/unsub"');
    expect(res.html).toContain('href="#top"');
  });

  test("classifies Gmail proxy, Apple Mail proxy, bots, and normal clients", () => {
    expect(classifyUserAgent("Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)")).toEqual({
      deviceType: "proxy",
      isBot: false,
      isProxy: true,
      proxyName: "Gmail Image Proxy",
    });

    expect(classifyUserAgent("Mozilla/5.0")).toEqual({
      deviceType: "proxy",
      isBot: false,
      isProxy: true,
      proxyName: "Apple Mail Proxy",
    });

    expect(classifyUserAgent("Barracuda Link Protection")).toMatchObject({
      deviceType: "bot",
      isBot: true,
    });

    expect(classifyUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148")).toMatchObject({
      deviceType: "mobile",
      isBot: false,
      isProxy: false,
    });
  });
});

describe("End-to-end API, tracking pixel, click redirect & webhooks", () => {
  test("full lifecycle: setup admin -> create project -> send email -> open pixel -> click link -> webhook", async () => {
    const { app } = createTestContext();

    // 1. Setup first admin
    const setupRes = await app.request("/api/admin/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "supersecurepassword", name: "Diogo" }),
    });
    expect(setupRes.status).toBe(200);
    const setCookie = setupRes.headers.get("set-cookie") || "";
    const sessionCookie = setCookie.split(";")[0];
    expect(sessionCookie).toContain("mailtrace_session=");

    // 2. Create a project
    const projRes = await app.request("/api/admin/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({ name: "My App", defaultFrom: "hello@myapp.com" }),
    });
    expect(projRes.status).toBe(201);
    const { apiKey } = (await projRes.json()) as { apiKey: string };
    expect(apiKey.startsWith("mt_live_")).toBe(true);

    // 3. Prepare tracked HTML via v1 API
    const prepRes = await app.request("/api/v1/track/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        to: "alice@example.com",
        subject: "Welcome Alice",
        html: '<p>Hi! <a href="https://myapp.com/start">Get started</a></p>',
      }),
    });
    expect(prepRes.status).toBe(200);
    const prepared = (await prepRes.json()) as {
      messageId: string;
      trackingToken: string;
      pixelUrl: string;
      html: string;
    };
    expect(prepared.pixelUrl).toContain(`/t/o/${prepared.trackingToken}.gif`);

    // 4. Trigger open pixel
    const openRes = await app.request(`/t/o/${prepared.trackingToken}.gif`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        "X-Forwarded-For": "203.0.113.10",
      },
    });
    expect(openRes.status).toBe(200);
    expect(openRes.headers.get("content-type")).toBe("image/gif");

    // 5. Trigger click redirect
    const linkMatch = prepared.html.match(/\/t\/c\/([A-Za-z0-9_-]+)/);
    expect(linkMatch).not.toBeNull();
    const clickRes = await app.request(`/t/c/${linkMatch![1]}`, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
    });
    expect(clickRes.status).toBe(302);
    expect(clickRes.headers.get("location")).toBe("https://myapp.com/start");

    // 6. Receive provider delivered webhook
    const whRes = await app.request("/api/v1/webhooks/generic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "delivered", message_id: prepared.messageId }),
    });
    expect(whRes.status).toBe(200);
    expect(await whRes.json()).toEqual({ ok: true, matched: true });

    // 7. Inspect message details via v1 API
    const detailRes = await app.request(`/api/v1/messages/${prepared.messageId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      message: { status: string; open_count: number; unique_open_count: number; click_count: number; delivered_at: string };
      events: Array<{ type: string }>;
      links: Array<{ click_count: number; original_url: string }>;
    };

    expect(detail.message.status).toBe("clicked");
    expect(detail.message.open_count).toBe(1);
    expect(detail.message.unique_open_count).toBe(1);
    expect(detail.message.click_count).toBe(1);
    expect(detail.message.delivered_at).toBeTruthy();
    expect(detail.links[0]).toMatchObject({ original_url: "https://myapp.com/start", click_count: 1 });
    expect(detail.events.map((e) => e.type).sort()).toEqual(["clicked", "delivered", "opened"]);
  });

  test("iRedMail helpers generate SSHA512 hashes and signed SSO tokens", () => {
    const hash = hashIredmailPassword("SuperSecret123");
    expect(hash.startsWith("{SSHA512}")).toBe(true);
    expect(Buffer.from(hash.slice(9), "base64").length).toBe(72); // 64-byte sha512 + 8-byte salt

    const token = generateWebmailSsoToken("user@example.com", "sso-secret");
    expect(token.split(".")).toHaveLength(2);
  });

  test("2FA TOTP setup, login challenge, recovery code, and Webmail SSO 2FA enforcement", async () => {
    const config = loadConfig({
      APP_URL: "https://track.example.com",
      APP_SECRET: "test-secret",
      DATABASE_PATH: ":memory:",
      SMTP_RELAY_ENABLED: "false",
      WEBMAIL_URL: "https://webmail.example.com",
      WEBMAIL_SSO_SECRET: "sso-secret-123",
    });
    const db = createDatabase(":memory:");
    const tracking = new TrackingService(db, config);
    const mailer = new UpstreamMailer(config);
    const mailAdmin: import("../src/mailadmin/types").MailAdminDriver = {
      driverName: "mock",
      isConfigured: () => true,
      listDomains: async () => [],
      setCatchAll: async () => {},
      listMailboxes: async () => [],
      createMailbox: async () => { throw new Error("unused"); },
      updateMailbox: async () => {},
      deleteMailbox: async () => {},
      isMailboxActive: async (u) => u === "active@example.com",
      listAliases: async () => [],
      createAlias: async () => { throw new Error("unused"); },
      updateAlias: async () => {},
      deleteAlias: async () => {},
      createWebmailSsoUrl: (m) => `https://webmail.example.com/?token=ok&m=${m}`,
      close: async () => {},
    };
    const app = createApp({ config, db, tracking, mailer, mailAdmin });

    const setupRes = await app.request("/api/admin/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "supersecurepassword" }),
    });
    const sessionCookie = (setupRes.headers.get("set-cookie") || "").split(";")[0];

    // Webmail SSO must be blocked before 2FA is enabled
    const ssoBlocked = await app.request("/api/admin/mail/webmail/active@example.com", {
      headers: { Cookie: sessionCookie },
    });
    expect(ssoBlocked.status).toBe(403);

    // Initialize & verify 2FA
    const initRes = await app.request("/api/admin/auth/totp/init", {
      method: "POST",
      headers: { Cookie: sessionCookie },
    });
    expect(initRes.status).toBe(200);
    const { secret } = (await initRes.json()) as { secret: string };

    const verifyRes = await app.request("/api/admin/auth/totp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({ code: generateTotpCode(secret) }),
    });
    expect(verifyRes.status).toBe(200);
    const { recoveryCodes } = (await verifyRes.json()) as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(8);

    // Webmail SSO now works for active mailbox, and 404s for inactive/missing mailbox
    const ssoOk = await app.request("/api/admin/mail/webmail/active@example.com", {
      headers: { Cookie: sessionCookie },
    });
    expect(ssoOk.status).toBe(302);
    expect(ssoOk.headers.get("location")).toContain("https://webmail.example.com/");

    const ssoInactive = await app.request("/api/admin/mail/webmail/disabled@example.com", {
      headers: { Cookie: sessionCookie },
    });
    expect(ssoInactive.status).toBe(404);

    // Login without 2FA code prompts for TOTP; login with recovery code succeeds once
    const loginChallenge = await app.request("/api/admin/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "supersecurepassword" }),
    });
    expect(await loginChallenge.json()).toEqual({ requiresTotp: true });

    const loginRecovery = await app.request("/api/admin/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "supersecurepassword", totpCode: recoveryCodes[0] }),
    });
    expect(loginRecovery.status).toBe(200);

    // Reusing the same recovery code must fail
    const loginReplay = await app.request("/api/admin/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "supersecurepassword", totpCode: recoveryCodes[0] }),
    });
    expect(loginReplay.status).toBe(401);
  });
});
