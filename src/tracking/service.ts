import { createHmac, randomUUID } from "node:crypto";
import type { ProjectRow } from "../auth";
import { hashIp } from "../auth";
import type { AppConfig } from "../config";
import type { AppDb } from "../db";
import { generateTrackingToken, isSafeHttpUrl, rewriteHtmlForTracking } from "./rewriter";
import { classifyUserAgent } from "./ua";

export interface PrepareMessageInput {
  project: ProjectRow;
  from: string;
  to: string;
  subject: string;
  html?: string;
  text?: string;
  source?: "api" | "smtp" | "prepare";
  tags?: string[];
  metadata?: Record<string, unknown>;
  trackOpens?: boolean;
  trackClicks?: boolean;
}

export interface PreparedMessage {
  messageId: string;
  trackingToken: string;
  html: string | undefined;
  pixelUrl: string | null;
  linksCount: number;
}

export class TrackingService {
  constructor(
    private readonly db: AppDb,
    private readonly config: AppConfig,
  ) {}

  prepareMessage(input: PrepareMessageInput): PreparedMessage {
    const messageId = randomUUID();
    const trackingToken = generateTrackingToken(18);
    const trackOpens = input.trackOpens ?? Boolean(input.project.track_opens);
    const trackClicks = input.trackClicks ?? Boolean(input.project.track_clicks);

    let trackedHtml = input.html;
    let pixelUrl: string | null = null;
    let links: Array<{ token: string; originalUrl: string }> = [];

    if (input.html) {
      const rewritten = rewriteHtmlForTracking({
        html: input.html,
        trackingBaseUrl: this.config.trackingUrl,
        openToken: trackingToken,
        trackOpens,
        trackClicks,
      });
      trackedHtml = rewritten.html;
      pixelUrl = rewritten.pixelUrl;
      links = rewritten.links;
    } else if (trackOpens) {
      pixelUrl = `${this.config.trackingUrl}/t/o/${trackingToken}.gif`;
    }

    const tx = this.db.transaction(() => {
      this.db
        .query(
          `INSERT INTO messages (
            id, project_id, tracking_token, from_email, to_email, subject, status, source, tags, metadata
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          messageId,
          input.project.id,
          trackingToken,
          input.from.trim().toLowerCase(),
          input.to.trim().toLowerCase(),
          input.subject || "",
          input.source === "prepare" ? "sent" : "queued",
          input.source || "api",
          JSON.stringify(input.tags ?? []),
          JSON.stringify(input.metadata ?? {}),
        );

      const insertLink = this.db.query(
        "INSERT INTO tracking_links (token, message_id, original_url) VALUES (?, ?, ?)",
      );
      for (const link of links) {
        insertLink.run(link.token, messageId, link.originalUrl);
      }
    });

    tx();

    return {
      messageId,
      trackingToken,
      html: trackedHtml,
      pixelUrl,
      linksCount: links.length,
    };
  }

  markSent(messageId: string, externalId = ""): void {
    const now = new Date().toISOString();
    const msg = this.db
      .query<{ project_id: string; to_email: string; subject: string }, [string]>(
        "SELECT project_id, to_email, subject FROM messages WHERE id = ?",
      )
      .get(messageId);
    if (!msg) return;

    this.db
      .query("UPDATE messages SET status = 'sent', external_id = ?, sent_at = ? WHERE id = ?")
      .run(externalId, now, messageId);

    this.insertEvent({
      messageId,
      projectId: msg.project_id,
      type: "sent",
      rawPayload: { externalId },
    });

    void this.dispatchProjectWebhook(msg.project_id, {
      event: "email.sent",
      messageId,
      to: msg.to_email,
      subject: msg.subject,
      externalId,
      timestamp: now,
    });
  }

  markFailed(messageId: string, errorMessage: string): void {
    const msg = this.db
      .query<{ project_id: string; to_email: string; subject: string }, [string]>(
        "SELECT project_id, to_email, subject FROM messages WHERE id = ?",
      )
      .get(messageId);
    if (!msg) return;

    this.db
      .query("UPDATE messages SET status = 'failed', error_message = ? WHERE id = ?")
      .run(errorMessage.slice(0, 1000), messageId);

    this.insertEvent({
      messageId,
      projectId: msg.project_id,
      type: "failed",
      rawPayload: { error: errorMessage },
    });
  }

  recordOpen(trackingToken: string, userAgent: string, ip: string): boolean {
    const msg = this.db
      .query<{ id: string; project_id: string; to_email: string; subject: string; status: string; first_opened_at: string | null }, [string]>(
        "SELECT id, project_id, to_email, subject, status, first_opened_at FROM messages WHERE tracking_token = ?",
      )
      .get(trackingToken);

    if (!msg) return false;

    const ua = classifyUserAgent(userAgent);
    const ipHash = hashIp(ip, this.config.appSecret);
    const now = new Date().toISOString();

    const alreadyOpenedByIp = ipHash
      ? Boolean(
          this.db
            .query<{ id: string }, [string, string]>(
              "SELECT id FROM tracking_events WHERE message_id = ? AND type = 'opened' AND ip_hash = ? LIMIT 1",
            )
            .get(msg.id, ipHash),
        )
      : false;

    this.insertEvent({
      messageId: msg.id,
      projectId: msg.project_id,
      type: "opened",
      userAgent,
      ipHash,
      deviceType: ua.deviceType,
      isBot: ua.isBot,
      isProxy: ua.isProxy,
      proxyName: ua.proxyName,
    });

    // Advance status unless already clicked or bounced
    const nextStatus = ["clicked", "bounced"].includes(msg.status) ? msg.status : "opened";
    const uniqueIncrement = !alreadyOpenedByIp && !ua.isBot ? 1 : 0;

    this.db
      .query(
        `UPDATE messages
         SET open_count = open_count + 1,
             unique_open_count = unique_open_count + ?,
             first_opened_at = COALESCE(first_opened_at, ?),
             last_opened_at = ?,
             status = ?
         WHERE id = ?`,
      )
      .run(uniqueIncrement, now, now, nextStatus, msg.id);

    void this.dispatchProjectWebhook(msg.project_id, {
      event: "email.opened",
      messageId: msg.id,
      to: msg.to_email,
      subject: msg.subject,
      isFirstOpen: msg.first_opened_at === null,
      isBot: ua.isBot,
      isProxy: ua.isProxy,
      proxyName: ua.proxyName,
      deviceType: ua.deviceType,
      timestamp: now,
    });

    return true;
  }

  recordClick(linkToken: string, userAgent: string, ip: string): string | null {
    const link = this.db
      .query<{ token: string; message_id: string; original_url: string }, [string]>(
        "SELECT token, message_id, original_url FROM tracking_links WHERE token = ?",
      )
      .get(linkToken);

    if (!link || !isSafeHttpUrl(link.original_url)) return null;

    const msg = this.db
      .query<{ id: string; project_id: string; to_email: string; subject: string }, [string]>(
        "SELECT id, project_id, to_email, subject FROM messages WHERE id = ?",
      )
      .get(link.message_id);

    if (!msg) return link.original_url;

    const ua = classifyUserAgent(userAgent);
    const ipHash = hashIp(ip, this.config.appSecret);
    const now = new Date().toISOString();

    this.insertEvent({
      messageId: msg.id,
      projectId: msg.project_id,
      type: "clicked",
      url: link.original_url,
      userAgent,
      ipHash,
      deviceType: ua.deviceType,
      isBot: ua.isBot,
      isProxy: ua.isProxy,
      proxyName: ua.proxyName,
    });

    this.db.query("UPDATE tracking_links SET click_count = click_count + 1 WHERE token = ?").run(link.token);
    this.db
      .query(
        `UPDATE messages
         SET click_count = click_count + 1,
             first_clicked_at = COALESCE(first_clicked_at, ?),
             status = 'clicked'
         WHERE id = ?`,
      )
      .run(now, msg.id);

    void this.dispatchProjectWebhook(msg.project_id, {
      event: "email.clicked",
      messageId: msg.id,
      to: msg.to_email,
      subject: msg.subject,
      url: link.original_url,
      isBot: ua.isBot,
      deviceType: ua.deviceType,
      timestamp: now,
    });

    return link.original_url;
  }

  recordProviderEvent(params: {
    externalId?: string;
    messageId?: string;
    toEmail?: string;
    type: "delivered" | "bounced" | "complained" | "opened" | "clicked";
    url?: string;
    rawPayload?: unknown;
  }): boolean {
    let msg: { id: string; project_id: string; to_email: string; subject: string; status: string } | null = null;

    if (params.messageId) {
      msg =
        this.db
          .query<{ id: string; project_id: string; to_email: string; subject: string; status: string }, [string]>(
            "SELECT id, project_id, to_email, subject, status FROM messages WHERE id = ?",
          )
          .get(params.messageId) ?? null;
    }

    if (!msg && params.externalId) {
      msg =
        this.db
          .query<{ id: string; project_id: string; to_email: string; subject: string; status: string }, [string]>(
            "SELECT id, project_id, to_email, subject, status FROM messages WHERE external_id = ?",
          )
          .get(params.externalId) ?? null;
    }

    if (!msg && params.toEmail) {
      msg =
        this.db
          .query<{ id: string; project_id: string; to_email: string; subject: string; status: string }, [string]>(
            "SELECT id, project_id, to_email, subject, status FROM messages WHERE to_email = ? ORDER BY created_at DESC LIMIT 1",
          )
          .get(params.toEmail.trim().toLowerCase()) ?? null;
    }

    if (!msg) return false;

    const now = new Date().toISOString();
    this.insertEvent({
      messageId: msg.id,
      projectId: msg.project_id,
      type: params.type,
      url: params.url || "",
      rawPayload: params.rawPayload ?? {},
    });

    if (params.type === "delivered") {
      const nextStatus = ["opened", "clicked", "bounced"].includes(msg.status) ? msg.status : "delivered";
      this.db
        .query("UPDATE messages SET delivered_at = COALESCE(delivered_at, ?), status = ? WHERE id = ?")
        .run(now, nextStatus, msg.id);
    } else if (params.type === "bounced" || params.type === "complained") {
      this.db
        .query("UPDATE messages SET bounced_at = COALESCE(bounced_at, ?), status = ? WHERE id = ?")
        .run(now, params.type, msg.id);
    } else if (params.type === "opened") {
      const nextStatus = ["clicked", "bounced"].includes(msg.status) ? msg.status : "opened";
      this.db
        .query(
          "UPDATE messages SET open_count = open_count + 1, first_opened_at = COALESCE(first_opened_at, ?), last_opened_at = ?, status = ? WHERE id = ?",
        )
        .run(now, now, nextStatus, msg.id);
    } else if (params.type === "clicked") {
      this.db
        .query(
          "UPDATE messages SET click_count = click_count + 1, first_clicked_at = COALESCE(first_clicked_at, ?), status = 'clicked' WHERE id = ?",
        )
        .run(now, msg.id);
    }

    void this.dispatchProjectWebhook(msg.project_id, {
      event: `email.${params.type}`,
      messageId: msg.id,
      to: msg.to_email,
      subject: msg.subject,
      url: params.url,
      timestamp: now,
    });

    return true;
  }

  getOverviewStats(projectId?: string, days = 14) {
    const whereClause = projectId ? "WHERE project_id = ?" : "";
    const params = projectId ? [projectId] : [];

    const totals = this.db
      .query<
        {
          total: number;
          delivered: number;
          opened: number;
          clicked: number;
          bounced: number;
          failed: number;
          total_opens: number;
          total_clicks: number;
        },
        string[]
      >(
        `SELECT
          COUNT(*) as total,
          SUM(CASE WHEN delivered_at IS NOT NULL OR status IN ('delivered','opened','clicked') THEN 1 ELSE 0 END) as delivered,
          SUM(CASE WHEN open_count > 0 THEN 1 ELSE 0 END) as opened,
          SUM(CASE WHEN click_count > 0 THEN 1 ELSE 0 END) as clicked,
          SUM(CASE WHEN status IN ('bounced','complained') THEN 1 ELSE 0 END) as bounced,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
          COALESCE(SUM(open_count), 0) as total_opens,
          COALESCE(SUM(click_count), 0) as total_clicks
        FROM messages ${whereClause}`,
      )
      .get(...params)!;

    const since = new Date(Date.now() - days * 86400 * 1000).toISOString().slice(0, 10);
    const dailySql = projectId
      ? `SELECT substr(created_at, 1, 10) as day,
                COUNT(*) as sent,
                SUM(CASE WHEN open_count > 0 THEN 1 ELSE 0 END) as opened,
                SUM(CASE WHEN click_count > 0 THEN 1 ELSE 0 END) as clicked
         FROM messages
         WHERE project_id = ? AND substr(created_at, 1, 10) >= ?
         GROUP BY day ORDER BY day ASC`
      : `SELECT substr(created_at, 1, 10) as day,
                COUNT(*) as sent,
                SUM(CASE WHEN open_count > 0 THEN 1 ELSE 0 END) as opened,
                SUM(CASE WHEN click_count > 0 THEN 1 ELSE 0 END) as clicked
         FROM messages
         WHERE substr(created_at, 1, 10) >= ?
         GROUP BY day ORDER BY day ASC`;

    const daily = this.db
      .query<{ day: string; sent: number; opened: number; clicked: number }, string[]>(dailySql)
      .all(...(projectId ? [projectId, since] : [since]));

    const recentEventsSql = projectId
      ? `SELECT e.id, e.type, e.url, e.device_type, e.is_bot, e.is_proxy, e.proxy_name, e.created_at,
                m.to_email, m.subject, m.id as message_id, p.name as project_name
         FROM tracking_events e
         JOIN messages m ON m.id = e.message_id
         JOIN projects p ON p.id = e.project_id
         WHERE e.project_id = ?
         ORDER BY e.created_at DESC LIMIT 20`
      : `SELECT e.id, e.type, e.url, e.device_type, e.is_bot, e.is_proxy, e.proxy_name, e.created_at,
                m.to_email, m.subject, m.id as message_id, p.name as project_name
         FROM tracking_events e
         JOIN messages m ON m.id = e.message_id
         JOIN projects p ON p.id = e.project_id
         ORDER BY e.created_at DESC LIMIT 20`;

    const recentEvents = this.db.query(recentEventsSql).all(...params);

    const openRate = totals.total > 0 ? Number(((totals.opened / totals.total) * 100).toFixed(1)) : 0;
    const clickRate = totals.total > 0 ? Number(((totals.clicked / totals.total) * 100).toFixed(1)) : 0;

    return {
      totals: {
        ...totals,
        open_rate: openRate,
        click_rate: clickRate,
      },
      daily,
      recentEvents,
    };
  }

  private insertEvent(event: {
    messageId: string;
    projectId: string;
    type: string;
    url?: string;
    userAgent?: string;
    ipHash?: string;
    deviceType?: string;
    isBot?: boolean;
    isProxy?: boolean;
    proxyName?: string;
    rawPayload?: unknown;
  }): void {
    this.db
      .query(
        `INSERT INTO tracking_events (
          id, message_id, project_id, type, url, user_agent, ip_hash, device_type, is_bot, is_proxy, proxy_name, raw_payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        event.messageId,
        event.projectId,
        event.type,
        event.url || "",
        (event.userAgent || "").slice(0, 500),
        event.ipHash || "",
        event.deviceType || "",
        event.isBot ? 1 : 0,
        event.isProxy ? 1 : 0,
        event.proxyName || "",
        JSON.stringify(event.rawPayload ?? {}),
      );
  }

  private async dispatchProjectWebhook(projectId: string, payload: Record<string, unknown>): Promise<void> {
    const project = this.db
      .query<{ webhook_url: string; webhook_secret: string }, [string]>(
        "SELECT webhook_url, webhook_secret FROM projects WHERE id = ?",
      )
      .get(projectId);

    if (!project || !project.webhook_url || !isSafeHttpUrl(project.webhook_url)) return;

    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "Mailtrace-Webhook/0.1",
    };

    if (project.webhook_secret) {
      headers["X-Mailtrace-Signature"] = createHmac("sha256", project.webhook_secret)
        .update(body)
        .digest("hex");
    }

    try {
      await fetch(project.webhook_url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Non-fatal: tracking endpoints must never fail because a downstream webhook timed out
    }
  }
}
