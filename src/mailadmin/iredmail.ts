import { createHash, createHmac, randomBytes } from "node:crypto";
import postgres from "postgres";
import type { AppConfig } from "../config";
import type { AliasItem, MailAdminDriver, MailboxItem, MailDomain } from "./types";

const LOCAL_PART_RE = /^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function hashIredmailPassword(password: string): string {
  const salt = randomBytes(8);
  const digest = createHash("sha512").update(Buffer.concat([Buffer.from(password, "utf8"), salt])).digest();
  return `{SSHA512}${Buffer.concat([digest, salt]).toString("base64")}`;
}

export function generateWebmailSsoToken(mailbox: string, secret: string, ttlSeconds = 60): string {
  const payload = Buffer.from(
    JSON.stringify({
      u: mailbox.trim().toLowerCase(),
      n: randomBytes(16).toString("hex"),
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function parseDefaultQuotaMb(settings: string | null): number {
  if (!settings) return 1024;
  const match = settings.match(/default_user_quota:(\d+)/);
  return match ? Number(match[1]) : 1024;
}

export class IRedMailDriver implements MailAdminDriver {
  readonly driverName = "iredmail-postgres";
  private sql: ReturnType<typeof postgres> | null = null;

  constructor(private readonly config: AppConfig) {
    if (config.vmail.host) {
      this.sql = postgres({
        host: config.vmail.host,
        port: config.vmail.port,
        database: config.vmail.database,
        username: config.vmail.username,
        password: config.vmail.password,
        max: 5,
        idle_timeout: 20,
      });
    }
  }

  isConfigured(): boolean {
    return this.sql !== null;
  }

  private client(): ReturnType<typeof postgres> {
    if (!this.sql) {
      throw new Error("Mail server admin is not configured (set VMAIL_DB_HOST to enable iRedMail integration).");
    }
    return this.sql;
  }

  async listDomains(): Promise<MailDomain[]> {
    const sql = this.client();
    const domains = await sql<
      Array<{ domain: string; active: number; settings: string | null; mailbox_count: string; alias_count: string }>
    >`
      SELECT
        d.domain,
        d.active,
        d.settings,
        (SELECT COUNT(*) FROM mailbox m WHERE m.domain = d.domain)::text AS mailbox_count,
        (SELECT COUNT(*) FROM alias a WHERE a.domain = d.domain)::text AS alias_count
      FROM domain d
      ORDER BY d.domain ASC
    `;

    const catchAllRows = await sql<Array<{ address: string; forwarding: string }>>`
      SELECT address, forwarding FROM forwardings WHERE address NOT LIKE '%@%'
    `;
    const catchAllByDomain = new Map<string, string[]>();
    for (const row of catchAllRows) {
      const list = catchAllByDomain.get(row.address) ?? [];
      list.push(row.forwarding);
      catchAllByDomain.set(row.address, list);
    }

    return domains.map((d) => ({
      domain: d.domain,
      active: Boolean(d.active),
      defaultQuotaMb: parseDefaultQuotaMb(d.settings),
      mailboxCount: Number(d.mailbox_count),
      aliasCount: Number(d.alias_count),
      catchAll: catchAllByDomain.get(d.domain) ?? [],
    }));
  }

  async setCatchAll(domain: string, targets: string[]): Promise<void> {
    const sql = this.client();
    const cleanDomain = normalizeEmail(domain);
    const cleanTargets = [...new Set(targets.map(normalizeEmail).filter(Boolean))];
    for (const t of cleanTargets) {
      if (!EMAIL_RE.test(t)) throw new Error(`Invalid target email: ${t}`);
    }

    await sql.begin(async (tx) => {
      const q = tx as unknown as ReturnType<typeof postgres>;
      await q`DELETE FROM forwardings WHERE address = ${cleanDomain}`;
      for (const target of cleanTargets) {
        const destDomain = target.split("@")[1] || cleanDomain;
        await q`
          INSERT INTO forwardings (address, forwarding, domain, dest_domain, active)
          VALUES (${cleanDomain}, ${target}, ${cleanDomain}, ${destDomain}, 1)
        `;
      }
    });
  }

  async listMailboxes(domain?: string): Promise<MailboxItem[]> {
    const sql = this.client();
    const rows = domain
      ? await sql<
          Array<{
            username: string;
            name: string;
            domain: string;
            quota: number;
            active: number;
            created: string | null;
            used_bytes: string | null;
          }>
        >`
          SELECT m.username, m.name, m.domain, m.quota, m.active, m.created::text, u.bytes::text AS used_bytes
          FROM mailbox m
          LEFT JOIN used_quota u ON u.username = m.username
          WHERE m.domain = ${normalizeEmail(domain)}
          ORDER BY m.username ASC
        `
      : await sql<
          Array<{
            username: string;
            name: string;
            domain: string;
            quota: number;
            active: number;
            created: string | null;
            used_bytes: string | null;
          }>
        >`
          SELECT m.username, m.name, m.domain, m.quota, m.active, m.created::text, u.bytes::text AS used_bytes
          FROM mailbox m
          LEFT JOIN used_quota u ON u.username = m.username
          ORDER BY m.username ASC
        `;

    const fwdRows = await sql<Array<{ address: string; forwarding: string }>>`
      SELECT address, forwarding FROM forwardings WHERE is_forwarding = 1
    `;
    const fwdMap = new Map<string, string[]>();
    for (const row of fwdRows) {
      const list = fwdMap.get(row.address) ?? [];
      list.push(row.forwarding);
      fwdMap.set(row.address, list);
    }

    return rows.map((row) => {
      const allFwds = fwdMap.get(row.username) ?? [];
      const keepCopy = allFwds.includes(row.username);
      const externalFwds = allFwds.filter((f) => f !== row.username);
      return {
        username: row.username,
        name: row.name || "",
        domain: row.domain,
        quotaMb: Number(row.quota || 0),
        usedBytes: Number(row.used_bytes || 0),
        active: Boolean(row.active),
        forwardings: externalFwds,
        keepCopy,
        createdAt: row.created,
      };
    });
  }

  async createMailbox(input: {
    local: string;
    domain: string;
    password: string;
    name?: string;
    quotaMb?: number | null;
  }): Promise<MailboxItem> {
    const sql = this.client();
    const local = normalizeEmail(input.local);
    const domain = normalizeEmail(input.domain);

    if (!LOCAL_PART_RE.test(local)) {
      throw new Error("Invalid local part (use letters, numbers, '.', '-', '_' or '+').");
    }
    if (input.password.length < 10) {
      throw new Error("Password must be at least 10 characters.");
    }

    const [domainRow] = await sql<Array<{ domain: string; settings: string | null }>>`
      SELECT domain, settings FROM domain WHERE domain = ${domain} LIMIT 1
    `;
    if (!domainRow) {
      throw new Error(`Domain ${domain} does not exist on this mail server.`);
    }

    const address = `${local}@${domain}`;
    const existing = await sql<Array<{ exists: number }>>`
      SELECT 1 AS exists FROM mailbox WHERE username = ${address}
      UNION ALL
      SELECT 1 FROM alias WHERE address = ${address}
      LIMIT 1
    `;
    if (existing.length > 0) {
      throw new Error(`Address ${address} is already in use.`);
    }

    const s1 = local[0];
    const s2 = local[1] || s1;
    const s3 = local[2] || s2;
    const stamp = new Date().toISOString().replace(/[-:T]/g, ".").slice(0, 19);
    const maildir = `${domain}/${s1}/${s2}/${s3}/${local}-${stamp}/`;
    const quota = input.quotaMb ?? parseDefaultQuotaMb(domainRow.settings);
    const displayName = (input.name || "").trim() || local;
    const passwordHash = hashIredmailPassword(input.password);

    await sql.begin(async (tx) => {
      const q = tx as unknown as ReturnType<typeof postgres>;
      await q`
        INSERT INTO mailbox (
          username, password, name, storagebasedirectory, storagenode, maildir, quota, domain, active, passwordlastchange, created, modified
        ) VALUES (
          ${address}, ${passwordHash}, ${displayName}, '/var/vmail', 'vmail1', ${maildir}, ${quota}, ${domain}, 1, NOW(), NOW(), NOW()
        )
      `;
      await q`
        INSERT INTO forwardings (address, forwarding, domain, dest_domain, is_forwarding, active)
        VALUES (${address}, ${address}, ${domain}, ${domain}, 1, 1)
      `;
    });

    return {
      username: address,
      name: displayName,
      domain,
      quotaMb: quota,
      usedBytes: 0,
      active: true,
      forwardings: [],
      keepCopy: true,
      createdAt: new Date().toISOString(),
    };
  }

  async updateMailbox(
    username: string,
    input: { name?: string; quotaMb?: number; active?: boolean; password?: string; forwardings?: string[]; keepCopy?: boolean },
  ): Promise<void> {
    const sql = this.client();
    const address = normalizeEmail(username);
    const domain = address.split("@")[1] || "";

    await sql.begin(async (tx) => {
      const q = tx as unknown as ReturnType<typeof postgres>;
      if (input.name !== undefined || input.quotaMb !== undefined || input.active !== undefined) {
        const [current] = await q<Array<{ name: string; quota: number; active: number }>>`
          SELECT name, quota, active FROM mailbox WHERE username = ${address} LIMIT 1
        `;
        if (!current) throw new Error(`Mailbox ${address} not found.`);

        const nextName = input.name ?? current.name;
        const nextQuota = input.quotaMb ?? current.quota;
        const nextActive = input.active !== undefined ? (input.active ? 1 : 0) : current.active;

        await q`
          UPDATE mailbox
          SET name = ${nextName}, quota = ${nextQuota}, active = ${nextActive}, modified = NOW()
          WHERE username = ${address}
        `;
        await q`UPDATE forwardings SET active = ${nextActive} WHERE address = ${address}`;
      }

      if (input.password) {
        if (input.password.length < 10) throw new Error("Password must be at least 10 characters.");
        const hash = hashIredmailPassword(input.password);
        await q`
          UPDATE mailbox SET password = ${hash}, passwordlastchange = NOW(), modified = NOW()
          WHERE username = ${address}
        `;
      }

      if (input.forwardings !== undefined || input.keepCopy !== undefined) {
        const cleanTargets = [...new Set((input.forwardings ?? []).map(normalizeEmail).filter(Boolean))];
        for (const t of cleanTargets) {
          if (!EMAIL_RE.test(t)) throw new Error(`Invalid forwarding target: ${t}`);
        }
        const keepCopy = input.keepCopy ?? true;
        if (!keepCopy && cleanTargets.length === 0) {
          throw new Error("Keep a copy in the mailbox or provide at least one forwarding target.");
        }

        await q`DELETE FROM forwardings WHERE address = ${address} AND is_forwarding = 1`;
        const allTargets = keepCopy ? [address, ...cleanTargets.filter((t) => t !== address)] : cleanTargets;
        for (const target of allTargets) {
          const destDomain = target.split("@")[1] || domain;
          await q`
            INSERT INTO forwardings (address, forwarding, domain, dest_domain, is_forwarding, active)
            VALUES (${address}, ${target}, ${domain}, ${destDomain}, 1, 1)
          `;
        }
      }
    });
  }

  async deleteMailbox(username: string, deletedBy = "mailtrace"): Promise<void> {
    const sql = this.client();
    const address = normalizeEmail(username);
    await sql.begin(async (tx) => {
      const q = tx as unknown as ReturnType<typeof postgres>;
      const [mb] = await q<
        Array<{ domain: string; storagebasedirectory: string; storagenode: string; maildir: string }>
      >`
        SELECT domain, storagebasedirectory, storagenode, maildir
        FROM mailbox WHERE username = ${address} LIMIT 1
      `;
      if (!mb) throw new Error(`Mailbox ${address} not found.`);

      const [used] = await q<Array<{ bytes: number; messages: number }>>`
        SELECT bytes, messages FROM used_quota WHERE username = ${address} LIMIT 1
      `;
      const fullMaildir = `${mb.storagebasedirectory.replace(/\/+$/, "")}/${mb.storagenode}/${mb.maildir}`;

      await q`
        INSERT INTO deleted_mailboxes (username, domain, maildir, bytes, messages, admin)
        VALUES (${address}, ${mb.domain}, ${fullMaildir}, ${used?.bytes ?? 0}, ${used?.messages ?? 0}, ${deletedBy})
      `;
      await q`DELETE FROM forwardings WHERE address = ${address} OR forwarding = ${address}`;
      await q`DELETE FROM used_quota WHERE username = ${address}`;
      await q`DELETE FROM mailbox WHERE username = ${address}`;
    });
  }

  async isMailboxActive(username: string): Promise<boolean> {
    const sql = this.client();
    const address = normalizeEmail(username);
    const rows = await sql<Array<{ active: number }>>`
      SELECT active FROM mailbox WHERE username = ${address} AND active = 1 LIMIT 1
    `;
    return rows.length > 0;
  }

  async listAliases(domain?: string): Promise<AliasItem[]> {
    const sql = this.client();
    const rows = domain
      ? await sql<Array<{ address: string; name: string; domain: string; active: number }>>`
          SELECT address, name, domain, active FROM alias WHERE domain = ${normalizeEmail(domain)} ORDER BY address ASC
        `
      : await sql<Array<{ address: string; name: string; domain: string; active: number }>>`
          SELECT address, name, domain, active FROM alias ORDER BY address ASC
        `;

    const fwdRows = await sql<Array<{ address: string; forwarding: string }>>`
      SELECT address, forwarding FROM forwardings WHERE is_alias = 1
    `;
    const targetsMap = new Map<string, string[]>();
    for (const row of fwdRows) {
      const list = targetsMap.get(row.address) ?? [];
      list.push(row.forwarding);
      targetsMap.set(row.address, list);
    }

    return rows.map((row) => ({
      address: row.address,
      name: row.name || "",
      domain: row.domain,
      active: Boolean(row.active),
      targets: targetsMap.get(row.address) ?? [],
    }));
  }

  async createAlias(input: { local: string; domain: string; targets: string[]; name?: string }): Promise<AliasItem> {
    const sql = this.client();
    const local = normalizeEmail(input.local);
    const domain = normalizeEmail(input.domain);
    const cleanTargets = [...new Set(input.targets.map(normalizeEmail).filter(Boolean))];

    if (!LOCAL_PART_RE.test(local)) throw new Error("Invalid alias local part.");
    if (cleanTargets.length === 0) throw new Error("Provide at least one target email.");
    for (const t of cleanTargets) {
      if (!EMAIL_RE.test(t)) throw new Error(`Invalid target email: ${t}`);
    }

    const address = `${local}@${domain}`;
    const existing = await sql<Array<{ exists: number }>>`
      SELECT 1 AS exists FROM mailbox WHERE username = ${address}
      UNION ALL
      SELECT 1 FROM alias WHERE address = ${address}
      UNION ALL
      SELECT 1 FROM forwardings WHERE address = ${address}
      LIMIT 1
    `;
    if (existing.length > 0) {
      throw new Error(`Address ${address} is already in use.`);
    }
    const displayName = (input.name || "").trim() || local;

    await sql.begin(async (tx) => {
      const q = tx as unknown as ReturnType<typeof postgres>;
      await q`
        INSERT INTO alias (address, name, domain, active, created, modified)
        VALUES (${address}, ${displayName}, ${domain}, 1, NOW(), NOW())
      `;
      for (const target of cleanTargets) {
        const destDomain = target.split("@")[1] || domain;
        await q`
          INSERT INTO forwardings (address, forwarding, domain, dest_domain, is_alias, active)
          VALUES (${address}, ${target}, ${domain}, ${destDomain}, 1, 1)
        `;
      }
    });

    return { address, name: displayName, domain, active: true, targets: cleanTargets };
  }

  async updateAlias(address: string, input: { targets: string[]; name?: string; active: boolean }): Promise<void> {
    const sql = this.client();
    const cleanAddress = normalizeEmail(address);
    const domain = cleanAddress.split("@")[1] || "";
    const cleanTargets = [...new Set(input.targets.map(normalizeEmail).filter(Boolean))];
    if (cleanTargets.length === 0) throw new Error("Provide at least one target email.");
    for (const t of cleanTargets) {
      if (!EMAIL_RE.test(t)) throw new Error(`Invalid target email: ${t}`);
    }

    const activeInt = input.active ? 1 : 0;
    await sql.begin(async (tx) => {
      const q = tx as unknown as ReturnType<typeof postgres>;
      await q`
        UPDATE alias SET name = ${input.name || ""}, active = ${activeInt}, modified = NOW()
        WHERE address = ${cleanAddress}
      `;
      await q`DELETE FROM forwardings WHERE address = ${cleanAddress}`;
      for (const target of cleanTargets) {
        const destDomain = target.split("@")[1] || domain;
        await q`
          INSERT INTO forwardings (address, forwarding, domain, dest_domain, is_alias, active)
          VALUES (${cleanAddress}, ${target}, ${domain}, ${destDomain}, 1, ${activeInt})
        `;
      }
    });
  }

  async deleteAlias(address: string): Promise<void> {
    const sql = this.client();
    const cleanAddress = normalizeEmail(address);
    await sql.begin(async (tx) => {
      const q = tx as unknown as ReturnType<typeof postgres>;
      await q`DELETE FROM forwardings WHERE address = ${cleanAddress}`;
      await q`DELETE FROM alias WHERE address = ${cleanAddress}`;
    });
  }

  createWebmailSsoUrl(mailbox: string): string | null {
    if (!this.config.webmail.url || !this.config.webmail.ssoSecret) return null;
    const token = generateWebmailSsoToken(mailbox, this.config.webmail.ssoSecret);
    return `${this.config.webmail.url}/?_task=login&_action=plugin.mailpanel_sso&token=${encodeURIComponent(token)}`;
  }

  async close(): Promise<void> {
    if (this.sql) {
      await this.sql.end();
    }
  }
}
