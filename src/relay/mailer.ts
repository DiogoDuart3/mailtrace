import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import type { AppConfig } from "../config";

export interface SendEmailPayload {
  from: string;
  to: string;
  subject: string;
  html?: string;
  text?: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

export interface SendEmailResult {
  messageId: string;
  simulated: boolean;
}

export class UpstreamMailer {
  private transporter: Transporter | null = null;

  constructor(private readonly config: AppConfig) {
    if (config.smtpUpstream.host) {
      this.transporter = nodemailer.createTransport({
        host: config.smtpUpstream.host,
        port: config.smtpUpstream.port,
        secure: config.smtpUpstream.secure,
        auth:
          config.smtpUpstream.user && config.smtpUpstream.pass
            ? {
                user: config.smtpUpstream.user,
                pass: config.smtpUpstream.pass,
              }
            : undefined,
      });
    }
  }

  isConfigured(): boolean {
    return this.transporter !== null;
  }

  async send(payload: SendEmailPayload): Promise<SendEmailResult> {
    if (!this.transporter) {
      // Dry-run mode when no upstream SMTP is configured (useful for local dev/testing)
      return {
        messageId: `<dry-run-${crypto.randomUUID()}@mailtrace.local>`,
        simulated: true,
      };
    }

    const info = await this.transporter.sendMail({
      from: payload.from,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      replyTo: payload.replyTo,
      headers: payload.headers,
    });

    return {
      messageId: info.messageId || "",
      simulated: false,
    };
  }
}
