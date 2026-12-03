<p align="center">
  <img src="./docs/logo.jpg" alt="Mailtrace Mascot" width="140" style="border-radius: 24px;" />
</p>

<h1 align="center">Mailtrace</h1>

**Self-hosted, open-source email tracking, SMTP/HTTP relay, and mail server admin panel** in a single lightweight Docker container.

Use one Mailtrace instance across all your apps and projects to know **who received your emails, whether they opened them, which links they clicked, and from what device/proxy** — plus optionally manage your **iRedMail** mailboxes, aliases, catch-all domains, and Roundcube Webmail SSO from the same dashboard.

## Screenshots

### Overview & Real-Time Activity
![Mailtrace Overview](./docs/screenshots/overview.png)

### Messages & Delivery Tracking
![Mailtrace Messages](./docs/screenshots/messages.png)

### Message Detail, Tracked Links & Event Timeline
![Mailtrace Message Detail](./docs/screenshots/message-detail.png)

### Multi-Project API Keys & Quick Integration
![Mailtrace Projects](./docs/screenshots/projects.png)

### Mail Server Admin (Mailboxes, Aliases, Domains & Webmail SSO)
![Mailtrace Mail Server Admin](./docs/screenshots/mail-server.png)

### Forwarding & Redirects Management
![Mailtrace Forwarding Modal](./docs/screenshots/mail-forwarding.png)

## Features

- **Multi-Project Email Tracking**: Create a project per app with isolated API keys (`mt_live_...`), metrics, and webhook streams.
- **3 Ways to Integrate**:
  1. **HTTP Send API** (`POST /api/v1/send`): Send emails via JSON, auto-inject open pixel & click redirects, relay through any upstream SMTP (iRedMail, Cloudflare Email Service, Resend, SES, Postmark).
  2. **Built-in SMTP Relay** (port `2525`): Point any existing app (Laravel, Django, Rails, WordPress, Nodemailer) at Mailtrace with your project API key as password — zero code changes.
  3. **Standalone Tracking API** (`POST /api/v1/track/prepare`): Keep your own mailer and just ask Mailtrace to rewrite HTML with tracking pixel & links.
- **Smart Open & Click Analytics**: Detects Apple Mail Privacy Protection, Gmail Image Proxy, Yahoo Proxy, security scanners, and bots vs real opens/clicks.
- **Inbound & Outgoing Webhooks**: Ingest delivery/bounce/complaint webhooks from Cloudflare Email Service, Resend, or generic providers, and emit signed HMAC-SHA256 events (`email.sent`, `email.opened`, `email.clicked`, `email.delivered`, `email.bounced`) to your apps.
- **Optional Mail Server Admin (`iRedMail`)**: Manage mailboxes, quotas, passwords (`{SSHA512}`), forwarding, aliases, domain catch-all, and Roundcube SSO when `VMAIL_DB_HOST` is configured.
- **Zero-Friction Self-Hosting**: Single Bun + SQLite container, first-run browser setup wizard, Coolify-ready.

## Quickstart (Local)

```bash
cp .env.example .env
bun install
bun run build
bun run start
```

Open `http://localhost:3000` to create your admin account, add a project, and send a test email (runs in safe dry-run mode if `SMTP_UPSTREAM_HOST` is not set).

For frontend + backend hot reload in development:

```bash
bun run dev      # backend on :3000
bun run dev:web  # Vite dev server on :5173
```

## Deploy with Docker / Coolify

```bash
docker compose up -d --build
```

In **Coolify**, deploy directly from Git using the included `docker-compose.yml` or `Dockerfile`, set `APP_URL`, `APP_SECRET`, and your `SMTP_UPSTREAM_*` variables, and mount `/data` for SQLite persistence.

## API Usage

### Send a tracked email

```bash
curl -X POST https://mailtrace.yourdomain.com/api/v1/send \
  -H "Authorization: Bearer mt_live_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "alice@example.com",
    "subject": "Your invoice is ready",
    "html": "<p>Hello Alice, <a href=\"https://example.com/invoice/123\">view invoice</a>.</p>"
  }'
```

### Use as an SMTP Relay (zero code changes)

```env
MAIL_MAILER=smtp
MAIL_HOST=mailtrace.yourdomain.com
MAIL_PORT=2525
MAIL_USERNAME=mailtrace
MAIL_PASSWORD=mt_live_YOUR_KEY
```

### Inbound provider webhooks

Point your email provider webhooks to:
- `POST /api/v1/webhooks/cloudflare`
- `POST /api/v1/webhooks/resend`
- `POST /api/v1/webhooks/generic`

## Mail Server Admin (iRedMail)

Set these environment variables (and mount `/var/run/postgresql:/var/run/postgresql` if using a host Postgres socket):

```env
VMAIL_DB_HOST=/var/run/postgresql
VMAIL_DB_DATABASE=vmail
VMAIL_DB_USERNAME=mailpanel
VMAIL_DB_PASSWORD=your-password
WEBMAIL_URL=https://webmail.yourdomain.com
WEBMAIL_SSO_SECRET=your-sso-secret
```

On a host that runs iRedMail, [`deploy/docker-compose.iredmail.yml`](./deploy/docker-compose.iredmail.yml) already mounts the PostgreSQL socket.

Give Mailtrace its own PostgreSQL role instead of `vmailadmin`: it needs `SELECT, INSERT, UPDATE, DELETE` on `mailbox`, `alias`, `forwardings` and `alias_domain`, `SELECT, DELETE` on `used_quota`, `SELECT, INSERT` on `deleted_mailboxes`, `SELECT` on `domain`, and `USAGE` on the sequences.

Every admin must set up TOTP 2FA before the dashboard opens (`REQUIRE_2FA=true`, the default). Logins are throttled per client and per account.

### Roundcube Webmail SSO

The **Webmail** button logs you into Roundcube as that mailbox, without its password. It uses the plugin in [`integrations/roundcube/mailpanel_sso`](./integrations/roundcube/mailpanel_sso/mailpanel_sso.php) and a Dovecot master user; the header of the plugin explains the setup. Links are signed with `WEBMAIL_SSO_SECRET`, expire after 60 seconds and work once.

## Cloudflare Workers + Cloudflare Email Sending (`@mailtrace/cloudflare`)

Want a serverless version on Cloudflare Workers using **Cloudflare Email Sending** (`send_email` binding) and **Cloudflare D1**?
See [`packages/cloudflare`](./packages/cloudflare/README.md) — usable either as a zero-dependency TypeScript library inside your own Worker or deployed as a standalone Worker.

## License

MIT — see [LICENSE](./LICENSE).
