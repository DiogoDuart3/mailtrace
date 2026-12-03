import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import QRCode from "qrcode";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { serveStatic } from "hono/bun";
import { z } from "zod";
import {
  changeAdminPassword,
  consumeRecoveryCode,
  createAdmin,
  createSession,
  enableAdminTotp,
  findProjectByApiKey,
  generateApiKey,
  getAdminBySession,
  getAdminTotpState,
  hasAnyAdmin,
  revokeSession,
  setPendingTotpSecret,
  verifyAdminCredentials,
} from "./auth";
import { buildOtpAuthUri, generateRecoveryCodes, generateTotpSecret, verifyTotpCode } from "./totp";
import type { AppConfig } from "./config";
import type { AppDb } from "./db";
import type { MailAdminDriver } from "./mailadmin/types";
import type { UpstreamMailer } from "./relay/mailer";
import { TRANSPARENT_GIF } from "./tracking/rewriter";
import type { TrackingService } from "./tracking/service";
import { parseProviderWebhook } from "./webhooks/inbound";

const SESSION_COOKIE = "mailtrace_session";

const SendEmailSchema = z.object({
  from: z.string().email().optional(),
  to: z.union([z.string().email(), z.array(z.string().email()).min(1).max(100)]),
  subject: z.string().min(1).max(500),
  html: z.string().optional(),
  text: z.string().optional(),
  replyTo: z.string().email().optional(),
  tags: z.array(z.string().max(64)).max(10).optional(),
  metadata: z.record(z.unknown()).optional(),
  trackOpens: z.boolean().optional(),
  trackClicks: z.boolean().optional(),
});

const PrepareTrackingSchema = z.object({
  from: z.string().email().optional(),
  to: z.string().email(),
  subject: z.string().max(500).default(""),
  html: z.string().min(1),
  tags: z.array(z.string().max(64)).max(10).optional(),
  metadata: z.record(z.unknown()).optional(),
  trackOpens: z.boolean().optional(),
  trackClicks: z.boolean().optional(),
});

const CreateProjectSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/i)
    .optional(),
  defaultFrom: z.string().email().or(z.literal("")).optional(),
  trackOpens: z.boolean().optional(),
  trackClicks: z.boolean().optional(),
  webhookUrl: z.string().url().or(z.literal("")).optional(),
  webhookSecret: z.string().max(200).optional(),
});

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || `project-${randomUUID().slice(0, 6)}`
  );
}

function getClientIp(headers: Headers): string {
  const cf = headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return headers.get("x-real-ip")?.trim() || "";
}

/**
 * Small in-memory limiter for credential endpoints: after `max` failures inside
 * `windowMs`, the key is blocked until the window passes. Successful logins reset it.
 */
export class FailureLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max = 10,
    private readonly windowMs = 15 * 60 * 1000,
  ) {}

  isBlocked(key: string, now = Date.now()): boolean {
    const entry = this.failures.get(key);
    if (!entry) return false;
    if (entry.resetAt <= now) {
      this.failures.delete(key);
      return false;
    }
    return entry.count >= this.max;
  }

  fail(key: string, now = Date.now()): void {
    const entry = this.failures.get(key);
    if (!entry || entry.resetAt <= now) {
      this.failures.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    entry.count += 1;
  }

  reset(key: string): void {
    this.failures.delete(key);
  }
}

