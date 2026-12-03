import { randomBytes } from "node:crypto";

export interface AppConfig {
  port: number;
  host: string;
  appUrl: string;
  trackingUrl: string;
  appSecret: string;
  databasePath: string;
  adminEmail: string;
  adminPassword: string;
  require2fa: boolean;
  smtpUpstream: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    defaultFrom: string;
  };
  smtpRelay: {
    enabled: boolean;
    port: number;
    host: string;
  };
  vmail: {
    host: string;
    port: number;
    database: string;
    username: string;
    password: string;
  };
  webmail: {
    url: string;
    ssoSecret: string;
  };
  webhooks: {
    resendSecret: string;
    cloudflareSecret: string;
  };
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const appUrl = trimTrailingSlash(env.APP_URL || "http://localhost:3000");
  const trackingUrl = trimTrailingSlash(env.TRACKING_URL || appUrl);

  return {
    port: Number(env.PORT || 3000),
    host: env.HOST || "0.0.0.0",
    appUrl,
    trackingUrl,
    appSecret: env.APP_SECRET || randomBytes(32).toString("hex"),
    databasePath: env.DATABASE_PATH || "./data/mailtrace.sqlite",
    adminEmail: (env.ADMIN_EMAIL || "").trim().toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || "",
    require2fa: parseBool(env.REQUIRE_2FA, true),
    smtpUpstream: {
      host: env.SMTP_UPSTREAM_HOST || "",
      port: Number(env.SMTP_UPSTREAM_PORT || 587),
      secure: parseBool(env.SMTP_UPSTREAM_SECURE, false),
      user: env.SMTP_UPSTREAM_USER || "",
      pass: env.SMTP_UPSTREAM_PASS || "",
      defaultFrom: env.SMTP_DEFAULT_FROM || "noreply@example.com",
    },
    smtpRelay: {
      enabled: parseBool(env.SMTP_RELAY_ENABLED, false),
      port: Number(env.SMTP_RELAY_PORT || 2525),
      host: env.SMTP_RELAY_HOST || "0.0.0.0",
    },
    vmail: {
      host: env.VMAIL_DB_HOST || "",
      port: Number(env.VMAIL_DB_PORT || 5432),
      database: env.VMAIL_DB_DATABASE || "vmail",
      username: env.VMAIL_DB_USERNAME || "mailpanel",
      password: env.VMAIL_DB_PASSWORD || "",
    },
    webmail: {
      url: trimTrailingSlash(env.WEBMAIL_URL || ""),
      ssoSecret: env.WEBMAIL_SSO_SECRET || "",
    },
    webhooks: {
      resendSecret: env.RESEND_WEBHOOK_SECRET || "",
      cloudflareSecret: env.CLOUDFLARE_WEBHOOK_SECRET || "",
    },
  };
}
