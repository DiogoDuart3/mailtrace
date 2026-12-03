import { createAdmin, hasAnyAdmin } from "./auth";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { createDatabase } from "./db";
import { IRedMailDriver } from "./mailadmin/iredmail";
import { UpstreamMailer } from "./relay/mailer";
import { startSmtpRelay } from "./relay/smtp-server";
import { TrackingService } from "./tracking/service";

const config = loadConfig();
const db = createDatabase(config.databasePath);

if (!hasAnyAdmin(db) && config.adminEmail && config.adminPassword) {
  await createAdmin(db, config.adminEmail, config.adminPassword, "Admin");
  console.log(`[mailtrace] Initial admin created: ${config.adminEmail}`);
}

const tracking = new TrackingService(db, config);
const mailer = new UpstreamMailer(config);
const mailAdmin = new IRedMailDriver(config);

const app = createApp({ config, db, tracking, mailer, mailAdmin });

const smtpServer = config.smtpRelay.enabled
  ? startSmtpRelay({ config, db, tracking, mailer })
  : null;

const httpServer = Bun.serve({
  port: config.port,
  hostname: config.host,
  fetch: app.fetch,
});

console.log(`[mailtrace] HTTP server running at http://${config.host}:${httpServer.port}`);
console.log(
  `[mailtrace] Tracking URL: ${config.trackingUrl} | Upstream SMTP: ${mailer.isConfigured() ? config.smtpUpstream.host : "dry-run"} | Mail Admin: ${mailAdmin.isConfigured() ? mailAdmin.driverName : "disabled"}`,
);

process.on("SIGINT", async () => {
  smtpServer?.close();
  httpServer.stop();
  await mailAdmin.close();
  db.close();
  process.exit(0);
});
