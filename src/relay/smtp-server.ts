import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";
import type { ProjectRow } from "../auth";
import { findProjectByApiKey } from "../auth";
import type { AppConfig } from "../config";
import type { AppDb } from "../db";
import type { TrackingService } from "../tracking/service";
import type { UpstreamMailer } from "./mailer";

interface MailtraceSmtpSession {
  project?: ProjectRow;
}

export function startSmtpRelay(deps: {
  config: AppConfig;
  db: AppDb;
  tracking: TrackingService;
  mailer: UpstreamMailer;
}): SMTPServer {
  const server = new SMTPServer({
    name: "mailtrace-relay",
    authOptional: false,
    disabledCommands: ["STARTTLS"],
    onAuth(auth, session, callback) {
      // Accepts project API key either as password or username
      const candidate = auth.password || auth.username || "";
      const project = findProjectByApiKey(deps.db, candidate);
      if (!project) {
        return callback(new Error("Invalid Mailtrace project API key"));
      }
      (session as unknown as MailtraceSmtpSession).project = project;
      callback(null, { user: project.id });
    },
    onData(stream, session, callback) {
      const project = (session as unknown as MailtraceSmtpSession).project;
      if (!project) {
        return callback(new Error("Unauthenticated SMTP session"));
      }

      simpleParser(stream)
        .then(async (parsed) => {
          const from =
            parsed.from?.value?.[0]?.address ||
            (typeof session.envelope.mailFrom === "object" ? session.envelope.mailFrom.address : "") ||
            project.default_from ||
            deps.config.smtpUpstream.defaultFrom;

          const recipients = session.envelope.rcptTo
            .map((r) => r.address.trim().toLowerCase())
            .filter(Boolean);

          const html = typeof parsed.html === "string" ? parsed.html : undefined;
          const text = parsed.text || undefined;
          const subject = parsed.subject || "(no subject)";
          const replyTo = parsed.replyTo?.value?.[0]?.address;

          for (const to of recipients) {
            const prepared = deps.tracking.prepareMessage({
              project,
              from,
              to,
              subject,
              html,
              text,
              source: "smtp",
            });

            try {
              const sent = await deps.mailer.send({
                from,
                to,
                subject,
                html: prepared.html,
                text,
                replyTo,
                headers: { "X-Mailtrace-ID": prepared.messageId },
              });
              deps.tracking.markSent(prepared.messageId, sent.messageId);
            } catch (err) {
              const message = err instanceof Error ? err.message : "SMTP relay delivery failed";
              deps.tracking.markFailed(prepared.messageId, message);
              throw err;
            }
          }

          callback();
        })
        .catch((err) => {
          callback(err instanceof Error ? err : new Error("Failed to process SMTP message"));
        });
    },
  });

  server.listen(deps.config.smtpRelay.port, deps.config.smtpRelay.host, () => {
    console.log(
      `[mailtrace] SMTP relay listening on ${deps.config.smtpRelay.host}:${deps.config.smtpRelay.port}`,
    );
  });

  return server;
}