export function createApp(deps: {
  config: AppConfig;
  db: AppDb;
  tracking: TrackingService;
  mailer: UpstreamMailer;
  mailAdmin: MailAdminDriver;
}) {
  const app = new Hono();
  const isSecureCookie = deps.config.appUrl.startsWith("https://");
  const authLimiter = new FailureLimiter();
  // Client IPs come from proxy headers and can be spoofed, so also cap failures per account.
  const accountLimiter = new FailureLimiter(30);
  const tooManyAttempts = { error: "Too many failed attempts. Try again in 15 minutes." };

  app.get("/health", (c) =>
    c.json({
      ok: true,
      service: "mailtrace",
      smtpRelayEnabled: deps.config.smtpRelay.enabled,
      smtpUpstreamConfigured: deps.mailer.isConfigured(),
      mailAdminConfigured: deps.mailAdmin.isConfigured(),
    }),
  );

  // =========================================================================
  // PUBLIC TRACKING ENDPOINTS (Open Pixel & Click Redirect)
  // =========================================================================
  app.get("/t/o/:token", (c) => {
    const rawToken = c.req.param("token").replace(/\.gif$/i, "");
    const ua = c.req.header("user-agent") || "";
    const ip = getClientIp(c.req.raw.headers);

    try {
      deps.tracking.recordOpen(rawToken, ua, ip);
    } catch {
      // Never break image rendering in email clients
    }

    return new Response(TRANSPARENT_GIF, {
      status: 200,
      headers: {
        "Content-Type": "image/gif",
        "Content-Length": String(TRANSPARENT_GIF.length),
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
        Pragma: "no-cache",
        Expires: "0",
      },
    });
  });

  app.get("/t/c/:token", (c) => {
    const token = c.req.param("token");
    const ua = c.req.header("user-agent") || "";
    const ip = getClientIp(c.req.raw.headers);

    const targetUrl = deps.tracking.recordClick(token, ua, ip);
    if (!targetUrl) {
      return c.text("Tracking link not found", 404);
    }

    return c.redirect(targetUrl, 302);
  });

  // =========================================================================
  // PUBLIC PROJECT API (/api/v1/*) - Bearer API Key
  // =========================================================================
  app.post("/api/v1/webhooks/:provider", async (c) => {
    const provider = c.req.param("provider");
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    const parsed = parseProviderWebhook(provider, body);
    if (!parsed) {
      return c.json({ ignored: true }, 200);
    }

    const matched = deps.tracking.recordProviderEvent(parsed);
    return c.json({ ok: true, matched });
  });

  const requireApiKey = (authHeader: string | undefined) => {
    if (!authHeader?.startsWith("Bearer ")) return null;
    return findProjectByApiKey(deps.db, authHeader.slice(7));
  };

  app.post("/api/v1/send", async (c) => {
    const project = requireApiKey(c.req.header("authorization"));
    if (!project) return c.json({ error: "Invalid or missing API key" }, 401);

    const parsed = SendEmailSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Validation failed", details: parsed.error.flatten() }, 422);
    }

    const data = parsed.data;
    const from = data.from || project.default_from || deps.config.smtpUpstream.defaultFrom;
    const recipients = Array.isArray(data.to) ? data.to : [data.to];
    const results: Array<{ to: string; messageId: string; status: string; simulated?: boolean; error?: string }> = [];

    for (const to of recipients) {
      const prepared = deps.tracking.prepareMessage({
        project,
        from,
        to,
        subject: data.subject,
        html: data.html,
        text: data.text,
        source: "api",
        tags: data.tags,
        metadata: data.metadata,
        trackOpens: data.trackOpens,
        trackClicks: data.trackClicks,
      });

      try {
        const sent = await deps.mailer.send({
          from,
          to,
          subject: data.subject,
          html: prepared.html,
          text: data.text,
          replyTo: data.replyTo,
          headers: { "X-Mailtrace-ID": prepared.messageId },
        });
        deps.tracking.markSent(prepared.messageId, sent.messageId);
        results.push({ to, messageId: prepared.messageId, status: "sent", simulated: sent.simulated });
      } catch (err) {
        const error = err instanceof Error ? err.message : "Delivery failed";
        deps.tracking.markFailed(prepared.messageId, error);
        results.push({ to, messageId: prepared.messageId, status: "failed", error });
      }
    }

    return c.json({
      ok: results.every((r) => r.status === "sent"),
      results,
    });
  });

  app.post("/api/v1/track/prepare", async (c) => {
    const project = requireApiKey(c.req.header("authorization"));
    if (!project) return c.json({ error: "Invalid or missing API key" }, 401);

    const parsed = PrepareTrackingSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Validation failed", details: parsed.error.flatten() }, 422);
    }

    const data = parsed.data;
    const prepared = deps.tracking.prepareMessage({
      project,
      from: data.from || project.default_from || deps.config.smtpUpstream.defaultFrom,
      to: data.to,
      subject: data.subject,
      html: data.html,
      source: "prepare",
      tags: data.tags,
      metadata: data.metadata,
      trackOpens: data.trackOpens,
      trackClicks: data.trackClicks,
    });

    return c.json({
      messageId: prepared.messageId,
      trackingToken: prepared.trackingToken,
      pixelUrl: prepared.pixelUrl,
      linksTracked: prepared.linksCount,
      html: prepared.html,
    });
  });

  app.get("/api/v1/messages", (c) => {
    const project = requireApiKey(c.req.header("authorization"));
    if (!project) return c.json({ error: "Invalid or missing API key" }, 401);

    const limit = Math.min(Number(c.req.query("limit") || 50), 200);
    const messages = deps.db
      .query("SELECT * FROM messages WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(project.id, limit);
    return c.json({ messages });
  });

  app.get("/api/v1/messages/:id", (c) => {
    const project = requireApiKey(c.req.header("authorization"));
    if (!project) return c.json({ error: "Invalid or missing API key" }, 401);

    const message = deps.db
      .query("SELECT * FROM messages WHERE id = ? AND project_id = ?")
      .get(c.req.param("id"), project.id);
    if (!message) return c.json({ error: "Message not found" }, 404);

    const events = deps.db
      .query("SELECT * FROM tracking_events WHERE message_id = ? ORDER BY created_at DESC")
      .all(c.req.param("id"));
    const links = deps.db
      .query("SELECT * FROM tracking_links WHERE message_id = ? ORDER BY click_count DESC")
      .all(c.req.param("id"));

    return c.json({ message, events, links });
  });

  // =========================================================================
  // ADMIN AUTH ROUTES
  // =========================================================================
  app.get("/api/admin/auth/status", (c) => {
    const needsSetup = !hasAnyAdmin(deps.db);
    const admin = getAdminBySession(deps.db, getCookie(c, SESSION_COOKIE));
    return c.json({
      needsSetup,
      authenticated: Boolean(admin),
      admin,
      features: {
        mailAdminConfigured: deps.mailAdmin.isConfigured(),
        mailAdminDriver: deps.mailAdmin.driverName,
        webmailSsoConfigured: Boolean(deps.config.webmail.url && deps.config.webmail.ssoSecret),
        require2fa: deps.config.require2fa,
        smtpRelayEnabled: deps.config.smtpRelay.enabled,
        smtpRelayPort: deps.config.smtpRelay.port,
        smtpUpstreamConfigured: deps.mailer.isConfigured(),
        trackingUrl: deps.config.trackingUrl,
        appUrl: deps.config.appUrl,
      },
    });
  });

  app.post("/api/admin/auth/setup", async (c) => {
    if (hasAnyAdmin(deps.db)) {
      return c.json({ error: "Admin account already exists" }, 409);
    }

    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(8).max(128),
        name: z.string().max(100).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));

    if (!body.success) {
      return c.json({ error: "Provide a valid email and password (min 8 chars)." }, 422);
    }

    const admin = await createAdmin(deps.db, body.data.email, body.data.password, body.data.name);
    const token = createSession(deps.db, admin.id);
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      secure: isSecureCookie,
      path: "/",
      maxAge: 60 * 60 * 24 * 14,
    });

    return c.json({ admin });
  });

  app.post("/api/admin/auth/login", async (c) => {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(1),
        totpCode: z.string().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));

    if (!body.success) {
      return c.json({ error: "Invalid credentials" }, 401);
    }

    const accountKey = `login:${body.data.email.trim().toLowerCase()}`;
    const limiterKey = `${accountKey}:${getClientIp(c.req.raw.headers)}`;
    if (authLimiter.isBlocked(limiterKey) || accountLimiter.isBlocked(accountKey)) {
      return c.json(tooManyAttempts, 429);
    }

    const admin = await verifyAdminCredentials(deps.db, body.data.email, body.data.password);
    if (!admin) {
      authLimiter.fail(limiterKey);
      accountLimiter.fail(accountKey);
      return c.json({ error: "Invalid email or password" }, 401);
    }

    if (admin.totp_enabled) {
      const code = (body.data.totpCode || "").trim();
      if (!code) {
        return c.json({ requiresTotp: true }, 200);
      }
      const validTotp = verifyTotpCode(admin.totp_secret, code);
      const validRecovery = !validTotp && consumeRecoveryCode(deps.db, admin.id, code);
      if (!validTotp && !validRecovery) {
        authLimiter.fail(limiterKey);
        accountLimiter.fail(accountKey);
        return c.json({ error: "Invalid 2FA code or recovery code", requiresTotp: true }, 401);
      }
    }

    authLimiter.reset(limiterKey);
    const token = createSession(deps.db, admin.id);
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      secure: isSecureCookie,
      path: "/",
      maxAge: 60 * 60 * 24 * 14,
    });

    return c.json({
      admin: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        totp_enabled: admin.totp_enabled,
        created_at: admin.created_at,
      },
    });
  });

  app.post("/api/admin/auth/totp/init", async (c) => {
    const admin = getAdminBySession(deps.db, getCookie(c, SESSION_COOKIE));
    if (!admin) return c.json({ error: "Unauthorized" }, 401);
    if (admin.totp_enabled) return c.json({ error: "2FA is already enabled" }, 409);

    const secret = generateTotpSecret();
    setPendingTotpSecret(deps.db, admin.id, secret);
    const otpauthUri = buildOtpAuthUri(admin.email, secret, "Mailtrace");
    const qrSvg = await QRCode.toString(otpauthUri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    return c.json({ secret, otpauthUri, qrSvg });
  });

  app.post("/api/admin/auth/totp/verify", async (c) => {
    const admin = getAdminBySession(deps.db, getCookie(c, SESSION_COOKIE));
    if (!admin) return c.json({ error: "Unauthorized" }, 401);

    const body = z.object({ code: z.string().min(6).max(12) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Enter the 6-digit code from your authenticator app." }, 422);

    const state = getAdminTotpState(deps.db, admin.id);
    if (!state || !state.totp_secret) {
      return c.json({ error: "Start 2FA setup first." }, 400);
    }
    const totpKey = `totp-setup:${admin.id}`;
    if (authLimiter.isBlocked(totpKey)) {
      return c.json(tooManyAttempts, 429);
    }
    if (!verifyTotpCode(state.totp_secret, body.data.code)) {
      authLimiter.fail(totpKey);
      return c.json({ error: "Invalid 6-digit authenticator code." }, 422);
    }
    authLimiter.reset(totpKey);

    const recoveryCodes = generateRecoveryCodes(8);
    enableAdminTotp(deps.db, admin.id, recoveryCodes);
    return c.json({ ok: true, recoveryCodes });
  });

  app.post("/api/admin/auth/password", async (c) => {
    const sessionToken = getCookie(c, SESSION_COOKIE);
    const admin = getAdminBySession(deps.db, sessionToken);
    if (!admin || !sessionToken) return c.json({ error: "Unauthorized" }, 401);

    const body = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(12).max(128),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "The new password must have at least 12 characters." }, 422);
    }
    if (body.data.newPassword === body.data.currentPassword) {
      return c.json({ error: "The new password must be different from the current one." }, 422);
    }

    const limiterKey = `password:${admin.id}`;
    if (authLimiter.isBlocked(limiterKey)) {
      return c.json(tooManyAttempts, 429);
    }
    const changed = await changeAdminPassword(
      deps.db,
      admin.id,
      body.data.currentPassword,
      body.data.newPassword,
      sessionToken,
    );
    if (!changed) {
      authLimiter.fail(limiterKey);
      return c.json({ error: "The current password is wrong." }, 422);
    }
    authLimiter.reset(limiterKey);
    console.log(`[mailtrace] password changed for ${admin.email} from ${getClientIp(c.req.raw.headers)}`);
    return c.json({ ok: true });
  });

  app.post("/api/admin/auth/logout", (c) => {
    revokeSession(deps.db, getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  // =========================================================================
  // ADMIN PROTECTED ROUTES
  // =========================================================================
  app.use("/api/admin/*", async (c, next) => {
    if (c.req.path.startsWith("/api/admin/auth/")) {
      return next();
    }
    const admin = getAdminBySession(deps.db, getCookie(c, SESSION_COOKIE));
    if (!admin) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    if (deps.config.require2fa && !admin.totp_enabled) {
      return c.json({ error: "Set up 2FA (TOTP) before using the dashboard.", totpRequired: true }, 403);
    }
    return next();
  });

  app.get("/api/admin/overview", (c) => {
    const projectId = c.req.query("projectId") || undefined;
    const days = Math.min(Math.max(Number(c.req.query("days") || 14), 1), 90);
    return c.json(deps.tracking.getOverviewStats(projectId, days));
  });

  app.get("/api/admin/projects", (c) => {
    const projects = deps.db
      .query(
        `SELECT p.id, p.name, p.slug, p.api_key_prefix, p.track_opens, p.track_clicks,
                p.default_from, p.webhook_url, p.created_at,
                (SELECT COUNT(*) FROM messages m WHERE m.project_id = p.id) as message_count,
                (SELECT COUNT(*) FROM messages m WHERE m.project_id = p.id AND m.open_count > 0) as opened_count
         FROM projects p ORDER BY p.created_at DESC`,
      )
      .all();
    return c.json({ projects });
  });

  app.post("/api/admin/projects", async (c) => {
    const parsed = CreateProjectSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Validation failed", details: parsed.error.flatten() }, 422);
    }

    const data = parsed.data;
    const id = randomUUID();
    const slug = (data.slug || slugify(data.name)).toLowerCase();
    const { rawKey, prefix, hash } = generateApiKey();

    try {
      deps.db
        .query(
          `INSERT INTO projects (
            id, name, slug, api_key_prefix, api_key_hash, track_opens, track_clicks, default_from, webhook_url, webhook_secret
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          data.name.trim(),
          slug,
          prefix,
          hash,
          data.trackOpens === false ? 0 : 1,
          data.trackClicks === false ? 0 : 1,
          data.defaultFrom || "",
          data.webhookUrl || "",
          data.webhookSecret || "",
        );
    } catch {
      return c.json({ error: `Project slug '${slug}' already exists.` }, 409);
    }

    const project = deps.db
      .query(
        "SELECT id, name, slug, api_key_prefix, track_opens, track_clicks, default_from, webhook_url, created_at FROM projects WHERE id = ?",
      )
      .get(id);

    return c.json({ project, apiKey: rawKey }, 201);
  });

  app.post("/api/admin/projects/:id/rotate-key", (c) => {
    const id = c.req.param("id");
    const { rawKey, prefix, hash } = generateApiKey();
    const result = deps.db
      .query("UPDATE projects SET api_key_prefix = ?, api_key_hash = ? WHERE id = ?")
      .run(prefix, hash, id);
    if (result.changes === 0) return c.json({ error: "Project not found" }, 404);
    return c.json({ apiKey: rawKey, apiKeyPrefix: prefix });
  });

  app.delete("/api/admin/projects/:id", (c) => {
    const result = deps.db.query("DELETE FROM projects WHERE id = ?").run(c.req.param("id"));
    if (result.changes === 0) return c.json({ error: "Project not found" }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/admin/projects/:id/test-send", async (c) => {
    const project = deps.db
      .query<import("./auth").ProjectRow, [string]>("SELECT * FROM projects WHERE id = ?")
      .get(c.req.param("id"));
    if (!project) return c.json({ error: "Project not found" }, 404);

    const body = z
      .object({
        to: z.string().email(),
        subject: z.string().min(1).max(200).default("Mailtrace Test Email"),
        html: z
          .string()
          .default(
            '<h2>Mailtrace Tracking Test</h2><p>This email tests open and click tracking.</p><p><a href="https://github.com">Test tracked link</a></p>',
          ),
      })
      .safeParse(await c.req.json().catch(() => null));

    if (!body.success) return c.json({ error: "Invalid test email payload" }, 422);

    const from = project.default_from || deps.config.smtpUpstream.defaultFrom;
    const prepared = deps.tracking.prepareMessage({
      project,
      from,
      to: body.data.to,
      subject: body.data.subject,
      html: body.data.html,
      source: "api",
      tags: ["test"],
    });

    try {
      const sent = await deps.mailer.send({
        from,
        to: body.data.to,
        subject: body.data.subject,
        html: prepared.html,
        headers: { "X-Mailtrace-ID": prepared.messageId },
      });
      deps.tracking.markSent(prepared.messageId, sent.messageId);
      return c.json({
        ok: true,
        messageId: prepared.messageId,
        pixelUrl: prepared.pixelUrl,
        simulated: sent.simulated,
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : "Delivery failed";
      deps.tracking.markFailed(prepared.messageId, error);
      return c.json({ error }, 502);
    }
  });

  app.get("/api/admin/messages", (c) => {
    const projectId = c.req.query("projectId") || "";
    const status = c.req.query("status") || "";
    const search = (c.req.query("q") || "").trim();
    const limit = Math.min(Number(c.req.query("limit") || 50), 200);
    const offset = Math.max(Number(c.req.query("offset") || 0), 0);

    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (projectId) {
      conditions.push("m.project_id = ?");
      params.push(projectId);
    }
    if (status) {
      conditions.push("m.status = ?");
      params.push(status);
    }
    if (search) {
      conditions.push("(m.to_email LIKE ? OR m.from_email LIKE ? OR m.subject LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const messages = deps.db
      .query(
        `SELECT m.*, p.name as project_name, p.slug as project_slug
         FROM messages m
         JOIN projects p ON p.id = m.project_id
         ${where}
         ORDER BY m.created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    const countRow = deps.db
      .query<{ total: number }, (string | number)[]>(`SELECT COUNT(*) as total FROM messages m ${where}`)
      .get(...params);

    return c.json({ messages, total: countRow?.total ?? 0 });
  });

  app.get("/api/admin/messages/:id", (c) => {
    const id = c.req.param("id");
    const message = deps.db
      .query(
        `SELECT m.*, p.name as project_name, p.slug as project_slug
         FROM messages m
         JOIN projects p ON p.id = m.project_id
         WHERE m.id = ?`,
      )
      .get(id);
    if (!message) return c.json({ error: "Message not found" }, 404);

    const events = deps.db
      .query("SELECT * FROM tracking_events WHERE message_id = ? ORDER BY created_at DESC")
      .all(id);
    const links = deps.db
      .query("SELECT * FROM tracking_links WHERE message_id = ? ORDER BY click_count DESC")
      .all(id);

    return c.json({ message, events, links });
  });

  // =========================================================================
  // MAIL SERVER ADMIN ROUTES (/api/admin/mail/*)
  // =========================================================================
  app.get("/api/admin/mail/domains", async (c) => {
    if (!deps.mailAdmin.isConfigured()) {
      return c.json({ configured: false, domains: [] });
    }
    try {
      const domains = await deps.mailAdmin.listDomains();
      return c.json({ configured: true, domains });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to load domains" }, 500);
    }
  });

  app.put("/api/admin/mail/domains/:domain/catch-all", async (c) => {
    const body = z.object({ targets: z.array(z.string()) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Invalid targets" }, 422);
    try {
      await deps.mailAdmin.setCatchAll(c.req.param("domain"), body.data.targets);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to save catch-all" }, 422);
    }
  });

  app.get("/api/admin/mail/mailboxes", async (c) => {
    if (!deps.mailAdmin.isConfigured()) {
      return c.json({ configured: false, mailboxes: [] });
    }
    try {
      const mailboxes = await deps.mailAdmin.listMailboxes(c.req.query("domain") || undefined);
      return c.json({ configured: true, mailboxes });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to load mailboxes" }, 500);
    }
  });

  app.post("/api/admin/mail/mailboxes", async (c) => {
    const body = z
      .object({
        local: z.string().min(1),
        domain: z.string().min(1),
        password: z.string().min(10),
        name: z.string().optional(),
        quotaMb: z.number().int().min(0).nullable().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Validation failed", details: body.error.flatten() }, 422);

    try {
      const mailbox = await deps.mailAdmin.createMailbox(body.data);
      return c.json({ mailbox }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to create mailbox" }, 422);
    }
  });

  app.patch("/api/admin/mail/mailboxes/:username", async (c) => {
    const body = z
      .object({
        name: z.string().optional(),
        quotaMb: z.number().int().min(0).optional(),
        active: z.boolean().optional(),
        password: z.string().min(10).optional(),
        forwardings: z.array(z.string()).optional(),
        keepCopy: z.boolean().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Validation failed" }, 422);

    try {
      await deps.mailAdmin.updateMailbox(decodeURIComponent(c.req.param("username")), body.data);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to update mailbox" }, 422);
    }
  });

  app.delete("/api/admin/mail/mailboxes/:username", async (c) => {
    const admin = getAdminBySession(deps.db, getCookie(c, SESSION_COOKIE));
    try {
      await deps.mailAdmin.deleteMailbox(decodeURIComponent(c.req.param("username")), admin?.email || "mailtrace");
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to delete mailbox" }, 422);
    }
  });

  app.get("/api/admin/mail/webmail/:mailbox", async (c) => {
    const admin = getAdminBySession(deps.db, getCookie(c, SESSION_COOKIE));
    if (!admin?.totp_enabled) {
      return c.json({ error: "Enable 2FA (TOTP) in your account before using Webmail SSO." }, 403);
    }

    const mailbox = decodeURIComponent(c.req.param("mailbox")).trim().toLowerCase();
    try {
      const active = await deps.mailAdmin.isMailboxActive(mailbox);
      if (!active) return c.json({ error: "Mailbox not found or disabled" }, 404);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to verify mailbox" }, 500);
    }

    const url = deps.mailAdmin.createWebmailSsoUrl(mailbox);
    if (!url) return c.json({ error: "Webmail SSO is not configured" }, 404);

    console.log(`[mailtrace] webmail SSO login as ${mailbox} by ${admin.email} from ${getClientIp(c.req.raw.headers)}`);
    return c.redirect(url, 302);
  });

  app.get("/api/admin/mail/aliases", async (c) => {
    if (!deps.mailAdmin.isConfigured()) {
      return c.json({ configured: false, aliases: [] });
    }
    try {
      const aliases = await deps.mailAdmin.listAliases(c.req.query("domain") || undefined);
      return c.json({ configured: true, aliases });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to load aliases" }, 500);
    }
  });

  app.post("/api/admin/mail/aliases", async (c) => {
    const body = z
      .object({
        local: z.string().min(1),
        domain: z.string().min(1),
        targets: z.array(z.string().email()).min(1),
        name: z.string().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Validation failed" }, 422);

    try {
      const alias = await deps.mailAdmin.createAlias(body.data);
      return c.json({ alias }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to create alias" }, 422);
    }
  });

  app.patch("/api/admin/mail/aliases/:address", async (c) => {
    const body = z
      .object({
        targets: z.array(z.string().email()).min(1),
        name: z.string().optional(),
        active: z.boolean(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Validation failed" }, 422);

    try {
      await deps.mailAdmin.updateAlias(decodeURIComponent(c.req.param("address")), body.data);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to update alias" }, 422);
    }
  });

  app.delete("/api/admin/mail/aliases/:address", async (c) => {
    try {
      await deps.mailAdmin.deleteAlias(decodeURIComponent(c.req.param("address")));
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to delete alias" }, 422);
    }
  });

  // =========================================================================
  // STATIC FRONTEND (built into dist/web)
  // =========================================================================
  const webDistDir = join(process.cwd(), "dist", "web");
  if (existsSync(webDistDir)) {
    app.use("/assets/*", serveStatic({ root: "./dist/web" }));
    app.use("/logo.jpg", serveStatic({ root: "./dist/web" }));
    app.get("*", async (c) => {
      const indexFile = Bun.file(join(webDistDir, "index.html"));
      if (await indexFile.exists()) {
        return new Response(indexFile, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      return c.text("Frontend not built. Run `bun run build:web`.", 404);
    });
  }

  return app;
}
