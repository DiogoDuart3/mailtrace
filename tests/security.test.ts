import { describe, expect, test } from "bun:test";
import { createApp, FailureLimiter } from "../src/app";
import { loadConfig } from "../src/config";
import { createDatabase } from "../src/db";
import type { MailAdminDriver } from "../src/mailadmin/types";
import { UpstreamMailer } from "../src/relay/mailer";
import { generateTotpCode } from "../src/totp";
import { TrackingService } from "../src/tracking/service";

const mockMailAdmin: MailAdminDriver = {
  driverName: "mock",
  isConfigured: () => true,
  listDomains: async () => [],
  setCatchAll: async () => {},
  listMailboxes: async () => [],
  createMailbox: async () => {
    throw new Error("unused");
  },
  updateMailbox: async () => {},
  deleteMailbox: async () => {},
  isMailboxActive: async () => true,
  listAliases: async () => [],
  createAlias: async () => {
    throw new Error("unused");
  },
  updateAlias: async () => {},
  deleteAlias: async () => {},
  createWebmailSsoUrl: () => null,
  close: async () => {},
};

function createSecureApp(env: Record<string, string> = {}) {
  const config = loadConfig({
    APP_URL: "https://mail.example.com",
    APP_SECRET: "test-secret",
    DATABASE_PATH: ":memory:",
    SMTP_RELAY_ENABLED: "false",
    ...env,
  });
  const db = createDatabase(":memory:");
  const app = createApp({
    config,
    db,
    tracking: new TrackingService(db, config),
    mailer: new UpstreamMailer(config),
    mailAdmin: mockMailAdmin,
  });
  return { app, config };
}

async function setupAdmin(app: ReturnType<typeof createSecureApp>["app"]): Promise<string> {
  const res = await app.request("/api/admin/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.com", password: "supersecurepassword" }),
  });
  expect(res.status).toBe(200);
  return (res.headers.get("set-cookie") || "").split(";")[0];
}

function login(app: ReturnType<typeof createSecureApp>["app"], email: string, password: string, ip = "203.0.113.7") {
  return app.request("/api/admin/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ email, password }),
  });
}

describe("mandatory 2FA", () => {
  test("is on by default", () => {
    expect(createSecureApp().config.require2fa).toBe(true);
  });

  test("blocks the dashboard and mail admin until TOTP is enabled, but not the auth routes", async () => {
    const { app } = createSecureApp();
    const cookie = await setupAdmin(app);

    for (const path of ["/api/admin/mail/mailboxes", "/api/admin/projects", "/api/admin/overview"]) {
      const res = await app.request(path, { headers: { Cookie: cookie } });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { totpRequired?: boolean }).totpRequired).toBe(true);
    }

    const status = await app.request("/api/admin/auth/status", { headers: { Cookie: cookie } });
    const statusBody = (await status.json()) as { authenticated: boolean; features: { require2fa: boolean } };
    expect(statusBody.authenticated).toBe(true);
    expect(statusBody.features.require2fa).toBe(true);

    const init = await app.request("/api/admin/auth/totp/init", { method: "POST", headers: { Cookie: cookie } });
    const { secret, qrSvg } = (await init.json()) as { secret: string; qrSvg: string };
    expect(qrSvg.startsWith("<svg")).toBe(true);
    const verify = await app.request("/api/admin/auth/totp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ code: generateTotpCode(secret) }),
    });
    expect(verify.status).toBe(200);

    const after = await app.request("/api/admin/mail/mailboxes", { headers: { Cookie: cookie } });
    expect(after.status).toBe(200);
  });

  test("can be turned off with REQUIRE_2FA=false", async () => {
    const { app } = createSecureApp({ REQUIRE_2FA: "false" });
    const cookie = await setupAdmin(app);
    const res = await app.request("/api/admin/mail/mailboxes", { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
  });
});

describe("login throttling", () => {
  test("locks an ip+email pair after 10 failures, even for the right password", async () => {
    const { app } = createSecureApp();
    await setupAdmin(app);

    for (let i = 0; i < 10; i++) {
      expect((await login(app, "admin@example.com", "wrong-password")).status).toBe(401);
    }
    expect((await login(app, "admin@example.com", "supersecurepassword")).status).toBe(429);

    // Another client IP is not affected.
    expect((await login(app, "admin@example.com", "supersecurepassword", "198.51.100.9")).status).toBe(200);
  });

  test("caps failures per account across rotating client IPs", async () => {
    const { app } = createSecureApp();
    await setupAdmin(app);

    for (let i = 0; i < 30; i++) {
      expect((await login(app, "admin@example.com", "wrong-password", `192.0.2.${i}`)).status).toBe(401);
    }
    expect((await login(app, "admin@example.com", "supersecurepassword", "192.0.2.200")).status).toBe(429);
  });

  test("a successful login clears earlier failures", async () => {
    const { app } = createSecureApp();
    await setupAdmin(app);

    for (let i = 0; i < 9; i++) {
      await login(app, "admin@example.com", "wrong-password");
    }
    expect((await login(app, "admin@example.com", "supersecurepassword")).status).toBe(200);
    expect((await login(app, "admin@example.com", "wrong-password")).status).toBe(401);
    expect((await login(app, "admin@example.com", "supersecurepassword")).status).toBe(200);
  });

  test("the lock expires after the window", () => {
    const limiter = new FailureLimiter(2, 1000);
    limiter.fail("k", 0);
    limiter.fail("k", 10);
    expect(limiter.isBlocked("k", 500)).toBe(true);
    expect(limiter.isBlocked("k", 1001)).toBe(false);
  });
});

describe("password change", () => {
  function changePassword(
    app: ReturnType<typeof createSecureApp>["app"],
    cookie: string,
    currentPassword: string,
    newPassword: string,
  ) {
    return app.request("/api/admin/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  test("needs a session", async () => {
    const { app } = createSecureApp();
    await setupAdmin(app);
    expect((await changePassword(app, "", "supersecurepassword", "a-brand-new-password")).status).toBe(401);
  });

  test("works before 2FA is set up, so a temporary password can be replaced right away", async () => {
    const { app } = createSecureApp();
    const cookie = await setupAdmin(app);
    expect((await changePassword(app, cookie, "supersecurepassword", "a-brand-new-password")).status).toBe(200);
  });

  test("checks the current password and the new password length", async () => {
    const { app } = createSecureApp();
    const cookie = await setupAdmin(app);
    expect((await changePassword(app, cookie, "wrong-password", "a-brand-new-password")).status).toBe(422);
    expect((await changePassword(app, cookie, "supersecurepassword", "short")).status).toBe(422);
    expect((await changePassword(app, cookie, "supersecurepassword", "supersecurepassword")).status).toBe(422);
    expect((await login(app, "admin@example.com", "supersecurepassword")).status).toBe(200);
  });

  test("replaces the password and signs out the other sessions only", async () => {
    const { app } = createSecureApp({ REQUIRE_2FA: "false" });
    const cookie = await setupAdmin(app);
    const other = await login(app, "admin@example.com", "supersecurepassword");
    const otherCookie = (other.headers.get("set-cookie") || "").split(";")[0];

    expect((await changePassword(app, cookie, "supersecurepassword", "a-brand-new-password")).status).toBe(200);

    expect((await login(app, "admin@example.com", "supersecurepassword")).status).toBe(401);
    expect((await login(app, "admin@example.com", "a-brand-new-password")).status).toBe(200);
    expect((await app.request("/api/admin/projects", { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await app.request("/api/admin/projects", { headers: { Cookie: otherCookie } })).status).toBe(401);
  });

  test("locks after repeated wrong current passwords", async () => {
    const { app } = createSecureApp();
    const cookie = await setupAdmin(app);
    for (let i = 0; i < 10; i++) {
      expect((await changePassword(app, cookie, "wrong-password", "a-brand-new-password")).status).toBe(422);
    }
    expect((await changePassword(app, cookie, "supersecurepassword", "a-brand-new-password")).status).toBe(429);
  });
});
